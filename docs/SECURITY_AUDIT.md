# DocuMind AI — OWASP Security Audit & Hardening Report

**Audit Date:** Phase 7 (Production Readiness)  
**Scope:** Express 5 Backend (`server/`), React/Vite Frontend (`client/`), MongoDB & File Storage  

---

## 1. Summary of Security Controls

| OWASP Category | Control Implemented | Status |
|---|---|---|
| **A01: Broken Access Control** | Ownership checks (`userId: req.user._id`) on all Document, Conversation, AI, and AgentRun queries; static `/uploads` serving disabled | ✅ Verified |
| **A02: Cryptographic Failures** | Passwords hashed with `bcryptjs`; JWT signed with HS256 and secret from env; secrets excluded from client bundle & git | ✅ Verified |
| **A03: Injection (NoSQL / XSS)** | `sanitizeInput` middleware (`sanitize.middleware.js`) strips `$`, `.`, `__proto__`, `constructor`, `prototype` keys from `body`, `params`, `query`; `express-validator` on all routes; Mongoose strict schema & `CastError` handling | ✅ Verified |
| **A04: Insecure Design / Rate Limiting** | `authLimiter` (10 req / 15 min), `apiLimiter` (200 req / 15 min), `aiLimiter` (30 req / 15 min) on `/api/ai` and `/api/agents` | ✅ Verified |
| **A05: Security Misconfiguration** | `helmet` security headers, `app.disable('x-powered-by')`, strict CORS (`origin: config.clientUrl`, `credentials: true`), JSON body limit (`10mb`) | ✅ Verified |
| **A07: Identification & Auth Failures** | JWT in `Authorization: Bearer` header or `jwt` HttpOnly cookie; stale token rejection after password change; strong password policy (min 8 chars, upper, lower, digit) | ✅ Verified |
| **A08: Software & Data Integrity / File Uploads** | Multer 50 MB size limit, `application/pdf` MIME check, `%PDF` magic-byte signature validation in `pdf.service`, UUID filenames | ✅ Verified |

---

## 2. Phase 7 Remediations Applied

1. **NoSQL Injection & Prototype Pollution Guard (`server/src/middleware/sanitize.middleware.js`)**
   - Recursively sanitizes `req.body`, `req.params`, and `req.query` on every request, removing keys starting with `$`, containing `.`, or matching `__proto__`, `constructor`, `prototype`.
2. **Dedicated AI/Agent Rate Limiter (`server/src/middleware/rateLimiter.middleware.js`)**
   - Added `aiLimiter` (30 requests per 15 minutes per IP) applied to `/api/ai` and `/api/agents` to prevent LLM/embedding cost abuse and denial-of-wallet attacks.
3. **HttpOnly Cookie Fallback (`server/src/middleware/auth.middleware.js`)**
   - Updated `protect` middleware to accept JWT from either `Authorization: Bearer <token>` or `req.cookies.jwt`, supporting secure HttpOnly cookie sessions seamlessly.
4. **Header Hardening (`server/src/app.js`)**
   - Explicitly disabled `X-Powered-By` (`app.disable('x-powered-by')`).

---

## 3. Remaining Risks & Production Recommendations

| Risk | Severity | Details & Mitigation Guidance |
|---|---|---|
| **CSRF on Cookie-Based Auth** | Low–Medium | Cookie auth uses `SameSite=strict` in production, which blocks cross-site form/fetch CSRF in modern browsers. For legacy browser support or relaxed SameSite policies, add double-submit CSRF tokens or rely exclusively on `Authorization: Bearer` headers. |
| **Swagger UI Exposure in Production** | Low | `/api/docs` and `/api/docs.json` are currently mounted in all environments. In high-security production deployments, gate `/api/docs` behind `config.nodeEnv !== 'production'` or admin authentication. |
| **Development Stack Traces** | Info | `errorHandler` includes stack traces when `NODE_ENV=development`. Ensure `NODE_ENV=production` is set in all deployed environments. |
| **PDF Malware / Active Content** | Low | Files are never executed or served directly via static URLs; text is extracted via `pdfjs-dist` and stored in MongoDB. If raw PDF download is added later, serve with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`. |
| **Helmet CSP with Swagger UI** | Info | `helmet()` default CSP can restrict inline scripts/styles on `/api/docs` if tightened further. Swagger UI works with current config; verify CSP directives if customizing Helmet. |
