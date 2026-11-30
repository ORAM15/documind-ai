/**
 * DocumentChunk — stores a text chunk with its embedding vector.
 *
 * One Document → many DocumentChunks (created during RAG indexing).
 * The `embedding` field holds the float32 vector produced by Gemini's
 * text-embedding-004 model (768 dimensions).
 *
 * Atlas Vector Search index must be created separately on the
 * `embedding` field — see PROJECT_PROGRESS.md for instructions.
 */

import mongoose from 'mongoose';

const documentChunkSchema = new mongoose.Schema(
  {
    // ─── Ownership ────────────────────────────────────────────────────────────
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },

    documentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Document',
      required: true,
      index: true,
    },

    // ─── Chunk content ────────────────────────────────────────────────────────
    text: {
      type: String,
      required: true,
    },

    // ─── Location metadata ────────────────────────────────────────────────────
    pageNumber: {
      type: Number,
      required: true,
      min: 1,
    },

    chunkIndex: {
      type: Number,
      required: true,
      min: 0,
    },

    // ─── Embedding vector ─────────────────────────────────────────────────────
    // text-embedding-004 → 768 dimensions
    embedding: {
      type: [Number],
      required: true,
      validate: {
        validator: (v) => v.length === 768,
        message: 'Embedding must have exactly 768 dimensions',
      },
    },

    // ─── Extra metadata ───────────────────────────────────────────────────────
    metadata: {
      documentTitle: { type: String, default: '' },
      wordCount:     { type: Number, default: 0 },
      charCount:     { type: Number, default: 0 },
    },
  },
  {
    timestamps: true,
  }
);

// ─── Indexes ─────────────────────────────────────────────────────────────────
// Compound index for efficient per-document chunk retrieval
documentChunkSchema.index({ documentId: 1, chunkIndex: 1 });
// Ownership-scoped queries
documentChunkSchema.index({ userId: 1, documentId: 1 });

/**
 * NOTE: The vector search index on `embedding` CANNOT be created via
 * Mongoose. It must be created in MongoDB Atlas UI or Atlas CLI.
 * See PROJECT_PROGRESS.md → "MongoDB Atlas Vector Search Setup".
 */

export const DocumentChunk = mongoose.model('DocumentChunk', documentChunkSchema);
