/**
 * ai.controller.js — HTTP handlers for RAG-based AI endpoints.
 *
 * Routes:
 *   POST /api/ai/ask    — answer a question grounded in a document
 *   POST /api/ai/search — return relevant chunks for a query (no generation)
 *
 * All handlers verify document ownership via the retrieval service.
 */

import { body, validationResult } from 'express-validator';
import { Document }         from '../models/Document.js';
import { DocumentChunk }    from '../models/DocumentChunk.js';
import { askDocument }      from '../services/rag.service.js';
import { retrieveRelevantChunks } from '../services/retrieval.service.js';
import { ApiResponse }      from '../utils/ApiResponse.js';
import { AppError }         from '../utils/AppError.js';
import { logger }           from '../utils/logger.js';

// ─── Validation rules (exported so the router can compose them) ───────────────

export const askValidation = [
  body('documentId')
    .isMongoId()
    .withMessage('documentId must be a valid MongoDB ObjectId'),
  body('question')
    .isString()
    .trim()
    .notEmpty()
    .withMessage('question is required')
    .isLength({ max: 2000 })
    .withMessage('question must be ≤ 2000 characters'),
  body('topK')
    .optional()
    .isInt({ min: 1, max: 20 })
    .withMessage('topK must be an integer between 1 and 20')
    .toInt(),
  body('history')
    .optional()
    .isArray()
    .withMessage('history must be an array'),
];

export const searchValidation = [
  body('documentId')
    .isMongoId()
    .withMessage('documentId must be a valid MongoDB ObjectId'),
  body('query')
    .isString()
    .trim()
    .notEmpty()
    .withMessage('query is required')
    .isLength({ max: 1000 })
    .withMessage('query must be ≤ 1000 characters'),
  body('topK')
    .optional()
    .isInt({ min: 1, max: 20 })
    .toInt(),
];

// ─── Helpers ──────────────────────────────────────────────────────────────────

const checkValidation = (req) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    throw new AppError('Validation failed', 400, errors.array());
  }
};

// ─── Handlers ─────────────────────────────────────────────────────────────────

/**
 * @route   POST /api/ai/ask
 * @access  Private
 * @body    { documentId, question, topK?, history? }
 * @desc    Answer a natural-language question grounded in document content.
 */
export const ask = async (req, res) => {
  checkValidation(req);

  const { documentId, question, topK = 5, history = [] } = req.body;
  const userId = req.user._id;

  // Load document title for the system prompt
  const doc = await Document.findOne({ _id: documentId, userId })
    .select('metadata.title extractionStatus chunkCount')
    .lean();

  if (!doc) throw new AppError('Document not found', 404);

  if (doc.extractionStatus !== 'extracted') {
    throw new AppError(
      `Document text has not been extracted (status: ${doc.extractionStatus}). ` +
      'Please upload and extract the document first.',
      422
    );
  }

  if (!doc.chunkCount || doc.chunkCount === 0) {
    throw new AppError(
      'Document has not been indexed for search. ' +
      'Call POST /api/documents/:id/index first.',
      422
    );
  }

  const result = await askDocument({
    question,
    documentId: documentId.toString(),
    userId:     userId.toString(),
    documentTitle: doc.metadata?.title || '',
    topK,
    history,
  });

  logger.info('AI answer returned', {
    userId: userId.toString(),
    documentId,
    hasEvidence: result.hasEvidence,
  });

  return ApiResponse.success(res, {
    answer:      result.answer,
    sourcePages: result.sourcePages,
    hasEvidence: result.hasEvidence,
    chunkCount:  result.chunks.length,
    // Include top-level chunk summaries (no embeddings)
    sources: result.chunks.map((c) => ({
      pageNumber: c.pageNumber,
      chunkIndex: c.chunkIndex,
      excerpt:    c.text.slice(0, 200) + (c.text.length > 200 ? '…' : ''),
      score:      c.score,
    })),
  }, 'Answer generated successfully');
};

/**
 * @route   POST /api/ai/search
 * @access  Private
 * @body    { documentId, query, topK? }
 * @desc    Semantic search — return relevant chunks without generating an answer.
 *          Useful for debugging retrieval quality or building custom UIs.
 */
export const search = async (req, res) => {
  checkValidation(req);

  const { documentId, query, topK = 5 } = req.body;
  const userId = req.user._id;

  // Verify document ownership before searching
  const doc = await Document.findOne({ _id: documentId, userId })
    .select('_id chunkCount extractionStatus')
    .lean();

  if (!doc) throw new AppError('Document not found', 404);

  if (doc.extractionStatus !== 'extracted') {
    throw new AppError(
      `Document text has not been extracted (status: ${doc.extractionStatus}).`,
      422
    );
  }

  if (!doc.chunkCount || doc.chunkCount === 0) {
    throw new AppError(
      'Document has not been indexed for search. ' +
      'Call POST /api/documents/:id/index first.',
      422
    );
  }

  const chunks = await retrieveRelevantChunks(
    query,
    documentId.toString(),
    userId.toString(),
    topK
  );

  return ApiResponse.success(res, {
    query,
    resultCount: chunks.length,
    results: chunks.map((c) => ({
      pageNumber: c.pageNumber,
      chunkIndex: c.chunkIndex,
      text:       c.text,
      score:      c.score ?? null,
    })),
  }, 'Search complete');
};
