/**
 * Wraps an async Express route handler so that any thrown error
 * is forwarded to next() (and ultimately to the global errorHandler)
 * without needing try/catch in every controller.
 *
 * Usage:
 *   router.post('/register', asyncHandler(authController.register));
 */
export const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};
