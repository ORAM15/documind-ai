import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

const SALT_ROUNDS = 12;

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true,
      minlength: [2, 'Name must be at least 2 characters'],
      maxlength: [80, 'Name cannot exceed 80 characters'],
    },

    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^\S+@\S+\.\S+$/, 'Please provide a valid email'],
    },

    password: {
      type: String,
      required: [true, 'Password is required'],
      minlength: [8, 'Password must be at least 8 characters'],
      select: false, // never returned in queries by default
    },

    role: {
      type: String,
      enum: ['user', 'admin'],
      default: 'user',
    },

    isActive: {
      type: Boolean,
      default: true,
    },

    // Tracks the last token-issued time so old tokens can be invalidated
    // (e.g. after password change or logout-all-devices)
    passwordChangedAt: {
      type: Date,
    },

    // Store refresh token hash (Phase 3+ for token rotation)
    // refreshTokenHash: { type: String, select: false },
  },
  {
    timestamps: true, // adds createdAt, updatedAt
  }
);

// ─── Pre-save Hook: hash password ────────────────────────────────────────────
// Note: email is already indexed via `unique: true` in the schema definition.
userSchema.pre('save', async function () {
  if (!this.isModified('password')) return;
  this.password = await bcrypt.hash(this.password, SALT_ROUNDS);
  // If changing password on existing user, update timestamp so old JWTs are rejected
  if (!this.isNew) {
    this.passwordChangedAt = new Date(Date.now() - 1000);
  }
});

// ─── Instance Methods ─────────────────────────────────────────────────────────

/**
 * Compares a plaintext password against the stored hash.
 * bcrypt.compare is timing-safe.
 */
userSchema.methods.comparePassword = async function (candidatePassword) {
  return bcrypt.compare(candidatePassword, this.password);
};

/**
 * Returns true if a JWT (issued at `jwtIssuedAt` seconds) was issued BEFORE
 * the user's password was most recently changed — meaning the token is stale.
 * @param {number} jwtIssuedAt - JWT `iat` claim (Unix timestamp in seconds)
 */
userSchema.methods.isTokenStale = function (jwtIssuedAt) {
  if (!this.passwordChangedAt) return false;
  const changedAtSecs = Math.floor(this.passwordChangedAt.getTime() / 1000);
  return jwtIssuedAt < changedAtSecs;
};

/**
 * Returns a safe public representation (strips sensitive fields).
 */
userSchema.methods.toPublicJSON = function () {
  return {
    _id: this._id,
    name: this.name,
    email: this.email,
    role: this.role,
    createdAt: this.createdAt,
  };
};

export const User = mongoose.model('User', userSchema);
