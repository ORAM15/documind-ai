/**
 * DocuMind AI — Phase 2 Integration Test
 *
 * Tests all auth endpoints, ownership rules, and security controls
 * using an in-memory MongoDB instance (no external DB needed).
 *
 * Run:  node tests/auth.test.js
 */

import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import http from 'http';

// --- Configure env BEFORE importing app ---
process.env.PORT          = '5099';
process.env.NODE_ENV      = 'test';
process.env.JWT_SECRET    = 'test-secret-key-for-tests-only-32chars-xx';
process.env.JWT_EXPIRES_IN = '1d';
process.env.CLIENT_URL    = 'http://localhost:5173';
process.env.UPLOAD_DIR    = 'uploads';
process.env.MAX_FILE_SIZE  = '52428800';

import app from '../src/app.js';

// ─── Helpers ─────────────────────────────────────────────────────────────────

let mongod;
let server;
const BASE = 'http://localhost:5099';

const req = async (method, path, body, token) => {
  const url = new URL(path, BASE);
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const response = await fetch(url.toString(), {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  const json = await response.json().catch(() => ({}));
  return { status: response.status, body: json };
};

const pass = (label) => console.log(`  ✅  ${label}`);
const fail = (label, got, expected) => {
  console.error(`  ❌  ${label}`);
  console.error(`      Expected: ${JSON.stringify(expected)}`);
  console.error(`      Got:      ${JSON.stringify(got)}`);
  process.exitCode = 1;
};

const expect = (label, actual, predicate, expected) => {
  if (predicate(actual)) pass(label);
  else fail(label, actual, expected);
};

// ─── Setup ───────────────────────────────────────────────────────────────────

const setup = async () => {
  mongod = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongod.getUri();
  await mongoose.connect(mongod.getUri());
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(5099, resolve));
  console.log('🧪 Test server started on port 5099 (in-memory MongoDB)\n');
};

const teardown = async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.connection.close();
  await mongod.stop();
  server.close();
  console.log('\n🧹 Cleanup complete');
};

// ─── Test Suites ─────────────────────────────────────────────────────────────

const user1 = { name: 'Alice Smith', email: 'alice@test.com', password: 'Password1', confirmPassword: 'Password1' };
const user2 = { name: 'Bob Jones',   email: 'bob@test.com',   password: 'Password2', confirmPassword: 'Password2' };
let token1, token2;

const testHealthCheck = async () => {
  console.log('─── Health Check ───────────────────────────────────');
  const { status, body } = await req('GET', '/api/health');
  expect('GET /api/health → 200',          status,     s => s === 200, 200);
  expect('body.success is true',           body.success, b => b === true, true);
  expect('body has message',               body.message, m => typeof m === 'string', 'string');
};

const testRegister = async () => {
  console.log('\n─── Registration ───────────────────────────────────');

  // Success
  const { status, body } = await req('POST', '/api/auth/register', user1);
  expect('POST /register → 201',           status,          s => s === 201,   201);
  expect('success: true',                  body.success,    b => b === true,  true);
  expect('token returned',                 body.data.token, t => !!t,         'string');
  expect('user.email matches',             body.data.user.email, e => e === user1.email, user1.email);
  expect('password NOT in response',       body.data.user.password, p => p === undefined, undefined);
  token1 = body.data.token;

  // Register user 2
  const r2 = await req('POST', '/api/auth/register', user2);
  expect('Second user registered → 201',   r2.status, s => s === 201, 201);
  token2 = r2.body.data?.token;

  // Duplicate email
  const dup = await req('POST', '/api/auth/register', user1);
  expect('Duplicate email → 409',          dup.status,   s => s === 409, 409);
  expect('success: false on duplicate',    dup.body.success, b => b === false, false);

  // Missing fields
  const miss = await req('POST', '/api/auth/register', { email: 'x@x.com' });
  expect('Missing fields → 400',           miss.status, s => s === 400, 400);

  // Weak password
  const weak = await req('POST', '/api/auth/register', {
    name: 'Test', email: 'weak@test.com', password: 'password', confirmPassword: 'password',
  });
  expect('Weak password → 400',            weak.status, s => s === 400, 400);

  // Password mismatch
  const mismatch = await req('POST', '/api/auth/register', {
    name: 'Test', email: 'mismatch@test.com', password: 'Password1', confirmPassword: 'Password2',
  });
  expect('Password mismatch → 400 or 400', mismatch.status, s => s === 400, 400);
};

const testLogin = async () => {
  console.log('\n─── Login ───────────────────────────────────────────');

  // Success
  const { status, body } = await req('POST', '/api/auth/login', { email: user1.email, password: user1.password });
  expect('POST /login → 200',              status,          s => s === 200, 200);
  expect('token returned on login',        body.data.token, t => !!t,       'string');
  expect('user in body',                   body.data.user.email, e => e === user1.email, user1.email);

  // Wrong password
  const wrong = await req('POST', '/api/auth/login', { email: user1.email, password: 'WrongPass1' });
  expect('Wrong password → 401',           wrong.status, s => s === 401, 401);

  // Non-existent email (generic message — no user enumeration)
  const ghost = await req('POST', '/api/auth/login', { email: 'ghost@test.com', password: 'Password1' });
  expect('Non-existent email → 401',       ghost.status, s => s === 401, 401);
  expect('Generic error (no enumeration)', ghost.body.error, e => e === 'Invalid email or password', 'Invalid email or password');

  // Missing fields
  const noPass = await req('POST', '/api/auth/login', { email: user1.email });
  expect('Missing password → 400',         noPass.status, s => s === 400, 400);
};

const testGetMe = async () => {
  console.log('\n─── Get Current User ────────────────────────────────');

  // Authenticated
  const { status, body } = await req('GET', '/api/auth/me', null, token1);
  expect('GET /me → 200',                  status,          s => s === 200, 200);
  expect('returns correct user',           body.data.user.email, e => e === user1.email, user1.email);
  expect('no password in /me response',    body.data.user.password, p => p === undefined, undefined);

  // No token
  const unauth = await req('GET', '/api/auth/me');
  expect('GET /me without token → 401',    unauth.status, s => s === 401, 401);

  // Invalid token
  const bad = await req('GET', '/api/auth/me', null, 'invalid.token.here');
  expect('GET /me bad token → 401',        bad.status, s => s === 401, 401);
};

const testUpdateProfile = async () => {
  console.log('\n─── Update Profile ──────────────────────────────────');

  const { status, body } = await req('PATCH', '/api/auth/update-profile', { name: 'Alice Updated' }, token1);
  expect('PATCH /update-profile → 200',    status,                s => s === 200,           200);
  expect('name updated',                   body.data.user.name,   n => n === 'Alice Updated','Alice Updated');

  // Try to steal another user's email
  const steal = await req('PATCH', '/api/auth/update-profile', { email: user2.email }, token1);
  expect('Email conflict → 409',           steal.status, s => s === 409, 409);

  // No auth
  const noAuth = await req('PATCH', '/api/auth/update-profile', { name: 'Hacker' });
  expect('No token → 401',                 noAuth.status, s => s === 401, 401);
};

const testChangePassword = async () => {
  console.log('\n─── Change Password ─────────────────────────────────');

  const { status } = await req('PATCH', '/api/auth/change-password', {
    currentPassword: user1.password,
    newPassword: 'NewPassword1',
    confirmNewPassword: 'NewPassword1',
  }, token1);
  expect('PATCH /change-password → 200',   status, s => s === 200, 200);

  // Old password should now fail
  const oldFail = await req('POST', '/api/auth/login', { email: user1.email, password: user1.password });
  expect('Old password rejected → 401',    oldFail.status, s => s === 401, 401);

  // New password works
  const newLogin = await req('POST', '/api/auth/login', { email: user1.email, password: 'NewPassword1' });
  expect('New password accepted → 200',    newLogin.status, s => s === 200, 200);

  // Wrong current password
  const wrongCurrent = await req('PATCH', '/api/auth/change-password', {
    currentPassword: 'WrongPassword1',
    newPassword: 'AnotherPass1',
    confirmNewPassword: 'AnotherPass1',
  }, newLogin.body.data.token);
  expect('Wrong current password → 401',   wrongCurrent.status, s => s === 401, 401);
};

const testLogout = async () => {
  console.log('\n─── Logout ──────────────────────────────────────────');

  const { status, body } = await req('POST', '/api/auth/logout');
  expect('POST /logout → 200',             status,       s => s === 200,  200);
  expect('logout success message',         body.success, b => b === true, true);
};

const testOwnershipIsolation = async () => {
  console.log('\n─── Ownership Isolation ─────────────────────────────');

  // Create a conversation as user1
  const r2Login = await req('POST', '/api/auth/login', { email: user2.email, password: user2.password });
  const freshToken2 = r2Login.body.data.token;

  // User1 creates a conversation
  const conv = await req('POST', '/api/conversations', { title: 'User1 convo' }, token2);
  // We use freshToken2 for user2
  const conv2 = await req('POST', '/api/conversations', { title: 'User2 convo' }, freshToken2);

  // token2 should NOT be able to see user2's conversations via token1
  // (we test cross-access with a fresh conversation from user2 by trying token2 auth'd calls)
  const user2convId = conv2.body.data?.conversation?._id;
  if (user2convId) {
    // Try to access user2's conversation with token1 (from earlier change-password flow, re-login)
    const r1Login = await req('POST', '/api/auth/login', { email: user1.email, password: 'NewPassword1' });
    const freshToken1 = r1Login.body.data.token;
    const cross = await req('GET', `/api/conversations/${user2convId}`, null, freshToken1);
    expect('User1 cannot access User2 conversation → 404', cross.status, s => s === 404, 404);
  }

  expect('Conversations created successfully', conv.status, s => s === 201, 201);
};

const testSecurityHeaders = async () => {
  console.log('\n─── Security Headers ────────────────────────────────');

  const response = await fetch(`${BASE}/api/health`);
  const headers = response.headers;
  expect('X-Content-Type-Options header present',     headers.get('x-content-type-options'), v => !!v, 'nosniff');
  expect('X-Frame-Options or CSP header present',     headers.get('x-frame-options') || headers.get('content-security-policy'), v => !!v, 'some value');
};

const test404 = async () => {
  console.log('\n─── 404 Handler ─────────────────────────────────────');
  const { status } = await req('GET', '/api/nonexistent-route');
  expect('Unknown route → 404', status, s => s === 404, 404);
};

// ─── Run All Tests ────────────────────────────────────────────────────────────

(async () => {
  await setup();

  try {
    await testHealthCheck();
    await testRegister();
    await testLogin();
    await testGetMe();
    await testUpdateProfile();
    await testChangePassword();
    await testLogout();
    await testOwnershipIsolation();
    await testSecurityHeaders();
    await test404();

    console.log('\n════════════════════════════════════════════════════');
    if (process.exitCode === 1) {
      console.error('❌ Some tests FAILED. See above for details.');
    } else {
      console.log('✅ All tests PASSED.');
    }
  } catch (err) {
    console.error('\n💥 Unexpected test error:', err.message);
    process.exitCode = 1;
  } finally {
    await teardown();
    process.exit(process.exitCode || 0);
  }
})();
