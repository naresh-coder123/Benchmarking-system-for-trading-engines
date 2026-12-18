# Tradebench Node.js Backend API

Fast, expressive TypeScript API server for Tradebench. Handles authentication, submissions audit, leaderboard queries, and real-time WebSocket metrics broadcasting.

---

## 🚀 Quick Start

### 1. Install Dependencies
```bash
cd backend
npm install
```

### 2. Configure Environment (`.env`)
```env
PORT=8080
DATABASE_URL=postgres://postgres:postgres@localhost:5432/benchmark_db?sslmode=disable
REDIS_URL=redis://localhost:6379
JWT_SECRET=hft-benchmark-jwt-secret-key-2026
ORCHESTRATOR_URL=http://localhost:50052
```

### 3. Run Development Server
```bash
npm run dev
```

### 4. Build for Production
```bash
npm run build
npm start
```

---

## 🔌 API Endpoints Reference

### Authentication
- `POST /api/auth/signup` - Register a new account (`username`, `email`, `password`, `team_id`)
- `POST /api/auth/login` - Sign in (`username` or `email`, `password`)
- `GET /api/auth/me` - Get logged-in user profile (`Bearer <token>`)

### Submissions & Benchmarking
- `POST /api/submit` - Deploy and dispatch engine benchmark (`image`, `team_id`)
- `GET /api/submissions` - Get audit history of all submissions for the logged-in user
- `GET /api/submissions/:id` - Get specific run details
- `GET /api/submissions/:id/metrics` - Chronological timeseries metrics for latency/TPS graphs
- `GET /api/status/:id` - Query run status

### Leaderboard & Real-time
- `GET /api/leaderboard` - Public leaderboard ranking (cached in Redis Sorted Set)
- `WS /ws/metrics` - Live streaming WebSocket endpoint for real-time telemetry

