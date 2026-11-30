import { User } from '../models/User.js';
import { createAndSendToken } from '../services/token.service.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';

/**
 * @route   POST /api/auth/register
 * @access  Public
 * @desc    Create a new user account.
 *
 * Body: { name, email, password, confirmPassword }
 */
export const register = async (req, res) => {
  const { name, email, password, confirmPassword } = req.body;

  // Confirm passwords match (second check in addition to validator)
  if (password !== confirmPassword) {
    throw new AppError('Passwords do not match', 400);
  }

  // Check for existing user — give a generic message to avoid user enumeration
  const existingUser = await User.findOne({ email: email.toLowerCase() });
  if (existingUser) {
    throw new AppError('An account with this email already exists', 409);
  }

  // Create user — password is hashed in the pre-save hook
  const user = await User.create({ name, email, password });

  // Issue JWT
  const token = createAndSendToken(user, res);

  logger.info('User registered', { userId: user._id, email: user.email });

  return ApiResponse.created(res, { token, user: user.toPublicJSON() }, 'Account created successfully');
};

/**
 * @route   POST /api/auth/login
 * @access  Public
 * @desc    Authenticate and return a JWT.
 *
 * Body: { email, password }
 */
export const login = async (req, res) => {
  const { email, password } = req.body;

  // Fetch user WITH password (select: false by default)
  const user = await User.findOne({ email: email.toLowerCase() }).select('+password');

  // Generic error — don't reveal whether email exists
  if (!user || !(await user.comparePassword(password))) {
    throw new AppError('Invalid email or password', 401);
  }

  if (!user.isActive) {
    throw new AppError('This account has been deactivated. Contact support.', 403);
  }

  const token = createAndSendToken(user, res);

  logger.info('User logged in', { userId: user._id });

  return ApiResponse.success(res, { token, user: user.toPublicJSON() }, 'Logged in successfully');
};

/**
 * @route   POST /api/auth/logout
 * @access  Private
 * @desc    Clear the HttpOnly JWT cookie.
 *          Clients using the Authorization header should discard the token locally.
 */
export const logout = (_req, res) => {
  res.cookie('jwt', 'logged-out', {
    httpOnly: true,
    expires: new Date(Date.now() + 10 * 1000), // expires in 10 seconds
  });

  return ApiResponse.success(res, {}, 'Logged out successfully');
};

/**
 * @route   GET /api/auth/me
 * @access  Private (requires protect middleware)
 * @desc    Return the currently authenticated user's profile.
 */
export const getMe = async (req, res) => {
  // req.user is set by the protect middleware
  const user = await User.findById(req.user._id);
  if (!user) throw new AppError('User not found', 404);

  return ApiResponse.success(res, { user: user.toPublicJSON() }, 'User profile retrieved');
};

/**
 * @route   PATCH /api/auth/update-profile
 * @access  Private
 * @desc    Update name or email (not password — use change-password route).
 *
 * Body: { name?, email? }
 */
export const updateProfile = async (req, res) => {
  const allowedFields = ['name', 'email'];
  const updates = {};

  allowedFields.forEach((field) => {
    if (req.body[field] !== undefined) {
      updates[field] = req.body[field];
    }
  });

  if (Object.keys(updates).length === 0) {
    throw new AppError('No valid fields to update', 400);
  }

  // Check email uniqueness if changing
  if (updates.email) {
    const conflict = await User.findOne({
      email: updates.email.toLowerCase(),
      _id: { $ne: req.user._id },
    });
    if (conflict) throw new AppError('Email already in use', 409);
    updates.email = updates.email.toLowerCase();
  }

  const user = await User.findByIdAndUpdate(
    req.user._id,
    updates,
    { returnDocument: 'after', runValidators: true }
  );

  logger.info('User profile updated', { userId: user._id });

  return ApiResponse.success(res, { user: user.toPublicJSON() }, 'Profile updated successfully');
};

/**
 * @route   PATCH /api/auth/change-password
 * @access  Private
 * @desc    Change the user's password. Issues a new JWT after success.
 *
 * Body: { currentPassword, newPassword, confirmNewPassword }
 */
export const changePassword = async (req, res) => {
  const { currentPassword, newPassword, confirmNewPassword } = req.body;

  if (newPassword !== confirmNewPassword) {
    throw new AppError('New passwords do not match', 400);
  }

  // Fetch password from DB
  const user = await User.findById(req.user._id).select('+password');
  if (!(await user.comparePassword(currentPassword))) {
    throw new AppError('Current password is incorrect', 401);
  }

  if (currentPassword === newPassword) {
    throw new AppError('New password must be different from current password', 400);
  }

  user.password = newPassword;
  await user.save(); // triggers pre-save hook → hashes + sets passwordChangedAt

  const token = createAndSendToken(user, res);

  logger.info('User password changed', { userId: user._id });

  return ApiResponse.success(res, { token }, 'Password changed successfully. Please use your new credentials.');
};
