/**
 * embedding.service.js — Generates text embeddings via Google Gemini API.
 *
 * Uses: @google/generative-ai  (GoogleGenerativeAI client)
 * Model: text-embedding-004  → 768-dimensional float32 vectors
 *
 * Design decisions:
 *  - Batching: Gemini's embedContent is per-request; we batch locally
 *    to stay under rate limits and avoid hammering the API.
 *  - Retry: simple exponential back-off on 429 / 503.
 *  - Pure function — no DB writes here; callers store the results.
 *  - _overrides: a mutable object for test injection (avoids ESM read-only issues).
 *
 * Required env:
 *   GEMINI_API_KEY          Your Google AI Studio key
 *   GEMINI_EMBEDDING_MODEL  (optional, default: text-embedding-004)
 *   EMBEDDING_BATCH_SIZE    (optional, default: 20)
 */

import { GoogleGenerativeAI } from '@google/generative-ai';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';

// ─── Config ───────────────────────────────────────────────────────────────────

const EMBEDDING_MODEL = process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-001';
const BATCH_SIZE      = parseInt(process.env.EMBEDDING_BATCH_SIZE, 10) || 20;
const VECTOR_DIM      = 768;

const MAX_RETRIES     = 3;
const RETRY_DELAY_MS  = 1000;

// ─── Test overrides (writable object — avoids ESM namespace read-only issue) ──
export const _overrides = {};

// ─── Client (lazy init) ───────────────────────────────────────────────────────

let _client = null;

const getClient = () => {
  if (_client) return _client;
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new AppError(
      'GEMINI_API_KEY is not configured. Set it in your .env file.',
      500
    );
  }
  _client = new GoogleGenerativeAI(apiKey);
  return _client;
};

const getModel = () => getClient().getGenerativeModel({ model: EMBEDDING_MODEL });

// ─── Helpers ──────────────────────────────────────────────────────────────────

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const embedOne = async (text, attempt = 1) => {
  try {
    const model = getModel();
    const result = await model.embedContent({
      content: { parts: [{ text }], role: 'user' },
      taskType: 'RETRIEVAL_DOCUMENT',
      outputDimensionality: VECTOR_DIM,
    });
    const values = result?.embedding?.values;
    if (!values || values.length !== VECTOR_DIM) {
      throw new Error(`Unexpected embedding dimension: ${values?.length}`);
    }
    return Array.from(values);
  } catch (err) {
    const isRetryable =
      err?.status === 429 ||
      err?.status === 503 ||
      err?.message?.includes('quota') ||
      err?.message?.includes('rate');

    if (isRetryable && attempt <= MAX_RETRIES) {
      const delay = RETRY_DELAY_MS * 2 ** (attempt - 1);
      logger.warn(`Embedding API rate limit — retrying in ${delay}ms`, { attempt });
      await sleep(delay);
      return embedOne(text, attempt + 1);
    }

    throw new AppError(
      `Embedding generation failed: ${err.message}`,
      err?.status === 429 ? 429 : 502
    );
  }
};

// ─── Public API ───────────────────────────────────────────────────────────────

export const embedQuery = async (query) => {
  if (_overrides.embedQuery) return _overrides.embedQuery(query);
  try {
    const model = getModel();
    const result = await model.embedContent({
      content: { parts: [{ text: query }], role: 'user' },
      taskType: 'RETRIEVAL_QUERY',
      outputDimensionality: VECTOR_DIM,
    });
    const values = result?.embedding?.values;
    if (!values || values.length !== VECTOR_DIM) {
      throw new Error(`Unexpected embedding dimension: ${values?.length}`);
    }
    return Array.from(values);
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(`Query embedding failed: ${err.message}`, 502);
  }
};

export const embedTexts = async (texts) => {
  if (_overrides.embedTexts) return _overrides.embedTexts(texts);
  if (!texts || texts.length === 0) return [];

  const embeddings = new Array(texts.length);
  const batches = [];

  for (let i = 0; i < texts.length; i += BATCH_SIZE) {
    batches.push({ start: i, items: texts.slice(i, i + BATCH_SIZE) });
  }

  logger.info('Generating embeddings', {
    total: texts.length,
    batchCount: batches.length,
    batchSize: BATCH_SIZE,
  });

  for (const batch of batches) {
    const results = await Promise.all(batch.items.map((t) => embedOne(t)));
    results.forEach((vec, j) => {
      embeddings[batch.start + j] = vec;
    });
    if (batches.length > 1) await sleep(200);
  }

  return embeddings;
};

export const EMBEDDING_DIMENSION = VECTOR_DIM;
