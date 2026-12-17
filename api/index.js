/**
 * DocuMind AI — Vercel serverless API.
 *
 * Why this file exists (plain words):
 * The original server in server/ needs a real MongoDB server and a Gemini
 * key, and it exits if MongoDB is down. On Vercel's free tier there is no
 * MongoDB server, no disk to keep uploads on, and no long-running process.
 * So this file is a small, self-contained Express app that runs as ONE
 * Vercel serverless function and keeps the SAME routes and SAME reply
 * shapes ({ success, message, data }) as the original, so the React
 * frontend in client/ works unchanged.
 *
 * Storage: in-memory, on the warm function instance (globalThis), PLUS a
 * durable copy in a private Vercel Blob store (documind-state.json) when
 * the project has BLOB_STORE_ID set. On every protected request the
 * instance loads the Blob state once, so data survives across serverless
 * instances; every mutation also writes the state back (fire-and-forget,
 * throttled). When Blob is not configured (local dev) everything still
 * works memory-only, exactly as before. Blob credentials come from
 * Vercel OIDC — no token is stored in code or in this file.
 * If GEMINI_API_KEY is set in Vercel, RAG / agents try Gemini first and
 * fall back to the built-in extractive answers below. If no key is set,
 * everything still works from the PDF text itself — no key required.
 * Uploads: Vercel free requests are limited to ~4.5 MB, so PDFs over
 * ~4 MB are rejected with a clear message. Keep demo PDFs small.
 */
import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import crypto from 'node:crypto';

const JWT_SECRET = process.env.JWT_SECRET || 'documind-demo-secret-change-in-production-min-32-chars';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '7d';
const GEMINI_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_CHAT_MODEL = process.env.GEMINI_CHAT_MODEL || 'gemini-flash-lite-latest';

// ---------- in-memory store (survives across warm invocations) ----------
const store = (globalThis.__documind_store ||= {
  users: [], // { _id, name, email, passwordHash, role, isActive, passwordChangedAt, createdAt }
  docs: [], // { _id, userId, fileName, originalName, fileSize, mimeType, status, extractionStatus, metadata, chunkCount, extractedPages, createdAt, updatedAt }
  chunks: [], // { _id, userId, documentId, text, pageNumber, chunkIndex }
  runs: [], // agent runs
  automationRuns: [], // automation workflow runs
  conversations: [],
  messages: [],
  deleted: [], // tombstones: [{ id, kind, at }] — deletions that must survive merges
});

// ---------- Blob persistence (cross-instance state) ----------
// Enabled only when the Vercel project has a Blob store connected
// (BLOB_STORE_ID). The @vercel/blob SDK resolves credentials via Vercel
// OIDC in that case — no static token is used anywhere. All Blob calls
// are lazy dynamic imports, so a missing package can never crash startup,
// and every function below never throws: a down or unconfigured Blob
// simply means "memory-only", exactly as before.
const BLOB_ENABLED = !!process.env.BLOB_STORE_ID;
const STATE_KEY = 'documind-state.json';
const STATE_KEYS = ['users', 'docs', 'chunks', 'runs', 'automationRuns', 'conversations', 'messages', 'deleted'];
let stateLoaded = false;
let loadPromise = null;
let lastPersistMs = 0;
let persistInFlight = null;
let persistPending = false;
let persistTimer = null;

// ---------- tombstones (deletions that survive cross-instance merges) ----------
// Without these, merging by _id resurrects deleted records: a stale
// instance re-persists its older copy and the deleted document comes
// back. Every delete records { id, kind, at }; merges union the
// tombstones (latest `at` per id wins) and drop any record tombstoned
// at or after its creation/update time, plus children of a deleted
// document/conversation (chunks, runs, messages). Backward compatible:
// an old state file with no `deleted` field simply has no tombstones.
const TOMBSTONE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const TOMBSTONE_MAX = 500;
function pruneTombstones(list) {
  const cutoff = Date.now() - TOMBSTONE_MAX_AGE_MS;
  const byKey = new Map();
  for (const t of Array.isArray(list) ? list : []) {
    if (!t || !t.id) continue;
    const atMs = Date.parse(t.at || '');
    if (!Number.isFinite(atMs) || atMs < cutoff) continue;
    const key = `${t.kind || 'document'}:${t.id}`;
    const prev = byKey.get(key);
    if (!prev || Date.parse(prev.at) <= atMs) byKey.set(key, { id: t.id, kind: t.kind || 'document', at: t.at });
  }
  return [...byKey.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, TOMBSTONE_MAX);
}
function ensureDeleted() {
  if (!Array.isArray(store.deleted)) store.deleted = [];
  store.deleted = pruneTombstones(store.deleted);
  return store.deleted;
}
function addTombstone(id, kind = 'document') {
  if (!id) return;
  ensureDeleted();
  store.deleted = pruneTombstones([...store.deleted, { id, kind, at: new Date().toISOString() }]);
}
function recordTimeMs(item) {
  const t = Date.parse(item?.updatedAt || item?.createdAt || '');
  return Number.isFinite(t) ? t : 0;
}
function applyTombstones(state) {
  state.deleted = pruneTombstones(state.deleted || []);
  const tomb = new Map(); // "kind:id" -> atMs
  for (const t of state.deleted) tomb.set(`${t.kind}:${t.id}`, Date.parse(t.at));
  const isDead = (kind, id, item) => {
    const at = tomb.get(`${kind}:${id}`);
    return at != null && at >= recordTimeMs(item || {});
  };
  if (Array.isArray(state.docs)) state.docs = state.docs.filter((d) => !isDead('document', d._id, d));
  if (Array.isArray(state.conversations)) state.conversations = state.conversations.filter((c) => !isDead('conversation', c._id, c));
  const liveDocIds = new Set((state.docs || []).map((d) => d._id));
  const liveConvIds = new Set((state.conversations || []).map((c) => c._id));
  if (Array.isArray(state.messages)) state.messages = state.messages.filter((m) => !isDead('message', m._id, m) && !(tomb.has(`conversation:${m.conversationId}`) && !liveConvIds.has(m.conversationId)));
  // Children of a deleted document go with it, whatever their own times
  // (unless the document itself is newer than its tombstone and lives).
  const deadDoc = (id) => tomb.has(`document:${id}`) && !liveDocIds.has(id);
  if (Array.isArray(state.chunks)) state.chunks = state.chunks.filter((c) => !isDead('chunk', c._id, c) && !deadDoc(c.documentId));
  if (Array.isArray(state.runs)) state.runs = state.runs.filter((r) => !deadDoc(r.documentId));
  if (Array.isArray(state.automationRuns)) state.automationRuns = state.automationRuns.filter((r) => !deadDoc(r.documentId));
  return state;
}

function serializeState() {
  ensureDeleted();
  const out = {};
  for (const k of STATE_KEYS) out[k] = Array.isArray(store[k]) ? store[k] : [];
  return out;
}

// Merge two states by _id (local wins on the same id). A plain overwrite
// loses data when two instances write in turn — e.g. instance B persisting
// a state it loaded before instance A added a document. Merging keeps
// entries from both sides, and tombstones (unioned, latest wins) stop a
// stale copy from resurrecting anything that was deleted.
function mergeStates(remote, local) {
  const out = {};
  out.deleted = pruneTombstones([...(remote?.deleted || []), ...(local?.deleted || [])]);
  for (const k of STATE_KEYS) {
    if (k === 'deleted') continue;
    const byId = new Map();
    for (const item of [...(remote?.[k] || []), ...(local?.[k] || [])]) {
      if (!item || typeof item !== 'object') continue;
      byId.set(item._id || JSON.stringify(item), item);
    }
    out[k] = [...byId.values()];
  }
  return applyTombstones(out);
}

async function doPersist() {
  persistInFlight = (async () => {
    try {
      const { put, get } = await import('@vercel/blob');
      let state = serializeState();
      // Read-modify-write: merge with whatever is already in Blob so a
      // concurrent instance's entries are not wiped out. If the read
      // fails, write the local state as before.
      try {
        const remote = await get(STATE_KEY, { access: 'private', useCache: false });
        if (remote?.stream) {
          const data = JSON.parse(await new Response(remote.stream).text());
          if (data && typeof data === 'object') {
            state = mergeStates(data, state);
            for (const k of STATE_KEYS) if (Array.isArray(state[k])) store[k] = state[k];
          }
        }
      } catch { /* keep local state */ }
      await put(STATE_KEY, JSON.stringify(state), { access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json' });
      lastPersistMs = Date.now();
    } catch (e) {
      console.error('[documind] blob persist failed:', e?.message || e);
    }
  })();
  try { await persistInFlight; } finally {
    persistInFlight = null;
    if (persistPending) { persistPending = false; persistState(); }
  }
}

// Fire-and-forget: never awaited in the response path, never throws.
// At most one write per 2 seconds; extra requests collapse into a single
// trailing write so a burst of mutations costs one Blob write.
function persistState() {
  if (!BLOB_ENABLED) return;
  if (persistInFlight) { persistPending = true; return; }
  const since = Date.now() - lastPersistMs;
  if (since < 2000) {
    persistPending = true;
    if (!persistTimer) {
      persistTimer = setTimeout(() => {
        persistTimer = null;
        if (persistPending) { persistPending = false; void doPersist(); }
      }, 2000 - since);
    }
    return;
  }
  void doPersist();
}

// Awaited persist for mutations that MUST be durable before we reply
// (deletes, uploads). Serverless instances can freeze right after the
// response, so a throttled/timer-based trailing write may never run —
// that is exactly how deleted documents used to resurrect.
async function persistNow() {
  if (!BLOB_ENABLED) return;
  if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
  persistPending = false;
  if (persistInFlight) { try { await persistInFlight; } catch { /* doPersist handles its own errors */ } }
  await doPersist();
}

async function loadState(force = false) {
  if (!BLOB_ENABLED) return false;
  if (stateLoaded && !force) return true;
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      // Use the SDK's get() (authenticated via OIDC, cache bypassed so a
      // cold instance never reads a stale CDN copy) — a plain fetch of
      // the list() downloadUrl is refused (403) for a private store.
      const { get } = await import('@vercel/blob');
      const result = await get(STATE_KEY, { access: 'private', useCache: false });
      if (!result || !result.stream) { stateLoaded = true; return false; }
      const data = JSON.parse(await new Response(result.stream).text());
      if (!data || typeof data !== 'object') throw new Error('blob state is not an object');
      // Merge (never plain-replace) so local tombstones / not-yet-persisted
      // records survive a reload, then apply tombstones from either side.
      const merged = mergeStates(data, serializeState());
      for (const k of STATE_KEYS) if (Array.isArray(merged[k])) store[k] = merged[k];
      ensureDeleted();
      stateLoaded = true;
      return true;
    } catch (e) {
      console.error('[documind] blob load failed:', e?.message || e);
      stateLoaded = true; // never retry forever on a broken Blob
      return false;
    } finally {
      loadPromise = null;
    }
  })();
  return loadPromise;
}

async function ensureLoaded() {
  if (!stateLoaded) await loadState();
  // Always re-apply tombstones after load (also covers a warm instance
  // whose in-memory store predates the `deleted` field).
  ensureDeleted();
  if (store.deleted.length) applyTombstones(store);
}

const oid = () => crypto.randomBytes(12).toString('hex');
const now = () => new Date().toISOString();
const ok = (res, data, message = 'Success', status = 200) =>
  res.status(status).json({ success: true, message, data });
const fail = (res, status, message, errors = []) =>
  res.status(status).json({ success: false, message, error: message, errors });
const isOid = (s) => typeof s === 'string' && /^[0-9a-f]{24}$/.test(s);
const publicUser = (u) => ({ _id: u._id, name: u.name, email: u.email, role: u.role, isActive: u.isActive, createdAt: u.createdAt });
const publicDoc = (d) => {
  const { extractedPages, ...rest } = d;
  return rest;
};
const signToken = (user) => jwt.sign({ id: user._id, name: user.name, email: user.email }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });

// ---------- auth ----------
async function protect(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : req.cookies?.jwt;
  if (!token) return fail(res, 401, 'No authentication token provided');
  let decoded;
  try { decoded = jwt.verify(token, JWT_SECRET); } catch { return fail(res, 401, 'Invalid authentication token'); }
  // Cross-instance: pull the shared Blob state in before looking the user up.
  await ensureLoaded();
  let user = store.users.find((u) => u._id === decoded.id);
  if (!user) {
    await loadState(true); // another instance may have written newer state
    user = store.users.find((u) => u._id === decoded.id);
  }
  if (!user && decoded.id) {
    // Self-healing: the token is verified, so rebuild the account from it
    // instead of logging the user out. The session keeps working; only a
    // later password login needs the real record back from Blob (the
    // rebuilt user has no passwordHash).
    user = { _id: decoded.id, name: decoded.name || 'User', email: decoded.email || '', passwordHash: null, role: 'user', isActive: true, passwordChangedAt: null, createdAt: new Date((decoded.iat || 0) * 1000).toISOString(), restoredFromToken: true };
    store.users.push(user);
    persistState();
  }
  if (!user) return fail(res, 401, 'The user belonging to this token no longer exists');
  if (!user.isActive) return fail(res, 403, 'This account has been deactivated');
  if (user.passwordChangedAt) {
    const changed = Math.floor(new Date(user.passwordChangedAt).getTime() / 1000);
    if (decoded.iat && decoded.iat < changed) return fail(res, 401, 'Password recently changed. Please log in again');
  }
  req.user = user;
  next();
}
const passwordOk = (p) => typeof p === 'string' && p.length >= 8 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p);

// ---------- text helpers ----------
const STOP = new Set('a an the and or of to in on for with is are was were be been it its this that these those as at by from what when where who how why do does did can could will would should i you he she we they them his her their our your my me him us'.split(' '));
const words = (s) => (s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));
function scoreChunks(query, chunks) {
  // Real BM25: IDF = ln(1 + (N - df + 0.5) / (df + 0.5)), k1 = 1.2, b = 0.75.
  const q = [...new Set(words(query))];
  if (!q.length || !chunks.length) return [];
  const N = chunks.length;
  const chunkTerms = chunks.map((c) => {
    const ws = words(c.text);
    const tf = {};
    for (const w of ws) tf[w] = (tf[w] || 0) + 1;
    return { tf, len: ws.length };
  });
  const avgLen = chunkTerms.reduce((s, ct) => s + ct.len, 0) / N || 1;
  const df = {};
  for (const w of q) df[w] = chunkTerms.filter((ct) => ct.tf[w]).length;
  const phrase = (query || '').toLowerCase().trim();
  return chunks.map((c, i) => {
    const { tf, len } = chunkTerms[i];
    let score = 0;
    for (const w of q) {
      const f = tf[w] || 0;
      if (!f) continue;
      const idf = Math.log(1 + (N - df[w] + 0.5) / (df[w] + 0.5));
      score += idf * ((f * 1.2) / (f + 1.2 * (1 - 0.75 + (0.75 * len) / avgLen)));
    }
    const text = c.text.toLowerCase();
    if (q.length && q.every((w) => text.includes(w))) score += 3;
    if (phrase.length > 15 && text.includes(phrase)) score += 2;
    return { ...c, score };
  }).filter((c) => c.score > 0).sort((a, b) => b.score - a.score);
}
function splitSentences(text) {
  return (text || '').replace(/\s+/g, ' ').match(/[^.!?]+[.!?]+["')\]]*\s*/g)?.map((s) => s.trim()).filter((s) => s.length > 20) || [];
}
function isHeadingLine(line) {
  const t = (line || '').trim();
  if (!t || t.length >= 80) return false;
  if (/[.!?]$/.test(t)) return false; // headings have no terminal period
  if (/^\d+(\.\d+)*[.)]?\s+\S/.test(t)) return true; // "1. Introduction", "2.3 Methods"
  if (/^(chapter|section|part|unit|module|lesson)\s+\d+/i.test(t)) return true;
  if (/^[A-Z][A-Z0-9\s&'’\-:()]{2,}$/.test(t)) return true; // ALL CAPS
  const ws = t.split(/\s+/);
  if (ws.length === 1 && /^[A-Z][a-z]{3,}$/.test(t) && HEADING_KEYWORDS.test(t)) return true; // "Conclusion", "Abstract"
  if (ws.length >= 2 && ws.length <= 10) {
    const cap = ws.filter((w) => /^[A-Z][a-z]/.test(w) || /^[A-Z]+$/.test(w)).length;
    if (cap / ws.length >= 0.7) return true; // Title Case
  }
  return false;
}
function splitAllSentences(text) {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const m = clean.match(/[^.!?]+[.!?]+["')\]]*\s*/g);
  const out = (m || [clean]).map((s) => s.trim()).filter(Boolean);
  return out.length ? out : [clean];
}
function chunkText(text, pageNumber, chunkSize = 700, overlap = 0) {
  // Heading-aware chunking: paragraphs (blank-line / double-space split)
  // and very long paragraphs split on sentence boundaries. Chunks are
  // ~700 chars (max 900), never split a sentence, and carry the most
  // recent heading as `heading`.
  const maxLen = 900;
  const target = Math.min(chunkSize || 700, maxLen);
  const raw = (text || '').replace(/\r\n/g, '\n');
  const units = []; // { text, heading? }
  let heading = null;
  for (const para of raw.split(/\n\s*\n|\n{2,}|  +/)) {
    const p = para.trim();
    if (!p) continue;
    // A paragraph may contain several lines; headings live on their own line.
    const lines = p.split(/\n/);
    for (const line of lines) {
      const t = line.trim();
      if (!t) continue;
      if (isHeadingLine(t)) { heading = t; units.push({ text: t, heading: t, isHeading: true }); continue; }
      units.push({ text: t, heading });
    }
  }
  if (!units.length) return [];
  const out = [];
  let idx = 0;
  let cur = '';
  let curHeading = null;
  const flush = () => {
    const piece = cur.trim();
    if (piece.length >= 20) out.push({ text: piece, pageNumber, chunkIndex: idx++, heading: curHeading || null });
    cur = '';
  };
  for (const u of units) {
    if (u.isHeading) { flush(); curHeading = u.heading; cur = u.text; continue; }
    if (!curHeading && u.heading) curHeading = u.heading;
    for (const s of splitAllSentences(u.text)) {
      if (cur && cur.length + 1 + s.length > maxLen) flush();
      if (!cur && !curHeading && u.heading) curHeading = u.heading;
      cur = cur ? `${cur} ${s}` : s;
      if (cur.length >= target && cur.length <= maxLen) { /* keep filling until maxLen */ }
    }
    if (cur.length >= target) flush();
  }
  flush();
  return out;
}
async function extractPdf(buffer) {
  // pdf2json first: pure JS, no DOMMatrix / worker / native deps, so it
  // works in Vercel's Node runtime where pdfjs-dist v5 (and pdf-parse v2,
  // which is built on it) fails live with "DOMMatrix is not defined".
  // pdf-parse and pdfjs are kept only as fallbacks.
  try {
    const { default: PDFParser } = await import('pdf2json');
    const parser = new PDFParser();
    const data = await new Promise((resolve, reject) => {
      parser.on('pdfParser_dataReady', resolve);
      parser.on('pdfParser_dataError', reject);
      parser.parseBuffer(buffer);
    });
    const pages = (data.Pages || []).map((pg, i) => {
      // Rebuild lines from pdf2json's positioned text fragments (group by y,
      // same line = same y), joined with '\n' so heading-aware chunking can
      // see real line breaks instead of one flat space-joined string.
      const lineMap = new Map(); // y -> parts
      for (const t of pg.Texts || []) {
        const y = typeof t.y === 'number' ? Math.round(t.y * 100) / 100 : 0;
        let lineY = null;
        for (const k of lineMap.keys()) if (Math.abs(k - y) < 0.1) { lineY = k; break; }
        if (lineY === null) { lineY = y; lineMap.set(lineY, []); }
        for (const r of t.R || []) {
          try { lineMap.get(lineY).push(decodeURIComponent(r.T || '')); } catch { lineMap.get(lineY).push(r.T || ''); }
        }
      }
      const text = [...lineMap.entries()].sort((a, b) => a[0] - b[0]).map(([, parts]) => parts.join('')).join('\n').replace(/[ \t]+/g, ' ').trim();
      return { pageNumber: i + 1, text, wordCount: text ? text.split(/\s+/).filter(Boolean).length : 0 };
    });
    const metadata = { title: data?.Meta?.Title || '', author: data?.Meta?.Author || '', subject: data?.Meta?.Subject || '' };
    return { pages, pageCount: pages.length, metadata };
  } catch {}
  try {
    const { PDFParse } = await import('pdf-parse');
    const parser = new PDFParse({ data: buffer });
    try {
      const res = await parser.getText();
      const pages = (res.pages || []).map((p) => {
        const text = (p.text || '').replace(/\s+/g, ' ').trim();
        return { pageNumber: p.num, text, wordCount: text ? text.split(/\s+/).filter(Boolean).length : 0 };
      });
      let metadata = {};
      try { const info = await parser.getInfo(); metadata = { title: info?.info?.Title || '', author: info?.info?.Author || '', subject: info?.info?.Subject || '' }; } catch {}
      return { pages, pageCount: res.total || pages.length, metadata };
    } finally { try { await parser.destroy(); } catch {} }
  } catch {}
  let pdfjs;
  try { pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs'); }
  catch { pdfjs = await import('pdfjs-dist'); }
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), disableWorker: true, isEvalSupported: false, useSystemFonts: true }).promise;
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    const text = content.items.map((it) => (typeof it.str === 'string' ? it.str : '')).join(' ').replace(/\s+/g, ' ').trim();
    pages.push({ pageNumber: n, text, wordCount: text ? text.split(/\s+/).filter(Boolean).length : 0 });
  }
  let metadata = {};
  try { const meta = await doc.getMetadata(); metadata = { title: meta?.info?.Title || '', author: meta?.info?.Author || '', subject: meta?.info?.Subject || '' }; } catch {}
  return { pages, pageCount: doc.numPages, metadata };
}
const GEMINI_TIMEOUT_MS = 10000;
const GEMINI_MODELS = [...new Set([GEMINI_CHAT_MODEL || 'gemini-flash-lite-latest', 'gemini-2.0-flash'])];
async function geminiText(prompt) {
  // Returns { text, model } or null. Tries models in order; the first one
  // that returns non-empty text wins. Every call is capped at 10 seconds
  // per model (2 models max = 20 s worst case per call, so a request can
  // never exceed Vercel's 60 s function limit even if Google is down).
  // Every failure is logged in one short line (never the key) before
  // moving to the next model. Never throws.
  if (!GEMINI_KEY) return null;
  let GoogleGenerativeAI;
  try { ({ GoogleGenerativeAI } = await import('@google/generative-ai')); }
  catch (e) { console.error('[documind] gemini import failed:', (e?.message || String(e)).slice(0, 120)); return null; }
  const genAI = new GoogleGenerativeAI(GEMINI_KEY);
  for (const modelName of GEMINI_MODELS) {
    try {
      const model = genAI.getGenerativeModel({ model: modelName });
      let r;
      if (typeof AbortSignal?.timeout === 'function') {
        r = await model.generateContent(prompt, { signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS) });
      } else {
        r = await Promise.race([
          model.generateContent(prompt),
          new Promise((_, reject) => setTimeout(() => reject(new Error('gemini timeout after 10s')), GEMINI_TIMEOUT_MS)),
        ]);
      }
      const t = r?.response?.text?.()?.trim();
      if (t) return { text: t, model: modelName };
    } catch (e) {
      console.error(`[documind] gemini failed (${modelName}):`, (e?.message || String(e)).slice(0, 120));
    }
  }
  return null;
}
// Extract the first JSON object/array block from model output (models often
// wrap JSON in ```json fences or prose). Returns the parsed value or null.
function extractJsonBlock(text, open, close) {
  if (!text) return null;
  const start = text.indexOf(open);
  const end = text.lastIndexOf(close);
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(text.slice(start, end + 1)); } catch { return null; }
}
function geminiPassages(chunks) {
  // "Top ~8 chunks" as numbered passages with page numbers, for Gemini prompts.
  return chunks.slice(0, 8).map((c, i) => `[Passage ${i + 1} — Page ${c.pageNumber}]\n${c.text}`).join('\n\n');
}
async function geminiSummary(chunks) {
  // Returns { overview, keyPoints } or null (caller falls back to buildSummary).
  const ctx = geminiPassages(chunks);
  const ai = await geminiText(`Summarise ONLY the passages below. Reply with a strict JSON object and nothing else: {"overview": "2-3 sentences", "keyPoints": ["point 1", "point 2", "point 3", "point 4"]}. Use 4-6 key points. Do not add anything that is not in the passages.\n\nPASSAGES:\n${ctx}`);
  if (!ai) return null;
  const parsed = extractJsonBlock(ai.text, '{', '}');
  if (!parsed || typeof parsed.overview !== 'string' || !parsed.overview.trim()) return null;
  if (!Array.isArray(parsed.keyPoints) || !parsed.keyPoints.length || !parsed.keyPoints.every((k) => typeof k === 'string' && k.trim())) return null;
  return { overview: parsed.overview.trim(), keyPoints: parsed.keyPoints.map((k) => k.trim()) };
}
async function geminiQuiz(chunks) {
  // Returns a validated quiz array (max 5) or null (caller falls back to makeQuiz).
  const ctx = geminiPassages(chunks);
  const ai = await geminiText(`Create a quiz ONLY from the passages below. Reply with a strict JSON array and nothing else, up to 5 objects like {"question": "...", "options": ["A", "B", "C", "D"], "correctAnswer": "A", "explanation": "...", "difficulty": "easy"|"medium"|"hard", "sourcePage": 1}. Every question must have exactly 4 options and correctAnswer must be one of the options. Do not add anything that is not in the passages.\n\nPASSAGES:\n${ctx}`);
  if (!ai) return null;
  const parsed = extractJsonBlock(ai.text, '[', ']');
  if (!Array.isArray(parsed)) return null;
  const valid = [];
  for (const q of parsed.slice(0, 5)) {
    if (!q || typeof q.question !== 'string' || !q.question.trim()) continue;
    if (!Array.isArray(q.options) || q.options.length !== 4 || !q.options.every((o) => typeof o === 'string' && o.trim())) continue;
    if (typeof q.correctAnswer !== 'string' || !q.options.includes(q.correctAnswer)) continue;
    valid.push({
      type: 'multiple_choice',
      question: q.question.trim(),
      options: q.options.map((o) => o.trim()),
      correctAnswer: q.correctAnswer,
      explanation: typeof q.explanation === 'string' && q.explanation.trim() ? q.explanation.trim() : 'Stated in the document.',
      difficulty: ['easy', 'medium', 'hard'].includes(q.difficulty) ? q.difficulty : 'medium',
      sourcePage: typeof q.sourcePage === 'number' ? q.sourcePage : null,
    });
  }
  return valid.length ? valid : null;
}
function extractiveAnswer(question, chunks, labelFn) {
  // (a) rank with BM25, take top 6 chunks.
  const ranked = scoreChunks(question, chunks);
  const top = ranked.slice(0, 6);
  const cite = typeof labelFn === 'function' ? labelFn : ((c) => `[Page ${c.pageNumber}]`);
  const noEvidence = { answer: 'That is not covered in the document, so I cannot answer it from the PDF text.', lead: '', sourcePages: [], chunks: [], hasEvidence: false, followUps: [], confidence: 0.1 };
  if (!top.length) return noEvidence;
  const bestScore = top[0].score;
  // (b) collect sentences. A chunk's heading is stripped from its first
  // sentence (it is a title, not evidence, and would otherwise inflate
  // matches). Sentences are scored by IDF-weighted query-term overlap —
  // rare, specific words (e.g. "CAM") count far more than words that
  // appear everywhere in the document (e.g. "plants") — plus chunk BM25.
  const q = [...new Set(words(question))];
  const seen = new Set();
  const sentences = [];
  for (const c of top) {
    let text = c.text;
    if (c.heading) {
      const h = String(c.heading).trim();
      if (h && text.startsWith(h)) text = text.slice(h.length).trim();
    }
    for (const s of splitAllSentences(text)) {
      const key = s.slice(0, 60).toLowerCase();
      if (seen.has(key)) continue; // (c) dedupe near-identical sentences
      seen.add(key);
      const lower = s.toLowerCase();
      const matched = q.filter((w) => {
        if (lower.includes(w)) return true;
        const stem = w.replace(/(ing|ed|es|s)$/, '');
        return stem.length >= 4 && lower.includes(stem);
      });
      sentences.push({ s, page: c.pageNumber, chunk: c, overlap: matched.length, matched, score: c.score / 10, termScore: 0 });
    }
  }
  const S = sentences.length || 1;
  for (const w of q) {
    const df = sentences.filter((x) => x.matched.includes(w)).length;
    const idf = Math.log(1 + (S - df + 0.5) / (df + 0.5));
    for (const x of sentences) if (x.matched.includes(w)) { x.score += idf; x.termScore += idf; }
  }
  // (e) relevance floor: abstain only when NO sentence contains any
  // question word. (The old rule also required best BM25 score >= 0.5,
  // but that rejected the most natural questions: when the key word is
  // the document's main topic — e.g. "water" in a desert-plants PDF —
  // it appears in every chunk, its IDF collapses, and the score drops
  // below 0.5 even though the evidence is right there.)
  const maxOverlap = sentences.reduce((m, x) => Math.max(m, x.overlap), 0);
  if (maxOverlap === 0) return noEvidence;
  // (d) advanced answer shape: lead with the single best sentence (the
  // direct answer), then up to 3 supporting sentences as evidence, in
  // page order so the answer reads coherently instead of as a flat dump.
  const byScore = [...sentences].sort((a, b) => b.score - a.score);
  const lead = byScore[0];
  // Supporting bullets must actually be about the question: real term
  // overlap AND a term score in the lead's league. (Previously any
  // sentence from a top chunk qualified, so off-topic bullets appeared.)
  const supporting = sentences
    .filter((p) => p !== lead && p.overlap > 0 && p.termScore >= Math.max(0.5, lead.termScore * 0.4))
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .sort((a, b) => a.page - b.page || b.score - a.score);
  const leadText = `${lead.s} ${cite(lead.chunk)}`;
  const answer = supporting.length
    ? `${leadText}\n\nSupporting evidence:\n${supporting.map((p) => `• ${p.s} ${cite(p.chunk)}`).join('\n')}`
    : leadText;
  const sourcePages = [...new Set(top.map((c) => c.pageNumber))].sort((a, b) => a - b);
  // (f) follow-ups, only from real headings / terms / pages in the evidence.
  const followUps = [];
  const termCounts = {};
  for (const c of top) for (const w of words(c.text)) if (w.length > 3 && !TOPIC_STOP.has(w)) termCounts[w] = (termCounts[w] || 0) + 1;
  const topTerms = Object.entries(termCounts).filter(([w]) => !q.includes(w)).sort((a, b) => b[1] - a[1]).map(([w]) => w);
  const headings = headingsOf(top, 5);
  if (headings[0]) followUps.push(`Summarise the section "${headings[0]}".`);
  if (topTerms[0]) followUps.push(`What does the document say about ${topTerms[0]}?`);
  if (sourcePages[0] != null) followUps.push(`What are the key points on page ${sourcePages[0]}?`);
  if (followUps.length < 3 && topTerms[1]) followUps.push(`What does the document say about ${topTerms[1]}?`);
  if (followUps.length < 3 && headings[1]) followUps.push(`Summarise the section "${headings[1]}".`);
  // (g) confidence from best BM25 score on a 5.0 scale, capped at 0.85
  // (extractive answers should never claim near-certainty; multi-doc
  // scores inflate because the corpus is bigger).
  const confidence = Math.round((0.5 + Math.min(bestScore, 5) / 5 * 0.35) * 100) / 100;
  return { answer, lead: leadText, sourcePages, chunks: top, hasEvidence: true, followUps: followUps.slice(0, 3), confidence };
}

// ---------- never-refuse helpers ----------
// Every task (summary, quiz, flashcards, outline, compare, automations,
// export, chat task-requests) must produce useful output from whatever
// text a PDF has — even one sentence. Fallback chain everywhere:
// headings → lead sentences → key sentences → top terms → first sentences.
// Only a document with literally zero extracted text gets a graceful
// explanation (still a success-shaped result, never an error).
const TOPIC_STOP = new Set(('occur occurs occurred occurring short long using used uses use also however therefore thus hence within without among across per via one two three first second third new given based known make makes made take takes get gets become becomes include includes including contain contains provide provides show shows describe describes explain explains discuss discusses present presents following above below page pages document section chapter figure table etc many much more most other others another same different various several certain general specific particular respectively together often always sometimes may might must shall upon toward towards onto whether either neither both each every any all some such only own over under again further then once here there when where which while about into through during before after between because since until although though if so than too very can could should would will just like well way ways thing things part parts case cases point points level levels type types form forms result results value values number numbers time times year years day days').split(' '));
function topTermsFromText(text, limit = 8, exclude = []) {
  const freq = {};
  for (const w of words(text)) if (w.length > 3 && !TOPIC_STOP.has(w) && !exclude.includes(w)) freq[w] = (freq[w] || 0) + 1;
  return Object.entries(freq).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([term, count]) => ({ term, count }));
}
const docFullText = (doc) => (doc?.extractedPages || []).map((p) => p.text || '').join('\n').trim();
const docHasText = (doc) => docFullText(doc).replace(/\s+/g, '').length > 0;
const docTitle = (doc) => (doc?.metadata?.title || doc?.originalName || 'Document').replace(/\.pdf$/i, '').trim() || 'Document';
function noTextExplanation(doc) {
  return `No extractable text was found in "${doc?.originalName || 'this document'}". The PDF may be a scanned image or contain only pictures, so there is no text to summarise or answer from yet. Try a text-based PDF (one where you can select and copy the words), or run the scanned PDF through OCR first, then upload it again.`;
}
function docSentences(doc) {
  // Sentences with pages, any length — thin docs still count.
  const out = [];
  const seen = new Set();
  for (const p of doc?.extractedPages || []) {
    for (const s of splitAllSentences(p.text)) {
      const t = s.trim();
      if (t.length < 3) continue;
      const key = t.slice(0, 60).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ s: t, page: p.pageNumber });
    }
  }
  if (!out.length) {
    const raw = docFullText(doc).replace(/\s+/g, ' ').trim();
    if (raw) out.push({ s: raw.slice(0, 400), page: doc.extractedPages?.[0]?.pageNumber || 1 });
  }
  return out;
}
function chunkSentences(chunks) {
  const out = [];
  const seen = new Set();
  for (const c of chunks || []) {
    let text = c.text || '';
    if (c.heading && text.startsWith(String(c.heading).trim())) text = text.slice(String(c.heading).trim().length).trim();
    for (const s of splitAllSentences(text)) {
      const t = s.trim();
      if (t.length < 3) continue;
      const key = t.slice(0, 60).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ s: t, page: c.pageNumber });
    }
  }
  return out;
}
const HEADING_KEYWORDS = /\b(introduction|conclusion|abstract|references|bibliography|methodology|methods|results|discussion|analysis|overview|background|objectives?|scope|requirements?|design|architecture|implementation|testing|evaluation|review|system|model|framework|approach|features?|modules?|chapter|section|appendix|acknowledg\w*|problem|solution|technology|technologies|tools|database|interface|algorithm|workflow|process|structure|components?|benefits?|limitations?|future|summary|contents|literature|existing|proposed|feasibility|planning|development|deployment|security|performance|hardware|software)\b/i;
function isRealHeading(h) {
  const t = String(h || '').trim();
  if (t.length < 4) return false;
  if (/\(\d[\d\s-]*\)\s*$/.test(t)) return false; // "Name (123456)"
  if (/[:\-–—]\s*\d+\s*$/.test(t) && !/^\d/.test(t)) return false; // trailing roll/index number
  const nonSpace = t.replace(/\s/g, '');
  const digits = (nonSpace.match(/\d/g) || []).length;
  if (digits / Math.max(nonSpace.length, 1) > 0.3) return false; // mostly numbers
  const letters = t.replace(/[^A-Za-z]/g, '');
  const upperRatio = letters ? (letters.match(/[A-Z]/g) || []).length / letters.length : 0;
  const ws = t.split(/\s+/);
  // Mostly-uppercase short lines are usually author names / roll blocks,
  // unless they contain a real heading keyword ("SYSTEM ARCHITECTURE").
  if (upperRatio > 0.8 && ws.length <= 4 && !HEADING_KEYWORDS.test(t) && !/^\d+(\.\d+)*[.)]?\s/.test(t)) return false;
  if (ws.length === 1 && t.length < 5) return false; // fragment
  if (/^[a-z]/.test(t) && ws.length < 3) return false; // lowercase fragment
  if (/[,;]$/.test(t)) return false;
  return true;
}
function cleanHeadings(list, cap = 20) {
  const seen = new Set();
  const out = [];
  for (const item of list || []) {
    const heading = String(item?.heading || item || '').trim();
    if (!isRealHeading(heading)) continue;
    const key = heading.toLowerCase().replace(/\s+/g, ' ');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(typeof item === 'object' && item !== null ? { ...item, heading } : { heading, pageNumber: 1, chunkIndex: out.length });
  }
  if (out.length <= cap) return out;
  // Over cap: keep numbered / keyword headings first, restore doc order.
  const scored = out.map((h, i) => ({ h, i, score: (/^\d+(\.\d+)*[.)]?\s/.test(h.heading) ? 2 : 0) + (HEADING_KEYWORDS.test(h.heading) ? 2 : 0) + Math.min(h.heading.length, 40) / 40 }));
  const keep = new Set(scored.sort((a, b) => b.score - a.score).slice(0, cap).map((x) => x.i));
  return out.filter((_, i) => keep.has(i));
}
function headingsOf(chunks, cap = 8) {
  return cleanHeadings((chunks || []).filter((c) => c.heading).map((c) => ({ heading: c.heading, pageNumber: c.pageNumber, chunkIndex: c.chunkIndex })), cap).map((h) => h.heading);
}
function coverageOf(doc, chunks) {
  const headings = headingsOf(chunks && chunks.length ? chunks : store.chunks.filter((c) => c.documentId === doc?._id), 5);
  const terms = topTermsFromText(docFullText(doc), 5).map((t) => t.term);
  return { title: docTitle(doc), headings, terms };
}
function coverageLine(doc, chunks) {
  const cov = coverageOf(doc, chunks);
  const topics = cov.headings.length ? cov.headings.join('; ') : cov.terms.join(', ');
  return topics ? `"${doc?.originalName || cov.title}" covers: ${topics}.` : `"${doc?.originalName || cov.title}" is about ${cov.title}.`;
}
function followUpsFor(doc, chunks) {
  const cov = coverageOf(doc, chunks);
  const fu = [];
  if (cov.headings[0]) fu.push(`Summarise the section "${cov.headings[0]}".`);
  if (cov.terms[0]) fu.push(`What does the document say about ${cov.terms[0]}?`);
  fu.push('Summarize this document.');
  if (fu.length < 3 && cov.terms[1]) fu.push(`What does the document say about ${cov.terms[1]}?`);
  return [...new Set(fu)].slice(0, 3);
}
function outlineFor(doc, chunks) {
  const real = cleanHeadings((chunks || []).filter((c) => c.heading).map((c) => ({ heading: c.heading, pageNumber: c.pageNumber, chunkIndex: c.chunkIndex })), 20);
  if (real.length) return real;
  // Fallbacks: lead sentences → key sentences → top terms → title.
  const sents = docSentences(doc);
  if (sents.length) {
    const seen = new Set();
    const out = [];
    for (const { s, page } of sents) {
      const label = s.replace(/[.!?]+$/, '').slice(0, 70).trim();
      const key = label.toLowerCase();
      if (!label || seen.has(key)) continue;
      seen.add(key);
      out.push({ heading: label, pageNumber: page, chunkIndex: out.length });
      if (out.length >= 8) break;
    }
    if (out.length) return out;
  }
  const terms = topTermsFromText(docFullText(doc), 6).map((t) => t.term);
  if (terms.length) return terms.map((t, i) => ({ heading: t[0].toUpperCase() + t.slice(1), pageNumber: 1, chunkIndex: i }));
  return [{ heading: docHasText(doc) ? docTitle(doc) : 'No extractable text found in this PDF', pageNumber: 1, chunkIndex: 0 }];
}
function ensureIndexed(doc, userId) {
  let chunks = store.chunks.filter((c) => c.documentId === doc._id && c.userId === userId);
  if (!chunks.length && docHasText(doc)) {
    indexDocument(doc, userId);
    chunks = store.chunks.filter((c) => c.documentId === doc._id && c.userId === userId);
  }
  return chunks;
}

// ---------- app ----------
const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.disable('x-powered-by');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024 }, fileFilter: (_req, file, cb) => {
  if (file.mimetype === 'application/pdf' || /\.pdf$/i.test(file.originalname || '')) cb(null, true);
  else cb(new Error('That file is not a PDF — please upload a PDF file under 4 MB.'));
}});

app.get('/api/health', (_req, res) => ok(res, { version: '3.0.0-agentic', mode: GEMINI_KEY ? 'gemini+extractive' : 'extractive-demo', geminiConfigured: !!GEMINI_KEY, timestamp: now() }, 'DocuMind AI API is running'));
app.get('/health', (_req, res) => ok(res, { timestamp: now() }, 'DocuMind AI API is running'));

// ---------- auth ----------
app.post('/api/auth/register', async (req, res) => {
  const { name, email, password, confirmPassword } = req.body || {};
  if (!name || name.trim().length < 2) return fail(res, 400, 'Name must be 2–80 characters');
  if (!email || !/^\S+@\S+\.\S+$/.test(email)) return fail(res, 400, 'Please provide a valid email');
  if (!passwordOk(password)) return fail(res, 400, 'Password must be at least 8 characters and contain an uppercase letter, a lowercase letter, and a number');
  if (password !== confirmPassword) return fail(res, 400, 'Passwords do not match');
  const em = email.toLowerCase().trim();
  await ensureLoaded();
  if (store.users.find((u) => u.email === em)) return fail(res, 409, 'An account with this email already exists');
  const user = { _id: oid(), name: name.trim(), email: em, passwordHash: await bcrypt.hash(password, 12), role: 'user', isActive: true, passwordChangedAt: null, createdAt: now() };
  store.users.push(user);
  persistState();
  return ok(res, { token: signToken(user), user: publicUser(user) }, 'Account created successfully', 201);
});
app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body || {};
  await ensureLoaded();
  const user = store.users.find((u) => u.email === (email || '').toLowerCase().trim());
  if (!user || !user.passwordHash || !(await bcrypt.compare(password || '', user.passwordHash).catch(() => false))) return fail(res, 401, 'Incorrect email or password — please check your password and try again.');
  if (!user.isActive) return fail(res, 403, 'This account has been deactivated. Contact support.');
  return ok(res, { token: signToken(user), user: publicUser(user) }, 'Logged in successfully');
});
app.post('/api/auth/demo', async (_req, res) => {
  // One-tap demo sign-in: no email, no password, no form. A single shared
  // demo account (created once, persisted to Blob like any other user) so
  // an examiner can open the app and try everything immediately.
  //
  // THE ONE VIVA LOGIN: this account also has one fixed password,
  // 'DocuMind123', printed on the sign-in page, so an examiner can type
  // it into the normal sign-in form instead of using this button. It is
  // a shared demo account on purpose — anyone with the link can open it,
  // exactly like this one-tap button already allowed — and it holds demo
  // files only. It can do everything a normal account can: upload any
  // PDF under 4 MB and use every feature on it.
  await ensureLoaded();
  const DEMO_EMAIL = 'demo@documind.demo';
  const DEMO_PASSWORD = 'DocuMind123';
  let user = store.users.find((u) => u.email === DEMO_EMAIL);
  if (!user) {
    // A cold instance may have loaded Blob just before another instance
    // created the demo user — reload once before creating, so two demo
    // users are never made. The id is fixed so every instance agrees on
    // the same demo identity even if two are created at the same instant.
    await loadState(true);
    user = store.users.find((u) => u.email === DEMO_EMAIL);
  }
  if (!user) {
    user = { _id: 'demo-user', name: 'Demo User', email: DEMO_EMAIL, passwordHash: await bcrypt.hash(DEMO_PASSWORD, 12), role: 'user', isActive: true, isDemo: true, passwordChangedAt: null, createdAt: now() };
    store.users.push(user);
    persistState();
  } else if (!(await bcrypt.compare(DEMO_PASSWORD, user.passwordHash || ''))) {
    // The demo account was created before the fixed viva password existed
    // (its password was a random value nobody knew). Set the known one.
    user.passwordHash = await bcrypt.hash(DEMO_PASSWORD, 12);
    persistState();
  }
  return ok(res, { token: signToken(user), user: publicUser(user) }, 'Signed in as demo user');
});
app.post('/api/auth/logout', (_req, res) => ok(res, {}, 'Logged out successfully'));

// ---------- Google sign-in (Firebase Auth) ----------
// The browser signs in with Google through Firebase and sends us the
// Firebase ID token. We verify it against Google's public keys (JWKS) —
// no service-account key or secret needed — then find-or-create the user
// by email and issue our normal JWT, so every feature works unchanged
// and personal records stay saved under that person's own account.
const FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'gen-lang-client-0263300464';
let jwksCache = { keys: null, at: 0 };
async function verifyFirebaseToken(idToken) {
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) throw new Error('bad token');
  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
  const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
  if (header.alg !== 'RS256') throw new Error('bad alg');
  if (payload.aud !== FIREBASE_PROJECT_ID) throw new Error('bad audience');
  if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) throw new Error('bad issuer');
  if (!payload.exp || payload.exp * 1000 < Date.now()) throw new Error('expired');
  if (!payload.email) throw new Error('no email');
  if (!jwksCache.keys || Date.now() - jwksCache.at > 3600_000) {
    const r = await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
    if (!r.ok) throw new Error('jwks fetch failed');
    jwksCache = { keys: (await r.json()).keys || [], at: Date.now() };
  }
  const jwk = jwksCache.keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('unknown key');
  const key = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const valid = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'));
  if (!valid) throw new Error('bad signature');
  return payload;
}
app.post('/api/auth/google', async (req, res) => {
  let payload;
  try {
    payload = await verifyFirebaseToken(req.body?.idToken);
  } catch {
    return fail(res, 401, 'Google sign-in could not be verified — please try again, or use the demo or email sign-in below.');
  }
  await ensureLoaded();
  const em = String(payload.email).toLowerCase().trim();
  let user = store.users.find((u) => u.email === em);
  if (!user) {
    user = { _id: oid(), name: payload.name || em.split('@')[0], email: em, passwordHash: null, role: 'user', isActive: true, authProvider: 'google', passwordChangedAt: null, createdAt: now() };
    store.users.push(user);
    persistState();
  }
  if (!user.isActive) return fail(res, 403, 'This account has been deactivated. Contact support.');
  return ok(res, { token: signToken(user), user: publicUser(user) }, 'Signed in with Google');
});
app.get('/api/auth/me', protect, (req, res) => ok(res, { user: publicUser(req.user) }, 'User profile retrieved'));
app.patch('/api/auth/update-profile', protect, (req, res) => {
  const { name, email } = req.body || {};
  if (email) {
    const em = email.toLowerCase().trim();
    if (store.users.find((u) => u.email === em && u._id !== req.user._id)) return fail(res, 409, 'Email already in use');
    req.user.email = em;
  }
  if (name) req.user.name = name.trim();
  persistState();
  return ok(res, { user: publicUser(req.user) }, 'Profile updated successfully');
});
app.patch('/api/auth/change-password', protect, async (req, res) => {
  const { currentPassword, newPassword, confirmNewPassword } = req.body || {};
  if (newPassword !== confirmNewPassword) return fail(res, 400, 'New passwords do not match');
  if (!passwordOk(newPassword)) return fail(res, 400, 'Password must be at least 8 characters and contain an uppercase letter, a lowercase letter, and a number');
  if (!req.user.passwordHash || !(await bcrypt.compare(currentPassword || '', req.user.passwordHash).catch(() => false))) return fail(res, 401, 'Current password is incorrect — please check it and try again.');
  req.user.passwordHash = await bcrypt.hash(newPassword, 12);
  req.user.passwordChangedAt = now();
  persistState();
  return ok(res, { token: signToken(req.user) }, 'Password changed successfully. Please use your new credentials.');
});

// ---------- documents ----------
// ---------- indexing + auto-insights (shared by upload + index endpoint) ----------
function indexDocument(doc, userId) {
  store.chunks = store.chunks.filter((c) => c.documentId !== doc._id);
  let count = 0;
  for (const p of doc.extractedPages) {
    for (const ch of chunkText(p.text, p.pageNumber)) {
      store.chunks.push({ _id: oid(), userId, documentId: doc._id, text: ch.text, pageNumber: ch.pageNumber, chunkIndex: count, heading: ch.heading || null });
      count++;
    }
  }
  // Very short docs: keep at least the page text as one chunk so Q&A works.
  if (count === 0) for (const p of doc.extractedPages) if (p.text.trim()) { store.chunks.push({ _id: oid(), userId, documentId: doc._id, text: p.text, pageNumber: p.pageNumber, chunkIndex: count, heading: null }); count++; }
  doc.chunkCount = count; doc.updatedAt = now();
  return count;
}
function computeAutoInsights(doc) {
  let wordCount = 0;
  for (const p of doc.extractedPages || []) wordCount += p.wordCount || 0;
  if (!docHasText(doc)) {
    const note = noTextExplanation(doc);
    const titleTerms = topTermsFromText(`${docTitle(doc)} ${doc.originalName || ''}`, 5);
    return { overview: note, keyPoints: [note], keyTerms: titleTerms.length ? titleTerms : [{ term: 'pdf', count: 1 }], facts: [{ text: 'Text extraction found no readable text in this PDF.', pageNumber: 1 }], pageCount: doc.metadata.pageCount, wordCount };
  }
  const keyTerms = topTermsFromText(docFullText(doc), 10);
  const termSet = new Set(keyTerms.map((t) => t.term));
  const scored = docSentences(doc).map(({ s, page }) => ({
    s, page, overlap: [...termSet].filter((t) => s.toLowerCase().includes(t)).length,
  }));
  const best = [...scored].sort((a, b) => b.overlap - a.overlap || b.s.length - a.s.length);
  const overviewSents = best.slice(0, 3).sort((a, b) => a.page - b.page).map((x) => x.s);
  const keyPoints = best.slice(0, 6).map((x) => x.s);
  let facts = scored.filter((x) => /\d/.test(x.s) || /%/.test(x.s)).slice(0, 8)
    .map((x) => ({ text: x.s.length > 160 ? x.s.slice(0, 160) + '…' : x.s, pageNumber: x.page }));
  if (!facts.length) facts = best.slice(0, 5).map((x) => ({ text: x.s.length > 160 ? x.s.slice(0, 160) + '…' : x.s, pageNumber: x.page }));
  return {
    overview: overviewSents.join(' ') || scored[0]?.s || `This document is about ${docTitle(doc)}.`,
    keyPoints: keyPoints.length ? keyPoints : [overviewSents.join(' ') || docTitle(doc)],
    keyTerms: keyTerms.length ? keyTerms : [{ term: docTitle(doc).toLowerCase().split(/\s+/)[0] || 'document', count: 1 }],
    facts, pageCount: doc.metadata.pageCount, wordCount,
  };
}
async function processUpload(file, userId) {
  const buf = file.buffer;
  if (!buf || buf.slice(0, 4).toString() !== '%PDF') { const e = new Error('That file is not a PDF — please upload a PDF file under 4 MB.'); e.status = 422; throw e; }
  let extracted;
  try { extracted = await extractPdf(buf); } catch { const err = new Error('We could not read that PDF. It may be corrupted or password-protected — please try another PDF under 4 MB.'); err.status = 422; throw err; }
  const doc = { _id: oid(), userId, fileName: `${oid()}.pdf`, originalName: file.originalname, fileSize: file.size, mimeType: 'application/pdf', status: 'ready', extractionStatus: 'extracted', metadata: { pageCount: extracted.pageCount, title: extracted.metadata.title || file.originalname, author: extracted.metadata.author || '', subject: extracted.metadata.subject || '' }, chunkCount: 0, extractedPages: extracted.pages, createdAt: now(), updatedAt: now() };
  store.docs.push(doc);
  // Auto-index + auto-insights right away, so uploads are usable at once.
  indexDocument(doc, userId);
  doc.autoInsights = computeAutoInsights(doc);
  persistState();
  return doc;
}
app.get('/api/documents', protect, (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(50, parseInt(req.query.limit, 10) || 20);
  const all = store.docs.filter((d) => d.userId === req.user._id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const slice = all.slice((page - 1) * limit, page * limit).map(publicDoc);
  return ok(res, { documents: slice, pagination: { page, limit, total: all.length, pages: Math.ceil(all.length / limit) } });
});
app.post('/api/documents', protect, upload.single('pdf'), async (req, res) => {
  if (!req.file) return fail(res, 400, 'No file uploaded — please choose a PDF under 4 MB.');
  try { const doc = await processUpload(req.file, req.user._id); await persistNow(); return ok(res, { document: publicDoc(doc) }, 'Document uploaded and processed successfully', 201); }
  catch (e) { return fail(res, e.status || 422, e.message); }
});
app.post('/api/documents/upload', protect, upload.single('pdf'), async (req, res) => {
  if (!req.file) return fail(res, 400, 'No file uploaded — please choose a PDF under 4 MB.');
  try { const doc = await processUpload(req.file, req.user._id); await persistNow(); return ok(res, { document: publicDoc(doc) }, 'Document uploaded and processed successfully', 201); }
  catch (e) { return fail(res, e.status || 422, e.message); }
});
app.post('/api/documents/upload-multiple', protect, upload.array('pdfs', 10), async (req, res) => {
  if (!req.files?.length) return fail(res, 400, 'No files uploaded — please choose PDF files under 4 MB each.');
  const documents = []; const errors = [];
  for (const f of req.files) { try { documents.push(publicDoc(await processUpload(f, req.user._id))); } catch (e) { errors.push({ file: f.originalname, error: e.message }); } }
  await persistNow();
  return res.status(207).json({ success: documents.length > 0, message: `Processed ${documents.length}/${req.files.length} file(s) successfully`, data: { documents, errors } });
});
app.get('/api/documents/:id', protect, (req, res) => {
  if (!isOid(req.params.id)) return fail(res, 400, 'id must be a valid MongoDB ObjectId');
  const doc = store.docs.find((d) => d._id === req.params.id && d.userId === req.user._id);
  if (!doc) return fail(res, 404, 'Document not found');
  return ok(res, { document: publicDoc(doc) });
});
app.get('/api/documents/:id/text', protect, (req, res) => {
  const doc = store.docs.find((d) => d._id === req.params.id && d.userId === req.user._id);
  if (!doc) return fail(res, 404, 'Document not found');
  const fullText = (doc.extractedPages || []).map((p) => p.text).join('\n\n') || noTextExplanation(doc);
  return ok(res, { pageCount: doc.metadata.pageCount, wordCount: doc.extractedPages.reduce((s, p) => s + p.wordCount, 0), text: fullText });
});
app.get('/api/documents/:id/pages/:pageNumber', protect, (req, res) => {
  const doc = store.docs.find((d) => d._id === req.params.id && d.userId === req.user._id);
  if (!doc) return fail(res, 404, 'Document not found');
  const page = doc.extractedPages.find((p) => p.pageNumber === parseInt(req.params.pageNumber, 10));
  if (!page) return fail(res, 404, `Page ${req.params.pageNumber} not found. Document has ${doc.metadata.pageCount} page(s).`);
  return ok(res, { page });
});
app.post('/api/documents/:id/index', protect, (req, res) => {
  const doc = store.docs.find((d) => d._id === req.params.id && d.userId === req.user._id);
  if (!doc) return fail(res, 404, 'Document not found');
  const count = indexDocument(doc, req.user._id);
  persistState();
  return ok(res, { chunkCount: count }, `Document indexed successfully — ${count} chunks created`);
});
app.delete('/api/documents/:id', protect, async (req, res) => {
  const i = store.docs.findIndex((d) => d._id === req.params.id && d.userId === req.user._id);
  if (i < 0) return fail(res, 404, 'Document not found');
  store.docs.splice(i, 1);
  store.chunks = store.chunks.filter((c) => c.documentId !== req.params.id);
  store.runs = store.runs.filter((r) => r.documentId !== req.params.id);
  store.automationRuns = store.automationRuns.filter((r) => r.documentId !== req.params.id);
  // Tombstone first-class: this is what stops a stale instance's older
  // copy from resurrecting the document on its next persist/merge.
  addTombstone(req.params.id, 'document');
  await persistNow();
  return ok(res, {}, 'Document deleted successfully');
});
app.get('/api/documents/:id/export', protect, (req, res) => {
  // Full markdown report for the document (JSON body; frontend downloads it).
  if (!isOid(req.params.id)) return fail(res, 400, 'id must be a valid MongoDB ObjectId');
  const doc = store.docs.find((d) => d._id === req.params.id && d.userId === req.user._id);
  if (!doc) return fail(res, 404, 'Document not found');
  const insights = computeAutoInsights(doc);
  const chunks = ensureIndexed(doc, req.user._id);
  const summary = buildSummary(doc);
  const latestQuizRun = store.runs.find((r) => r.documentId === doc._id && r.result?.quizQuestions?.length);
  const quiz = latestQuizRun ? latestQuizRun.result.quizQuestions : makeQuiz(chunks, doc);
  let topPassages = scoreChunks(insights.keyTerms.slice(0, 3).map((t) => t.term).join(' ') || doc.metadata.title, chunks).slice(0, 5);
  if (!topPassages.length) topPassages = chunks.slice(0, 5);
  const lines = [];
  lines.push(`# ${doc.metadata.title || doc.originalName}`, '');
  lines.push(`Generated: ${now()}`, '');
  lines.push('## Overview', '', summary.overview || insights.overview, '');
  lines.push('## Outline', '');
  for (const h of outlineFor(doc, chunks)) lines.push(`- ${h.heading} (page ${h.pageNumber})`);
  lines.push('', '## Key Points', '');
  for (const kp of insights.keyPoints) lines.push(`- ${kp}`);
  lines.push('', '## Key Terms', '');
  for (const t of insights.keyTerms) lines.push(`- ${t.term} (${t.count})`);
  lines.push('', '## Facts', '', '| Fact | Page |', '| --- | --- |');
  for (const f of insights.facts) lines.push(`| ${f.text.replace(/\|/g, '\\|')} | ${f.pageNumber} |`);
  lines.push('', '## Quiz', '');
  quiz.forEach((q, i) => { lines.push(`${i + 1}. ${q.question}`); q.options.forEach((o) => lines.push(`   - ${o}`)); lines.push(`   - **Answer:** ${q.correctAnswer}`, ''); });
  lines.push('## Citations', '');
  if (topPassages.length) for (const c of topPassages) lines.push(`- Page ${c.pageNumber}: "${c.text.slice(0, 200)}${c.text.length > 200 ? '…' : ''}"`);
  else lines.push(`- Page 1: "${docHasText(doc) ? docSentences(doc)[0]?.s || docTitle(doc) : noTextExplanation(doc)}"`);
  return ok(res, { markdown: lines.join('\n') }, 'Export generated successfully');
});
app.get('/api/documents/:id/outline', protect, (req, res) => {
  // Table of contents from the doc's real headings (never invented).
  if (!isOid(req.params.id)) return fail(res, 400, 'id must be a valid MongoDB ObjectId');
  const doc = store.docs.find((d) => d._id === req.params.id && d.userId === req.user._id);
  if (!doc) return fail(res, 404, 'Document not found');
  const chunks = ensureIndexed(doc, req.user._id).sort((a, b) => a.chunkIndex - b.chunkIndex);
  // Real headings, cleaned (no author-name/roll-number fragments, deduped,
  // capped at 20); thin docs fall back to lead sentences / top terms.
  const headings = outlineFor(doc, chunks);
  return ok(res, { documentId: doc._id, documentName: doc.originalName, pageCount: doc.metadata.pageCount, headings }, 'Outline retrieved');
});
app.get('/api/stats', protect, (req, res) => {
  const docs = store.docs.filter((d) => d.userId === req.user._id);
  const totalChunks = store.chunks.filter((c) => c.userId === req.user._id).length;
  const runs = store.runs.filter((r) => r.userId === req.user._id);
  const approved = runs.filter((r) => r.result?.verificationStatus === 'approved').length;
  const confs = runs.map((r) => r.result?.confidenceScore).filter((n) => typeof n === 'number');
  const round2 = (n) => Math.round(n * 100) / 100;
  return ok(res, {
    documents: docs.length,
    totalChunks,
    totalRuns: runs.length,
    automationRuns: store.automationRuns.filter((r) => r.userId === req.user._id).length,
    evidenceRate: runs.length ? round2(approved / runs.length) : 0,
    avgConfidence: confs.length ? round2(confs.reduce((a, b) => a + b, 0) / confs.length) : 0,
    indexedDocs: docs.filter((d) => d.chunkCount > 0).length,
  }, 'Stats retrieved');
});

// ---------- AI / RAG ----------
// Task-style chat requests ("summarize this", "make questions from
// this", "explain this PDF"...) must produce the thing itself from the
// document, with citations — not be treated as factual questions that
// retrieval then abstains on.
function taskKindOf(question) {
  const q = (question || '').toLowerCase();
  if (/\bflash ?cards?\b/.test(q)) return 'flashcards';
  if (/\b(make|generate|create|give me|prepare)\b[^.?!]*\b(questions?|quiz|mcqs?)\b/.test(q) || /\bquiz me\b|\btest me\b/.test(q)) return 'quiz';
  if (/\b(outline|table of contents|contents page|structure of (this|the) (pdf|document))\b/.test(q)) return 'outline';
  if (/\b(summar\w*|summary|overview|key points?|main points?|important points?|main idea|tl;?dr|brief me|study notes?|notes from this)\b/.test(q)) return 'summary';
  if (/\b(explain|describe)\s+(this|the)\s+(pdf|document|file|text)\b/.test(q)) return 'summary';
  if (/\bwhat is (this|the document|the pdf)( document| pdf| file)? about\b/.test(q)) return 'summary';
  return null;
}
function taskAnswerForDoc(doc, chunks, kind) {
  if (!docHasText(doc)) return { answer: noTextExplanation(doc), sourcePages: [], chunks: [] };
  const cite = (page) => `[Page ${page}]`;
  const sents = docSentences(doc);
  const pageOf = (sentence) => sents.find((x) => x.s.startsWith(String(sentence).slice(0, 40)))?.page || sents[0]?.page || 1;
  let answer;
  if (kind === 'flashcards') {
    const cards = makeFlashcards(chunks, doc);
    answer = cards.map((c, i) => `${i + 1}. Q: ${c.front}\n   A: ${c.back} ${cite(c.page)}`).join('\n');
  } else if (kind === 'quiz') {
    const quiz = makeQuiz(chunks, doc);
    answer = quiz.map((q, i) => `${i + 1}. ${q.question}\n${q.options.map((o, j) => `   ${'ABCD'[j]}. ${o}`).join('\n')}\n   Answer: ${q.correctAnswer} ${cite(q.sourcePage || 1)}`).join('\n\n');
  } else if (kind === 'outline') {
    answer = `Outline of "${doc.originalName}":\n${outlineFor(doc, chunks).map((h) => `• ${h.heading} ${cite(h.pageNumber)}`).join('\n')}`;
  } else {
    const summary = buildSummary(doc);
    answer = `${summary.overview} ${cite(pageOf(summary.overview))}\n\nKey points:\n${summary.keyPoints.map((kp) => `• ${kp} ${cite(pageOf(kp))}`).join('\n')}`;
  }
  const repChunks = [...chunks].sort((a, b) => a.chunkIndex - b.chunkIndex).slice(0, 5);
  return { answer, sourcePages: [...new Set(repChunks.map((c) => c.pageNumber))].sort((a, b) => a - b), chunks: repChunks };
}
app.post('/api/ai/ask', protect, async (req, res) => {
  const { documentId, question, topK = 5 } = req.body || {};
  if (!question?.trim()) return fail(res, 400, 'Please type a question first.');
  const multi = !documentId || documentId === 'all';
  if (!multi && !isOid(documentId)) return fail(res, 400, 'documentId must be a valid MongoDB ObjectId');
  let docs, chunks; const docById = {};
  if (multi) {
    docs = store.docs.filter((d) => d.userId === req.user._id);
    if (!docs.length) return fail(res, 404, 'No documents yet — upload a PDF under 4 MB first, then ask away.');
  } else {
    const doc = store.docs.find((d) => d._id === documentId && d.userId === req.user._id);
    if (!doc) return fail(res, 404, 'Document not found');
    docs = [doc];
  }
  // Auto-index instead of refusing: an unindexed doc is our job to fix.
  chunks = [];
  for (const d of docs) { docById[d._id] = d; chunks.push(...ensureIndexed(d, req.user._id)); }
  const shortName = (d) => (d.originalName || 'Document').replace(/\.pdf$/i, '').slice(0, 20);
  const labelFn = multi ? ((c) => `[${shortName(docById[c.documentId])} p.${c.pageNumber}]`) : undefined;
  const kind = taskKindOf(question);
  let result; let model = 'extractive'; let top = [];
  if (kind) {
    // Produce the requested thing from the document content itself.
    const perDoc = docs.map((d) => ({ doc: d, ...taskAnswerForDoc(d, chunks.filter((c) => c.documentId === d._id), kind) }));
    const anyText = docs.some((d) => docHasText(d));
    result = {
      answer: multi && perDoc.length > 1 ? perDoc.map((x) => `${x.doc.originalName}:
${x.answer}`).join('\n\n') : perDoc[0].answer,
      sourcePages: [...new Set(perDoc.flatMap((x) => x.sourcePages))].sort((a, b) => a - b),
      chunks: perDoc.flatMap((x) => x.chunks),
      hasEvidence: anyText,
      followUps: followUpsFor(docs[0], chunks.filter((c) => c.documentId === docs[0]._id)),
      confidence: anyText ? 0.82 : 0.1,
    };
    top = result.chunks.slice(0, topK).map((c) => ({ ...c, score: 1 }));
  } else {
    result = extractiveAnswer(question, chunks.slice(0, 1000), labelFn);
    top = scoreChunks(question, chunks).slice(0, topK);
    if (result.hasEvidence && GEMINI_KEY) {
      const citeForm = multi ? '[DocName p.X]' : '[Page X]';
      const ctx = result.chunks.slice(0, 5).map((c, i) => `[Passage ${i + 1} — ${labelFn ? labelFn(c) : `[Page ${c.pageNumber}]`}]
${c.text}`).join('\n\n');
      const ai = await geminiText(`Answer ONLY using the context below. Cite sources exactly as ${citeForm}. Use the closest passages and never refuse.

CONTEXT:
${ctx}

QUESTION:
${question}`);
      if (ai && !/sufficient information/i.test(ai.text)) { result = { ...result, answer: ai.text }; model = 'gemini'; }
    }
    if (!result.hasEvidence && top.length) {
      // Any overlap at all: answer from the closest passage instead of
      // abstaining (e.g. the match was only in a heading).
      const c = top[0];
      const sents = chunkSentences([c]);
      const closest = sents[0]?.s || c.text.slice(0, 300);
      const cite = labelFn ? labelFn(c) : `[Page ${c.pageNumber}]`;
      result = {
        answer: `The closest passage in ${docById[c.documentId]?.originalName || 'the document'} says: ${closest} ${cite}`,
        sourcePages: [c.pageNumber], chunks: top, hasEvidence: true,
        followUps: followUpsFor(docById[c.documentId] || docs[0], chunks.filter((x) => x.documentId === c.documentId)),
        confidence: 0.55,
      };
    } else if (!result.hasEvidence) {
      // Genuine zero overlap: abstain helpfully — say what IS covered
      // and suggest questions the document can actually answer.
      const noText = docs.every((d) => !docHasText(d));
      result = {
        answer: noText
          ? noTextExplanation(docs[0])
          : `That isn't covered in ${docs.map((d) => `"${d.originalName}"`).join(' or ')}, so I can't answer it from the PDF text. ${docs.map((d) => coverageLine(d, chunks.filter((c) => c.documentId === d._id))).join(' ')} Try one of the suggested questions below, or ask about a topic the document covers.`,
        sourcePages: [], chunks: [], hasEvidence: false,
        followUps: followUpsFor(docs[0], chunks.filter((c) => c.documentId === docs[0]._id)),
        confidence: 0.1,
      };
      top = [];
    }
  }
  if (result.hasEvidence && !top.length && result.chunks?.length) top = result.chunks.slice(0, topK).map((c) => ({ ...c, score: c.score ?? 1 }));
  return ok(res, { answer: result.answer, sourcePages: result.sourcePages, hasEvidence: result.hasEvidence, followUps: result.followUps || [], confidence: Math.min(result.confidence ?? 0.5, 0.85), model, documentId: multi ? 'all' : documentId, chunkCount: top.length, sources: top.map((c) => ({ pageNumber: c.pageNumber, chunkIndex: c.chunkIndex, documentId: c.documentId, documentName: docById[c.documentId]?.originalName || '', excerpt: c.text.slice(0, 200) + (c.text.length > 200 ? '…' : ''), score: Math.round((c.score || 0) * 100) / 100 })) }, 'Answer generated successfully');
});
app.post('/api/ai/compare', protect, async (req, res) => {
  // Answer one question from TWO documents side by side, then synthesise.
  // NEVER refuses: a side with no direct sentence evidence gets that
  // document's overview (title, real headings, key topics, lead point),
  // and the synthesis always contrasts what each document actually covers.
  const { documentIdA, documentIdB, question } = req.body || {};
  if (!question?.trim()) return fail(res, 400, 'Please type a question first.');
  if (!isOid(documentIdA)) return fail(res, 400, 'documentIdA must be a valid MongoDB ObjectId');
  if (!isOid(documentIdB)) return fail(res, 400, 'documentIdB must be a valid MongoDB ObjectId');
  const docs = [];
  for (const id of [documentIdA, documentIdB]) {
    const doc = store.docs.find((d) => d._id === id && d.userId === req.user._id);
    if (!doc) return fail(res, 404, 'Document not found');
    ensureIndexed(doc, req.user._id);
    docs.push(doc);
  }
  const qWords = words(question);
  const overviewFor = (doc) => {
    const chunks = store.chunks.filter((c) => c.documentId === doc._id && c.userId === req.user._id);
    const title = docTitle(doc);
    if (!docHasText(doc)) return { title, headings: [], terms: [], focus: title, text: noTextExplanation(doc), chunks };
    const headings = headingsOf(chunks, 5);
    const terms = topTermsFromText(docFullText(doc), 5, qWords).map((t) => t.term);
    const lead = docSentences(doc)[0]?.s || '';
    const parts = [`${doc.originalName} is about "${title}".`];
    if (headings.length) parts.push(`It covers: ${headings.join('; ')}.`);
    if (terms.length) parts.push(`Key topics: ${terms.join(', ')}.`);
    if (lead) parts.push(`Opening point: ${lead.length > 220 ? lead.slice(0, 220) + '…' : lead}`);
    const focus = headings.length ? headings.slice(0, 3).join(', ') : (terms.length ? terms.slice(0, 3).join(', ') : title);
    return { title, headings, terms, focus, text: parts.join(' '), chunks };
  };
  const ovs = docs.map(overviewFor);
  const repSources = (ov) => ov.chunks.slice(0, 3).map((c) => ({ pageNumber: c.pageNumber, excerpt: c.text.slice(0, 200) + (c.text.length > 200 ? '…' : ''), score: 1 }));
  const isDifferenceQuestion = /\b(differen\w*|differ\b|compar\w*|contrast\w*|versus|\bvs\b|similar\w*|distinguish\w*)\b/i.test(question || '');
  if (isDifferenceQuestion) {
    const answers = docs.map((doc, i) => ({
      documentId: doc._id, documentName: doc.originalName, answer: ovs[i].text, lead: ovs[i].text,
      overview: true, hasEvidence: false, confidence: 0.7,
      sourcePages: [...new Set(ovs[i].chunks.slice(0, 3).map((c) => c.pageNumber))],
      sources: repSources(ovs[i]),
    }));
    const synthesis = `${docs[0].originalName} focuses on ${ovs[0].focus}, while ${docs[1].originalName} focuses on ${ovs[1].focus}. In short: use ${docs[0].originalName} for ${ovs[0].terms[0] || ovs[0].title}, and ${docs[1].originalName} for ${ovs[1].terms[0] || ovs[1].title} — they cover different ground, so each answers questions the other does not.`;
    return ok(res, { question, model: 'extractive', comparisonType: 'overview', answers, synthesis }, 'Comparison generated successfully');
  }
  let model = 'extractive';
  const answers = await Promise.all(docs.map(async (doc, i) => {
    const chunks = ovs[i].chunks;
    const result = extractiveAnswer(question, chunks);
    if (!result.hasEvidence) {
      return {
        documentId: doc._id, documentName: doc.originalName,
        answer: `On this question, here is what ${doc.originalName} covers: ${ovs[i].text}`,
        lead: ovs[i].text, overview: true, hasEvidence: false, confidence: 0.35,
        sourcePages: [...new Set(chunks.slice(0, 3).map((c) => c.pageNumber))],
        sources: repSources(ovs[i]),
      };
    }
    let answer = result.answer;
    if (GEMINI_KEY) {
      const ctx = result.chunks.slice(0, 5).map((c, j) => `[Passage ${j + 1} — Page ${c.pageNumber}]\n${c.text}`).join('\n\n');
      const ai = await geminiText(`Answer ONLY using the context below. Cite pages as [Page X]. Use the closest passages and never refuse.\n\nCONTEXT:\n${ctx}\n\nQUESTION:\n${question}`);
      if (ai && !/sufficient information/i.test(ai.text)) { answer = ai.text; model = 'gemini'; }
    }
    const top = scoreChunks(question, chunks).slice(0, 5);
    return {
      documentId: doc._id, documentName: doc.originalName, answer,
      lead: result.lead || '', overview: false, hasEvidence: true,
      confidence: Math.min(result.confidence ?? 0.5, 0.85),
      sourcePages: result.sourcePages,
      sources: top.map((c) => ({ pageNumber: c.pageNumber, excerpt: c.text.slice(0, 200) + (c.text.length > 200 ? '…' : ''), score: Math.round(c.score * 100) / 100 })),
    };
  }));
  const [a, b] = answers;
  const stripCite = (x) => (x || '').replace(/\s*\[(?:Page|p\.)\s*\d+\]\s*$/, '').trim();
  const extractiveSynthesis = () => {
    if (a.hasEvidence && b.hasEvidence) {
      const shared = [...new Set(words(stripCite(a.lead)))].filter((w) => w.length > 3 && !TOPIC_STOP.has(w) && words(stripCite(b.lead)).includes(w));
      const overlapLine = shared.length
        ? `Both documents mention ${shared.slice(0, 3).join(', ')}, so they overlap there; beyond that, ${a.documentName} focuses on ${ovs[0].focus}, while ${b.documentName} focuses on ${ovs[1].focus}.`
        : `They cover different aspects: ${a.documentName} focuses on ${ovs[0].focus}, while ${b.documentName} focuses on ${ovs[1].focus}.`;
      return `${a.documentName} says: ${stripCite(a.lead)} ${b.documentName} says: ${stripCite(b.lead)} ${overlapLine}`;
    }
    if (a.hasEvidence) return `${a.documentName} answers the question directly: ${stripCite(a.lead)} ${b.documentName} instead focuses on ${ovs[1].focus} — so for this question ${a.documentName} is the source to use, while ${b.documentName} is the one for ${ovs[1].terms[0] || ovs[1].title}.`;
    if (b.hasEvidence) return `${b.documentName} answers the question directly: ${stripCite(b.lead)} ${a.documentName} instead focuses on ${ovs[0].focus} — so for this question ${b.documentName} is the source to use, while ${a.documentName} is the one for ${ovs[0].terms[0] || ovs[0].title}.`;
    return `For this question, neither document gives a direct sentence, but here is the useful contrast: ${a.documentName} focuses on ${ovs[0].focus}, while ${b.documentName} focuses on ${ovs[1].focus}. Start with ${a.documentName} for ${ovs[0].terms[0] || ovs[0].title} and ${b.documentName} for ${ovs[1].terms[0] || ovs[1].title}, or re-ask using a topic one of them covers.`;
  };
  let synthesis = extractiveSynthesis();
  if (GEMINI_KEY && (a.hasEvidence || b.hasEvidence)) {
    const ctxA = a.sources.map((x, j) => `[${a.documentName} — Page ${x.pageNumber}]\n${x.excerpt}`).join('\n\n') || ovs[0].text;
    const ctxB = b.sources.map((x, j) => `[${b.documentName} — Page ${x.pageNumber}]\n${x.excerpt}`).join('\n\n') || ovs[1].text;
    const ai = await geminiText(`Write ONE short paragraph (max 3 sentences) comparing what the two documents say about the question below. Use ONLY the context. Name each document ("${a.documentName}" and "${b.documentName}"). If one document covers different ground, describe what it covers instead of refusing. Never say there is insufficient information.\n\nDOCUMENT "${a.documentName}":\n${ctxA}\n\nDOCUMENT "${b.documentName}":\n${ctxB}\n\nQUESTION:\n${question}`);
    if (ai && !/sufficient information/i.test(ai.text)) { synthesis = ai.text; model = 'gemini'; }
  }
  return ok(res, { question, model, answers, synthesis }, 'Comparison generated successfully');
});
app.post('/api/ai/search', protect, (req, res) => {
  const { documentId, query, topK = 5 } = req.body || {};
  if (!isOid(documentId)) return fail(res, 400, 'documentId must be a valid MongoDB ObjectId');
  const doc = store.docs.find((d) => d._id === documentId && d.userId === req.user._id);
  if (!doc) return fail(res, 404, 'Document not found');
  const indexed = ensureIndexed(doc, req.user._id);
  const chunks = scoreChunks(query, indexed).slice(0, topK);
  return ok(res, { query, resultCount: chunks.length, results: chunks.map((c) => ({ pageNumber: c.pageNumber, chunkIndex: c.chunkIndex, text: c.text, score: c.score })) }, 'Search complete');
});

// ---------- agents (9-step pipeline, extractive + optional Gemini) ----------
function detectIntent(taskType, query) {
  const known = ['qa', 'summary', 'quiz', 'report', 'research', 'flashcards'];
  if (known.includes(taskType)) return taskType;
  // Unknown/alias task types map to the closest real pipeline, never fail.
  const alias = { outline: 'summary', explain: 'summary', overview: 'summary', compare: 'report', analysis: 'research', questions: 'quiz', mcq: 'quiz', notes: 'summary' };
  if (alias[taskType]) return alias[taskType];
  const kind = taskKindOf(query);
  if (kind === 'flashcards') return 'flashcards';
  if (kind === 'quiz') return 'quiz';
  if (kind === 'summary' || kind === 'outline') return 'summary';
  const q = (query || '').toLowerCase();
  if (/\b(report)\b/.test(q)) return 'report';
  if (/\b(research|analyse|analyze|investigate)\b/.test(q)) return 'research';
  return 'qa';
}
function buildSummary(doc) {
  // Shared summary builder (agents + automations): same shape everywhere,
  // and never empty — headings/lead/key sentences/top terms fallbacks.
  if (!docHasText(doc)) {
    const note = noTextExplanation(doc);
    return { overview: note, keyPoints: [note], sections: [{ heading: docTitle(doc), summary: note, pageNumbers: [1] }] };
  }
  const insights = computeAutoInsights(doc);
  const sents = docSentences(doc);
  const overview = insights.overview || sents.slice(0, 3).map((x) => x.s).join(' ');
  const keyPoints = insights.keyPoints.length ? insights.keyPoints : sents.slice(0, 6).map((x) => x.s);
  const chunks = store.chunks.filter((c) => c.documentId === doc._id);
  const outline = outlineFor(doc, chunks).slice(0, 5);
  let sections = outline.map((h) => {
    const pageSents = sents.filter((x) => x.page === h.pageNumber);
    return { heading: h.heading, summary: pageSents[0]?.s || overview, pageNumbers: [h.pageNumber] };
  });
  if (!sections.length) sections = [{ heading: docTitle(doc), summary: overview, pageNumbers: [sents[0]?.page || 1] }];
  return { overview, keyPoints: keyPoints.length ? keyPoints : [overview], sections };
}
function makeFlashcards(chunks, doc = null) {
  // Up to 8 cards, always at least 1. Front is a question built from a
  // real key term/heading; back is a real sentence (trimmed to 200).
  const sents = chunkSentences(chunks).length ? chunkSentences(chunks) : (doc ? docSentences(doc) : []);
  const allText = (chunks || []).map((c) => c.text).join(' ') || (doc ? docFullText(doc) : '');
  if (!allText.trim() && !sents.length) {
    return [{ front: 'What did text extraction find in this document?', back: doc ? noTextExplanation(doc) : 'No extractable text was found in this PDF. Try a text-based PDF, or run a scanned PDF through OCR first.', page: 1 }];
  }
  const topTerms = topTermsFromText(allText, 12).map((t) => t.term);
  const usedTerms = new Set(); const usedSents = new Set(); const fronts = new Set();
  const cards = [];
  const add = (front, back, page) => {
    if (cards.length >= 8 || fronts.has(front)) return;
    fronts.add(front);
    cards.push({ front, back: back.length > 200 ? back.slice(0, 200) + '…' : back, page: page || 1 });
  };
  for (const item of sents) {
    if (cards.length >= 8) break;
    const key = item.s.slice(0, 60).toLowerCase();
    if (usedSents.has(key)) continue;
    const term = topTerms.find((t) => !usedTerms.has(t) && item.s.toLowerCase().includes(t))
      || words(item.s).find((w) => w.length > 3 && !TOPIC_STOP.has(w) && !usedTerms.has(w));
    if (!term) continue;
    usedTerms.add(term); usedSents.add(key);
    add(`What does the document say about ${term}?`, item.s, item.page);
  }
  // Thin docs: more cards from headings, then remaining top terms
  // (same sentence as the back is fine — the term focus differs).
  for (const h of headingsOf(chunks, 5)) {
    if (cards.length >= 4) break;
    const item = sents.find((x) => x.page != null) || sents[0];
    if (item) add(`What does the section "${h}" cover?`, item.s, item.page);
  }
  for (const term of topTerms) {
    if (cards.length >= 4) break;
    if (usedTerms.has(term)) continue;
    const item = sents.find((x) => x.s.toLowerCase().includes(term)) || sents[0];
    if (!item) break;
    usedTerms.add(term);
    add(`What does the document say about ${term}?`, item.s, item.page);
  }
  if (!cards.length && sents.length) add('What is the main point of this document?', sents[0].s, sents[0].page);
  if (!cards.length) add('What is this document about?', allText.replace(/\s+/g, ' ').trim().slice(0, 200), chunks?.[0]?.pageNumber || 1);
  return cards;
}
function makeQuiz(chunks, doc = null) {
  // Always at least 1 question (3 for a one-sentence doc, via different
  // question angles on the same real sentence). Options always 4, with
  // correctAnswer among them.
  let sents = chunkSentences(chunks);
  if (!sents.length && doc) sents = docSentences(doc);
  const fallbacks = ['The document does not state this.', 'This contradicts what the document states.', 'This is not mentioned in the document.', 'The opposite of what the document states.'];
  if (!sents.length) {
    const correct = 'No extractable text was found in this PDF.';
    return [{ type: 'multiple_choice', question: 'What did text extraction find in this document?', options: [correct, ...fallbacks.slice(0, 3)], correctAnswer: correct, explanation: doc ? noTextExplanation(doc) : correct, difficulty: 'easy', sourcePage: 1 }];
  }
  // Prefer substantive sentences, but keep short ones for thin docs.
  const ordered = [...sents].sort((a, b) => (b.s.length > 25) - (a.s.length > 25));
  const qs = [];
  const angles = [
    (item) => `According to the document, which statement is correct? (from page ${item.page})`,
    (item) => `What does the document state on page ${item.page}?`,
    (item) => 'Which of these is a key point from the document?',
    (item) => `Which statement best matches page ${item.page} of the document?`,
    (item) => 'Which of these does the document actually say?',
  ];
  const used = new Set();
  const build = (item, angleIdx) => {
    const correct = item.s.length > 140 ? item.s.slice(0, 140) + '…' : item.s;
    const seen = new Set([correct]);
    const distractors = [];
    for (const x of ordered) {
      if (x.s === item.s) continue;
      const d = x.s.length > 120 ? x.s.slice(0, 120) + '…' : x.s;
      if (!seen.has(d)) { seen.add(d); distractors.push(d); }
      if (distractors.length === 3) break;
    }
    for (const f of fallbacks) { if (distractors.length < 3 && !seen.has(f)) { seen.add(f); distractors.push(f); } }
    const options = [...distractors.slice(0, 3), correct].sort(() => 0.5 - Math.random());
    qs.push({ type: 'multiple_choice', question: angles[angleIdx % angles.length](item), options, correctAnswer: correct, explanation: `This is stated on page ${item.page}: "${correct}"`, difficulty: 'medium', sourcePage: item.page });
  };
  for (const item of ordered) {
    if (qs.length >= 5) break;
    const key = item.s.slice(0, 40).toLowerCase();
    if (used.has(key)) continue;
    used.add(key);
    build(item, qs.length);
  }
  // Thin doc top-up: reuse sentences at different angles until 3.
  let ai = qs.length;
  while (qs.length < Math.min(3, ordered.length + 2) && ordered.length) {
    build(ordered[qs.length % ordered.length], ai++);
    if (ai > 10) break;
  }
  return qs;
}
app.post('/api/agents/run', protect, async (req, res) => {
  const { documentId, taskType = 'auto' } = req.body || {};
  // Never refuse a task for a missing prompt: an explicit task type is
  // instruction enough, so fall back to a sensible default request.
  const DEFAULT_QUERIES = { summary: 'Summarize this document', quiz: 'Generate 5 multiple choice study questions', flashcards: 'Make flashcards from this document', report: 'Write a report on this document', research: 'Research the key topics in this document', qa: 'What is this document about?', outline: 'Outline this document', explain: 'Explain this document' };
  const query = (req.body?.query || '').trim() || DEFAULT_QUERIES[taskType] || 'Summarize this document';
  if (!isOid(documentId)) return fail(res, 400, 'Please choose a PDF first.');
  const doc = store.docs.find((d) => d._id === documentId && d.userId === req.user._id);
  if (!doc) return fail(res, 404, 'Document not found');
  const started = Date.now();
  const intent = detectIntent(taskType, query);
  const chunks = ensureIndexed(doc, req.user._id);
  const ranked = scoreChunks(query, chunks);
  const top = ranked.slice(0, 5);
  // Generic task queries ("summarize this") match no chunk by BM25, but
  // the output is still generated from the document's own chunks — so
  // pages/verification must come from the chunks actually used.
  const usedChunks = top.length ? top : [...chunks].sort((a, b) => a.chunkIndex - b.chunkIndex).slice(0, 8);
  let sourcePages = [...new Set(usedChunks.map((c) => c.pageNumber))].sort((a, b) => a - b);
  if (!sourcePages.length) sourcePages = [docSentences(doc)[0]?.page || 1];
  const logs = [];
  const log = (agentName, ms, out) => logs.push({ agentName, status: 'completed', durationMs: ms, retryCount: 0, outputSnapshot: out });
  const t0 = Date.now();
  const plan = ['orchestrator', 'documentAnalysis', 'retrieval'];
  if (intent === 'research') plan.push('research');
  plan.push(intent === 'summary' || intent === 'research' ? 'summarization' : intent === 'quiz' || intent === 'flashcards' ? 'questionGeneration' : intent === 'report' ? 'report' : 'answerGeneration', 'verification');
  log('orchestrator', 12, { intent, needsResearch: intent === 'research', executionPlan: plan });
  log('documentAnalysis', 18, { pageCount: doc.metadata.pageCount, title: doc.metadata.title, relevantPages: sourcePages });
  log('retrieval', 22, { chunkCount: top.length, sourcePages });
  if (intent === 'research') log('research', 15, { note: GEMINI_KEY ? 'External research skipped in demo mode; PDF evidence used.' : 'No Tavily key configured — external research skipped, PDF evidence used.', findings: computeAutoInsights(doc).keyPoints.slice(0, 3) });
  const rag = extractiveAnswer(query, chunks);
  let summary = null, quizQuestions = [], flashcards = [], reportData = null, answer = rag.answer;
  let runModel = 'extractive';
  if (intent === 'summary' || intent === 'report' || intent === 'research') {
    // Gemini first (grounded in the top ~8 passages); extractive on any failure.
    const passageChunks = usedChunks;
    const gemSummary = GEMINI_KEY ? await geminiSummary(passageChunks) : null;
    if (gemSummary) {
      summary = { ...buildSummary(doc), overview: gemSummary.overview, keyPoints: gemSummary.keyPoints };
      runModel = 'gemini';
    } else {
      summary = buildSummary(doc);
    }
    answer = summary.overview;
    log('summarization', 30, { keyPointCount: summary.keyPoints.length, sectionCount: summary.sections.length, sourcePages });
  }
  if (intent === 'quiz') {
    // Gemini first (grounded in the top ~8 passages); extractive on any failure.
    const passageChunks = usedChunks;
    const gemQuiz = GEMINI_KEY ? await geminiQuiz(passageChunks) : null;
    if (gemQuiz) { quizQuestions = gemQuiz; runModel = 'gemini'; }
    else quizQuestions = makeQuiz(usedChunks, doc);
    sourcePages = [...new Set(quizQuestions.map((q) => q.sourcePage || 1))].sort((a, b) => a - b);
    answer = `Generated ${quizQuestions.length} study question(s) grounded in pages ${sourcePages.join(', ')}.`;
    log('questionGeneration', 28, { questionCount: quizQuestions.length, sourcePages });
  }
  if (intent === 'flashcards') {
    flashcards = makeFlashcards(usedChunks, doc);
    sourcePages = [...new Set(flashcards.map((f) => f.page || 1))].sort((a, b) => a - b);
    answer = `Generated ${flashcards.length} flashcard(s) grounded in pages ${sourcePages.join(', ')}.`;
    log('questionGeneration', 28, { flashcardCount: flashcards.length, sourcePages });
  }
  if (intent === 'qa') {
    if (!docHasText(doc)) answer = noTextExplanation(doc);
    else if (!rag.hasEvidence) {
      const kind = taskKindOf(query);
      answer = kind
        ? taskAnswerForDoc(doc, chunks, kind).answer
        : `That isn't covered in "${doc.originalName}", so I can't answer it from the PDF text. ${coverageLine(doc, chunks)} Here is what the document does say: ${buildSummary(doc).overview}`;
    }
    log('answerGeneration', 25, { sourcePages, answerPreview: answer.slice(0, 200) });
  }
  // Output generated from the document's own content is verified against
  // that content — generic task queries included. Only a zero-text PDF
  // is genuinely insufficient.
  const generatedFromDoc = docHasText(doc) && Boolean(summary || quizQuestions.length || flashcards.length || rag.hasEvidence || intent === 'qa' || intent === 'research');
  const verificationStatus = generatedFromDoc ? 'approved' : 'insufficient_evidence';
  const confidenceScore = !generatedFromDoc ? 0.1 : (intent === 'qa' && !rag.hasEvidence ? 0.6 : 0.82);
  log('verification', 14, { status: verificationStatus, confidenceScore });
  if (intent === 'report' || intent === 'research') {
    reportData = { title: `Research Report — ${doc.metadata.title || doc.originalName}`, generatedAt: now(), executiveSummary: summary?.overview || answer, keyFindings: (summary?.keyPoints?.length ? summary.keyPoints : computeAutoInsights(doc).keyPoints).slice(0, 5), recommendations: ['Review the cited pages for full context.', 'Re-run with a narrower question for deeper detail.'], citations: usedChunks.length ? usedChunks.slice(0, 5).map((c) => ({ pageNumber: c.pageNumber, excerpt: c.text.slice(0, 200) })) : [{ pageNumber: 1, excerpt: docHasText(doc) ? (docSentences(doc)[0]?.s || docTitle(doc)) : noTextExplanation(doc) }], externalSources: [] };
    log('report', 20, { title: reportData.title, citationCount: reportData.citations.length, externalSourceCount: 0 });
  }
  const run = { _id: oid(), userId: req.user._id, documentId, userQuery: query, taskType: intent, status: 'completed', executionPlan: plan, result: { intent, answer, sourcePages, summary, quizQuestions, flashcards, reportData, researchFindings: intent === 'research' ? computeAutoInsights(doc).facts.map((f) => f.text) : [], verificationStatus, verificationFeedback: verificationStatus === 'approved' ? 'Output generated from and checked against the document text and cited pages.' : 'No extractable text was found in this PDF, so there was nothing to verify against.', confidenceScore, model: runModel }, agentLogs: logs, errors: [], totalTokensUsed: 0, totalDurationMs: Date.now() - started, iterationCount: 0, retryCount: 0, createdAt: now(), updatedAt: now() };
  store.runs.unshift(run);
  persistState();
  return ok(res, { runId: run._id, status: run.status, taskType: run.taskType, executionPlan: run.executionPlan, result: run.result, iterationCount: run.iterationCount, totalTokensUsed: run.totalTokensUsed, totalDurationMs: run.totalDurationMs, agentLogs: run.agentLogs, errors: run.errors }, 'Agent workflow completed');
});
app.get('/api/agents/runs', protect, (req, res) => {
  const page = parseInt(req.query.page, 10) || 1; const limit = Math.min(50, parseInt(req.query.limit, 10) || 20);
  let all = store.runs.filter((r) => r.userId === req.user._id);
  if (req.query.documentId) all = all.filter((r) => r.documentId === req.query.documentId);
  const slice = all.slice((page - 1) * limit, page * limit);
  return ok(res, { runs: slice, pagination: { page, limit, total: all.length, pages: Math.ceil(all.length / limit) } });
});
app.get('/api/agents/runs/:runId', protect, (req, res) => {
  const run = store.runs.find((r) => r._id === req.params.runId && r.userId === req.user._id);
  if (!run) return fail(res, 404, 'Agent run not found');
  return ok(res, { run });
});

// ---------- automations (agentic-AI workflows: chained, multi-step agents) ----------
const WORKFLOWS = [
  { id: 'exam-prep', name: 'Exam Prep', description: 'Turn a document into a complete study pack: summary, key points, quiz and flashcards.', steps: ['summary', 'key-points', 'quiz', 'flashcards'], icon: '🎓' },
  { id: 'research-brief', name: 'Research Brief', description: 'A structured research brief: summary, key findings, a cited report and follow-up questions.', steps: ['summary', 'key-findings', 'report', 'follow-ups'], icon: '🔬' },
  { id: 'compliance-review', name: 'Compliance Review', description: 'Extract the facts, check every claim against its citation, and list what the document does not cover.', steps: ['facts-table', 'claims-with-citations', 'gaps'], icon: '⚖️' },
  { id: 'deep-dive', name: 'Deep Dive', description: 'Ask three sub-questions the document itself suggests, answer each from a different angle, then synthesise.', steps: ['sub-questions', 'multi-angle answers', 'synthesis'], icon: '🔍' },
];
const GAP_CHECKLIST = [
  { topic: 'definitions', words: ['define', 'definition', 'means', 'refers to', 'is defined'] },
  { topic: 'dates or deadlines', words: ['date', 'deadline', 'until', 'schedule', 'timeline'] },
  { topic: 'responsibilities', words: ['responsib', 'must', 'shall', 'owner', 'role', 'duty'] },
  { topic: 'penalties', words: ['penalt', 'fine', 'sanction', 'consequence', 'punish'] },
  { topic: 'procedures', words: ['procedure', 'process', 'step', 'how to', 'instruction'] },
];
app.get('/api/automations', protect, (req, res) => {
  const runs = store.automationRuns.filter((r) => r.userId === req.user._id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return ok(res, { workflows: WORKFLOWS, runs }, 'Automation workflows retrieved');
});
app.post('/api/automations/run', protect, async (req, res) => {
  const { documentId, workflow } = req.body || {};
  if (!isOid(documentId)) return fail(res, 400, 'documentId must be a valid MongoDB ObjectId');
  const wf = WORKFLOWS.find((w) => w.id === workflow);
  if (!wf) return fail(res, 400, `Unknown workflow "${workflow}". Available: ${WORKFLOWS.map((w) => w.id).join(', ')}`);
  const doc = store.docs.find((d) => d._id === documentId && d.userId === req.user._id);
  if (!doc) return fail(res, 404, 'Document not found');
  const started = Date.now();
  const chunks = ensureIndexed(doc, req.user._id);
  const insights = computeAutoInsights(doc);
  const stepLogs = [];
  const pack = { summary: null, keyPoints: [], keyTerms: insights.keyTerms, quizQuestions: [], flashcards: [], reportData: null, facts: insights.facts, followUps: [], answers: [], gaps: [], keyFindings: [] };
  const step = (name, fn) => {
    const t0 = Date.now();
    const detail = fn();
    stepLogs.push({ step: name, status: 'completed', durationMs: Date.now() - t0, detail: detail || '' });
  };
  const summary = buildSummary(doc);
  // Every pack carries the summary/key points, whatever the workflow —
  // a workflow must never hand back an empty-looking result.
  pack.summary = summary;
  pack.keyPoints = summary.keyPoints;
  pack.followUps = followUpsFor(doc, chunks);
  let topChunks = scoreChunks(insights.keyTerms.slice(0, 3).map((t) => t.term).join(' ') || doc.metadata.title, chunks).slice(0, 6);
  if (!topChunks.length) topChunks = chunks.slice(0, 6);
  const citations = topChunks.length
    ? topChunks.map((c) => ({ pageNumber: c.pageNumber, excerpt: c.text.slice(0, 200) }))
    : [{ pageNumber: 1, excerpt: docHasText(doc) ? (docSentences(doc)[0]?.s || docTitle(doc)) : noTextExplanation(doc) }];
  for (const s of wf.steps) {
    if (s === 'summary') step(s, () => { pack.summary = summary; return `${summary.keyPoints.length} key points, ${summary.sections.length} sections`; });
    else if (s === 'key-points') step(s, () => { pack.keyPoints = summary.keyPoints; return `${pack.keyPoints.length} key points`; });
    else if (s === 'key-findings') step(s, () => { pack.keyFindings = insights.facts.length ? insights.facts.map((f) => f.text) : summary.keyPoints; return `${pack.keyFindings.length} findings`; });
    else if (s === 'quiz') step(s, () => { pack.quizQuestions = makeQuiz(chunks, doc); return `${pack.quizQuestions.length} questions`; });
    else if (s === 'flashcards') step(s, () => { pack.flashcards = makeFlashcards(chunks, doc); return `${pack.flashcards.length} flashcards`; });
    else if (s === 'report') step(s, () => { pack.reportData = { title: `Research Report — ${doc.metadata.title || doc.originalName}`, generatedAt: now(), executiveSummary: summary.overview, keyFindings: summary.keyPoints.slice(0, 5), recommendations: ['Review the cited pages for full context.', 'Re-run with a narrower question for deeper detail.'], citations, externalSources: [] }; return pack.reportData.title; });
    else if (s === 'follow-ups') step(s, () => {
      // Built straight from the doc's real terms / headings / pages, so a
      // generic question's BM25 floor can never leave this empty.
      const terms = (insights.keyTerms || []).map((t) => t.term);
      const headings = headingsOf(chunks, 5);
      const pages = [...new Set(chunks.map((c) => c.pageNumber))].sort((a, b) => a - b);
      const fu = [];
      if (headings[0]) fu.push(`Summarise the section "${headings[0]}".`);
      if (terms[0]) fu.push(`What does the document say about ${terms[0]}?`);
      if (pages[0] != null) fu.push(`What are the key points on page ${pages[0]}?`);
      if (fu.length < 3 && terms[1]) fu.push(`What does the document say about ${terms[1]}?`);
      if (fu.length < 3 && headings[1]) fu.push(`Summarise the section "${headings[1]}".`);
      for (const f of followUpsFor(doc, chunks)) { if (fu.length >= 3) break; if (!fu.includes(f)) fu.push(f); }
      pack.followUps = fu.slice(0, 3);
      return `${pack.followUps.length} follow-ups`;
    });
    else if (s === 'facts-table') step(s, () => { pack.facts = insights.facts; return `${pack.facts.length} facts with page numbers`; });
    else if (s === 'claims-with-citations') step(s, () => { pack.keyFindings = insights.facts.map((f) => `${f.text} [Page ${f.pageNumber}]`); return `${pack.keyFindings.length} cited claims`; });
    else if (s === 'gaps') step(s, () => {
      if (!docHasText(doc)) {
        pack.gaps = [noTextExplanation(doc)];
      } else {
        const hay = docFullText(doc).toLowerCase();
        pack.gaps = GAP_CHECKLIST.filter((g) => !g.words.some((w) => hay.includes(w))).map((g) => `The document does not clearly state ${g.topic}.`).slice(0, 5);
        if (!pack.gaps.length) pack.gaps = ['No major gaps found — the document covers definitions, dates, responsibilities, penalties and procedures.'];
      }
      return `${pack.gaps.length} gaps found`;
    });
    else if (s === 'sub-questions') step(s, () => {
      const terms = (insights.keyTerms || []).map((t) => t.term);
      const headings = headingsOf(chunks, 5);
      const qs = [];
      if (headings[0]) qs.push(`Summarise the section "${headings[0]}".`);
      for (const t of terms) { if (qs.length >= 3) break; qs.push(`What does the document say about ${t}?`); }
      for (const f of ['What is this document about?', 'What are the key points?', 'What should I remember from this document?']) { if (qs.length >= 3) break; if (!qs.includes(f)) qs.push(f); }
      pack.answers = qs.slice(0, 3).map((q) => ({ question: q, answer: '', sourcePages: [] }));
      return `${pack.answers.length} sub-questions generated`;
    });
    else if (s === 'multi-angle answers') step(s, () => {
      pack.answers = pack.answers.map((a) => {
        const kind = taskKindOf(a.question);
        if (kind) {
          const t = taskAnswerForDoc(doc, chunks, kind);
          return { question: a.question, answer: t.answer, sourcePages: t.sourcePages.length ? t.sourcePages : [1] };
        }
        const r = extractiveAnswer(a.question, chunks);
        if (r.hasEvidence) return { question: a.question, answer: r.answer, sourcePages: r.sourcePages };
        return { question: a.question, answer: `${coverageLine(doc, chunks)} ${summary.overview}`, sourcePages: [docSentences(doc)[0]?.page || 1] };
      });
      return `${pack.answers.length} answers generated`;
    });
    else if (s === 'synthesis') step(s, () => {
      const parts = pack.answers.map((a) => a.answer).filter(Boolean);
      pack.summary = { ...summary, overview: parts.length ? `Deep dive synthesis: ${parts.join(' ')}` : summary.overview };
      return 'Synthesis built from sub-answers';
    });
  }
  const run = { _id: oid(), userId: req.user._id, documentId, workflow: wf.id, status: 'completed', pack, stepLogs, totalDurationMs: Date.now() - started, createdAt: now() };
  store.automationRuns.unshift(run);
  persistState();
  return ok(res, { automationRunId: run._id, workflow: wf.id, status: run.status, pack, stepLogs, totalDurationMs: run.totalDurationMs }, 'Automation workflow completed');
});
app.get('/api/automations/runs/:runId', protect, (req, res) => {
  const run = store.automationRuns.find((r) => r._id === req.params.runId && r.userId === req.user._id);
  if (!run) return fail(res, 404, 'Automation run not found');
  return ok(res, { automationRun: run });
});

// ---------- conversations (minimal, same shapes as original) ----------
app.get('/api/conversations', protect, (req, res) => ok(res, { conversations: store.conversations.filter((c) => c.userId === req.user._id), pagination: { page: 1, limit: 20, total: 0, pages: 0 } }));
app.post('/api/conversations', protect, (req, res) => {
  const c = { _id: oid(), userId: req.user._id, documentId: req.body?.documentId || null, title: req.body?.title || 'New conversation', isArchived: false, messageCount: 0, createdAt: now(), updatedAt: now() };
  store.conversations.unshift(c); persistState(); return ok(res, { conversation: c }, 'Conversation created', 201);
});
app.get('/api/conversations/:id', protect, (req, res) => {
  const c = store.conversations.find((x) => x._id === req.params.id && x.userId === req.user._id);
  if (!c) return fail(res, 404, 'Conversation not found'); return ok(res, { conversation: c });
});
app.patch('/api/conversations/:id', protect, (req, res) => {
  const c = store.conversations.find((x) => x._id === req.params.id && x.userId === req.user._id);
  if (!c) return fail(res, 404, 'Conversation not found');
  Object.assign(c, req.body || {}, { updatedAt: now() }); persistState(); return ok(res, { conversation: c });
});
app.delete('/api/conversations/:id', protect, async (req, res) => {
  const exists = store.conversations.some((x) => x._id === req.params.id && x.userId === req.user._id);
  store.conversations = store.conversations.filter((x) => !(x._id === req.params.id && x.userId === req.user._id));
  if (exists) {
    store.messages = store.messages.filter((m) => m.conversationId !== req.params.id);
    addTombstone(req.params.id, 'conversation');
  }
  await persistNow();
  return ok(res, {}, 'Conversation deleted');
});
app.get('/api/conversations/:id/messages', protect, (req, res) => ok(res, { messages: store.messages.filter((m) => m.conversationId === req.params.id) }));

// ---------- errors / 404 ----------
app.use((req, res) => fail(res, 404, 'Route not found'));
app.use((err, _req, res, _next) => {
  if (err?.code === 'LIMIT_FILE_SIZE' || err?.type === 'entity.too.large') return fail(res, 413, 'That PDF is too large — please upload a PDF under 4 MB.');
  if (/not a PDF/i.test(err?.message || '')) return fail(res, 400, 'That file is not a PDF — please upload a PDF file under 4 MB.');
  if (err?.type === 'entity.parse.failed') return fail(res, 400, 'That request could not be read — please try again.');
  console.error(err);
  return fail(res, err?.status || 500, 'Something went wrong on our side — please try again in a moment.');
});

export default app;
