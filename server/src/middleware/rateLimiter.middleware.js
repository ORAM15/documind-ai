import rateLimit from 'express-rate-limit';

// Skip rate limiting entirely in test environment
const skipInTest = () => process.env.NODE_ENV === 'test';

/**
 * authLimiter — strict limit for auth endpoints to prevent brute-force.
 * 10 requests per 15-minute window per IP. Disabled in test.
 */
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: skipInTest,
  message: {
    success: false,
    error: 'Too many requests from this IP. Please try again after 15 minutes.',
  },
});

/**
 * apiLimiter — general limit for all API routes.
 * 200 requests per 15-minute window per IP. Disabled in test.
 */
export const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: skipInTest,
  message: {
    success: false,
    error: 'Too many requests from this IP. Please try again later.',
  },
});

/**
 * aiLimiter — protects expensive Gemini LLM & multi-agent endpoints.
 * 30 requests per 15-minute window per IP. Disabled in test.
 */
export const aiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: skipInTest,
  message: {
    success: false,
    error: 'AI request rate limit exceeded. Please wait before running more workflows.',
  },
});
