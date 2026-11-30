import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

/**
 * Validate that a required env variable exists in production.
 * Returns the value (or undefined in non-production when missing).
 */
const required = (key, fallback = '') => {
  const val = process.env[key];
  if (!val && process.env.NODE_ENV === 'production') {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return val || fallback;
};

export const config = {
  // Server
  port:      parseInt(process.env.PORT, 10) || 5000,
  nodeEnv:   process.env.NODE_ENV || 'development',
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',

  // Database
  mongoUri: required('MONGODB_URI', 'mongodb://localhost:27017/documind-ai'),

  // Auth
  jwtSecret:    required('JWT_SECRET', 'dev-secret-change-in-production-min-32-chars'),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',

  // File Upload
  uploadDir:   process.env.UPLOAD_DIR   || 'uploads',
  maxFileSize: parseInt(process.env.MAX_FILE_SIZE, 10) || 50 * 1024 * 1024, // 50MB

  // Google Gemini AI (Phase 4)
  geminiApiKey:         process.env.GEMINI_API_KEY          || '',
  geminiEmbeddingModel: process.env.GEMINI_EMBEDDING_MODEL  || 'gemini-embedding-001',
  geminiChatModel:      process.env.GEMINI_CHAT_MODEL       || 'gemini-flash-lite-latest',
  embeddingBatchSize:   parseInt(process.env.EMBEDDING_BATCH_SIZE, 10) || 20,

  // RAG / Vector Search (Phase 4)
  vectorSearchIndex: process.env.VECTOR_SEARCH_INDEX || 'chunk_vector_index',
  vectorSearchTopK:  parseInt(process.env.VECTOR_SEARCH_TOP_K, 10) || 5,

  // Multi-Agent & External Research (Phase 5)
  tavilyApiKey:       process.env.TAVILY_API_KEY || '',
  agentMaxIterations: parseInt(process.env.AGENT_MAX_ITERATIONS, 10) || 3,

  // Redis / BullMQ (Phase 6+)
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
};
