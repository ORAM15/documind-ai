/**
 * DocuMind AI — Phase 4 Integration Test: RAG, Embeddings & Vector Search
 *
 * Gemini API calls are stubbed via _overrides on each service module.
 * No real API key is needed. All chunking, indexing, and routing is real.
 *
 * Run:  node tests/rag.test.js
 */

import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

// ─── Env setup BEFORE importing app / services ───────────────────────────────
process.env.PORT           = '5097';
process.env.NODE_ENV       = 'test';
process.env.JWT_SECRET     = 'test-secret-key-for-tests-only-32chars-xx';
process.env.JWT_EXPIRES_IN = '1d';
process.env.CLIENT_URL     = 'http://localhost:5173';
process.env.GEMINI_API_KEY = 'test-stub-key-not-real';

const __dirname  = path.dirname(fileURLToPath(import.meta.url));
const UPLOAD_DIR = path.resolve(__dirname, '../uploads/rag-test-tmp');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
process.env.UPLOAD_DIR    = UPLOAD_DIR;
process.env.MAX_FILE_SIZE = '52428800';

// ─── Import services + app (order matters — services must be imported first) ──
import { _overrides as embOverrides } from '../src/services/embedding.service.js';
import { _overrides as ragOverrides  } from '../src/services/rag.service.js';
import { _overrides as retOverrides  } from '../src/services/retrieval.service.js';
import { chunkDocument, DEFAULT_CHUNK_SIZE } from '../src/services/chunking.service.js';
import { DocumentChunk } from '../src/models/DocumentChunk.js';
import app from '../src/app.js';

// ─── Inject stubs via the _overrides objects ─────────────────────────────────

const FAKE_EMBEDDING = Array.from({ length: 768 }, (_, i) => i * 0.001);
const FAKE_ANSWER    = 'This document is about DocuMind AI testing.';

// Stub embeddings so no Gemini API call happens
embOverrides.embedTexts = async (texts) => texts.map(() => [...FAKE_EMBEDDING]);
embOverrides.embedQuery = async () => [...FAKE_EMBEDDING];

// Stub RAG answer
ragOverrides.askDocument = async ({ question, documentId, userId }) => ({
  answer:      FAKE_ANSWER,
  sourcePages: [1],
  chunks:      [{ pageNumber: 1, chunkIndex: 0, text: 'test chunk', score: 0.9 }],
  hasEvidence: true,
});

// Stub vector search to use a simple DB query (no Atlas needed)
// IMPORTANT: filters by BOTH documentId AND userId to enforce ownership
retOverrides.retrieveRelevantChunks = async (query, documentId, userId, topK = 5) => {
  const chunks = await DocumentChunk.find({
    documentId: new mongoose.Types.ObjectId(documentId),
    userId:     new mongoose.Types.ObjectId(userId),
  })
    .select('text pageNumber chunkIndex')
    .limit(topK)
    .lean();
  if (chunks.length === 0) {
    // No chunks found — could be wrong owner or unindexed
    // Throw so the caller gets 422 (unindexed) or the ownership check upstream catches it
    throw new Error('No chunks found for this document / user combination');
  }
  return chunks.map((c) => ({ ...c, score: 0.9 }));
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

const BASE = 'http://localhost:5097';
let mongod, server;

const req = async (method, url, body, token) => {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const response = await fetch(`${BASE}${url}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await response.json().catch(() => ({}));
  return { status: response.status, body: json };
};

const upload = async (url, fieldName, filename, fileBuffer, token) => {
  const form = new FormData();
  const blob = new Blob([fileBuffer], { type: 'application/pdf' });
  form.append(fieldName, blob, filename);
  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const response = await fetch(`${BASE}${url}`, { method: 'POST', headers, body: form });
  const json = await response.json().catch(() => ({}));
  return { status: response.status, body: json };
};

// Minimal valid single-page PDF containing `text`
const makePdf = (text = 'DocuMind AI Phase 4 RAG test content') => {
  const safe = text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const obj1 = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
  const obj2 = '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n';
  const obj3 = '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n';
  const streamContent = `BT /F1 12 Tf 72 720 Td (${safe}) Tj ET`;
  const obj4 = `4 0 obj\n<< /Length ${streamContent.length} >>\nstream\n${streamContent}\nendstream\nendobj\n`;
  const obj5 = '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n';
  const header = '%PDF-1.4\n';
  const body   = obj1 + obj2 + obj3 + obj4 + obj5;
  const offsets = [];
  let pos = header.length;
  for (const o of [obj1, obj2, obj3, obj4, obj5]) { offsets.push(pos); pos += o.length; }
  const xrefOffset = header.length + body.length;
  let xref = 'xref\n' + `0 ${offsets.length + 1}\n` + '0000000000 65535 f \n';
  for (const o of offsets) xref += `${String(o).padStart(10, '0')} 00000 n \n`;
  const trailer = `trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(header + body + xref + trailer, 'binary');
};

// ─── Assertions ───────────────────────────────────────────────────────────────

let passed = 0, failed = 0;
const pass = (label) => { passed++; console.log(`  ✅  ${label}`); };
const fail = (label, got, expected) => {
  failed++;
  console.error(`  ❌  ${label}`);
  if (expected !== undefined) {
    console.error(`      Expected: ${JSON.stringify(expected)}`);
    console.error(`      Got:      ${JSON.stringify(got)}`);
  }
};
const expect = (label, actual, predicate, expected) =>
  predicate(actual) ? pass(label) : fail(label, actual, expected);

// ─── Setup / Teardown ─────────────────────────────────────────────────────────

const setup = async () => {
  mongod = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongod.getUri();
  await mongoose.connect(mongod.getUri());
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(5097, resolve));
  console.log('🧪 Phase 4 test server started on port 5097 (in-memory MongoDB)\n');
};

const teardown = async () => {
  try { fs.rmSync(UPLOAD_DIR, { recursive: true, force: true }); } catch {}
  await mongoose.connection.dropDatabase();
  await mongoose.connection.close();
  await mongod.stop();
  server.close();
  console.log('\n🧹 Cleanup complete');
};

const registerAndLogin = async (suffix = '') => {
  const email = `rag${suffix}@test.com`;
  await req('POST', '/api/auth/register', {
    name: `RAG User ${suffix}`, email, password: 'Password1!', confirmPassword: 'Password1!',
  });
  const login = await req('POST', '/api/auth/login', { email, password: 'Password1!' });
  return login.body?.data?.token;
};

// ─── Test: Chunking service (pure unit) ──────────────────────────────────────

const testChunkingService = () => {
  console.log('\n🔪 Suite: Chunking Service (unit)\n');

  const pages = [
    { pageNumber: 1, text: 'Hello world. '.repeat(100) },
    { pageNumber: 2, text: 'Second page content. '.repeat(50) },
    { pageNumber: 3, text: '' }, // empty — should be skipped
  ];

  const chunks = chunkDocument({ documentId: 'doc1', userId: 'user1', pages });

  expect('Produces chunks', chunks.length, (n) => n > 0, '>0');
  expect('Skips empty pages', chunks.every(c => c.pageNumber !== 3), (b) => b, true);
  expect('All chunks have text', chunks.every(c => c.text.length > 0), (b) => b, true);
  expect('Chunks are 1-indexed by page', chunks.every(c => c.pageNumber >= 1), (b) => b, true);
  expect('chunkIndex is sequential', chunks.every((c, i) => c.chunkIndex === i), (b) => b, true);
  expect('metadata.wordCount present', chunks.every(c => c.metadata?.wordCount >= 0), (b) => b, true);
  expect('No chunk >150% of chunk size', chunks.every(c => c.text.length <= DEFAULT_CHUNK_SIZE * 1.5), (b) => b, true);

  // Edge cases
  const empty = chunkDocument({ documentId: 'x', userId: 'u', pages: [] });
  expect('Empty pages → 0 chunks', empty.length, (n) => n === 0, 0);

  const onlyEmpty = chunkDocument({ documentId: 'x', userId: 'u', pages: [{ pageNumber: 1, text: '' }] });
  expect('Only empty pages → 0 chunks', onlyEmpty.length, (n) => n === 0, 0);
};

// ─── Test: Upload + Index ─────────────────────────────────────────────────────

const testIndexing = async (token) => {
  console.log('\n📦 Suite: Document Upload & Indexing\n');

  const pdf = makePdf('DocuMind AI is an autonomous multi-agent PDF intelligence platform. '.repeat(10));
  const { status: upStatus, body: upBody } = await upload('/api/documents/upload', 'pdf', 'rag.pdf', pdf, token);
  expect('Upload returns 201', upStatus, (s) => s === 201, 201);

  const docId = upBody?.data?.document?._id;
  expect('Got document ID', !!docId, (b) => b, true);
  if (!docId) return null;

  expect('extractionStatus is extracted', upBody?.data?.document?.extractionStatus, (s) => s === 'extracted', 'extracted');

  // Index
  const { status: idxStatus, body: idxBody } = await req('POST', `/api/documents/${docId}/index`, null, token);
  expect('POST /index returns 200', idxStatus, (s) => s === 200, 200);
  expect('chunkCount > 0', idxBody?.data?.chunkCount, (n) => n > 0, '>0');

  // Verify DB
  const dbCount = await DocumentChunk.countDocuments({ documentId: new mongoose.Types.ObjectId(docId) });
  expect('DB chunk count matches', dbCount, (n) => n === idxBody?.data?.chunkCount, idxBody?.data?.chunkCount);

  // Re-index (idempotent — old chunks replaced)
  const { status: rIdx, body: rIdxBody } = await req('POST', `/api/documents/${docId}/index`, null, token);
  expect('Re-index returns 200', rIdx, (s) => s === 200, 200);
  const afterReIdx = await DocumentChunk.countDocuments({ documentId: new mongoose.Types.ObjectId(docId) });
  expect('Re-index replaces chunks', afterReIdx, (n) => n === rIdxBody?.data?.chunkCount, rIdxBody?.data?.chunkCount);

  // Update Document chunkCount
  const { body: docBody } = await req('GET', `/api/documents/${docId}`, null, token);
  expect('Document chunkCount updated', docBody?.data?.document?.chunkCount, (n) => n > 0, '>0');

  return docId;
};

// ─── Test: Indexing errors ────────────────────────────────────────────────────

const testIndexErrors = async (token1, token2, docId) => {
  console.log('\n🚫 Suite: Indexing Error Cases\n');

  const { status: s1 } = await req('POST', '/api/documents/not-valid-id/index', null, token1);
  expect('Invalid ObjectId → 400', s1, (s) => s === 400, 400);

  if (docId) {
    const { status: s2 } = await req('POST', `/api/documents/${docId}/index`, null, token2);
    expect("Other user's doc → 404", s2, (s) => s === 404, 404);

    const { status: s3 } = await req('POST', `/api/documents/${docId}/index`, null, null);
    expect('No auth → 401', s3, (s) => s === 401, 401);
  }
};

// ─── Test: POST /api/ai/ask ───────────────────────────────────────────────────

const testAsk = async (token, docId) => {
  console.log('\n🤖 Suite: POST /api/ai/ask\n');

  // Valid ask
  const { status, body } = await req('POST', '/api/ai/ask', {
    documentId: docId,
    question: 'What is DocuMind AI?',
  }, token);
  expect('POST /ai/ask returns 200', status, (s) => s === 200, 200);
  expect('Has answer string', typeof body?.data?.answer, (t) => t === 'string', 'string');
  expect('Has sourcePages array', Array.isArray(body?.data?.sourcePages), (b) => b, true);
  expect('Has sources array', Array.isArray(body?.data?.sources), (b) => b, true);
  expect('Has hasEvidence boolean', typeof body?.data?.hasEvidence, (t) => t === 'boolean', 'boolean');

  // With optional topK
  const { status: s2 } = await req('POST', '/api/ai/ask', {
    documentId: docId, question: 'Explain the pipeline.', topK: 3,
  }, token);
  expect('topK param accepted → 200', s2, (s) => s === 200, 200);

  // Validation errors
  const { status: s3 } = await req('POST', '/api/ai/ask', { documentId: docId }, token);
  expect('Missing question → 400', s3, (s) => s === 400, 400);

  const { status: s4 } = await req('POST', '/api/ai/ask', { question: 'test?' }, token);
  expect('Missing documentId → 400', s4, (s) => s === 400, 400);

  const { status: s5 } = await req('POST', '/api/ai/ask', { documentId: 'bad', question: 'test?' }, token);
  expect('Invalid documentId → 400', s5, (s) => s === 400, 400);

  const { status: s6 } = await req('POST', '/api/ai/ask', {
    documentId: docId, question: 'test?',
  }, null);
  expect('No auth → 401', s6, (s) => s === 401, 401);
};

// ─── Test: POST /api/ai/search ────────────────────────────────────────────────

const testSearch = async (token, docId) => {
  console.log('\n🔍 Suite: POST /api/ai/search\n');

  const { status, body } = await req('POST', '/api/ai/search', {
    documentId: docId, query: 'RAG pipeline',
  }, token);
  expect('POST /ai/search returns 200', status, (s) => s === 200, 200);
  expect('Has results array', Array.isArray(body?.data?.results), (b) => b, true);
  expect('Has resultCount number', typeof body?.data?.resultCount, (t) => t === 'number', 'number');
  expect('Has query echo', body?.data?.query, (q) => q === 'RAG pipeline', 'RAG pipeline');
  expect('Results have pageNumber', body?.data?.results?.every(r => r.pageNumber >= 1), (b) => b !== false, true);

  // Validation
  const { status: s2 } = await req('POST', '/api/ai/search', { documentId: docId }, token);
  expect('Missing query → 400', s2, (s) => s === 400, 400);

  const { status: s3 } = await req('POST', '/api/ai/search', {
    documentId: docId, query: 'test',
  }, null);
  expect('No auth → 401', s3, (s) => s === 401, 401);
};

// ─── Test: Ownership on AI endpoints ─────────────────────────────────────────

const testAiOwnership = async (token1, token2, docId) => {
  console.log('\n🔒 Suite: AI Endpoint Ownership\n');

  const { status: s1 } = await req('POST', '/api/ai/ask', {
    documentId: docId, question: 'Who owns this?',
  }, token2);
  expect("User 2 ask on user 1's doc → 404 or 422", s1, (s) => s === 404 || s === 422, '404 or 422');

  const { status: s2 } = await req('POST', '/api/ai/search', {
    documentId: docId, query: 'ownership',
  }, token2);
  expect("User 2 search on user 1's doc → 404 or 422", s2, (s) => s === 404 || s === 422, '404 or 422');
};

// ─── Test: Ask on unindexed doc ───────────────────────────────────────────────

const testUnindexed = async (token) => {
  console.log('\n📭 Suite: Unindexed Document\n');

  const pdf = makePdf('Unindexed document, should not answer questions');
  const { body } = await upload('/api/documents/upload', 'pdf', 'unindexed.pdf', pdf, token);
  const docId = body?.data?.document?._id;
  if (!docId) { fail('Could not create unindexed document for test'); return; }

  const { status } = await req('POST', '/api/ai/ask', {
    documentId: docId, question: 'What is this?',
  }, token);
  expect('Ask on unindexed doc → 422', status, (s) => s === 422, 422);
};

// ─── Test: Delete removes chunks ──────────────────────────────────────────────

const testDeleteCleansChunks = async (token) => {
  console.log('\n🗑️  Suite: Delete Removes Associated Chunks\n');

  const pdf = makePdf('Document to verify chunk cleanup on delete. DocuMind AI platform. '.repeat(10));
  const { body } = await upload('/api/documents/upload', 'pdf', 'todelete.pdf', pdf, token);
  const docId = body?.data?.document?._id;
  if (!docId) { fail('Could not create document for delete test'); return; }

  await req('POST', `/api/documents/${docId}/index`, null, token);
  const docObjId = new mongoose.Types.ObjectId(docId);
  const before = await DocumentChunk.countDocuments({ documentId: docObjId });
  expect('Chunks exist before delete', before, (n) => n > 0, '>0');

  await req('DELETE', `/api/documents/${docId}`, null, token);
  const after = await DocumentChunk.countDocuments({ documentId: docObjId });
  expect('Chunks removed after delete', after, (n) => n === 0, 0);
};

// ─── Test: Phase 3 upload still works ────────────────────────────────────────

const testPhase3Regression = async (token) => {
  console.log('\n🔁 Suite: Phase 3 Upload Regression\n');

  const pdf = makePdf('Regression test for Phase 3 upload and extraction');
  const { status, body } = await upload('/api/documents/upload', 'pdf', 'regression.pdf', pdf, token);
  expect('Upload returns 201', status, (s) => s === 201, 201);
  expect('extractionStatus extracted', body?.data?.document?.extractionStatus, (s) => s === 'extracted', 'extracted');
  expect('status ready', body?.data?.document?.status, (s) => s === 'ready', 'ready');
  expect('No filePath exposed', body?.data?.document?.filePath, (p) => p === undefined, undefined);
  expect('pageCount >= 1', body?.data?.document?.metadata?.pageCount, (n) => n >= 1, '>=1');
};

// ─── Main ─────────────────────────────────────────────────────────────────────

const run = async () => {
  await setup();

  try {
    const token1 = await registerAndLogin('1');
    const token2 = await registerAndLogin('2');

    // Unit test (no server needed)
    testChunkingService();

    // Phase 3 regression
    await testPhase3Regression(token1);

    // Phase 4 integration
    const docId = await testIndexing(token1);
    await testIndexErrors(token1, token2, docId);

    if (docId) {
      await testAsk(token1, docId);
      await testSearch(token1, docId);
      await testAiOwnership(token1, token2, docId);
    } else {
      console.error('\n⚠️  Skipping AI suites — indexing failed\n');
    }

    await testUnindexed(token1);
    await testDeleteCleansChunks(token1);

  } finally {
    await teardown();
  }

  console.log(`\n${'─'.repeat(50)}`);
  console.log(`📊 Results: ${passed} passed, ${failed} failed`);
  console.log('─'.repeat(50));

  if (failed > 0) {
    console.error(`\n❌ ${failed} test(s) failed`);
    process.exit(1);
  } else {
    console.log('\n✅ All Phase 4 tests passed!');
  }
};

run().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
