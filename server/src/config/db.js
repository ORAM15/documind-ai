import mongoose from 'mongoose';
import { config } from './env.js';
import { logger } from '../utils/logger.js';

/**
 * Connect to MongoDB using Mongoose.
 * Exits the process on failure — the server cannot run without a DB.
 *
 * Options:
 *   serverSelectionTimeoutMS — fail fast if MongoDB is unreachable (5s)
 *   socketTimeoutMS          — close idle sockets after 45s
 */
export const connectDB = async () => {
  try {
    const conn = await mongoose.connect(config.mongoUri, {
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 45000,
    });

    logger.info('MongoDB connected', {
      host: conn.connection.host,
      db:   conn.connection.name,
    });
  } catch (error) {
    logger.error('MongoDB connection failed', { message: error.message });
    process.exit(1);
  }
};
