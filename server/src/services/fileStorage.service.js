/**
 * fileStorage.service.js — Filesystem helpers for uploaded documents.
 *
 * Responsibilities:
 *  - Delete a file from disk (safe — swallows ENOENT)
 *  - Check whether a file exists
 *  - Sanitize filenames to prevent path-traversal attacks
 *
 * No HTTP, no database — pure filesystem utilities.
 */

import fs from 'fs/promises';
import path from 'path';
import { logger } from '../utils/logger.js';

/**
 * Delete a file from disk.
 * Swallows ENOENT (file already gone) so delete is idempotent.
 * Logs but does NOT throw on other errors (best-effort cleanup).
 *
 * @param {string} filePath  Absolute path of the file to delete.
 * @returns {Promise<boolean>}  true if deleted, false if skipped/failed.
 */
export const deleteFile = async (filePath) => {
  if (!filePath) return false;

  try {
    await fs.unlink(filePath);
    logger.info('File deleted from disk', { filePath });
    return true;
  } catch (err) {
    if (err.code === 'ENOENT') {
      // Already gone — that's fine
      return true;
    }
    logger.warn('Failed to delete file from disk', { filePath, error: err.message });
    return false;
  }
};

/**
 * Check whether a file exists and is accessible on disk.
 *
 * @param {string} filePath  Absolute path to check.
 * @returns {Promise<boolean>}
 */
export const fileExists = async (filePath) => {
  try {
    await fs.access(filePath, fs.constants.F_OK);
    return true;
  } catch {
    return false;
  }
};

/**
 * Sanitize a filename to prevent path-traversal attacks.
 * Strips leading dots, slashes, backslashes and null bytes.
 * Returns a basename-only string.
 *
 * @param {string} name  Raw filename from user input.
 * @returns {string}     Safe basename.
 */
export const sanitizeFilename = (name) => {
  if (typeof name !== 'string') return 'unknown';
  // Extract basename (strips any directory component)
  const base = path.basename(name);
  // Remove null bytes and other dangerous characters
  return base
    .replace(/\0/g, '')          // null bytes
    .replace(/^\.+/, '')         // leading dots
    .replace(/[/\\]/g, '')       // slashes
    .trim() || 'unknown';
};
