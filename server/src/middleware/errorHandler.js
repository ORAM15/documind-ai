import { logger } from '../utils/logger.js';
import { AppError } from '../utils/AppError.js';

/**
 * handleMongooseErrors — translates Mongoose-specific errors
 * into clean AppErrors before they reach the client.
 */
const handleMongooseErrors = (err) => {
  // Duplicate key (e.g. unique email)
  if (err.code === 11000) {
    const field = Object.keys(err.keyValue)[0];
    return new AppError(`${field} already in use`, 409);
  }

  // Validation errors from Mongoose schema
  if (err.name === 'ValidationError') {
    const messages = Object.values(err.errors).map((e) => ({
      field: e.path,
      message: e.message,
    }));
    return new AppError('Validation failed', 400, messages);
  }

  // Invalid ObjectId (e.g. malformed :id param)
  if (err.name === 'CastError') {
    return new AppError(`Invalid ${err.path}: ${err.value}`, 400);
  }

  return err;
};

/**
 * Global error handler middleware (must be last app.use).
 * Only operational AppErrors are exposed to the client.
 * Unexpected errors return a generic 500 message.
 */
// eslint-disable-next-line no-unused-vars
export const errorHandler = (err, req, res, _next) => {
  let error = err;

  // Convert Mongoose errors to AppErrors
  if (err.code === 11000 || err.name === 'ValidationError' || err.name === 'CastError') {
    error = handleMongooseErrors(err);
  }

  const isOperational = error.isOperational === true;
  const statusCode = isOperational ? error.statusCode : 500;
  const message = isOperational ? error.message : 'Something went wrong. Please try again.';

  // Log all errors (stack only in development)
  logger.error(message, {
    statusCode,
    path: req.path,
    method: req.method,
    ...(process.env.NODE_ENV !== 'production' && { stack: error.stack }),
  });

  res.status(statusCode).json({
    success: false,
    error: message,
    ...(error.errors?.length && { errors: error.errors }),
    ...(process.env.NODE_ENV === 'development' && !isOperational && { stack: error.stack }),
  });
};
