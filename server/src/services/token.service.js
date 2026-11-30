import jwt from 'jsonwebtoken';
import { config } from '../config/env.js';

/**
 * Token Service — centralises all JWT operations.
 *
 * Keeps signing/verification logic in one place so the algorithm,
 * expiry, and secret can change without touching controllers.
 */

/**
 * Signs a new JWT for the given user.
 * @param {object} user - Mongoose User document
 * @returns {string} Signed JWT
 */
export const signToken = (user) => {
  return jwt.sign(
    {
      id: user._id.toString(),
      email: user.email,
      role: user.role,
    },
    config.jwtSecret,
    {
      expiresIn: config.jwtExpiresIn,
      algorithm: 'HS256',
    }
  );
};

/**
 * Creates a token and sets a secure HttpOnly cookie on the response,
 * then returns the token string as well (for clients that need it in the body).
 *
 * @param {object} user     - Mongoose User document
 * @param {object} res      - Express Response
 * @returns {string}        - The signed JWT
 */
export const createAndSendToken = (user, res) => {
  const token = signToken(user);

  // Convert "7d" → milliseconds for cookie maxAge
  const expiresInMs = parseDurationToMs(config.jwtExpiresIn);

  res.cookie('jwt', token, {
    httpOnly: true,         // Not accessible via JS
    secure: config.nodeEnv === 'production', // HTTPS only in prod
    sameSite: 'strict',    // CSRF protection
    maxAge: expiresInMs,
  });

  return token;
};

/**
 * Parse a duration string like "7d", "2h", "30m" into milliseconds.
 */
const parseDurationToMs = (duration) => {
  const units = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
  const match = duration.match(/^(\d+)([smhd])$/);
  if (!match) return 7 * 86_400_000; // default 7 days
  return parseInt(match[1], 10) * units[match[2]];
};
