/**
 * sanitize.middleware.js — Express 5-safe NoSQL Injection & Prototype Pollution guard.
 *
 * Recursively strips keys starting with `$` or containing `.` (MongoDB operators)
 * as well as `__proto__`, `constructor`, and `prototype` from req.body, req.params,
 * and req.query (mutating in-place for Express 5 compatibility).
 */

const isDangerousKey = (key) =>
  key.startsWith('$') ||
  key.includes('.') ||
  key === '__proto__' ||
  key === 'constructor' ||
  key === 'prototype';

const sanitizeObject = (obj) => {
  if (!obj || typeof obj !== 'object') return obj;

  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      obj[i] = sanitizeObject(obj[i]);
    }
    return obj;
  }

  for (const key of Object.keys(obj)) {
    if (isDangerousKey(key)) {
      delete obj[key];
    } else if (typeof obj[key] === 'object' && obj[key] !== null) {
      sanitizeObject(obj[key]);
    }
  }
  return obj;
};

export const sanitizeInput = (req, _res, next) => {
  if (req.body && typeof req.body === 'object') sanitizeObject(req.body);
  if (req.params && typeof req.params === 'object') sanitizeObject(req.params);
  if (req.query && typeof req.query === 'object') sanitizeObject(req.query);
  next();
};
