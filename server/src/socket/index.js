import { Server } from 'socket.io';
import { config } from '../config/env.js';

let io;

/**
 * Initialize Socket.io server for real-time progress updates.
 * Agents emit events like 'agent:started', 'agent:completed', 'workflow:progress'.
 */
export const initSocket = (httpServer) => {
  io = new Server(httpServer, {
    cors: {
      origin: config.clientUrl,
      methods: ['GET', 'POST'],
    },
  });

  io.on('connection', (socket) => {
    console.log(`🔌 Client connected: ${socket.id}`);

    socket.on('join:session', (sessionId) => {
      socket.join(`session:${sessionId}`);
      console.log(`📡 Socket ${socket.id} joined session ${sessionId}`);
    });

    socket.on('disconnect', () => {
      console.log(`🔌 Client disconnected: ${socket.id}`);
    });
  });

  return io;
};

/**
 * Get the Socket.io instance for emitting events from services/agents.
 */
export const getIO = () => {
  if (!io) throw new Error('Socket.io not initialized');
  return io;
};
