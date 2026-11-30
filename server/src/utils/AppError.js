/**
 * Custom operational error class.
 * Throw this anywhere in controllers/services to produce a
 * structured JSON error response via the global errorHandler.
 *
 * Usage:
 *   throw new AppError('User not found', 404);
 *   throw new AppError('Email already in use', 409);
 */
export class AppError extends Error {
  /**
   * @param {string}   message     - Human-readable error message
   * @param {number}   statusCode  - HTTP status code
   * @param {Array}    errors      - Optional array of field-level validation errors
   */
  constructor(message, statusCode = 500, errors = []) {
    super(message);
    this.statusCode = statusCode;
    this.errors = errors;
    this.isOperational = true; // distinguishes from programmer errors
    Error.captureStackTrace(this, this.constructor);
  }
}
