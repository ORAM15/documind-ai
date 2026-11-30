/**
 * document.routes.js — Document API routes.
 *
 * All routes require authentication (router.use(protect)).
 * Multer handles file upload limits, MIME filtering, and UUID filenames.
 * File signature validation is performed in the controller (via pdf.service).
 *
 * Endpoints:
 *   GET    /api/documents                        — list documents (paginated)
 *   POST   /api/documents                        — upload single PDF (legacy)
 *   POST   /api/documents/upload                 — upload single PDF
 *   POST   /api/documents/upload-multiple        — upload up to 10 PDFs
 *   POST   /api/documents/:id/index              — trigger RAG indexing (Phase 4)
 *   GET    /api/documents/:id                    — get document metadata
 *   GET    /api/documents/:id/text               — get full extracted text
 *   GET    /api/documents/:id/pages/:pageNumber  — get a single page's text
 *   DELETE /api/documents/:id                    — delete document + file
 */

import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { v4 as uuidv4 } from 'uuid';
import { param } from 'express-validator';
import { protect } from '../middleware/auth.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import * as documentController from '../controllers/document.controller.js';
import { AppError } from '../utils/AppError.js';

// ─── Upload Directory ─────────────────────────────────────────────────────────
// Resolve lazily at request time so test env vars injected before server start
// are honoured. __dirname = server/src/routes/  →  ../../ = server/
const __filename = fileURLToPath(import.meta.url);
const __dirname  = path.dirname(__filename);
const SERVER_ROOT = path.resolve(__dirname, '../../'); // → server/

const resolveUploadDir = () => {
  const dir = process.env.UPLOAD_DIR || 'uploads';
  const abs = path.isAbsolute(dir) ? dir : path.resolve(SERVER_ROOT, dir);
  fs.mkdirSync(abs, { recursive: true }); // ensure dir exists at request time
  return abs;
};

// ─── Multer Configuration ─────────────────────────────────────────────────────

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    try {
      cb(null, resolveUploadDir());
    } catch (err) {
      cb(err);
    }
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.pdf';
    cb(null, `${uuidv4()}${ext}`);
  },
});

const fileFilter = (_req, file, cb) => {
  if (file.mimetype === 'application/pdf') {
    cb(null, true);
  } else {
    cb(new AppError('Only PDF files are accepted', 400), false);
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: parseInt(process.env.MAX_FILE_SIZE, 10) || 50 * 1024 * 1024 },
});

// ─── Param Validators ─────────────────────────────────────────────────────────

const mongoIdParam = (name) =>
  param(name).isMongoId().withMessage(`${name} must be a valid MongoDB ObjectId`);

const pageNumberParam = param('pageNumber')
  .isInt({ min: 1 })
  .withMessage('pageNumber must be a positive integer')
  .toInt();

// ─── Router ───────────────────────────────────────────────────────────────────

const router = Router();

// All document routes require authentication
router.use(protect);

// ── List & upload ─────────────────────────────────────────────────────────────
router.get('/', asyncHandler(documentController.listDocuments));

// Legacy single-upload (kept for backward compat)
router.post('/', upload.single('pdf'), asyncHandler(documentController.uploadDocument));

// Explicit upload routes
router.post('/upload', upload.single('pdf'), asyncHandler(documentController.uploadDocument));

router.post(
  '/upload-multiple',
  upload.array('pdfs', 10),
  asyncHandler(documentController.uploadMultipleDocuments)
);

// ── Per-document routes ───────────────────────────────────────────────────────
router.get(
  '/:id',
  [mongoIdParam('id')],
  validate,
  asyncHandler(documentController.getDocument)
);

router.get(
  '/:id/text',
  [mongoIdParam('id')],
  validate,
  asyncHandler(documentController.getDocumentText)
);

router.get(
  '/:id/pages/:pageNumber',
  [mongoIdParam('id'), pageNumberParam],
  validate,
  asyncHandler(documentController.getDocumentPage)
);

// Phase 4 — RAG indexing (controller imported from document.controller.js)
router.post(
  '/:id/index',
  [mongoIdParam('id')],
  validate,
  asyncHandler(documentController.indexDocument)
);

router.delete(
  '/:id',
  [mongoIdParam('id')],
  validate,
  asyncHandler(documentController.deleteDocument)
);

export default router;
