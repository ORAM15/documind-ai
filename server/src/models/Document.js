import mongoose from 'mongoose';

/**
 * Document — represents an uploaded PDF file.
 * Linked to a User via `userId` (ownership enforcement).
 * Chunks (vectors) live in a separate Chunk collection.
 */
const documentSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },

    fileName: {
      type: String,
      required: [true, 'File name is required'],
      trim: true,
      maxlength: [255, 'File name too long'],
    },

    originalName: {
      type: String,
      required: true,
      trim: true,
    },

    filePath: {
      type: String,
      required: true,
    },

    mimeType: {
      type: String,
      required: true,
      enum: ['application/pdf'],
    },

    fileSize: {
      type: Number,
      required: true,
      min: 0,
    },

    status: {
      type: String,
      enum: ['uploaded', 'processing', 'ready', 'error'],
      default: 'uploaded',
      index: true,
    },

    // Populated during Phase 3 (PDF Analysis Agent)
    metadata: {
      pageCount:  { type: Number, default: 0 },
      title:      { type: String, default: '' },
      author:     { type: String, default: '' },
      subject:    { type: String, default: '' },
      keywords:   { type: [String], default: [] },
      language:   { type: String, default: '' },
    },

    // Processing error message (if status === 'error')
    processingError: {
      type: String,
      default: null,
    },

    // Total chunks stored in the vector store (populated after Phase 3)
    chunkCount: {
      type: Number,
      default: 0,
    },

    // ── Phase 3: Extraction fields ────────────────────────────────────────────
    extractionStatus: {
      type: String,
      enum: ['pending', 'processing', 'extracted', 'failed'],
      default: 'pending',
      index: true,
    },

    // Per-page extracted text. Each entry: { pageNumber, text, wordCount }
    extractedPages: {
      type: [
        {
          pageNumber: { type: Number, required: true },
          text:       { type: String, default: '' },
          wordCount:  { type: Number, default: 0 },
          _id:        false,
        },
      ],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

// ─── Indexes ─────────────────────────────────────────────────────────────────
documentSchema.index({ userId: 1, createdAt: -1 });
documentSchema.index({ userId: 1, status: 1 });
documentSchema.index({ userId: 1, extractionStatus: 1 });

export const Document = mongoose.model('Document', documentSchema);
