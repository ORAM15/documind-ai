/**
 * pdf.service.js — PDF validation and text extraction service.
 *
 * Uses pdfjs-dist (already installed as a dependency of pdf-parse).
 * Provides reliable per-page text extraction with metadata.
 *
 * Public API:
 *   validatePdfSignature(filePath) — check magic bytes (%PDF)
 *   extractPdfContent(filePath)    — extract per-page text + metadata
 */

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';

// Resolve the pdfjs worker using import.meta.resolve so it always finds
// the copy installed in *this* package's node_modules, regardless of CWD.
const workerUrl = import.meta.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs');
pdfjsLib.GlobalWorkerOptions.workerSrc = fileURLToPath(workerUrl);

// ─── Constants ────────────────────────────────────────────────────────────────

/** PDF magic bytes: first 4 bytes must be %PDF */
const PDF_MAGIC = Buffer.from([0x25, 0x50, 0x44, 0x46]); // %PDF

// ─── Helpers ──────────────────────────────────────────────────────────────────

const countWords = (text) =>
  text ? text.split(/\s+/).filter(Boolean).length : 0;

const metaStr = (val) => (typeof val === 'string' ? val.trim() : '');

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Validate that a file on disk starts with the PDF magic bytes (%PDF).
 * Throws AppError 422 if the signature is invalid.
 *
 * @param {string} filePath
 */
export const validatePdfSignature = async (filePath) => {
  let fd;
  try {
    fd = await fs.open(filePath, 'r');
    const buf = Buffer.alloc(4);
    await fd.read(buf, 0, 4, 0);

    if (!buf.equals(PDF_MAGIC)) {
      throw new AppError(
        'File does not appear to be a valid PDF (invalid file signature)',
        422
      );
    }
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(`Cannot read uploaded file: ${err.message}`, 500);
  } finally {
    await fd?.close().catch(() => {});
  }
};

/**
 * Extract per-page text and metadata from a PDF file using pdfjs-dist.
 *
 * Returns:
 *   { pages: [{ pageNumber, text, wordCount }], metadata, pageCount }
 *
 * @param {string} filePath  Absolute path to the PDF.
 */
export const extractPdfContent = async (filePath) => {
  let buffer;
  try {
    buffer = await fs.readFile(filePath);
  } catch (err) {
    throw new AppError(`Cannot read file for extraction: ${err.message}`, 500);
  }

  let pdfDoc;
  try {
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(buffer),
      useWorkerFetch: false,
      isEvalSupported: false,
      useSystemFonts: true,
    });
    pdfDoc = await loadingTask.promise;
  } catch (err) {
    const msg = (err?.message ?? '').toLowerCase();

    if (msg.includes('password') || msg.includes('encrypted')) {
      logger.warn('PDF is password-protected', { filePath });
      throw new AppError(
        'This PDF is password-protected. Please provide an unencrypted file.',
        422
      );
    }

    logger.error('PDF parsing failed', { filePath, error: err?.message });
    throw new AppError(
      `PDF extraction failed: ${err?.message || 'corrupted or unreadable file'}`,
      422
    );
  }

  // ── Extract per-page text ─────────────────────────────────────────────────
  const pageCount = pdfDoc.numPages;
  const pages = [];

  for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
    try {
      const page = await pdfDoc.getPage(pageNum);
      const content = await page.getTextContent();

      // Build text: join items, preserve natural spacing
      const raw = content.items
        .map((item) => (typeof item.str === 'string' ? item.str : ''))
        .join(' ')
        .replace(/\s{2,}/g, ' ')
        .trim();

      pages.push({
        pageNumber: pageNum,
        text: raw,
        wordCount: countWords(raw),
      });

      page.cleanup();
    } catch (pageErr) {
      // Log but continue — don't fail the whole doc for one bad page
      logger.warn(`Failed to extract page ${pageNum}`, {
        filePath,
        error: pageErr.message,
      });
      pages.push({ pageNumber: pageNum, text: '', wordCount: 0 });
    }
  }

  // ── Extract metadata ──────────────────────────────────────────────────────
  let info = {};
  try {
    const metaResult = await pdfDoc.getMetadata();
    info = metaResult?.info ?? {};
  } catch {
    // metadata is optional — ignore errors
  }

  const metadata = {
    pageCount,
    title:    metaStr(info.Title),
    author:   metaStr(info.Author),
    subject:  metaStr(info.Subject),
    keywords: metaStr(info.Keywords)
      ? metaStr(info.Keywords).split(/[,;]/).map((k) => k.trim()).filter(Boolean)
      : [],
  };

  logger.info('PDF extraction complete', {
    filePath,
    pageCount,
    totalWords: pages.reduce((s, p) => s + p.wordCount, 0),
  });

  // Destroy the doc to free memory
  pdfDoc.destroy();

  return { pages, metadata, pageCount };
};
