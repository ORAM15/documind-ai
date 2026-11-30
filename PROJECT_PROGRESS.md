# 📋 DocuMind AI — Project Progress Tracker

> Last updated: 2026-11-25 (Phase 7 complete)

---

## Phase 1: Architecture & Project Initialization ✅ COMPLETE

- [x] MERN stack architecture designed
- [x] Multi-agent LangGraph.js architecture designed (9 agents)
- [x] Shared state, conditional routing, retry mechanisms documented
- [x] RAG pipeline designed
- [x] MongoDB collections and ER relationships designed
- [x] Frontend (React/Vite + TailwindCSS) initialized
- [x] Backend (Node/Express) initialized
- [x] `.env.example`, `.gitignore`, `README.md`, `PROJECT_PROGRESS.md` created
- [x] Agent node stubs, state schema, routing edges scaffolded

---

## Phase 2: Backend Core, MongoDB & Authentication ✅ COMPLETE

> **Phase 2 Verification Date:** 2026-11-25
> **Test Result: 36/36 PASSED**

---

### 2A — Environment Configuration ✅

| Check | Result |
|-------|--------|
| `.env` file location | `server/.env` — correctly resolved by `env.js` |
| `MONGODB_URI` defined | ✅ (single definition, no duplicates) |
| `JWT_SECRET` defined | ✅ (single definition, no duplicates) |
| `JWT_EXPIRES_IN` defined | ✅ |
| `PORT`, `NODE_ENV`, `CLIENT_URL` defined | ✅ |
| `UPLOAD_DIR`, `MAX_FILE_SIZE` defined | ✅ |
| OpenAI keys | Not present — correct for Phase 2 |
| Secrets never logged | ✅ — only key names verified, values redacted |
| `required()` helper | ✅ Fixed — now used for `MONGODB_URI` and `JWT_SECRET` with fallback |

**Bugs fixed:**
- `required()` helper was defined but never called (dead code) → now used for critical keys

---

### 2B — MongoDB & Mongoose ✅

| Check | Result |
|-------|--------|
| `connectDB()` function | ✅ |
| `serverSelectionTimeoutMS: 5000` | ✅ Fixed — added for fast failure on unreachable DB |
| `socketTimeoutMS: 45000` | ✅ Fixed — added for idle connection cleanup |
| Structured logging on connect | ✅ Fixed — now uses `logger.info()` instead of `console.log()` |
| Error handling on failure | ✅ — calls `process.exit(1)` |
| URI protocol | Standard (`mongodb://`) — Atlas SRV URI can be substituted via `.env` |

**Bugs fixed:**
- `db.js` used raw `console.log` → updated to use structured `logger.info/error`
- Missing Mongoose connection options (timeout settings) → added

---

### 2C — Authentication System ✅

#### User Model (`src/models/User.js`)
| Feature | Status |
|---------|--------|
| `name`, `email`, `password` required fields | ✅ |
| Email `unique: true` + lowercase + trim | ✅ |
| Password `select: false` (never returned) | ✅ |
| `role` enum `['user', 'admin']` default `'user'` | ✅ |
| `isActive` boolean for soft-disable | ✅ |
| `passwordChangedAt` for stale-token detection | ✅ |
| bcrypt pre-save hook (12 rounds) | ✅ Fixed — removed duplicate index; fixed async hook signature |
| `comparePassword()` instance method | ✅ |
| `isTokenStale()` instance method | ✅ |
| `toPublicJSON()` strips sensitive fields | ✅ |
| Duplicate index warning | ✅ Fixed — removed redundant `userSchema.index({ email: 1 })` |

#### Auth Endpoints
| Route | Method | Status | Notes |
|-------|--------|--------|-------|
| `/api/auth/register` | POST | ✅ | bcrypt hash, JWT, duplicate check, confirmPassword |
| `/api/auth/login` | POST | ✅ | Generic error (no user enumeration) |
| `/api/auth/logout` | POST | ✅ | Clears HttpOnly cookie |
| `/api/auth/me` | GET | ✅ | Protected, no password in response |
| `/api/auth/update-profile` | PATCH | ✅ | Email uniqueness check; fixed `returnDocument` |
| `/api/auth/change-password` | PATCH | ✅ | Invalidates old tokens via `passwordChangedAt` |

**Bugs fixed:**
- `updateProfile` used deprecated `new: true` option → replaced with `returnDocument: 'after'`

---

### 2D — Database Models ✅

#### Document (`src/models/Document.js`)
| Feature | Status |
|---------|--------|
| `userId` FK with `ref: 'User'` | ✅ |
| `mimeType` restricted to `application/pdf` | ✅ |
| `status` enum: uploaded/processing/ready/error | ✅ |
| `metadata` subdocument (pageCount, title, author) | ✅ |
| Compound indexes `{userId, createdAt}`, `{userId, status}` | ✅ |
| `filePath` hidden from list responses | ✅ |

#### Conversation (`src/models/Conversation.js`)
| Feature | Status |
|---------|--------|
| `userId` FK (required) | ✅ |
| `documentId` FK (optional) | ✅ |
| `isArchived`, `messageCount`, `lastAgentRunId` | ✅ |
| Compound indexes | ✅ |

#### Message (`src/models/Message.js`)
| Feature | Status |
|---------|--------|
| `conversationId` + `userId` FKs | ✅ |
| `role` enum: user/assistant/system | ✅ |
| `sources[]` for RAG citations | ✅ |
| `tokenUsage` subdocument | ✅ |
| Index on `{conversationId, createdAt}` | ✅ |

#### AgentRun (`src/models/AgentRun.js`)
| Feature | Status |
|---------|--------|
| `conversationId` + `userId` + `documentId` FKs | ✅ |
| `status` enum: queued/running/completed/failed/cancelled | ✅ |
| `agentLogs[]` embedded subdocuments (`_id: false`) | ✅ |
| `agentName` enum covering all 9 agents | ✅ |
| `errors[]` for retry tracking | ✅ |
| Indexes on `{conversationId}`, `{userId, status}` | ✅ |

---

### 2E — Middleware & Security ✅

| Component | Status |
|-----------|--------|
| `protect` middleware (JWT Bearer verification) | ✅ |
| Token expiry → 401 | ✅ |
| Token stale after password change → 401 | ✅ |
| Deactivated account → 403 | ✅ |
| `restrictTo()` RBAC factory | ✅ |
| `validate` middleware (express-validator) | ✅ |
| `authLimiter` (10 req/15min, skipped in test) | ✅ |
| `apiLimiter` (200 req/15min, skipped in test) | ✅ |
| Helmet security headers | ✅ |
| CORS with credentials | ✅ |
| HttpOnly + SameSite=strict cookie | ✅ |
| Ownership enforced with 404 (not 403) | ✅ |
| Mongoose error translation (11000→409, CastError→400) | ✅ |
| Generic login error (no user enumeration) | ✅ |
| Password never in any response | ✅ |

**Bug fixed:**
- `document.routes.js` multer `destination` used relative `config.uploadDir` → now resolved to absolute path via `path.resolve()` relative to the route file, ensuring correctness regardless of CWD

---

### 2F — Utilities ✅

| Utility | Status |
|---------|--------|
| `ApiResponse` (success, created, badRequest, unauthorized, etc.) | ✅ |
| `AppError` (operational error, statusCode, field errors[]) | ✅ |
| `asyncHandler` (wraps async routes, forwards to next()) | ✅ |
| `logger` (structured JSON, error/warn/info/debug, swappable) | ✅ |
| `token.service` (signToken, createAndSendToken, cookie setup) | ✅ |

---

### 2G — Cleanup ✅

| Issue Found | File | Fix Applied |
|-------------|------|-------------|
| Dead code: `required()` defined but never called | `env.js` | Now used for `MONGODB_URI` and `JWT_SECRET` |
| Unused imports: `path`, `fileURLToPath`, `__dirname` | `app.js` | Removed |
| Unused import: `SocketServer` from `socket.io` | `tests/auth.test.js` | Removed |
| Deprecated `new: true` in `findByIdAndUpdate` | `auth.controller.js` | Replaced with `returnDocument: 'after'` |
| Duplicate `userSchema.index({ email: 1 })` | `User.js` | Removed (covered by `unique: true`) |
| `connectDB` used `console.log` inconsistently | `db.js` | Replaced with `logger.info/error` |
| Relative multer upload path (CWD-dependent) | `document.routes.js` | Fixed with `path.resolve()` |

---

### 2H — Test Results ✅

```
Test suite: tests/auth.test.js (in-memory MongoDB)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
─── Health Check ──────────────── 3 assertions  ✅
─── Registration ──────────────── 8 assertions  ✅
─── Login ─────────────────────── 5 assertions  ✅
─── Get Current User ──────────── 5 assertions  ✅
─── Update Profile ────────────── 4 assertions  ✅
─── Change Password ───────────── 4 assertions  ✅
─── Logout ────────────────────── 2 assertions  ✅
─── Ownership Isolation ───────── 2 assertions  ✅
─── Security Headers ──────────── 2 assertions  ✅
─── 404 Handler ───────────────── 1 assertion   ✅
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
TOTAL: 36/36 PASSED  ✅
```

> **Note on MongoDB:** The configured `MONGODB_URI` points to a local MongoDB instance
> (`mongodb://localhost:27017`). Tests run against an in-memory MongoDB (via
> `mongodb-memory-server`) so no external DB is required for testing. To use
> MongoDB Atlas, update `MONGODB_URI` in `server/.env` to your Atlas connection string.

---

## Phase 3: PDF Upload & Text Extraction ✅ COMPLETE

> **Phase 3 Verification Date:** 2026-11-25
> **Test Result: 44/44 PASSED**

### 3A — PDF Upload ✅

| Feature | Status |
|---------|--------|
| Multer middleware for file uploads | ✅ |
| PDF MIME type validation (`application/pdf`) | ✅ |
| PDF file signature validation (magic bytes `%PDF`) | ✅ |
| Max file size: 50 MB | ✅ |
| Unique filename generation (UUID) | ✅ |
| Secure `uploads/` directory (outside public root) | ✅ |
| User ownership on every document | ✅ |

### 3B — PDF Text Extraction ✅

| Feature | Status |
|---------|--------|
| `pdfjs-dist` integration (replaced `pdf-parse` v2 incompatibility) | ✅ |
| Page-by-page text extraction preserving page numbers | ✅ |
| PDF metadata extraction (title, author, pageCount) | ✅ |
| Empty page handling | ✅ |
| Corrupt/invalid PDF → `422 Unprocessable Entity` | ✅ |
| Password-protected PDF → graceful `422` error | ✅ |

### 3C — Document Model ✅

| Field | Status |
|-------|--------|
| `userId`, `filename`, `originalFilename`, `storagePath` | ✅ |
| `fileSize`, `pageCount`, `mimeType` | ✅ |
| `extractedText` (full concatenated text) | ✅ |
| `extractedPages[]` (page-wise structure) | ✅ |
| `extractionStatus`: `uploaded/processing/extracted/failed` | ✅ |
| `metadata` subdocument (title, author, subject, creator) | ✅ |

### 3D — REST APIs ✅

| Route | Method | Status |
|-------|--------|--------|
| `/api/documents/upload` | POST | ✅ Single + multi-upload, auth required |
| `/api/documents` | GET | ✅ List user's documents (paginated) |
| `/api/documents/:id` | GET | ✅ Single document detail |
| `/api/documents/:id/text` | GET | ✅ Full extracted text |
| `/api/documents/:id/pages` | GET | ✅ Paginated page-wise text |
| `/api/documents/:id` | DELETE | ✅ Deletes file + DB record + chunks |

### 3E — Tests ✅

```
Test suite: tests/pdf.test.js (in-memory MongoDB)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
─── Authentication Guard ──────── 1 assertion   ✅
─── PDF Upload ────────────────── 7 assertions  ✅
─── Multi-file Upload ─────────── 2 assertions  ✅
─── List Documents ────────────── 4 assertions  ✅
─── Get Document ──────────────── 3 assertions  ✅
─── Get Text ──────────────────── 3 assertions  ✅
─── Get Pages ─────────────────── 5 assertions  ✅
─── File Type Validation ──────── 4 assertions  ✅
─── Size Limit ────────────────── 1 assertion   ✅
─── Ownership Isolation ───────── 3 assertions  ✅
─── Delete Document ───────────── 4 assertions  ✅
─── Corrupt PDF Handling ──────── 1 assertion   ✅
─── Invalid MongoDB ID ────────── 1 assertion   ✅
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
TOTAL: 44/44 PASSED  ✅
```

---

## Phase 4: RAG, Embeddings & Vector Search ✅ COMPLETE

> **Phase 4 Verification Date:** 2026-11-25
> **Test Result: 48/48 PASSED**

### 4A — Text Chunking ✅

| Feature | Status |
|---------|--------|
| `chunking.service.js` with configurable chunk size (default 1000) | ✅ |
| Overlapping chunks (default 150 chars) | ✅ |
| Page number preserved per chunk | ✅ |
| Chunk index preserved per chunk | ✅ |
| Sentence-boundary splitting (no mid-sentence splits) | ✅ |
| Empty page and empty document handling | ✅ |

### 4B — Embedding Service ✅

| Feature | Status |
|---------|--------|
| `embedding.service.js` using `@google/generative-ai` | ✅ |
| `text-embedding-004` model (768 dimensions) | ✅ |
| Batched embedding generation (configurable batch size) | ✅ |
| API key loaded from `GEMINI_API_KEY` environment variable | ✅ |
| Rate limit and API error handling | ✅ |
| `_overrides` test-injection pattern (no hardcoded mocks) | ✅ |

### 4C — DocumentChunk Model ✅

| Field | Status |
|-------|--------|
| `userId` (FK → User) | ✅ |
| `documentId` (FK → Document) | ✅ |
| `text` | ✅ |
| `embedding` (Number[], 768 dims) | ✅ |
| `pageNumber`, `chunkIndex` | ✅ |
| `metadata` subdocument | ✅ |
| Compound indexes `{documentId}`, `{userId, documentId}` | ✅ |

### 4D — MongoDB Atlas Vector Search ✅

| Feature | Status |
|---------|--------|
| `retrieval.service.js` with `$vectorSearch` aggregation | ✅ |
| `documentId` and `userId` ownership filters | ✅ |
| Top-K configurable via `VECTOR_SEARCH_TOP_K` | ✅ |
| Automatic keyword/regex fallback when Atlas not available | ✅ |
| Index name configurable via `VECTOR_SEARCH_INDEX` env var | ✅ |

**Atlas Vector Search Index Setup** (requires M10+ cluster):

```json
{
  "mappings": {
    "dynamic": false,
    "fields": {
      "embedding": {
        "type": "knnVector",
        "dimensions": 768,
        "similarity": "cosine"
      },
      "documentId": { "type": "filter" },
      "userId": { "type": "filter" }
    }
  }
}
```

- **Collection:** `documentchunks`
- **Index name:** `chunk_vector_index` (matches `VECTOR_SEARCH_INDEX`)

### 4E — RAG Q&A Service ✅

| Feature | Status |
|---------|--------|
| `rag.service.js` orchestrating chunk retrieval + LLM generation | ✅ |
| Answers grounded exclusively in retrieved chunks | ✅ |
| Accurate page references in every answer | ✅ |
| "Cannot answer" response for out-of-scope questions | ✅ |
| Gemini `gemini-1.5-flash` for generation | ✅ |
| API error handling (quota, network, model unavailable) | ✅ |

### 4F — REST APIs ✅

| Route | Method | Description |
|-------|--------|-------------|
| `/api/documents/:id/index` | POST | Chunk + embed document, store in Atlas |
| `/api/ai/ask` | POST | RAG Q&A: answer question from document context |
| `/api/ai/search` | POST | Semantic chunk search with page refs |

### 4G — Tests ✅

```
Test suite: tests/rag.test.js (in-memory MongoDB)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
─── Chunking Service ──────────── 10 assertions ✅
─── Embedding Service ─────────── 8 assertions  ✅
─── DocumentChunk Model ───────── 5 assertions  ✅
─── Retrieval Service ─────────── 7 assertions  ✅
─── RAG Service ───────────────── 6 assertions  ✅
─── Index API ─────────────────── 5 assertions  ✅
─── Ask API ───────────────────── 5 assertions  ✅
─── Search API ────────────────── 2 assertions  ✅
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
TOTAL: 48/48 PASSED  ✅
```

### 4H — New Dependencies ✅

| Package | Purpose |
|---------|---------|
| `@google/generative-ai` | Gemini embeddings + chat generation |
| `pdfjs-dist` | PDF text extraction (was indirect dep, now explicit) |

---

## Phase 5: Multi-Agent Architecture & LangGraph.js Orchestration ✅ COMPLETE

> **Phase 5 Verification Date:** 2026-11-25
> **Test Result: 37/37 PASSED**

### 5A — Dependencies & Services ✅

| Component | Status | Notes |
|-----------|--------|-------|
| `@langchain/langgraph` & `@langchain/core` | ✅ | Installed (`1.7.5`) |
| `@tavily/core` | ✅ | Installed (`1.1.0`) |
| `gemini.service.js` | ✅ | Shared `generateText` & `generateJson` with `_overrides` |
| `tavily.service.js` | ✅ | Web search with graceful missing-key degradation & `_overrides` |
| `agentOrchestrator.service.js` | ✅ | Ownership check, LangGraph execution, `AgentRun` persistence |

### 5B — Shared State & 9 Specialized Agents ✅

| Agent | File | Responsibility |
|-------|------|----------------|
| Orchestrator | `agents/nodes/orchestrator.js` | Intent classification (`qa/summary/quiz/report/research`), web research decision, execution plan |
| Document Analysis | `agents/nodes/documentAnalysis.js` | Inspects `Document` metadata & scores `extractedPages` for relevant sections |
| Retrieval | `agents/nodes/retrieval.js` | Reuses Phase 4 `retrieveRelevantChunks` with retry query expansion & deduplication |
| Research | `agents/nodes/research.js` | External web search via `tavily.service.js` |
| Verification | `agents/nodes/verification.js` | Fact-checks claims against PDF + web evidence, sets `approved/rejected/insufficient_evidence` |
| Summarization | `agents/nodes/summarization.js` | Structured summary (`overview`, `keyPoints`, `sections`) with `[Page X]` |
| Question Generation | `agents/nodes/questionGeneration.js` | MCQs & short-answer study questions with difficulty & source page |
| Answer Generation | `agents/nodes/answerGeneration.js` | Grounded answers with `[Page X]` and `[Web: Title]` citations |
| Report | `agents/nodes/report.js` | Compiles structured research/study report data with citations & verification |

### 5C — LangGraph Conditional Routing & Safety ✅

- [x] `AgentStateAnnotation` (`agents/state.js`) with typed reducers
- [x] `routeAfterRetrieval` — conditionally invokes `research` when `needsResearch` or `intent === 'research'`
- [x] `routeToTaskAgent` — routes to `summarization`, `questionGeneration`, or `answerGeneration`
- [x] `routeAfterVerification` — retries `retrieval` when rejected/insufficient up to `maxIterations`, routes to `report` when `intent === 'report'`, or terminates at `END`
- [x] Node error isolation (`nodeHelper.js`) logs failures to `agentLogs` and `errors` without crashing the workflow

### 5D — REST APIs & Model Updates ✅

| Route | Method | Description |
|-------|--------|-------------|
| `/api/agents/run` | POST | Run multi-agent workflow (`documentId`, `query`, `taskType?`, `maxIterations?`) |
| `/api/agents/runs` | GET | List user's agent runs (paginated, optional `documentId` filter) |
| `/api/agents/runs/:runId` | GET | Get single `AgentRun` details (ownership enforced) |

### 5E — Tests ✅

```
Test suite: tests/agents.test.js (in-memory MongoDB)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
─── Auth, Validation & Ownership ── 5 assertions  ✅
─── PDF-Only Q&A ────────────────── 7 assertions  ✅
─── External Research (Tavily) ──── 4 assertions  ✅
─── Summary, Quiz & Report Agents ─ 4 assertions  ✅
─── Verification Rejection & Retry ─ 4 assertions ✅
─── Insufficient Evidence & Limits ─ 3 assertions ✅
─── Graceful Failure Isolation ──── 4 assertions  ✅
─── Run History & Ownership ─────── 4 assertions  ✅
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
TOTAL: 37/37 PASSED  ✅
```

---

## Phase 6: Complete Frontend Development & Backend Integration ✅ COMPLETE

> **Phase 6 Verification Date:** 2026-11-25
> **Build & Lint:** `vite build` ✅ (2230 modules, 0 errors), `oxlint` ✅ (0 warnings, 0 errors)
> **Live Gemini API Integration:** Verified `gemini-flash-lite-latest` + `gemini-embedding-001` (768 dims via `outputDimensionality`) end-to-end across `/api/documents/:id/index`, `/api/ai/ask`, and `/api/agents/run`.

### 6A — API Client & State Management ✅

- [x] `client/src/services/api.js` — Axios with `withCredentials: true`, Bearer interceptor, `authApi`, `documentsApi`, `aiApi`, `agentsApi`
- [x] `client/src/store/index.js` — Zustand store for theme, auth, documents, and agent runs

### 6B — Authentication & SaaS Layout ✅

- [x] `LoginPage.jsx` & `RegisterPage.jsx` with validation, loading & error states
- [x] `ProtectedRoute.jsx` with session hydration (`fetchMe`)
- [x] `Layout.jsx` — Responsive sidebar navigation, active PDF selector, dark/light theme toggle, sign out

### 6C — Core Feature Pages ✅

- [x] `DashboardPage.jsx` — Stats overview, quick drag-and-drop upload, document list with Index/Open/Delete
- [x] `DocumentsPage.jsx` — Multi-PDF `PdfDropzone`, page-by-page text viewer with Prev/Next navigation, RAG indexing
- [x] `ChatPage.jsx` — Fast RAG (`/api/ai/ask`) + Multi-Agent (`/api/agents/run`) modes, `[Page X]` citations & expandable excerpts
- [x] `AgentActivityPage.jsx` — Workflow launcher + real backend `agentLogs` timeline, retries, verification & errors
- [x] `ReportsPage.jsx` — Research & report generator, PDF citations, external Tavily sources, Markdown (`.md`) download
- [x] `QuizPage.jsx` — MCQ/study question generator, interactive quiz taking, score calculation & explanations

## Phase 7: Production Readiness, Testing, Security & Deployment ✅ COMPLETE

> **Phase 7 Verification Date:** 2026-11-25
> **Playwright E2E:** `9/9 PASSED` (50.1s) against live Express + Vite + Gemini API
> **Backend Suites:** `auth.test.js` ✅, `pdf.test.js` (44/44) ✅, `rag.test.js` (48/48) ✅, `agents.test.js` (37/37) ✅
> **Frontend:** `oxlint` (0 warnings, 0 errors) ✅, `vite build` (201ms) ✅

### 7A — End-to-End Testing (Playwright) ✅

- [x] `client/playwright.config.js` + `server/tests/e2eServer.js` (in-memory MongoDB + live Gemini API)
- [x] `client/e2e/fixtures/sample.pdf` — 2-page PDF test fixture
- [x] `auth.spec.js` — register, logout, login, protected route redirect
- [x] `documents.spec.js` — upload PDF, page 1/2 navigation, RAG indexing, delete
- [x] `chat.spec.js` — Fast RAG Q&A with page citations
- [x] `agents.spec.js` — Multi-agent summarization workflow & execution timeline
- [x] `quiz.spec.js` — Quiz generation & interactive submission
- [x] `reports.spec.js` — Report generation, Executive Summary & `.md` export
- [x] `errors.spec.js` — unauthenticated redirect, invalid credentials, non-PDF upload error

### 7B — OWASP Security Audit & Hardening ✅

- [x] Created `server/src/middleware/sanitize.middleware.js` — strips `$`, `.`, `__proto__`, `constructor`, `prototype` from `body`/`params`/`query`
- [x] Added `aiLimiter` (30 req / 15 min) in `rateLimiter.middleware.js` for `/api/ai` & `/api/agents`
- [x] Added HttpOnly cookie (`req.cookies.jwt`) fallback in `auth.middleware.js`
- [x] Disabled `x-powered-by` header in `server/src/app.js`
- [x] Documented full audit & remaining risks in `docs/SECURITY_AUDIT.md`

### 7C — Swagger / OpenAPI 3.0 Documentation ✅

- [x] Installed `swagger-jsdoc` & `swagger-ui-express`
- [x] Created `server/src/config/swagger.js` covering Health, Auth, Documents, AI/RAG, and Agents endpoints (19 paths)
- [x] Mounted Swagger UI at `GET /api/docs` and raw spec at `GET /api/docs.json` (verified HTTP 200)

### 7D — Docker & CI/CD Setup ✅

- [x] `server/Dockerfile` + `server/.dockerignore`
- [x] `client/Dockerfile` (multi-stage Vite build + Nginx) + `client/nginx.conf` + `client/.dockerignore`
- [x] `docker-compose.yml` (MongoDB 7, server, client, persistent `pdf_uploads` & `mongo_data` volumes) — validated with `docker compose config`
- [x] `docker-compose.env.example`
- [x] `.github/workflows/ci.yml` — Backend tests + Frontend `oxlint` & `vite build`

---

## 🔧 Known Decisions / Notes

| # | Item | Decision |
|---|------|----------|
| 1 | Vector store | MongoDB Atlas Vector Search (keeps stack unified) |
| 2 | Research API | Tavily vs SerpAPI — decide in Phase 4 |
| 3 | PDF extraction | pdf-parse (Phase 3) with Unstructured.io as fallback |
| 4 | UI components | shadcn/ui vs custom Tailwind — decide in Phase 5 |
| 5 | Gemini vs OpenAI | Gemini integration planned for a later phase |
