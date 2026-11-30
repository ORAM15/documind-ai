/**
 * retrieval.js — Retrieval Agent
 *
 * Reuses Phase 4's `retrieveRelevantChunks` (MongoDB Atlas Vector Search +
 * keyword fallback) to fetch relevant PDF chunks with page numbers.
 *
 * Supports iterative retries: on `iterationCount > 0`, increases topK and
 * incorporates verification feedback or broadens the retrieval query, then
 * deduplicates against previously retrieved chunks.
 */

import { retrieveRelevantChunks } from '../../services/retrieval.service.js';
import { createAgentNode, extractUniquePages } from './nodeHelper.js';

export const _overrides = {};

const deduplicateChunks = (existing = [], incoming = []) => {
  const seen = new Set();
  const merged = [];

  for (const chunk of [...existing, ...incoming]) {
    const key = `${chunk.pageNumber}:${chunk.chunkIndex}`;
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(chunk);
    }
  }
  return merged;
};

export const retrievalNode = createAgentNode(
  'retrieval',
  async (state) => {
    if (_overrides.retrieval) {
      return _overrides.retrieval(state);
    }

    const {
      retrievalQuery,
      userQuery,
      documentId,
      userId,
      iterationCount = 0,
      verificationFeedback = '',
      retrievedChunks: prevChunks = [],
      documentMetadata = {},
    } = state;

    // On retries, widen search scope and incorporate feedback keywords
    const baseQuery = retrievalQuery || userQuery;
    const effectiveQuery =
      iterationCount > 0 && verificationFeedback
        ? `${baseQuery} ${verificationFeedback.slice(0, 120)}`
        : baseQuery;

    const topK = iterationCount > 0 ? Math.min(5 + iterationCount * 3, 15) : 5;

    // Skip vector search if document has 0 indexed chunks
    if (documentMetadata?.chunkCount === 0) {
      return {
        retrievedChunks: prevChunks,
        _outputSnapshot: { chunkCount: prevChunks.length, skipped: 'No indexed chunks' },
      };
    }

    const newChunks = await retrieveRelevantChunks(
      effectiveQuery,
      documentId.toString(),
      userId.toString(),
      topK
    );

    const mergedChunks = deduplicateChunks(prevChunks, newChunks);
    const sourcePages = extractUniquePages(mergedChunks);

    return {
      retrievedChunks: mergedChunks,
      sourcePages,
      _outputSnapshot: {
        query: effectiveQuery,
        topK,
        newlyRetrieved: newChunks.length,
        totalChunks: mergedChunks.length,
        sourcePages,
      },
    };
  },
  (state) => ({
    retrievedChunks: state.retrievedChunks || [],
  })
);
