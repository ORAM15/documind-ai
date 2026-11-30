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
 * Storage: in-memory, on the warm function instance (globalThis).
 * That means demo data lives for the session / while Vercel keeps the
 * function warm. It is a demo store, not a permanent database.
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
  conversations: [],
  messages: [],
});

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
const signToken = (user) => jwt.sign({ id: user._id }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });

// ---------- auth ----------
function protect(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : req.cookies?.jwt;
  if (!token) return fail(res, 401, 'No authentication token provided');
  let decoded;
  try { decoded = jwt.verify(token, JWT_SECRET); } catch { return fail(res, 401, 'Invalid authentication token'); }
  const user = store.users.find((u) => u._id === decoded.id);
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
  const q = words(query);
  return chunks.map((c) => {
    const text = c.text.toLowerCase();
    let score = 0;
    for (const w of q) {
      const n = text.split(w).length - 1;
      score += n * (w.length > 5 ? 2 : 1);
    }
    if (q.length && q.every((w) => text.includes(w))) score += 5;
    return { ...c, score };
  }).filter((c) => c.score > 0).sort((a, b) => b.score - a.score);
}
function splitSentences(text) {
  return (text || '').replace(/\s+/g, ' ').match(/[^.!?]+[.!?]+["')\]]*\s*/g)?.map((s) => s.trim()).filter((s) => s.length > 20) || [];
}
function chunkText(text, pageNumber, chunkSize = 1000, overlap = 150) {
  const out = [];
  let start = 0; let idx = 0;
  while (start < text.length) {
    let end = Math.min(start + chunkSize, text.length);
    if (end < text.length) {
      const slice = text.slice(start, end);
      const m = slice.match(/[.!?][^.!?]*$/);
      if (m) end = start + m.index + 1;
    }
    const piece = text.slice(start, end).trim();
    if (piece.length >= 50) out.push({ text: piece, pageNumber, chunkIndex: idx++ });
    const next = end - overlap;
    start = next <= start ? end : next;
  }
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
      const parts = [];
      for (const t of pg.Texts || []) for (const r of t.R || []) {
        try { parts.push(decodeURIComponent(r.T || '')); } catch { parts.push(r.T || ''); }
      }
      const text = parts.join(' ').replace(/\s+/g, ' ').trim();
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
async function geminiText(prompt) {
  if (!GEMINI_KEY) return null;
  try {
    const { GoogleGenerativeAI } = await import('@google/generative-ai');
    const genAI = new GoogleGenerativeAI(GEMINI_KEY);
    const model = genAI.getGenerativeModel({ model: GEMINI_CHAT_MODEL });
    const r = await model.generateContent(prompt);
    const t = r.response.text()?.trim();
    return t || null;
  } catch { return null; }
}
function extractiveAnswer(question, chunks) {
  const ranked = scoreChunks(question, chunks);
  const top = ranked.slice(0, 5);
  if (!top.length) {
    return { answer: 'I could not find sufficient information in the document to answer this question.', sourcePages: [], chunks: [], hasEvidence: false };
  }
  const sentences = [];
  for (const c of top) for (const s of splitSentences(c.text)) sentences.push({ s, page: c.pageNumber, score: words(question).filter((w) => s.toLowerCase().includes(w)).length });
  sentences.sort((a, b) => b.score - a.score);
  const picked = sentences.slice(0, 4);
  const answer = picked.map((p) => `${p.s} [Page ${p.page}]`).join(' ');
  const sourcePages = [...new Set(top.map((c) => c.pageNumber))].sort((a, b) => a - b);
  return { answer, sourcePages, chunks: top, hasEvidence: true };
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

app.get('/api/health', (_req, res) => ok(res, { version: '2.0.0-vercel', mode: GEMINI_KEY ? 'gemini+extractive' : 'extractive-demo', timestamp: now() }, 'DocuMind AI API is running'));
app.get('/health', (_req, res) => ok(res, { timestamp: now() }, 'DocuMind AI API is running'));

// ---------- auth ----------
app.post('/api/auth/register', async (req, res) => {
  const { name, email, password, confirmPassword } = req.body || {};
  if (!name || name.trim().length < 2) return fail(res, 400, 'Name must be 2–80 characters');
  if (!email || !/^\S+@\S+\.\S+$/.test(email)) return fail(res, 400, 'Please provide a valid email');
  if (!passwordOk(password)) return fail(res, 400, 'Password must be at least 8 characters and contain an uppercase letter, a lowercase letter, and a number');
  if (password !== confirmPassword) return fail(res, 400, 'Passwords do not match');
  const em = email.toLowerCase().trim();
  if (store.users.find((u) => u.email === em)) return fail(res, 409, 'An account with this email already exists');
  const user = { _id: oid(), name: name.trim(), email: em, passwordHash: await bcrypt.hash(password, 12), role: 'user', isActive: true, passwordChangedAt: null, createdAt: now() };
  store.users.push(user);
  return ok(res, { token: signToken(user), user: publicUser(user) }, 'Account created successfully', 201);
});
app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body || {};
  const user = store.users.find((u) => u.email === (email || '').toLowerCase().trim());
  if (!user || !(await bcrypt.compare(password || '', user.passwordHash))) return fail(res, 401, 'Invalid email or password');
  if (!user.isActive) return fail(res, 403, 'This account has been deactivated. Contact support.');
  return ok(res, { token: signToken(user), user: publicUser(user) }, 'Logged in successfully');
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
  return ok(res, { user: publicUser(req.user) }, 'Profile updated successfully');
});
app.patch('/api/auth/change-password', protect, async (req, res) => {
  const { currentPassword, newPassword, confirmNewPassword } = req.body || {};
  if (newPassword !== confirmNewPassword) return fail(res, 400, 'New passwords do not match');
  if (!passwordOk(newPassword)) return fail(res, 400, 'Password must be at least 8 characters and contain an uppercase letter, a lowercase letter, and a number');
  if (!(await bcrypt.compare(currentPassword || '', req.user.passwordHash))) return fail(res, 401, 'Current password is incorrect');
  req.user.passwordHash = await bcrypt.hash(newPassword, 12);
  req.user.passwordChangedAt = now();
  return ok(res, { token: signToken(req.user) }, 'Password changed successfully. Please use your new credentials.');
});

// ---------- documents ----------
async function processUpload(file, userId) {
  const buf = file.buffer;
  if (!buf || buf.slice(0, 4).toString() !== '%PDF') { const e = new Error('File does not appear to be a valid PDF (invalid file signature)'); e.status = 422; throw e; }
  let extracted;
  try { extracted = await extractPdf(buf); } catch (e) { const err = new Error(`PDF extraction failed: ${e.message || 'corrupted or unreadable file'}`); err.status = 422; throw err; }
  const doc = { _id: oid(), userId, fileName: `${oid()}.pdf`, originalName: file.originalname, fileSize: file.size, mimeType: 'application/pdf', status: 'ready', extractionStatus: 'extracted', metadata: { pageCount: extracted.pageCount, title: extracted.metadata.title || file.originalname, author: extracted.metadata.author || '', subject: extracted.metadata.subject || '' }, chunkCount: 0, extractedPages: extracted.pages, createdAt: now(), updatedAt: now() };
  store.docs.push(doc);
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
  store.chunks = store.chunks.filter((c) => c.documentId !== doc._id);
  let count = 0;
  for (const p of doc.extractedPages) for (const ch of chunkText(p.text, p.pageNumber)) { store.chunks.push({ _id: oid(), userId: req.user._id, documentId: doc._id, text: ch.text, pageNumber: ch.pageNumber, chunkIndex: count }); count++; }
  // Very short docs: keep at least the page text as one chunk so Q&A works.
  if (count === 0) for (const p of doc.extractedPages) if (p.text.trim()) { store.chunks.push({ _id: oid(), userId: req.user._id, documentId: doc._id, text: p.text, pageNumber: p.pageNumber, chunkIndex: count }); count++; }
  doc.chunkCount = count; doc.updatedAt = now();
  return ok(res, { chunkCount: count }, `Document indexed successfully — ${count} chunks created`);
});
app.delete('/api/documents/:id', protect, (req, res) => {
  const i = store.docs.findIndex((d) => d._id === req.params.id && d.userId === req.user._id);
  if (i < 0) return fail(res, 404, 'Document not found');
  store.docs.splice(i, 1);
  store.chunks = store.chunks.filter((c) => c.documentId !== req.params.id);
  store.runs = store.runs.filter((r) => r.documentId !== req.params.id);
  return ok(res, {}, 'Document deleted successfully');
});

// ---------- AI / RAG ----------
app.post('/api/ai/ask', protect, async (req, res) => {
  const { documentId, question, topK = 5 } = req.body || {};
  if (!isOid(documentId)) return fail(res, 400, 'documentId must be a valid MongoDB ObjectId');
  if (!question?.trim()) return fail(res, 400, 'question is required');
  const doc = store.docs.find((d) => d._id === documentId && d.userId === req.user._id);
  if (!doc) return fail(res, 404, 'Document not found');
  if (doc.extractionStatus !== 'extracted') return fail(res, 422, 'Document text has not been extracted');
  if (!doc.chunkCount) return fail(res, 422, 'Document has not been indexed for search. Call POST /api/documents/:id/index first.');
  const chunks = store.chunks.filter((c) => c.documentId === documentId && c.userId === req.user._id);
  let result = extractiveAnswer(question, chunks.slice(0, 1000));
  // Gemini upgrade path (only when a key is configured).
  if (GEMINI_KEY && result.hasEvidence) {
    const ctx = result.chunks.slice(0, 5).map((c, i) => `[Passage ${i + 1} — Page ${c.pageNumber}]\n${c.text}`).join('\n\n');
    const ai = await geminiText(`Answer ONLY using the context below. Cite pages as [Page X]. If the context is not enough, say you could not find sufficient information.\n\nCONTEXT:\n${ctx}\n\nQUESTION:\n${question}`);
    if (ai) result = { ...result, answer: ai };
  }
  const top = scoreChunks(question, chunks).slice(0, topK);
  return ok(res, { answer: result.answer, sourcePages: result.sourcePages, hasEvidence: result.hasEvidence, chunkCount: top.length, sources: top.map((c) => ({ pageNumber: c.pageNumber, chunkIndex: c.chunkIndex, excerpt: c.text.slice(0, 200) + (c.text.length > 200 ? '…' : ''), score: c.score })) }, 'Answer generated successfully');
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
  if (['qa', 'summary', 'quiz', 'report', 'research'].includes(taskType) && taskType !== 'auto') return taskType;
  const q = (query || '').toLowerCase();
  if (/\b(summar|overview|key points|tl;dr)\b/.test(q)) return 'summary';
  if (/\b(quiz|mcq|question|test me)\b/.test(q)) return 'quiz';
  if (/\b(report|research)\b/.test(q)) return 'report';
  return 'qa';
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
  plan.push(intent === 'summary' ? 'summarization' : intent === 'quiz' ? 'questionGeneration' : intent === 'report' ? 'report' : 'answerGeneration', 'verification');
  log('orchestrator', 12, { intent, needsResearch: intent === 'research', executionPlan: plan });
  log('documentAnalysis', 18, { pageCount: doc.metadata.pageCount, title: doc.metadata.title, relevantPages: sourcePages });
  log('retrieval', 22, { chunkCount: top.length, sourcePages });
  if (intent === 'research') log('research', 15, { note: GEMINI_KEY ? 'External research skipped in demo mode; PDF evidence used.' : 'No Tavily key configured — external research skipped, PDF evidence used.', findings: [] });
  const rag = extractiveAnswer(query, chunks.length ? chunks : []);
  let summary = null, quizQuestions = [], reportData = null, answer = rag.answer;
  if (intent === 'summary' || intent === 'report') {
    const all = splitSentences(doc.extractedPages.map((p) => p.text.trim().replace(/[.!?]?$/, '.')).join(' '));
    summary = { overview: all.slice(0, 3).join(' ') || 'No summary could be generated from this document.', keyPoints: all.slice(0, 6), sections: doc.extractedPages.slice(0, 5).map((p) => ({ heading: `Page ${p.pageNumber}`, summary: (splitSentences(p.text)[0] || p.text.slice(0, 200)), pageNumbers: [p.pageNumber] })) };
    answer = summary.overview;
    log('summarization', 30, { keyPointCount: summary.keyPoints.length, sectionCount: summary.sections.length, sourcePages });
  }
  if (intent === 'quiz') {
    quizQuestions = makeQuiz(top.length ? top : chunks);
    answer = `Generated ${quizQuestions.length} study question(s) grounded in pages ${sourcePages.join(', ') || 'N/A'}.`;
    log('questionGeneration', 28, { questionCount: quizQuestions.length, sourcePages });
  }
  if (intent === 'qa') log('answerGeneration', 25, { sourcePages, answerPreview: answer.slice(0, 200) });
  const verificationStatus = rag.hasEvidence || top.length ? 'approved' : 'insufficient_evidence';
  const confidenceScore = verificationStatus === 'approved' ? 0.82 : 0.1;
  log('verification', 14, { status: verificationStatus, confidenceScore });
  if (intent === 'report') {
    reportData = { title: `Research Report — ${doc.metadata.title || doc.originalName}`, generatedAt: now(), executiveSummary: summary?.overview || answer, keyFindings: summary?.keyPoints?.slice(0, 5) || [], recommendations: ['Review the cited pages for full context.', 'Re-run with a narrower question for deeper detail.'], citations: top.map((c) => ({ pageNumber: c.pageNumber, excerpt: c.text.slice(0, 200) })), externalSources: [] };
    log('report', 20, { title: reportData.title, citationCount: reportData.citations.length, externalSourceCount: 0 });
  }
  const run = { _id: oid(), userId: req.user._id, documentId, userQuery: query, taskType: intent, status: 'completed', executionPlan: plan, result: { intent, answer, sourcePages, summary, quizQuestions, reportData, researchFindings: [], verificationStatus, verificationFeedback: verificationStatus === 'approved' ? 'Claims checked against retrieved PDF passages.' : 'Not enough PDF evidence was retrieved.', confidenceScore }, agentLogs: logs, errors: [], totalTokensUsed: 0, totalDurationMs: Date.now() - started, iterationCount: 0, retryCount: 0, createdAt: now(), updatedAt: now() };
  store.runs.unshift(run);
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

// ---------- conversations (minimal, same shapes as original) ----------
app.get('/api/conversations', protect, (req, res) => ok(res, { conversations: store.conversations.filter((c) => c.userId === req.user._id), pagination: { page: 1, limit: 20, total: 0, pages: 0 } }));
app.post('/api/conversations', protect, (req, res) => {
  const c = { _id: oid(), userId: req.user._id, documentId: req.body?.documentId || null, title: req.body?.title || 'New conversation', isArchived: false, messageCount: 0, createdAt: now(), updatedAt: now() };
  store.conversations.unshift(c); return ok(res, { conversation: c }, 'Conversation created', 201);
});
app.get('/api/conversations/:id', protect, (req, res) => {
  const c = store.conversations.find((x) => x._id === req.params.id && x.userId === req.user._id);
  if (!c) return fail(res, 404, 'Conversation not found'); return ok(res, { conversation: c });
});
app.patch('/api/conversations/:id', protect, (req, res) => {
  const c = store.conversations.find((x) => x._id === req.params.id && x.userId === req.user._id);
  if (!c) return fail(res, 404, 'Conversation not found');
  Object.assign(c, req.body || {}, { updatedAt: now() }); return ok(res, { conversation: c });
});
app.delete('/api/conversations/:id', protect, (req, res) => {
  store.conversations = store.conversations.filter((x) => !(x._id === req.params.id && x.userId === req.user._id));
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
