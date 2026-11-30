/**
 * document.controller.js — HTTP handlers for document management.
 *
 * All handlers:
 *  - Are wrapped by asyncHandler (no try/catch needed here)
 *  - Enforce ownership via findOwnedDocument (throws 404 on mismatch)
 *  - Never expose filePath in responses
 *  - Delegate file I/O to services (pdf.service, fileStorage.service)
 */

import { Document }      from '../models/Document.js';
import { DocumentChunk } from '../models/DocumentChunk.js';
import { ApiResponse }   from '../utils/ApiResponse.js';
import { AppError }      from '../utils/AppError.js';
import { logger }        from '../utils/logger.js';
import { validatePdfSignature, extractPdfContent } from '../services/pdf.service.js';
import { deleteFile }    from '../services/fileStorage.service.js';
import { indexDocument as indexDocumentService } from '../services/retrieval.service.js';

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Ownership helper — throws 404 (not 403) to prevent resource enumeration.
 * Always scope document queries to req.user._id.
 *
 * @param {string} docId
 * @param {string} userId
 * @returns {Promise<Document>}
 */
const findOwnedDocument = async (docId, userId) => {
  const doc = await Document.findOne({ _id: docId, userId });
  if (!doc) throw new AppError('Document not found', 404);
  return doc;
};

/**
 * Strip filePath before sending to client.
 * @param {object} docObj  Plain JS object from doc.toObject()
 * @returns {object}
 */
const sanitizeDoc = (docObj) => {
  const { filePath, ...safe } = docObj;
  return safe;
};

/**
 * Process a single uploaded file: validate signature → extract → persist.
 *
 * @param {Express.Multer.File} file   Multer file object
 * @param {string}              userId Authenticated user's _id
 * @returns {Promise<Document>}        Saved Document (plain object, no filePath)
 */
const processUploadedFile = async (file, userId) => {
  // 1. Validate magic bytes (beyond MIME type check in multer)
  await validatePdfSignature(file.path);

  // 2. Create DB record immediately so the user gets a doc ID
  const doc = await Document.create({
    userId,
    fileName:         file.filename,
    originalName:     file.originalname,
    filePath:         file.path,
    mimeType:         file.mimetype,
    fileSize:         file.size,
    status:           'processing',
    extractionStatus: 'processing',
  });

  // 3. Extract text — synchronous in Phase 3 (Phase 5 will add a job queue)
  try {
    const { pages, metadata } = await extractPdfContent(file.path);

    await Document.findByIdAndUpdate(
      doc._id,
      {
        status:           'ready',
        extractionStatus: 'extracted',
        extractedPages:   pages,
        metadata: {
          pageCount: metadata.pageCount,
          title:     metadata.title,
          author:    metadata.author,
          subject:   metadata.subject,
          keywords:  metadata.keywords,
        },
      },
      { returnDocument: 'after' }
    );

    logger.info('Document processed successfully', {
      documentId: doc._id,
      userId,
      pageCount: metadata.pageCount,
    });

    // Re-fetch the updated doc (without filePath in the select)
    const updated = await Document.findById(doc._id).select('-filePath').lean();
    return updated;
  } catch (extractionErr) {
    // Persist the failure — don't delete the file (admin may need it for debugging)
    await Document.findByIdAndUpdate(doc._id, {
      status:           'error',
      extractionStatus: 'failed',
      processingError:  extractionErr.message,
    });

    logger.error('PDF extraction failed', {
      documentId: doc._id,
      userId,
      error: extractionErr.message,
    });

    // Re-throw so the route layer can respond with the appropriate HTTP status
    throw extractionErr;
  }
};

// ─── Route Handlers ───────────────────────────────────────────────────────────

/**
 * @route   GET /api/documents
 * @access  Private
 * @desc    List all documents owned by the current user (paginated).
 */
export const listDocuments = async (req, res) => {
  const page  = Math.max(1, parseInt(req.query.page, 10)  || 1);
  const limit = Math.min(50, parseInt(req.query.limit, 10) || 20);
  const skip  = (page - 1) * limit;

  const [documents, total] = await Promise.all([
    Document.find({ userId: req.user._id })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .select('-filePath -extractedPages'), // keep list lightweight
    Document.countDocuments({ userId: req.user._id }),
  ]);

  return ApiResponse.success(res, {
    documents,
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  });
};

/**
 * @route   GET /api/documents/:id
 * @access  Private (owner only)
 */
export const getDocument = async (req, res) => {
  const doc = await Document.findOne({ _id: req.params.id, userId: req.user._id })
    .select('-filePath -extractedPages')
    .lean();

  if (!doc) throw new AppError('Document not found', 404);

  return ApiResponse.success(res, { document: doc });
};

/**
 * @route   POST /api/documents
 * @route   POST /api/documents/upload
 * @access  Private
 * @desc    Upload and process a single PDF file.
 */
export const uploadDocument = async (req, res) => {
  if (!req.file) throw new AppError('No file uploaded', 400);

  const result = await processUploadedFile(req.file, req.user._id);

  return ApiResponse.created(
    res,
    { document: result },
    'Document uploaded and processed successfully'
  );
};

/**
 * @route   POST /api/documents/upload-multiple
 * @access  Private
 * @desc    Upload and process multiple PDF files (up to 10).
 */
export const uploadMultipleDocuments = async (req, res) => {
  if (!req.files || req.files.length === 0) {
    throw new AppError('No files uploaded', 400);
  }

  const results = await Promise.allSettled(
    req.files.map((file) => processUploadedFile(file, req.user._id))
  );

  const documents = [];
  const errors    = [];

  results.forEach((result, idx) => {
    const originalName = req.files[idx].originalname;
    if (result.status === 'fulfilled') {
      documents.push(result.value);
    } else {
      errors.push({ file: originalName, error: result.reason?.message ?? 'Processing failed' });
    }
  });

  const allFailed = documents.length === 0;
  const status    = allFailed ? 207 : 207; // Always 207 (Multi-Status) for mixed results

  return res.status(status).json({
    success: !allFailed,
    message: `Processed ${documents.length}/${req.files.length} file(s) successfully`,
    data: { documents, errors },
  });
};

/**
 * @route   GET /api/documents/:id/text
 * @access  Private (owner only)
 * @desc    Return the full extracted text of a document.
 */
export const getDocumentText = async (req, res) => {
  const doc = await Document.findOne({ _id: req.params.id, userId: req.user._id })
    .select('extractedPages metadata status extractionStatus')
    .lean();

  if (!doc) throw new AppError('Document not found', 404);

  if (doc.extractionStatus !== 'extracted') {
    throw new AppError(
      `Text not available — document extraction status is "${doc.extractionStatus}"`,
      422
    );
  }

  const pages     = doc.extractedPages ?? [];
  const fullText  = pages.map((p) => p.text).join('\n\n');
  const totalWords = pages.reduce((sum, p) => sum + p.wordCount, 0);

  return ApiResponse.success(res, {
    pageCount:  doc.metadata?.pageCount ?? pages.length,
    wordCount:  totalWords,
    text:       fullText,
  });
};

/**
 * @route   GET /api/documents/:id/pages/:pageNumber
 * @access  Private (owner only)
 * @desc    Return the extracted text for a single page.
 */
export const getDocumentPage = async (req, res) => {
  const pageNum = parseInt(req.params.pageNumber, 10);

  if (!Number.isInteger(pageNum) || pageNum < 1) {
    throw new AppError('pageNumber must be a positive integer', 400);
  }

  const doc = await Document.findOne({ _id: req.params.id, userId: req.user._id })
    .select('extractedPages metadata status extractionStatus')
    .lean();

  if (!doc) throw new AppError('Document not found', 404);

  if (doc.extractionStatus !== 'extracted') {
    throw new AppError(
      `Page text not available — document extraction status is "${doc.extractionStatus}"`,
      422
    );
  }

  const page = (doc.extractedPages ?? []).find((p) => p.pageNumber === pageNum);

  if (!page) {
    throw new AppError(
      `Page ${pageNum} not found. Document has ${doc.metadata?.pageCount ?? 0} page(s).`,
      404
    );
  }

  return ApiResponse.success(res, { page });
};

/**
 * @route   DELETE /api/documents/:id
 * @access  Private (owner only)
 */
export const deleteDocument = async (req, res) => {
  const doc = await findOwnedDocument(req.params.id, req.user._id);

  // Capture the file path before deletion
  const filePath = doc.filePath;

  // Delete DB record first
  await Document.deleteOne({ _id: doc._id });

  // Delete all associated chunks
  await DocumentChunk.deleteMany({ documentId: doc._id });

  // Best-effort file cleanup (swallows ENOENT — see fileStorage.service.js)
  await deleteFile(filePath);

  logger.info('Document deleted', { documentId: doc._id, userId: req.user._id });

  return ApiResponse.success(res, {}, 'Document deleted successfully');
};

/**
 * @route   POST /api/documents/:id/index
 * @access  Private (owner only)
 * @desc    Chunk extracted text, generate embeddings, store in vector store.
 */
export const indexDocument = async (req, res) => {
  const docId  = req.params.id;
  const userId = req.user._id;

  const result = await indexDocumentService(docId, userId.toString());

  logger.info('Document index complete via API', { docId, chunkCount: result.chunkCount });

  return ApiResponse.success(
    res,
    { chunkCount: result.chunkCount },
    `Document indexed successfully — ${result.chunkCount} chunks created`
  );
};
