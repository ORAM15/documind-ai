/**
 * retrieval.service.js — RAG pipeline: index documents and search chunks.
 *
 * Public API:
 *   indexDocument(documentId, userId)         — chunk → embed → persist to DB
 *   searchDocument(query, documentId, userId) — embed query → vector search
 *   retrieveRelevantChunks(query, documentId, userId, topK)
 *
 * Vector search is performed via MongoDB Atlas Vector Search ($vectorSearch).
 * The Atlas index MUST be pre-created on the `documetchunks` collection.
 * See PROJECT_PROGRESS.md for the exact index configuration.
 *
 * Required env:
 *   GEMINI_API_KEY          — for embedding generation
 *   MONGODB_URI             — must point to Atlas (not localhost) for vector search
 *   VECTOR_SEARCH_INDEX     — Atlas index name (default: "chunk_vector_index")
 *   VECTOR_SEARCH_TOP_K     — default number of results (default: 5)
 */

import mongoose from 'mongoose';
import { Document }      from '../models/Document.js';
import { DocumentChunk } from '../models/DocumentChunk.js';
import { chunkDocument } from './chunking.service.js';
import { embedTexts, embedQuery } from './embedding.service.js';
import { AppError } from '../utils/AppError.js';
import { logger }   from '../utils/logger.js';

// ─── Config ───────────────────────────────────────────────────────────────────

const VECTOR_INDEX = process.env.VECTOR_SEARCH_INDEX || 'chunk_vector_index';
const DEFAULT_TOP_K = parseInt(process.env.VECTOR_SEARCH_TOP_K, 10) || 5;

// ─── Test overrides ───────────────────────────────────────────────────────────
export const _overrides = {};

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Load a Document and verify ownership. Throws 404 on mismatch.
 */
const loadOwnedDoc = async (documentId, userId) => {
  const doc = await Document.findOne({ _id: documentId, userId }).lean();
  if (!doc) throw new AppError('Document not found', 404);
  return doc;
};

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Chunk a document, generate embeddings, and persist all chunks to MongoDB.
 * Idempotent: existing chunks for this document are deleted before re-indexing.
 *
 * Steps:
 *   1. Load document + verify ownership
 *   2. Verify text has been extracted (extractionStatus === 'extracted')
 *   3. Delete existing chunks (supports re-indexing)
 *   4. Chunk the extracted pages
 *   5. Generate embeddings in batches
 *   6. Bulk-insert DocumentChunk records
 *   7. Update Document.chunkCount
 *
 * @param {string} documentId
 * @param {string} userId
 * @returns {Promise<{ chunkCount: number }>}
 */
export const indexDocument = async (documentId, userId) => {
  const doc = await Document.findOne({ _id: documentId, userId })
    .select('extractionStatus extractedPages metadata status')
    .lean();

  if (!doc) throw new AppError('Document not found', 404);

  if (doc.extractionStatus !== 'extracted') {
    throw new AppError(
      `Cannot index document — extraction status is "${doc.extractionStatus}". ` +
      'Upload and extract the document first.',
      422
    );
  }

  const pages = doc.extractedPages ?? [];
  if (pages.length === 0) {
    throw new AppError('Document has no extracted text to index.', 422);
  }

  logger.info('Starting document indexing', { documentId, userId });

  // 1. Delete existing chunks (re-index support)
  await DocumentChunk.deleteMany({ documentId });

  // 2. Chunk the pages
  const rawChunks = chunkDocument({
    documentId: documentId.toString(),
    userId:     userId.toString(),
    pages,
  });

  if (rawChunks.length === 0) {
    throw new AppError('Document produced no indexable chunks.', 422);
  }

  // 3. Generate embeddings
  const texts      = rawChunks.map((c) => c.text);
  const embeddings = await embedTexts(texts);

  // 4. Build DB records
  const chunkDocs = rawChunks.map((chunk, i) => ({
    userId:     new mongoose.Types.ObjectId(userId),
    documentId: new mongoose.Types.ObjectId(documentId),
    text:       chunk.text,
    pageNumber: chunk.pageNumber,
    chunkIndex: chunk.chunkIndex,
    embedding:  embeddings[i],
    metadata: {
      documentTitle: doc.metadata?.title || '',
      wordCount:     chunk.metadata.wordCount,
      charCount:     chunk.metadata.charCount,
    },
  }));

  // 5. Bulk insert
  await DocumentChunk.insertMany(chunkDocs, { ordered: false });

  // 6. Update Document.chunkCount
  await Document.findByIdAndUpdate(documentId, { chunkCount: chunkDocs.length });

  logger.info('Document indexed successfully', {
    documentId,
    chunkCount: chunkDocs.length,
  });

  return { chunkCount: chunkDocs.length };
};

/**
 * Search a document's chunks using MongoDB Atlas Vector Search.
 *
 * Falls back to a text-score sort when Atlas Vector Search is unavailable
 * (e.g. local MongoDB without vector search support).
 *
 * @param {string} query        Natural language question
 * @param {string} documentId   Restrict search to this document
 * @param {string} userId       Ownership filter
 * @param {number} [topK=5]     Number of results to return
 * @returns {Promise<Array<{ text, pageNumber, chunkIndex, score }>>}
 */
export const searchDocument = async (query, documentId, userId, topK = DEFAULT_TOP_K) => {
  if (!query?.trim()) throw new AppError('Query cannot be empty', 400);

  // Verify document ownership (don't load pages — just metadata)
  await loadOwnedDoc(documentId, userId);

  // Check that document has been indexed; auto-index extracted PDFs on first search
  let chunkCount = await DocumentChunk.countDocuments({ documentId });
  if (chunkCount === 0) {
    const doc = await Document.findOne({ _id: documentId, userId })
      .select('extractionStatus')
      .lean();
    if (doc?.extractionStatus === 'extracted') {
      logger.info('Auto-indexing extracted document before search', { documentId });
      const indexed = await indexDocument(documentId, userId);
      chunkCount = indexed.chunkCount;
    } else {
      throw new AppError(
        'Document has not been indexed yet. Call POST /api/documents/:id/index first.',
        422
      );
    }
  }

  // Generate query embedding
  const queryVec = await embedQuery(query.trim());

  // ── Atlas Vector Search ───────────────────────────────────────────────────
  // Uses $vectorSearch aggregation stage — only available on Atlas M10+.
  // If running against local MongoDB, this will throw and we fall back below.
  try {
    const pipeline = [
      {
        $vectorSearch: {
          index:         VECTOR_INDEX,
          path:          'embedding',
          queryVector:   queryVec,
          numCandidates: topK * 10, // over-fetch for better recall
          limit:         topK,
          filter: {
            documentId: new mongoose.Types.ObjectId(documentId),
            userId:     new mongoose.Types.ObjectId(userId),
          },
        },
      },
      {
        $project: {
          _id:        1,
          text:       1,
          pageNumber: 1,
          chunkIndex: 1,
          score:      { $meta: 'vectorSearchScore' },
        },
      },
    ];

    const results = await DocumentChunk.aggregate(pipeline);
    logger.info('Vector search complete', { documentId, query, resultCount: results.length });
    return results;
  } catch (err) {
    // Atlas vector search not available (local dev) → in-process cosine similarity fallback
    if (
      err?.message?.includes('$vectorSearch') ||
      err?.codeName === 'CommandNotFound' ||
      err?.code === 40324
    ) {
      logger.warn('Atlas Vector Search unavailable — using local vector similarity fallback', {
        error: err.message,
      });
      return localVectorFallback(query, queryVec, documentId, userId, topK);
    }
    throw new AppError(`Vector search failed: ${err.message}`, 502);
  }
};

const cosineSimilarity = (a, b) => {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || a.length === 0) {
    return -1;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
};

/**
 * Local semantic fallback when Atlas Vector Search is not available.
 * Computes exact cosine similarity over stored chunk embeddings, falling
 * back to keyword/leading chunks if embeddings are missing.
 *
 * @private
 */
const localVectorFallback = async (query, queryVec, documentId, userId, topK) => {
  const allChunks = await DocumentChunk.find({
    documentId: new mongoose.Types.ObjectId(documentId),
    userId:     new mongoose.Types.ObjectId(userId),
  })
    .select('text pageNumber chunkIndex embedding')
    .sort({ pageNumber: 1, chunkIndex: 1 })
    .lean();

  if (allChunks.length === 0) return [];

  const hasEmbeddings = Array.isArray(queryVec) && queryVec.length > 0 &&
    allChunks.some((c) => Array.isArray(c.embedding) && c.embedding.length === queryVec.length);

  if (hasEmbeddings) {
    return allChunks
      .map((c) => ({
        _id: c._id,
        text: c.text,
        pageNumber: c.pageNumber,
        chunkIndex: c.chunkIndex,
        score: cosineSimilarity(queryVec, c.embedding),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);
  }

  // Fallback if no embeddings are stored on chunks
  const words = query.trim().split(/\s+/).filter((w) => w.length > 2).slice(0, 10);
  if (words.length > 0) {
    const escaped = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const regex = new RegExp(escaped.join('|'), 'i');
    const matched = allChunks.filter((c) => regex.test(c.text));
    if (matched.length > 0) {
      return matched.slice(0, topK).map(({ embedding: _e, ...c }) => ({ ...c, score: null }));
    }
  }

  return allChunks.slice(0, topK).map(({ embedding: _e, ...c }) => ({ ...c, score: null }));
};

/**
 * High-level helper: search + filter + return top-K chunks.
 * Convenience wrapper used by the RAG service.
 *
 * @param {string} query
 * @param {string} documentId
 * @param {string} userId
 * @param {number} [topK=5]
 * @returns {Promise<Array>}
 */
export const retrieveRelevantChunks = async (query, documentId, userId, topK = DEFAULT_TOP_K) => {
  if (_overrides.retrieveRelevantChunks) return _overrides.retrieveRelevantChunks(query, documentId, userId, topK);
  return searchDocument(query, documentId, userId, topK);
};
