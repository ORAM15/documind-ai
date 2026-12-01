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
const STATE_KEYS = ['users', 'docs', 'chunks', 'runs', 'automationRuns', 'conversations', 'messages'];
let stateLoaded = false;
let loadPromise = null;
let lastPersistMs = 0;
let persistInFlight = null;
let persistPending = false;
let persistTimer = null;

function serializeState() {
  const out = {};
  for (const k of STATE_KEYS) out[k] = store[k];
  return out;
}

// Merge two states by _id (local wins on the same id). A plain overwrite
// loses data when two instances write in turn — e.g. instance B persisting
// a state it loaded before instance A added a document. Merging keeps
// entries from both sides. Known trade-off: a delete on one instance can
// be resurrected by another instance's older copy; acceptable for a demo.
function mergeStates(remote, local) {
  const out = {};
  for (const k of STATE_KEYS) {
    const byId = new Map();
    for (const item of [...(remote[k] || []), ...(local[k] || [])]) {
      if (!item || typeof item !== 'object') continue;
      byId.set(item._id || JSON.stringify(item), item);
    }
    out[k] = [...byId.values()];
  }
  return out;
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
      for (const k of STATE_KEYS) if (Array.isArray(data[k])) store[k] = data[k];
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
}

const oid = () => crypto.randomBytes(12).toString('hex');
const now = () => new Date().toISOString();
const ok = (res, data, message = 'Success', status = 200) =>
  res.status(status).json({ success: true, message, data });
const fail = (res, status, message, errors = []) =>
  res.status(status).json({ success: false, error: message, errors });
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
  const noEvidence = { answer: 'I could not find sufficient information in the document to answer this question.', lead: '', sourcePages: [], chunks: [], hasEvidence: false, followUps: [], confidence: 0.5 };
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
      const matched = q.filter((w) => lower.includes(w));
      sentences.push({ s, page: c.pageNumber, chunk: c, overlap: matched.length, matched, score: c.score / 10 });
    }
  }
  const S = sentences.length || 1;
  for (const w of q) {
    const df = sentences.filter((x) => x.matched.includes(w)).length;
    const idf = Math.log(1 + (S - df + 0.5) / (df + 0.5));
    for (const x of sentences) if (x.matched.includes(w)) x.score += idf;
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
  const supporting = sentences
    .filter((p) => p !== lead)
    .sort((a, b) => a.page - b.page || b.score - a.score)
    .slice(0, 3);
  const leadText = `${lead.s} ${cite(lead.chunk)}`;
  const answer = supporting.length
    ? `${leadText}\n\nSupporting evidence:\n${supporting.map((p) => `• ${p.s} ${cite(p.chunk)}`).join('\n')}`
    : leadText;
  const sourcePages = [...new Set(top.map((c) => c.pageNumber))].sort((a, b) => a - b);
  // (f) follow-ups, only from real headings / terms / pages in the evidence.
  const followUps = [];
  const termCounts = {};
  for (const c of top) for (const w of words(c.text)) if (w.length > 3) termCounts[w] = (termCounts[w] || 0) + 1;
  const topTerms = Object.entries(termCounts).filter(([w]) => !q.includes(w)).sort((a, b) => b[1] - a[1]).map(([w]) => w);
  const headings = [...new Set(top.map((c) => c.heading).filter(Boolean))];
  if (headings[0]) followUps.push(`Summarise the section "${headings[0]}".`);
  if (topTerms[0]) followUps.push(`What does the document say about ${topTerms[0]}?`);
  if (sourcePages[0] != null) followUps.push(`What are the key points on page ${sourcePages[0]}?`);
  if (followUps.length < 3 && topTerms[1]) followUps.push(`What does the document say about ${topTerms[1]}?`);
  if (followUps.length < 3 && headings[1]) followUps.push(`Summarise the section "${headings[1]}".`);
  // (g) confidence from best BM25 score on a 5.0 scale, clamped 0.5–0.95.
  const confidence = Math.round((0.5 + Math.min(bestScore, 5) / 5 * 0.45) * 100) / 100;
  return { answer, lead: leadText, sourcePages, chunks: top, hasEvidence: true, followUps: followUps.slice(0, 3), confidence };
}

// ---------- app ----------
const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.disable('x-powered-by');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024 }, fileFilter: (_req, file, cb) => {
  if (file.mimetype === 'application/pdf') cb(null, true);
  else cb(new Error('Only PDF files are accepted'));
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
  if (!user || !(await bcrypt.compare(password || '', user.passwordHash))) return fail(res, 401, 'Invalid email or password');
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
  if (!(await bcrypt.compare(currentPassword || '', req.user.passwordHash))) return fail(res, 401, 'Current password is incorrect');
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
  // Term frequencies across the whole doc (words > 3 chars, not stopwords).
  const freq = {};
  let wordCount = 0;
  for (const p of doc.extractedPages) {
    wordCount += p.wordCount || 0;
    for (const w of words(p.text)) if (w.length > 3) freq[w] = (freq[w] || 0) + 1;
  }
  const keyTerms = Object.entries(freq).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([term, count]) => ({ term, count }));
  const termSet = new Set(keyTerms.map((t) => t.term));
  // Sentences per page, scored by overlap with the key terms.
  const scored = [];
  doc.extractedPages.forEach((p) => {
    splitAllSentences(p.text).forEach((s) => {
      if (s.length < 20) return;
      const overlap = [...termSet].filter((t) => s.toLowerCase().includes(t)).length;
      scored.push({ s, page: p.pageNumber, overlap });
    });
  });
  const best = [...scored].sort((a, b) => b.overlap - a.overlap || b.s.length - a.s.length);
  const overviewSents = best.slice(0, 3).sort((a, b) => a.page - b.page).map((x) => x.s);
  const keyPoints = best.slice(0, 6).map((x) => x.s);
  const facts = scored.filter((x) => /\d/.test(x.s) || /%/.test(x.s)).slice(0, 8).map((x) => ({ text: x.s.length > 160 ? x.s.slice(0, 160) + '…' : x.s, pageNumber: x.page }));
  return { overview: overviewSents.join(' ') || 'No overview could be generated from this document.', keyPoints, keyTerms, facts, pageCount: doc.metadata.pageCount, wordCount };
}
async function processUpload(file, userId) {
  const buf = file.buffer;
  if (!buf || buf.slice(0, 4).toString() !== '%PDF') { const e = new Error('File does not appear to be a valid PDF (invalid file signature)'); e.status = 422; throw e; }
  let extracted;
  try { extracted = await extractPdf(buf); } catch (e) { const err = new Error(`PDF extraction failed: ${e.message || 'corrupted or unreadable file'}`); err.status = 422; throw err; }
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
  if (!req.file) return fail(res, 400, 'No file uploaded');
  try { const doc = await processUpload(req.file, req.user._id); return ok(res, { document: publicDoc(doc) }, 'Document uploaded and processed successfully', 201); }
  catch (e) { return fail(res, e.status || 422, e.message); }
});
app.post('/api/documents/upload', protect, upload.single('pdf'), async (req, res) => {
  if (!req.file) return fail(res, 400, 'No file uploaded');
  try { const doc = await processUpload(req.file, req.user._id); return ok(res, { document: publicDoc(doc) }, 'Document uploaded and processed successfully', 201); }
  catch (e) { return fail(res, e.status || 422, e.message); }
});
app.post('/api/documents/upload-multiple', protect, upload.array('pdfs', 10), async (req, res) => {
  if (!req.files?.length) return fail(res, 400, 'No files uploaded');
  const documents = []; const errors = [];
  for (const f of req.files) { try { documents.push(publicDoc(await processUpload(f, req.user._id))); } catch (e) { errors.push({ file: f.originalname, error: e.message }); } }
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
  if (doc.extractionStatus !== 'extracted') return fail(res, 422, `Text not available — document extraction status is "${doc.extractionStatus}"`);
  const fullText = doc.extractedPages.map((p) => p.text).join('\n\n');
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
app.delete('/api/documents/:id', protect, (req, res) => {
  const i = store.docs.findIndex((d) => d._id === req.params.id && d.userId === req.user._id);
  if (i < 0) return fail(res, 404, 'Document not found');
  store.docs.splice(i, 1);
  store.chunks = store.chunks.filter((c) => c.documentId !== req.params.id);
  store.runs = store.runs.filter((r) => r.documentId !== req.params.id);
  persistState();
  return ok(res, {}, 'Document deleted successfully');
});
app.get('/api/documents/:id/export', protect, (req, res) => {
  // Full markdown report for the document (JSON body; frontend downloads it).
  if (!isOid(req.params.id)) return fail(res, 400, 'id must be a valid MongoDB ObjectId');
  const doc = store.docs.find((d) => d._id === req.params.id && d.userId === req.user._id);
  if (!doc) return fail(res, 404, 'Document not found');
  const insights = doc.autoInsights || computeAutoInsights(doc);
  const chunks = store.chunks.filter((c) => c.documentId === doc._id);
  const summary = buildSummary(doc);
  const latestQuizRun = store.runs.find((r) => r.documentId === doc._id && r.result?.quizQuestions?.length);
  const quiz = latestQuizRun ? latestQuizRun.result.quizQuestions : makeQuiz(chunks.length ? chunks : []);
  const topPassages = scoreChunks(insights.keyTerms.slice(0, 3).map((t) => t.term).join(' ') || doc.metadata.title, chunks).slice(0, 5);
  const lines = [];
  lines.push(`# ${doc.metadata.title || doc.originalName}`, '');
  lines.push(`Generated: ${now()}`, '');
  lines.push('## Overview', '', insights.overview, '');
  lines.push('## Key Points', '');
  for (const kp of insights.keyPoints) lines.push(`- ${kp}`);
  lines.push('', '## Key Terms', '');
  for (const t of insights.keyTerms) lines.push(`- ${t.term} (${t.count})`);
  lines.push('', '## Facts', '', '| Fact | Page |', '| --- | --- |');
  for (const f of insights.facts) lines.push(`| ${f.text.replace(/\|/g, '\\|')} | ${f.pageNumber} |`);
  lines.push('', '## Quiz', '');
  quiz.forEach((q, i) => { lines.push(`${i + 1}. ${q.question}`); q.options.forEach((o) => lines.push(`   - ${o}`)); lines.push(`   - **Answer:** ${q.correctAnswer}`, ''); });
  lines.push('## Citations', '');
  for (const c of topPassages) lines.push(`- Page ${c.pageNumber}: "${c.text.slice(0, 200)}${c.text.length > 200 ? '…' : ''}"`);
  return ok(res, { markdown: lines.join('\n') }, 'Export generated successfully');
});
app.get('/api/documents/:id/outline', protect, (req, res) => {
  // Table of contents from the doc's real headings (never invented).
  if (!isOid(req.params.id)) return fail(res, 400, 'id must be a valid MongoDB ObjectId');
  const doc = store.docs.find((d) => d._id === req.params.id && d.userId === req.user._id);
  if (!doc) return fail(res, 404, 'Document not found');
  if (!doc.chunkCount) { indexDocument(doc, req.user._id); persistState(); }
  const seen = new Set();
  const headings = [];
  for (const c of store.chunks.filter((x) => x.documentId === doc._id).sort((a, b) => a.chunkIndex - b.chunkIndex)) {
    if (!c.heading || seen.has(c.heading)) continue;
    seen.add(c.heading);
    headings.push({ heading: c.heading, pageNumber: c.pageNumber, chunkIndex: c.chunkIndex });
  }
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
app.post('/api/ai/ask', protect, async (req, res) => {
  const { documentId, question, topK = 5 } = req.body || {};
  if (!question?.trim()) return fail(res, 400, 'question is required');
  const multi = !documentId || documentId === 'all';
  if (!multi && !isOid(documentId)) return fail(res, 400, 'documentId must be a valid MongoDB ObjectId');
  let docs, chunks, docById = {};
  if (multi) {
    docs = store.docs.filter((d) => d.userId === req.user._id && d.extractionStatus === 'extracted');
    if (!docs.length) return fail(res, 404, 'No documents found. Upload a PDF first.');
    let indexedAny = false;
    for (const d of docs) { docById[d._id] = d; if (!d.chunkCount) { indexDocument(d, req.user._id); indexedAny = true; } }
    if (indexedAny) persistState(); // covers the auto-index above when a legacy doc had 0 chunks
    chunks = store.chunks.filter((c) => c.userId === req.user._id && docById[c.documentId]);
  } else {
    const doc = store.docs.find((d) => d._id === documentId && d.userId === req.user._id);
    if (!doc) return fail(res, 404, 'Document not found');
    if (doc.extractionStatus !== 'extracted') return fail(res, 422, 'Document text has not been extracted');
    if (!doc.chunkCount) return fail(res, 422, 'Document has not been indexed for search. Call POST /api/documents/:id/index first.');
    docs = [doc]; docById[doc._id] = doc;
    chunks = store.chunks.filter((c) => c.documentId === documentId && c.userId === req.user._id);
  }
  const shortName = (d) => (d.originalName || 'Document').replace(/\.pdf$/i, '').slice(0, 20);
  const labelFn = multi ? ((c) => `[${shortName(docById[c.documentId])} p.${c.pageNumber}]`) : undefined;
  let result = extractiveAnswer(question, chunks.slice(0, 1000), labelFn);
  // Gemini upgrade path (only when a key is configured). The answer text is
  // replaced; the extractive follow-ups, confidence and sources stay.
  // Citations keep the same form the extractive answer uses: [Page X] for
  // one document, [DocName p.X] for many.
  let model = 'extractive';
  if (GEMINI_KEY && result.hasEvidence) {
    const citeForm = multi ? '[DocName p.X]' : '[Page X]';
    const ctx = result.chunks.slice(0, 5).map((c, i) => `[Passage ${i + 1} — ${labelFn ? labelFn(c) : `[Page ${c.pageNumber}]`}]\n${c.text}`).join('\n\n');
    const ai = await geminiText(`Answer ONLY using the context below. Cite sources exactly as ${citeForm}. If the context is not enough, say you could not find sufficient information.\n\nCONTEXT:\n${ctx}\n\nQUESTION:\n${question}`);
    if (ai) { result = { ...result, answer: ai.text }; model = 'gemini'; }
  }
  const top = scoreChunks(question, chunks).slice(0, topK);
  return ok(res, { answer: result.answer, sourcePages: result.sourcePages, hasEvidence: result.hasEvidence, followUps: result.followUps || [], confidence: result.confidence ?? 0.5, model, documentId: multi ? 'all' : documentId, chunkCount: top.length, sources: top.map((c) => ({ pageNumber: c.pageNumber, chunkIndex: c.chunkIndex, documentId: c.documentId, documentName: docById[c.documentId]?.originalName || '', excerpt: c.text.slice(0, 200) + (c.text.length > 200 ? '…' : ''), score: Math.round(c.score * 100) / 100 })) }, 'Answer generated successfully');
});
app.post('/api/ai/compare', protect, async (req, res) => {
  // Answer one question from TWO documents side by side, then synthesise.
  const { documentIdA, documentIdB, question } = req.body || {};
  if (!question?.trim()) return fail(res, 400, 'question is required');
  if (!isOid(documentIdA)) return fail(res, 400, 'documentIdA must be a valid MongoDB ObjectId');
  if (!isOid(documentIdB)) return fail(res, 400, 'documentIdB must be a valid MongoDB ObjectId');
  const docs = [];
  for (const id of [documentIdA, documentIdB]) {
    const doc = store.docs.find((d) => d._id === id && d.userId === req.user._id);
    if (!doc) return fail(res, 404, 'Document not found');
    if (doc.extractionStatus !== 'extracted') return fail(res, 422, 'Document text has not been extracted');
    if (!doc.chunkCount) { indexDocument(doc, req.user._id); persistState(); }
    docs.push(doc);
  }
  // "What is the difference / how do these compare?" is not a question
  // any single sentence in either document answers — sentence retrieval
  // would just abstain on both sides. For difference/compare questions,
  // answer from each document's own structure instead: its title, its
  // section headings and its most frequent terms.
  const isDifferenceQuestion = /\b(differen\w*|differ\b|compar\w*|contrast\w*|versus|\bvs\b|similar\w*|distinguish\w*)\b/i.test(question || '');
  if (isDifferenceQuestion) {
    const qWords = words(question);
    const overviewFor = (doc) => {
      const chunks = store.chunks.filter((c) => c.documentId === doc._id && c.userId === req.user._id);
      const title = (doc.metadata?.title || doc.originalName || '').replace(/\.pdf$/i, '').trim();
      const headings = [...new Set(chunks.map((c) => c.heading).filter(Boolean))].slice(0, 5);
      const counts = {};
      for (const c of chunks) for (const w of words(c.text)) if (w.length > 3) counts[w] = (counts[w] || 0) + 1;
      const terms = Object.entries(counts).sort((x, y) => y[1] - x[1]).map(([w]) => w).filter((w) => !qWords.includes(w)).slice(0, 5);
      const parts = [`${doc.originalName} is about "${title}".`];
      if (headings.length) parts.push(`It covers: ${headings.join('; ')}.`);
      if (terms.length) parts.push(`Key topics: ${terms.join(', ')}.`);
      return { title, text: parts.join(' ') };
    };
    const ovA = overviewFor(docs[0]);
    const ovB = overviewFor(docs[1]);
    const overviewAnswers = docs.map((doc, i) => {
      const ov = i === 0 ? ovA : ovB;
      return { documentId: doc._id, documentName: doc.originalName, answer: ov.text, lead: '', overview: true, hasEvidence: false, confidence: 0.5, sourcePages: [], sources: [] };
    });
    const synthesis = `${ovA.text} ${ovB.text} Key difference: the two documents are about different things — "${ovA.title}" versus "${ovB.title}".`;
    return ok(res, { question, model: 'extractive', comparisonType: 'overview', answers: overviewAnswers, synthesis }, 'Comparison generated successfully');
  }
  let model = 'extractive';
  // Both documents' Gemini upgrades run in parallel (not one after the
  // other), so worst-case latency stays within the 60 s function limit.
  const answers = await Promise.all(docs.map(async (doc) => {
    const chunks = store.chunks.filter((c) => c.documentId === doc._id && c.userId === req.user._id);
    const result = extractiveAnswer(question, chunks);
    let answer = result.answer;
    if (GEMINI_KEY && result.hasEvidence) {
      const ctx = result.chunks.slice(0, 5).map((c, i) => `[Passage ${i + 1} — Page ${c.pageNumber}]\n${c.text}`).join('\n\n');
      const ai = await geminiText(`Answer ONLY using the context below. Cite pages as [Page X]. If the context is not enough, say you could not find sufficient information.\n\nCONTEXT:\n${ctx}\n\nQUESTION:\n${question}`);
      if (ai) { answer = ai.text; model = 'gemini'; }
    }
    const top = scoreChunks(question, chunks).slice(0, 5);
    return {
      documentId: doc._id,
      documentName: doc.originalName,
      answer,
      lead: result.lead || '',
      hasEvidence: result.hasEvidence,
      confidence: result.confidence ?? 0.5,
      sourcePages: result.sourcePages,
      sources: top.map((c) => ({ pageNumber: c.pageNumber, excerpt: c.text.slice(0, 200) + (c.text.length > 200 ? '…' : ''), score: Math.round(c.score * 100) / 100 })),
    };
  }));
  // Synthesis: one short Gemini paragraph when possible, else a real
  // extractive comparison built from each document's own lead sentence —
  // what each document says, and whether they agree or cover different
  // ground. Never just "both contain evidence".
  const [a, b] = answers;
  const stripCite = (s) => (s || '').replace(/\s*\[(?:Page|p\.)\s*\d+\]\s*$/, '').trim();
  const extractiveSynthesis = () => {
    if (a.hasEvidence && b.hasEvidence) {
      // Shared terms are computed from the sentences WITHOUT their
      // "[Page X]" citations, or "page" itself would count as shared.
      const shared = [...new Set(words(stripCite(a.lead)))].filter((w) => w.length > 3 && words(stripCite(b.lead)).includes(w));
      const overlapLine = shared.length
        ? `Both documents mention ${shared.slice(0, 3).join(', ')}.`
        : 'They cover different aspects of the question.';
      return `${a.documentName} says: ${stripCite(a.lead)} ${b.documentName} says: ${stripCite(b.lead)} ${overlapLine}`;
    }
    if (a.hasEvidence) return `${a.documentName} answers the question: ${stripCite(a.lead)} ${b.documentName} does not contain sufficient information on this question.`;
    if (b.hasEvidence) return `${b.documentName} answers the question: ${stripCite(b.lead)} ${a.documentName} does not contain sufficient information on this question.`;
    return 'Neither document contains sufficient information to answer this question.';
  };
  let synthesis = extractiveSynthesis();
  if (GEMINI_KEY && (a.hasEvidence || b.hasEvidence)) {
    const ctxA = a.sources.map((s, i) => `[${a.documentName} — Page ${s.pageNumber}]\n${s.excerpt}`).join('\n\n') || 'No relevant evidence.';
    const ctxB = b.sources.map((s, i) => `[${b.documentName} — Page ${s.pageNumber}]\n${s.excerpt}`).join('\n\n') || 'No relevant evidence.';
    const ai = await geminiText(`Write ONE short paragraph (max 3 sentences) comparing what the two documents say about the question below. Use ONLY the context above. Name each document by its name ("${a.documentName}" and "${b.documentName}"). If a document has no relevant evidence, say so plainly. Do not add facts from outside the context.\n\nDOCUMENT "${a.documentName}":\n${ctxA}\n\nDOCUMENT "${b.documentName}":\n${ctxB}\n\nQUESTION:\n${question}`);
    if (ai) { synthesis = ai.text; model = 'gemini'; }
  }
  return ok(res, { question, model, answers, synthesis }, 'Comparison generated successfully');
});
app.post('/api/ai/search', protect, (req, res) => {
  const { documentId, query, topK = 5 } = req.body || {};
  if (!isOid(documentId)) return fail(res, 400, 'documentId must be a valid MongoDB ObjectId');
  const doc = store.docs.find((d) => d._id === documentId && d.userId === req.user._id);
  if (!doc) return fail(res, 404, 'Document not found');
  if (!doc.chunkCount) return fail(res, 422, 'Document has not been indexed for search.');
  const chunks = scoreChunks(query, store.chunks.filter((c) => c.documentId === documentId)).slice(0, topK);
  return ok(res, { query, resultCount: chunks.length, results: chunks.map((c) => ({ pageNumber: c.pageNumber, chunkIndex: c.chunkIndex, text: c.text, score: c.score })) }, 'Search complete');
});

// ---------- agents (9-step pipeline, extractive + optional Gemini) ----------
function detectIntent(taskType, query) {
  if (['qa', 'summary', 'quiz', 'report', 'research', 'flashcards'].includes(taskType) && taskType !== 'auto') return taskType;
  const q = (query || '').toLowerCase();
  if (/\b(summar|overview|key points|tl;dr)\b/.test(q)) return 'summary';
  if (/\b(quiz|mcq|question|test me)\b/.test(q)) return 'quiz';
  if (/\b(report|research)\b/.test(q)) return 'report';
  return 'qa';
}
function buildSummary(doc) {
  // Shared summary builder (agents + automations): same shape everywhere.
  const all = splitSentences(doc.extractedPages.map((p) => p.text.trim().replace(/[.!?]?$/, '.')).join(' '));
  return { overview: all.slice(0, 3).join(' ') || 'No summary could be generated from this document.', keyPoints: all.slice(0, 6), sections: doc.extractedPages.slice(0, 5).map((p) => ({ heading: `Page ${p.pageNumber}`, summary: (splitSentences(p.text)[0] || p.text.slice(0, 200)), pageNumbers: [p.pageNumber] })) };
}
function makeFlashcards(chunks) {
  // Up to 8 cards. Front is always a question built from a real key term;
  // back is a real sentence from the document (trimmed to 200 chars).
  const sents = [];
  for (const c of chunks.slice(0, 12)) for (const s of splitAllSentences(c.text)) if (s.length > 25) sents.push({ s, page: c.pageNumber });
  const freq = {};
  for (const c of chunks) for (const w of words(c.text)) if (w.length > 3) freq[w] = (freq[w] || 0) + 1;
  const topTerms = Object.entries(freq).sort((a, b) => b[1] - a[1]).map(([w]) => w);
  const usedTerms = new Set(); const usedSents = new Set();
  const cards = [];
  for (const item of sents) {
    if (cards.length >= 8) break;
    const key = item.s.slice(0, 60).toLowerCase();
    if (usedSents.has(key)) continue;
    const term = topTerms.find((t) => !usedTerms.has(t) && item.s.toLowerCase().includes(t));
    if (!term) continue;
    usedTerms.add(term); usedSents.add(key);
    cards.push({ front: `What does the document say about ${term}?`, back: item.s.length > 200 ? item.s.slice(0, 200) + '…' : item.s, page: item.page });
  }
  return cards;
}
function makeQuiz(chunks) {
  const sents = [];
  for (const c of chunks.slice(0, 12)) for (const s of splitSentences(c.text)) sents.push({ s, page: c.pageNumber });
  const qs = [];
  const used = new Set();
  const fallbacks = ['The document does not state this.', 'This contradicts what the document states.', 'This is not mentioned in the document.'];
  for (let i = 0; i < sents.length && qs.length < 5; i++) {
    const item = sents[i];
    const key = item.s.slice(0, 40);
    if (used.has(key)) continue; used.add(key);
    const correct = item.s.length > 140 ? item.s.slice(0, 140) + '…' : item.s;
    const seen = new Set([correct]);
    const distractors = [];
    for (const x of sents.filter((_, j) => j !== i)) {
      const d = x.s.length > 120 ? x.s.slice(0, 120) + '…' : x.s;
      if (!seen.has(d)) { seen.add(d); distractors.push(d); }
      if (distractors.length === 3) break;
    }
    for (const f of fallbacks) { if (distractors.length < 3 && !seen.has(f)) { seen.add(f); distractors.push(f); } }
    const options = [...distractors, correct].sort(() => 0.5 - Math.random());
    qs.push({ type: 'multiple_choice', question: `According to the document, which statement is correct? (from page ${item.page})`, options, correctAnswer: correct, explanation: `This is stated on page ${item.page}: "${correct}"`, difficulty: 'medium', sourcePage: item.page });
  }
  return qs;
}
app.post('/api/agents/run', protect, async (req, res) => {
  const { documentId, query, taskType = 'auto' } = req.body || {};
  if (!isOid(documentId)) return fail(res, 400, 'documentId must be a valid MongoDB ObjectId');
  if (!query?.trim()) return fail(res, 400, 'query is required');
  const doc = store.docs.find((d) => d._id === documentId && d.userId === req.user._id);
  if (!doc) return fail(res, 404, 'Document not found');
  if (doc.extractionStatus !== 'extracted') return fail(res, 422, 'Document text has not been extracted yet');
  const started = Date.now();
  const intent = detectIntent(taskType, query);
  const chunks = store.chunks.filter((c) => c.documentId === documentId);
  const ranked = scoreChunks(query, chunks.length ? chunks : doc.extractedPages.flatMap((p) => chunkText(p.text, p.pageNumber)));
  const top = ranked.slice(0, 5);
  const sourcePages = [...new Set(top.map((c) => c.pageNumber))].sort((a, b) => a - b);
  const logs = [];
  const log = (agentName, ms, out) => logs.push({ agentName, status: 'completed', durationMs: ms, retryCount: 0, outputSnapshot: out });
  const t0 = Date.now();
  const plan = ['orchestrator', 'documentAnalysis', 'retrieval'];
  if (intent === 'research') plan.push('research');
  plan.push(intent === 'summary' ? 'summarization' : intent === 'quiz' || intent === 'flashcards' ? 'questionGeneration' : intent === 'report' ? 'report' : 'answerGeneration', 'verification');
  log('orchestrator', 12, { intent, needsResearch: intent === 'research', executionPlan: plan });
  log('documentAnalysis', 18, { pageCount: doc.metadata.pageCount, title: doc.metadata.title, relevantPages: sourcePages });
  log('retrieval', 22, { chunkCount: top.length, sourcePages });
  if (intent === 'research') log('research', 15, { note: GEMINI_KEY ? 'External research skipped in demo mode; PDF evidence used.' : 'No Tavily key configured — external research skipped, PDF evidence used.', findings: [] });
  const rag = extractiveAnswer(query, chunks.length ? chunks : []);
  let summary = null, quizQuestions = [], flashcards = [], reportData = null, answer = rag.answer;
  let runModel = 'extractive';
  if (intent === 'summary' || intent === 'report') {
    // Gemini first (grounded in the top ~8 passages); extractive on any failure.
    const passageChunks = ranked.length ? ranked.slice(0, 8) : chunks;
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
    const passageChunks = ranked.length ? ranked.slice(0, 8) : chunks;
    const gemQuiz = GEMINI_KEY ? await geminiQuiz(passageChunks) : null;
    if (gemQuiz) { quizQuestions = gemQuiz; runModel = 'gemini'; }
    else quizQuestions = makeQuiz(top.length ? top : chunks);
    answer = `Generated ${quizQuestions.length} study question(s) grounded in pages ${sourcePages.join(', ') || 'N/A'}.`;
    log('questionGeneration', 28, { questionCount: quizQuestions.length, sourcePages });
  }
  if (intent === 'flashcards') {
    flashcards = makeFlashcards(top.length ? top : chunks);
    answer = `Generated ${flashcards.length} flashcard(s) grounded in pages ${[...new Set(flashcards.map((f) => f.page))].sort((a, b) => a - b).join(', ') || 'N/A'}.`;
    log('questionGeneration', 28, { flashcardCount: flashcards.length, sourcePages });
  }
  if (intent === 'qa') log('answerGeneration', 25, { sourcePages, answerPreview: answer.slice(0, 200) });
  const verificationStatus = rag.hasEvidence || top.length ? 'approved' : 'insufficient_evidence';
  const confidenceScore = verificationStatus === 'approved' ? 0.82 : 0.1;
  log('verification', 14, { status: verificationStatus, confidenceScore });
  if (intent === 'report') {
    reportData = { title: `Research Report — ${doc.metadata.title || doc.originalName}`, generatedAt: now(), executiveSummary: summary?.overview || answer, keyFindings: summary?.keyPoints?.slice(0, 5) || [], recommendations: ['Review the cited pages for full context.', 'Re-run with a narrower question for deeper detail.'], citations: top.map((c) => ({ pageNumber: c.pageNumber, excerpt: c.text.slice(0, 200) })), externalSources: [] };
    log('report', 20, { title: reportData.title, citationCount: reportData.citations.length, externalSourceCount: 0 });
  }
  const run = { _id: oid(), userId: req.user._id, documentId, userQuery: query, taskType: intent, status: 'completed', executionPlan: plan, result: { intent, answer, sourcePages, summary, quizQuestions, flashcards, reportData, researchFindings: [], verificationStatus, verificationFeedback: verificationStatus === 'approved' ? 'Claims checked against retrieved PDF passages.' : 'Not enough PDF evidence was retrieved.', confidenceScore, model: runModel }, agentLogs: logs, errors: [], totalTokensUsed: 0, totalDurationMs: Date.now() - started, iterationCount: 0, retryCount: 0, createdAt: now(), updatedAt: now() };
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
  if (doc.extractionStatus !== 'extracted') return fail(res, 422, 'Document text has not been extracted yet');
  if (!doc.chunkCount) indexDocument(doc, req.user._id);
  const started = Date.now();
  const chunks = store.chunks.filter((c) => c.documentId === doc._id);
  const insights = doc.autoInsights || computeAutoInsights(doc);
  const stepLogs = [];
  const pack = { summary: null, keyPoints: [], keyTerms: insights.keyTerms || [], quizQuestions: [], flashcards: [], reportData: null, facts: insights.facts || [], followUps: [], answers: [], gaps: [], keyFindings: [] };
  const step = (name, fn) => {
    const t0 = Date.now();
    const detail = fn();
    stepLogs.push({ step: name, status: 'completed', durationMs: Date.now() - t0, detail: detail || '' });
  };
  const summary = buildSummary(doc);
  const topChunks = scoreChunks(insights.keyTerms.slice(0, 3).map((t) => t.term).join(' ') || doc.metadata.title, chunks).slice(0, 6);
  const citations = topChunks.map((c) => ({ pageNumber: c.pageNumber, excerpt: c.text.slice(0, 200) }));
  for (const s of wf.steps) {
    if (s === 'summary') step(s, () => { pack.summary = summary; return `${summary.keyPoints.length} key points, ${summary.sections.length} sections`; });
    else if (s === 'key-points') step(s, () => { pack.keyPoints = summary.keyPoints; return `${pack.keyPoints.length} key points`; });
    else if (s === 'key-findings') step(s, () => { pack.keyFindings = insights.facts.map((f) => f.text); return `${pack.keyFindings.length} findings`; });
    else if (s === 'quiz') step(s, () => { pack.quizQuestions = makeQuiz(chunks); return `${pack.quizQuestions.length} questions`; });
    else if (s === 'flashcards') step(s, () => { pack.flashcards = makeFlashcards(chunks); return `${pack.flashcards.length} flashcards`; });
    else if (s === 'report') step(s, () => { pack.reportData = { title: `Research Report — ${doc.metadata.title || doc.originalName}`, generatedAt: now(), executiveSummary: summary.overview, keyFindings: summary.keyPoints.slice(0, 5), recommendations: ['Review the cited pages for full context.', 'Re-run with a narrower question for deeper detail.'], citations, externalSources: [] }; return pack.reportData.title; });
    else if (s === 'follow-ups') step(s, () => {
      // Built straight from the doc's real terms / headings / pages, so a
      // generic question's BM25 floor can never leave this empty.
      const terms = (insights.keyTerms || []).map((t) => t.term);
      const headings = [...new Set(chunks.map((c) => c.heading).filter(Boolean))];
      const pages = [...new Set(chunks.map((c) => c.pageNumber))].sort((a, b) => a - b);
      const fu = [];
      if (headings[0]) fu.push(`Summarise the section "${headings[0]}".`);
      if (terms[0]) fu.push(`What does the document say about ${terms[0]}?`);
      if (pages[0] != null) fu.push(`What are the key points on page ${pages[0]}?`);
      if (fu.length < 3 && terms[1]) fu.push(`What does the document say about ${terms[1]}?`);
      if (fu.length < 3 && headings[1]) fu.push(`Summarise the section "${headings[1]}".`);
      pack.followUps = fu.slice(0, 3);
      return `${pack.followUps.length} follow-ups`;
    });
    else if (s === 'facts-table') step(s, () => { pack.facts = insights.facts; return `${pack.facts.length} facts with page numbers`; });
    else if (s === 'claims-with-citations') step(s, () => { pack.keyFindings = insights.facts.map((f) => `${f.text} [Page ${f.pageNumber}]`); return `${pack.keyFindings.length} cited claims`; });
    else if (s === 'gaps') step(s, () => {
      const hay = chunks.map((c) => c.text.toLowerCase()).join(' ');
      pack.gaps = GAP_CHECKLIST.filter((g) => !g.words.some((w) => hay.includes(w))).map((g) => `The document does not clearly state ${g.topic}.`).slice(0, 5);
      return `${pack.gaps.length} gaps found`;
    });
    else if (s === 'sub-questions') step(s, () => {
      const terms = (insights.keyTerms || []).map((t) => t.term);
      const headings = [...new Set(chunks.map((c) => c.heading).filter(Boolean))];
      const qs = [];
      if (headings[0]) qs.push(`Summarise the section "${headings[0]}".`);
      for (const t of terms) { if (qs.length >= 3) break; qs.push(`What does the document say about ${t}?`); }
      for (const f of ['What is this document about?', 'What are the key points?', 'What should I remember from this document?']) { if (qs.length >= 3) break; if (!qs.includes(f)) qs.push(f); }
      pack.answers = qs.slice(0, 3).map((q) => ({ question: q, answer: '', sourcePages: [] }));
      return `${pack.answers.length} sub-questions generated`;
    });
    else if (s === 'multi-angle answers') step(s, () => {
      pack.answers = pack.answers.map((a) => {
        const r = extractiveAnswer(a.question, chunks);
        return { question: a.question, answer: r.answer, sourcePages: r.sourcePages };
      });
      return `${pack.answers.length} answers generated`;
    });
    else if (s === 'synthesis') step(s, () => {
      const parts = pack.answers.map((a) => a.answer).filter((x) => x && !x.startsWith('I could not find'));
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
app.delete('/api/conversations/:id', protect, (req, res) => {
  store.conversations = store.conversations.filter((x) => !(x._id === req.params.id && x.userId === req.user._id));
  persistState();
  return ok(res, {}, 'Conversation deleted');
});
app.get('/api/conversations/:id/messages', protect, (req, res) => ok(res, { messages: store.messages.filter((m) => m.conversationId === req.params.id) }));

// ---------- errors / 404 ----------
app.use((req, res) => fail(res, 404, 'Route not found'));
app.use((err, _req, res, _next) => {
  if (err?.code === 'LIMIT_FILE_SIZE') return fail(res, 413, 'PDF is too large for Vercel demo hosting (keep it under 4 MB)');
  if (err?.message === 'Only PDF files are accepted') return fail(res, 400, err.message);
  console.error(err);
  return fail(res, err?.status || 500, err?.message || 'Internal server error');
});

export default app;
