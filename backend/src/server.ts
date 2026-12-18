import http from 'http';
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { initDBSchema } from './config/db.js';
import { initRedis } from './config/redis.js';
import { requireAuth, optionalAuth } from './middlewares/auth.middleware.js';
import { handleSignup, handleLogin, handleGetMe } from './controllers/auth.controller.js';
import { handleSubmit } from './controllers/submit.controller.js';
import {
  handleGetSubmissions,
  handleGetSubmissionDetails,
  handleGetRunMetrics,
  handleGetStatus,
} from './controllers/submission.controller.js';
import { handleGetLeaderboard } from './controllers/leaderboard.controller.js';
import { setupMetricsWebSocket } from './websocket/metrics.gateway.js';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 8080;

// 1. Middlewares
app.use(cors());
app.use(express.json());

// 2. Authentication Routes
app.post('/api/auth/signup', handleSignup);
app.post('/api/auth/login', handleLogin);
app.get('/api/auth/me', requireAuth, handleGetMe);

// 3. Engine Submission & Run Management
app.post('/api/submit', optionalAuth, handleSubmit);
app.post('/api/run', optionalAuth, handleSubmit); // Support both routes

// 4. Submission Audit & Metrics
app.get('/api/submissions', requireAuth, handleGetSubmissions);
app.get('/api/submissions/:id', requireAuth, handleGetSubmissionDetails);
app.get('/api/submissions/:id/metrics', requireAuth, handleGetRunMetrics);
app.get('/api/status/:id', handleGetStatus);

// 5. Leaderboard
app.get('/api/leaderboard', handleGetLeaderboard);

// Health check
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'Tradebench Node.js API' });
});

// 6. Create HTTP Server & WebSocket Gateway
const server = http.createServer(app);
setupMetricsWebSocket(server);

// 7. Start Server
async function startServer() {
  await initDBSchema();
  await initRedis();

  server.listen(PORT, () => {
    console.log(`⚡ Tradebench Node.js API listening on http://localhost:${PORT}`);
    console.log(`📡 WebSocket Gateway ready on ws://localhost:${PORT}/ws/metrics`);
  });
}

startServer().catch((err) => {
  console.error('❌ Fatal error during server startup:', err);
  process.exit(1);
});

