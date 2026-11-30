import { validationResult } from 'express-validator';
import { AppError } from '../utils/AppError.js';

/**
 * validate — runs after express-validator check() chains.
 * Collects all field errors and throws a single 400 AppError.
 *
 * Usage (in route file):
 *   router.post('/register',
 *     [body('email').isEmail(), body('password').isLength({ min: 8 })],
 *     validate,
 *     asyncHandler(authController.register)
 *   );
 */
export const validate = (req, _res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    const messages = errors.array().map((e) => ({ field: e.path, message: e.msg }));
    throw new AppError('Validation failed', 400, messages);
  }
  next();
};
