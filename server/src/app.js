import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';
import { config } from './config/env.js';
import { errorHandler } from './middleware/errorHandler.js';
import { mountSwagger } from './config/swagger.js';
import { apiLimiter, aiLimiter } from './middleware/rateLimiter.middleware.js';
import { sanitizeInput } from './middleware/sanitize.middleware.js';

// Route imports
import authRoutes         from './routes/auth.routes.js';
import documentRoutes     from './routes/document.routes.js';
import conversationRoutes from './routes/conversation.routes.js';
import aiRoutes           from './routes/ai.routes.js';
import agentRoutes        from './routes/agent.routes.js';

const app = express();

// ─── Security Middleware ───────────────────────────────────────────────────────
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}));

app.use(cors({
  origin: config.clientUrl,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));

// ─── Request Parsing & NoSQL Sanitization ─────────────────────────────────────
app.disable('x-powered-by');
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(sanitizeInput);

// ─── Logging ──────────────────────────────────────────────────────────────────
if (config.nodeEnv !== 'test') {
  app.use(morgan(config.nodeEnv === 'production' ? 'combined' : 'dev'));
}

// ─── Global Rate Limit ────────────────────────────────────────────────────────
app.use('/api/', apiLimiter);

// ─── Static Files (uploaded PDFs served only to authenticated users via API) ──
// Direct static serving is intentionally disabled; files are served via /api/documents
// app.use('/uploads', express.static(path.join(__dirname, '../uploads')));

// ─── Health Check ─────────────────────────────────────────────────────────────
app.get('/api/health', (_req, res) => {
  res.json({
    success: true,
    message: 'DocuMind AI API is running',
    version: '2.0.0',
    timestamp: new Date().toISOString(),
    environment: config.nodeEnv,
  });
});

// ─── API Routes ───────────────────────────────────────────────────────────────
app.use('/api/auth',          authRoutes);
app.use('/api/documents',     documentRoutes);
app.use('/api/conversations', conversationRoutes);
app.use('/api/ai',            aiLimiter, aiRoutes);
app.use('/api/agents',        agentRoutes);

// Phase 3+: quizzes, workflows, agent-runs
// app.use('/api/quizzes',    quizRoutes);
// app.use('/api/agent-runs', agentRunRoutes);

// ─── API Documentation (Swagger / OpenAPI 3.0) ───────────────────────────────
mountSwagger(app);

// ─── 404 Handler ──────────────────────────────────────────────────────────────
app.use((_req, res) => {
  res.status(404).json({ success: false, error: 'Route not found' });
});

// ─── Global Error Handler (must be last) ─────────────────────────────────────
app.use(errorHandler);

export default app;
