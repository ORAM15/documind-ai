import app from './src/app.js';
import { connectDB } from './src/config/db.js';
import { config } from './src/config/env.js';
import { initSocket } from './src/socket/index.js';
import http from 'http';

const server = http.createServer(app);

// Initialize Socket.io
initSocket(server);

const start = async () => {
  try {
    await connectDB();
    server.listen(config.port, () => {
      console.log(`🚀 DocuMind AI server running on port ${config.port}`);
      console.log(`📡 Environment: ${config.nodeEnv}`);
    });
  } catch (error) {
    console.error('❌ Failed to start server:', error.message);
    process.exit(1);
  }
};

start();
