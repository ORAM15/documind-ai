/**
 * DocuMind AI — Phase 3 Integration Test: PDF Upload & Text Extraction
 *
 * Tests all document endpoints, file signature validation, extraction,
 * ownership rules, and security controls using an in-memory MongoDB instance.
 *
 * Run:  node tests/pdf.test.js
 *
 * Note: Uses minimal synthetic PDFs generated in-memory — no external files needed.
 */

import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

// ─── Env setup BEFORE importing app ──────────────────────────────────────────
process.env.PORT           = '5098';
process.env.NODE_ENV       = 'test';
process.env.JWT_SECRET     = 'test-secret-key-for-tests-only-32chars-xx';
process.env.JWT_EXPIRES_IN = '1d';
process.env.CLIENT_URL     = 'http://localhost:5173';

// Point uploads to a temp dir so tests stay isolated
const __dirname  = path.dirname(fileURLToPath(import.meta.url));
const UPLOAD_DIR = path.resolve(__dirname, '../uploads/test-tmp');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

process.env.UPLOAD_DIR    = UPLOAD_DIR;
process.env.MAX_FILE_SIZE = '52428800';

import app from '../src/app.js';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const BASE = 'http://localhost:5098';

let mongod;
let server;

/** Make a JSON request. Returns { status, body }. */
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

/** Make a multipart/form-data request with file upload. Returns { status, body }. */
const upload = async (url, fieldName, filename, fileBuffer, token, mimeType = 'application/pdf') => {
  const { FormData, Blob } = await import('node:buffer').then(() => globalThis);

  const form = new FormData();
  const blob = new Blob([fileBuffer], { type: mimeType });
  form.append(fieldName, blob, filename);

  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const response = await fetch(`${BASE}${url}`, {
    method: 'POST',
    headers,
    body: form,
  });

  const json = await response.json().catch(() => ({}));
  return { status: response.status, body: json };
};

/** Upload multiple files using the /upload-multiple endpoint. */
const uploadMultiple = async (url, fieldName, files, token) => {
  const { FormData, Blob } = await import('node:buffer').then(() => globalThis);

  const form = new FormData();
  for (const { filename, buffer, mimeType = 'application/pdf' } of files) {
    const blob = new Blob([buffer], { type: mimeType });
    form.append(fieldName, blob, filename);
  }

  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const response = await fetch(`${BASE}${url}`, {
    method: 'POST',
    headers,
    body: form,
  });

  const json = await response.json().catch(() => ({}));
  return { status: response.status, body: json };
};

// ─── Synthetic PDF Factory ────────────────────────────────────────────────────

/**
 * Generate a minimal but valid single-page PDF with the given text content.
 * This is a hand-crafted binary PDF — no library needed.
 *
 * The PDF contains:
 *   - Catalog, Pages, Page objects
 *   - A BT/ET text block with the provided text string
 *   - A valid cross-reference table and trailer
 */
const makePdf = (text = 'Hello DocuMind') => {
  // Escape special PDF characters
  const safe = text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

  const obj1 = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
  const obj2 = '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n';
  const obj3 = '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792]\n   /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n';
  const streamContent = `BT /F1 12 Tf 72 720 Td (${safe}) Tj ET`;
  const obj4 = `4 0 obj\n<< /Length ${streamContent.length} >>\nstream\n${streamContent}\nendstream\nendobj\n`;
  const obj5 = '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n';

  const header = '%PDF-1.4\n';
  const body   = obj1 + obj2 + obj3 + obj4 + obj5;

  // Cross-reference table
  const offsets = [];
  let pos = header.length;
  for (const obj of [obj1, obj2, obj3, obj4, obj5]) {
    offsets.push(pos);
    pos += obj.length;
  }

  const xrefOffset = header.length + body.length;

  let xref = 'xref\n';
  xref += `0 ${offsets.length + 1}\n`;
  xref += '0000000000 65535 f \n';
  for (const o of offsets) {
    xref += `${String(o).padStart(10, '0')} 00000 n \n`;
  }

  const trailer =
    `trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\n` +
    `startxref\n${xrefOffset}\n%%EOF`;

  return Buffer.from(header + body + xref + trailer, 'binary');
};

/** A file that starts with valid PDF signature but has corrupt body. */
const makeCorruptPdf = () =>
  Buffer.concat([
    Buffer.from('%PDF-1.4\n'),
    Buffer.from('CORRUPTED DATA THAT IS NOT VALID PDF CONTENT ☠️'),
  ]);

/** A file with no PDF signature at all. */
const makeFakePdf = () => Buffer.from('This is definitely not a PDF file!');

// ─── Assertion helpers ───────────────────────────────────────────────────────

let passed = 0;
let failed = 0;

const pass = (label) => { passed++; console.log(`  ✅  ${label}`); };
const fail = (label, got, expected) => {
  failed++;
  console.error(`  ❌  ${label}`);
  if (expected !== undefined) {
    console.error(`      Expected: ${JSON.stringify(expected)}`);
    console.error(`      Got:      ${JSON.stringify(got)}`);
  }
};

const expect = (label, actual, predicate, expected) => {
  if (predicate(actual)) pass(label);
  else fail(label, actual, expected);
};

// ─── Setup / Teardown ────────────────────────────────────────────────────────

const setup = async () => {
  mongod = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongod.getUri();
  await mongoose.connect(mongod.getUri());
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(5098, resolve));
  console.log('🧪 Phase 3 test server started on port 5098 (in-memory MongoDB)\n');
};

const teardown = async () => {
  // Clean up test uploads dir
  try {
    fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
  } catch {}

  await mongoose.connection.dropDatabase();
  await mongoose.connection.close();
  await mongod.stop();
  server.close();
  console.log('\n🧹 Cleanup complete');
};

// ─── Helpers: register + login ────────────────────────────────────────────────

const registerAndLogin = async (suffix = '') => {
  const email = `user${suffix}@pdf-test.com`;
  await req('POST', '/api/auth/register', {
    name: `User ${suffix}`,
    email,
    password: 'Password1!',
    confirmPassword: 'Password1!',
  });
  const login = await req('POST', '/api/auth/login', {
    email,
    password: 'Password1!',
  });
  return login.body?.data?.token;
};

// ─── Test Suites ──────────────────────────────────────────────────────────────

const testSingleUpload = async (token) => {
  console.log('\n📄 Suite: Single PDF Upload\n');

  const pdf = makePdf('Phase 3 single upload test content');

  const { status, body } = await upload('/api/documents/upload', 'pdf', 'test.pdf', pdf, token);
  expect('POST /upload returns 201', status, (s) => s === 201, 201);
  expect('Response has document', body?.data?.document, (d) => d != null, 'document object');
  expect('status is ready', body?.data?.document?.status, (s) => s === 'ready', 'ready');
  expect('extractionStatus is extracted', body?.data?.document?.extractionStatus, (s) => s === 'extracted', 'extracted');
  expect('filePath not exposed', body?.data?.document?.filePath, (p) => p === undefined, 'undefined');
  expect('pageCount is 1', body?.data?.document?.metadata?.pageCount, (n) => n >= 1, '>=1');

  return body?.data?.document?._id;
};

const testLegacyUpload = async (token) => {
  console.log('\n📄 Suite: Legacy POST / Upload\n');

  const pdf = makePdf('Legacy route test');
  const { status, body } = await upload('/api/documents', 'pdf', 'legacy.pdf', pdf, token);
  expect('POST /api/documents returns 201', status, (s) => s === 201, 201);
  expect('Document created', body?.data?.document?._id, (id) => !!id, 'some id');
};

const testMultipleUpload = async (token) => {
  console.log('\n📄 Suite: Multiple PDF Upload\n');

  const files = [
    { filename: 'doc1.pdf', buffer: makePdf('First document content') },
    { filename: 'doc2.pdf', buffer: makePdf('Second document content') },
    { filename: 'doc3.pdf', buffer: makePdf('Third document content') },
  ];

  const { status, body } = await uploadMultiple('/api/documents/upload-multiple', 'pdfs', files, token);
  expect('POST /upload-multiple returns 207', status, (s) => s === 207, 207);
  expect('3 documents processed', body?.data?.documents?.length, (n) => n === 3, 3);
  expect('No errors', body?.data?.errors?.length, (n) => n === 0, 0);
};

const testListDocuments = async (token) => {
  console.log('\n📋 Suite: List Documents\n');

  const { status, body } = await req('GET', '/api/documents', null, token);
  expect('GET /api/documents returns 200', status, (s) => s === 200, 200);
  expect('Has documents array', Array.isArray(body?.data?.documents), (b) => b === true, true);
  expect('Has pagination', body?.data?.pagination, (p) => p != null, 'pagination object');
  expect('No filePath in list', body?.data?.documents?.every((d) => !d.filePath), (b) => b === true, true);
  expect('No extractedPages in list', body?.data?.documents?.every((d) => !d.extractedPages), (b) => b === true, true);
};

const testGetDocument = async (token, docId) => {
  console.log('\n🔍 Suite: Get Document\n');

  const { status, body } = await req('GET', `/api/documents/${docId}`, null, token);
  expect('GET /:id returns 200', status, (s) => s === 200, 200);
  expect('Document id matches', body?.data?.document?._id, (id) => id === docId, docId);
  expect('No filePath exposed', body?.data?.document?.filePath, (p) => p === undefined, 'undefined');
  expect('No extractedPages in detail', body?.data?.document?.extractedPages, (p) => p === undefined, 'undefined');
};

const testGetDocumentText = async (token, docId) => {
  console.log('\n📝 Suite: Get Document Text\n');

  const { status, body } = await req('GET', `/api/documents/${docId}/text`, null, token);
  expect('GET /:id/text returns 200', status, (s) => s === 200, 200);
  expect('Has text field', typeof body?.data?.text, (t) => t === 'string', 'string');
  expect('Has pageCount', body?.data?.pageCount, (n) => n >= 1, '>=1');
  expect('Has wordCount', body?.data?.wordCount, (n) => n >= 0, '>=0');
  expect('Text contains expected content', body?.data?.text, (t) => t.includes('Phase 3'), 'contains "Phase 3"');
};

const testGetDocumentPage = async (token, docId) => {
  console.log('\n📃 Suite: Get Document Page\n');

  const { status, body } = await req('GET', `/api/documents/${docId}/pages/1`, null, token);
  expect('GET /:id/pages/1 returns 200', status, (s) => s === 200, 200);
  expect('Page has pageNumber=1', body?.data?.page?.pageNumber, (n) => n === 1, 1);
  expect('Page has text', typeof body?.data?.page?.text, (t) => t === 'string', 'string');
  expect('Page has wordCount', body?.data?.page?.wordCount, (n) => n >= 0, '>=0');

  const { status: s404 } = await req('GET', `/api/documents/${docId}/pages/9999`, null, token);
  expect('Non-existent page returns 404', s404, (s) => s === 404, 404);

  const { status: sBad } = await req('GET', `/api/documents/${docId}/pages/0`, null, token);
  expect('Page 0 returns 400', sBad, (s) => s === 400, 400);
};

const testInvalidFileUpload = async (token) => {
  console.log('\n🚫 Suite: Invalid File Uploads\n');

  // Non-PDF MIME type (txt file)
  const { status: s1 } = await upload('/api/documents/upload', 'pdf', 'evil.txt',
    Buffer.from('not a pdf'), token, 'text/plain');
  expect('Non-PDF MIME rejected → 400', s1, (s) => s === 400, 400);

  // File has PDF name but wrong magic bytes
  const { status: s2, body: b2 } = await upload('/api/documents/upload', 'pdf', 'fake.pdf',
    makeFakePdf(), token, 'application/pdf');
  expect('Invalid PDF signature rejected → 422', s2, (s) => s === 422, 422);

  // No file at all
  const form = new FormData();
  const noFileRes = await fetch(`${BASE}/api/documents/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  expect('No file → 400', noFileRes.status, (s) => s === 400, 400);
};

const testOwnershipEnforcement = async (token1, token2, docId) => {
  console.log('\n🔒 Suite: Ownership Enforcement\n');

  const { status: s1 } = await req('GET', `/api/documents/${docId}`, null, token2);
  expect("User 2 cannot GET user 1's document → 404", s1, (s) => s === 404, 404);

  const { status: s2 } = await req('GET', `/api/documents/${docId}/text`, null, token2);
  expect("User 2 cannot GET user 1's text → 404", s2, (s) => s === 404, 404);

  const { status: s3 } = await req('GET', `/api/documents/${docId}/pages/1`, null, token2);
  expect("User 2 cannot GET user 1's page → 404", s3, (s) => s === 404, 404);

  const { status: s4 } = await req('DELETE', `/api/documents/${docId}`, null, token2);
  expect("User 2 cannot DELETE user 1's document → 404", s4, (s) => s === 404, 404);
};

const testUnauthenticatedAccess = async () => {
  console.log('\n🔐 Suite: Unauthenticated Access\n');

  const { status: s1 } = await req('GET', '/api/documents', null, null);
  expect('List without auth → 401', s1, (s) => s === 401, 401);

  const { status: s2 } = await upload('/api/documents/upload', 'pdf', 'x.pdf', makePdf(), null);
  expect('Upload without auth → 401', s2, (s) => s === 401, 401);
};

const testDeleteDocument = async (token, docId) => {
  console.log('\n🗑️  Suite: Delete Document\n');

  const { status, body } = await req('DELETE', `/api/documents/${docId}`, null, token);
  expect('DELETE /:id returns 200', status, (s) => s === 200, 200);

  const { status: s2 } = await req('GET', `/api/documents/${docId}`, null, token);
  expect('Deleted document not found → 404', s2, (s) => s === 404, 404);
};

const testCorruptPdf = async (token) => {
  console.log('\n💥 Suite: Corrupt PDF Handling\n');

  const corrupt = makeCorruptPdf();
  const { status, body } = await upload('/api/documents/upload', 'pdf', 'corrupt.pdf', corrupt, token);
  // Corrupt PDF passes signature check but fails extraction → 422
  expect('Corrupt PDF returns 422', status, (s) => s === 422, 422);
};

const testInvalidMongoId = async (token) => {
  console.log('\n🆔 Suite: Invalid MongoDB ID\n');

  const { status } = await req('GET', '/api/documents/not-a-valid-id', null, token);
  expect('Invalid ObjectId → 400', status, (s) => s === 400, 400);
};

// ─── Main ─────────────────────────────────────────────────────────────────────

const run = async () => {
  await setup();

  try {
    const token1 = await registerAndLogin('1');
    const token2 = await registerAndLogin('2');

    // Single upload — reuse docId across related suites
    const docId = await testSingleUpload(token1);
    await testLegacyUpload(token1);
    await testMultipleUpload(token1);
    await testListDocuments(token1);

    if (docId) {
      await testGetDocument(token1, docId);
      await testGetDocumentText(token1, docId);
      await testGetDocumentPage(token1, docId);
      await testOwnershipEnforcement(token1, token2, docId);
      await testDeleteDocument(token1, docId);
    } else {
      console.error('\n⚠️  Skipping doc-specific suites (single upload failed)\n');
    }

    await testInvalidFileUpload(token1);
    await testUnauthenticatedAccess();
    await testCorruptPdf(token1);
    await testInvalidMongoId(token1);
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
    console.log('\n✅ All Phase 3 tests passed!');
  }
};

run().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
