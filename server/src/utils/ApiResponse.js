/**
 * Standardised API response wrapper.
 * Every endpoint returns exactly this shape so the frontend
 * can rely on a consistent contract.
 *
 * Success:  { success: true,  data: {...}, message: "..." }
 * Error:    { success: false, error: "...", errors: [...] }
 */

export class ApiResponse {
  /**
   * 2xx — successful response
   * @param {import('express').Response} res
   * @param {object}  data     - payload to return
   * @param {string}  message  - human-readable description
   * @param {number}  status   - HTTP status code (default 200)
   */
  static success(res, data = {}, message = 'Success', status = 200) {
    return res.status(status).json({ success: true, message, data });
  }

  /**
   * 201 Created — resource created successfully
   */
  static created(res, data = {}, message = 'Created successfully') {
    return ApiResponse.success(res, data, message, 201);
  }

  /**
   * 400 Bad Request
   */
  static badRequest(res, message = 'Bad request', errors = []) {
    return res.status(400).json({ success: false, error: message, errors });
  }

  /**
   * 401 Unauthorised
   */
  static unauthorized(res, message = 'Unauthorized') {
    return res.status(401).json({ success: false, error: message });
  }

  /**
   * 403 Forbidden
   */
  static forbidden(res, message = 'Forbidden') {
    return res.status(403).json({ success: false, error: message });
  }

  /**
   * 404 Not Found
   */
  static notFound(res, message = 'Resource not found') {
    return res.status(404).json({ success: false, error: message });
  }

  /**
   * 409 Conflict
   */
  static conflict(res, message = 'Conflict') {
    return res.status(409).json({ success: false, error: message });
  }

  /**
   * 429 Too Many Requests
   */
  static tooManyRequests(res, message = 'Too many requests') {
    return res.status(429).json({ success: false, error: message });
  }

  /**
   * 500 Internal Server Error
   */
  static serverError(res, message = 'Internal server error') {
    return res.status(500).json({ success: false, error: message });
  }
}
