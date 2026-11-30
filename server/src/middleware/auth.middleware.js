import jwt from 'jsonwebtoken';
import { config } from '../config/env.js';
import { User } from '../models/User.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

/**
 * protect — verifies the Bearer JWT and attaches `req.user`.
 *
 * Token must be in the Authorization header:
 *   Authorization: Bearer <token>
 *
 * Rejects if:
 *   - No token present
 *   - Token signature invalid / malformed
 *   - Token expired
 *   - User no longer exists
 *   - User account is deactivated
 *   - Token was issued before a password change
 */
export const protect = asyncHandler(async (req, res, next) => {
  // 1. Extract token (Bearer header first, then HttpOnly cookie fallback)
  let token = null;
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.split(' ')[1];
  } else if (req.cookies?.jwt) {
    token = req.cookies.jwt;
  }

  if (!token) {
    throw new AppError('No authentication token provided', 401);
  }

  // 2. Verify signature & expiry
  let decoded;
  try {
    decoded = jwt.verify(token, config.jwtSecret);
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      throw new AppError('Authentication token has expired', 401);
    }
    throw new AppError('Invalid authentication token', 401);
  }

  // 3. User still exists
  const user = await User.findById(decoded.id).select('+passwordChangedAt');
  if (!user) {
    throw new AppError('The user belonging to this token no longer exists', 401);
  }

  // 4. Account active
  if (!user.isActive) {
    throw new AppError('This account has been deactivated', 403);
  }

  // 5. Token not stale (password changed after token was issued)
  if (user.isTokenStale(decoded.iat)) {
    throw new AppError('Password recently changed. Please log in again', 401);
  }

  // ✅ Attach to request
  req.user = user;
  next();
});

/**
 * restrictTo — role-based access control (RBAC).
 * Must be used AFTER `protect`.
 *
 * Usage:
 *   router.delete('/admin/users/:id', protect, restrictTo('admin'), controller);
 */
export const restrictTo = (...roles) =>
  (req, _res, next) => {
    if (!roles.includes(req.user.role)) {
      return next(new AppError('You do not have permission to perform this action', 403));
    }
    next();
  };
