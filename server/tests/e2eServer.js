/**
 * e2eServer.js — Ephemeral backend server backed by mongodb-memory-server
 * for Playwright E2E tests when no local mongod instance is running.
 */
import http from 'http';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import app from '../src/app.js';
import { config } from '../src/config/env.js';
import { initSocket } from '../src/socket/index.js';

const mongod = await MongoMemoryServer.create();
const uri = mongod.getUri();
await mongoose.connect(uri);

const server = http.createServer(app);
initSocket(server);

const port = Number(process.env.E2E_PORT || config.port || 5000);
server.listen(port, () => {
  console.log(`E2E server listening on port ${port} (in-memory MongoDB)`);
});

const shutdown = async () => {
  server.close();
  await mongoose.disconnect();
  await mongod.stop();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
