/**
 * chunking.service.js — Splits extracted PDF pages into overlapping text chunks.
 *
 * Design decisions:
 *  - Sentence-aware splitting: tries to break at sentence boundaries (. ! ?)
 *    before falling back to word boundaries.
 *  - Configurable chunk size (chars) and overlap (chars).
 *  - Each chunk carries: documentId, userId, pageNumber, chunkIndex, text.
 *  - Empty pages are skipped — no empty chunks stored.
 *  - Pure function — no DB or HTTP dependencies.
 */

import { logger } from '../utils/logger.js';

// ─── Defaults (override via options) ─────────────────────────────────────────

export const DEFAULT_CHUNK_SIZE    = 1000; // characters per chunk
export const DEFAULT_CHUNK_OVERLAP = 150;  // overlap between consecutive chunks
export const MIN_CHUNK_LENGTH      = 50;   // skip chunks shorter than this

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Find the best split point near `target` index.
 * Prefers sentence-ending punctuation, then whitespace.
 *
 * @param {string} text
 * @param {number} target   Ideal split position
 * @param {number} window   Characters to look backward for a good break
 * @returns {number}        Actual split position
 */
const findSplitPoint = (text, target, window = 200) => {
  if (target >= text.length) return text.length;

  const searchStart = Math.max(0, target - window);
  const slice = text.slice(searchStart, target);

  // 1. Try sentence boundary (.  !  ?)
  const sentenceMatch = slice.match(/[.!?][^.!?]*$/);
  if (sentenceMatch) {
    return searchStart + sentenceMatch.index + 1;
  }

  // 2. Try word boundary (space / newline)
  const spaceIdx = slice.lastIndexOf(' ');
  if (spaceIdx !== -1) {
    return searchStart + spaceIdx + 1;
  }

  // 3. Hard cut at target
  return target;
};

/**
 * Split a single page's text into overlapping chunks.
 *
 * @param {string} text
 * @param {object} opts
 * @param {number} opts.chunkSize
 * @param {number} opts.chunkOverlap
 * @returns {string[]}  Array of chunk strings
 */
const splitText = (text, { chunkSize, chunkOverlap }) => {
  const chunks = [];
  let start = 0;

  while (start < text.length) {
    const end = findSplitPoint(text, start + chunkSize);
    const chunk = text.slice(start, end).trim();

    if (chunk.length >= MIN_CHUNK_LENGTH) {
      chunks.push(chunk);
    }

    // Advance start, pulling back by overlap
    const next = end - chunkOverlap;
    if (next <= start) {
      // Guard against infinite loop on very short texts
      start = end;
    } else {
      start = next;
    }
  }

  return chunks;
};

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * @typedef {object} ChunkRecord
 * @property {string}  documentId   Stringified ObjectId
 * @property {string}  userId       Stringified ObjectId
 * @property {number}  pageNumber   1-indexed source page
 * @property {number}  chunkIndex   Global 0-indexed position across all pages
 * @property {string}  text         Chunk text content
 * @property {object}  metadata     { wordCount, charCount }
 */

/**
 * Chunk extracted PDF pages into overlapping segments ready for embedding.
 *
 * @param {object}        params
 * @param {string}        params.documentId
 * @param {string}        params.userId
 * @param {Array<{pageNumber:number, text:string}>} params.pages
 * @param {object}        [params.options]
 * @param {number}        [params.options.chunkSize=1000]
 * @param {number}        [params.options.chunkOverlap=150]
 * @returns {ChunkRecord[]}
 */
export const chunkDocument = ({
  documentId,
  userId,
  pages,
  options = {},
}) => {
  const chunkSize    = options.chunkSize    ?? DEFAULT_CHUNK_SIZE;
  const chunkOverlap = options.chunkOverlap ?? DEFAULT_CHUNK_OVERLAP;

  if (!pages || pages.length === 0) {
    logger.warn('chunkDocument called with no pages', { documentId });
    return [];
  }

  const allChunks = [];
  let globalIndex = 0;

  for (const page of pages) {
    const text = (page.text ?? '').trim();
    if (!text) continue; // skip empty pages

    const pageChunks = splitText(text, { chunkSize, chunkOverlap });

    for (const chunkText of pageChunks) {
      allChunks.push({
        documentId: documentId.toString(),
        userId:     userId.toString(),
        pageNumber: page.pageNumber,
        chunkIndex: globalIndex++,
        text:       chunkText,
        metadata: {
          wordCount: chunkText.split(/\s+/).filter(Boolean).length,
          charCount: chunkText.length,
        },
      });
    }
  }

  logger.info('Document chunked', {
    documentId,
    pageCount: pages.length,
    chunkCount: allChunks.length,
    chunkSize,
    chunkOverlap,
  });

  return allChunks;
};
