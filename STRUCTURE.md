# Project Structure & Component Reference Guide

> **Repository:** `naresh-coder123/Benchmarking-system-for-trading-engines`  
> **Workspace Path:** `c:\Users\Naresh Choudhary\Desktop\grpc`  
> **Primary Language:** Go (1.26.3)  
> **Protocols:** WebSockets (JSON), gRPC / Protobuf v3, Kafka / Redpanda  

---

## 1. Directory Tree

```
grpc/
├── .gitignore                      # Git ignore patterns for Go binaries, logs & OS files
├── go.mod                          # Root Go module definition & dependency specifications
├── go.sum                          # Cryptographic checksums for dependency locking
├── schema.sql                      # PostgreSQL schema (users, benchmark_runs, telemetry_timeseries)
├── STRUCTURE.md                    # Codebase folder structure and component reference
│
├── backend/                        # Node.js + TypeScript Web API & WebSocket Gateway (:8080)
│   ├── package.json                # Express, ioredis, pg, ws, jsonwebtoken, bcryptjs, zod
│   ├── tsconfig.json               # TypeScript configuration
│   ├── .env                        # Port, DB, Redis, JWT, and Orchestrator URL
│   └── src/
│       ├── server.ts               # HTTP & WebSocket (:8080) entrypoint
│       ├── config/                 # PostgreSQL pool and Redis client/subscriber
│       ├── middlewares/            # JWT authentication and Zod request validation
│       ├── controllers/            # Auth, submit, submissions history, and leaderboard
│       └── websocket/              # Redis Pub/Sub live telemetry WebSocket streaming
│
├── frontend/                       # Next.js 16 (App Router) & Tailwind CSS v4 UI (:3000)
│   ├── app/
│   │   ├── leaderboard/            # Real-time leaderboard view
│   │   ├── monitor/                # Live WebSocket telemetry graph
│   │   ├── submit/                 # Engine submission portal (authenticated)
│   │   ├── submissions/            # User's persistent submission history audit
│   │   ├── login/ & signup/        # Authentication pages
│   │   └── layout.tsx              # Root layout with dynamic AuthProvider and Navbar
│   └── context/                    # AuthContext managing persistent JWT session
│
├── engine/                         # Go Engine Background Daemons & Orchestrator
│   └── main.go                     # Ingester (:50051), Consumer (Kafka), Orchestrator internal API (:50052)
│
├── proto/                          # Protocol Buffers and generated gRPC bindings
│   ├── telemetry.proto             # Service and message schema for metrics ingestion
│   ├── telemetry.pb.go             # Protobuf serialized Go types, getters, and setters
│   └── telemetry_grpc.pb.go        # Generated gRPC client and server stubs
│
├── mock-exchange/                  # Mock order matching engine with WebSocket API
│   ├── dockerfile                  # Multi-stage container build with runtime limits
│   └── main.go                     # In-memory order book, single-threaded matching worker
│
├── loadgen/                        # High-throughput concurrent benchmark client
│   └── bot.go                      # Multi-worker bot simulator, RTT tracker, gRPC metrics stream
│
├── ingester/                       # Real-time metrics ingestion and scoring service
│   └── ingester.go                 # gRPC daemon (:50051), HdrHistogram decoding, Kafka event producer
│
├── consumer/                       # Kafka consumer and database auditor
│   └── consumer.go                 # Consumes run-results & telemetry, updates Postgres & Redis
│
├── validator/                      # Deterministic golden correctness test harness
│   ├── main.go                     # WebSocket test runner with TCP_NODELAY and fail-fast assertions
│   └── test_case.json              # Golden test cases (schema 2.0) for limit order book logic
│
└── sandbox-runner/                 # Container sandbox orchestrator using Docker SDK
    └── runner.go                   # Creates CPU-pinned and memory-isolated engine containers
```

---

## 2. File-by-File Detailed Breakdown

### Root Directory

| File | Type | Description |
|---|---|---|
| **`.gitignore`** | Config | Prevents compiled Go binaries (`.exe`, `.so`, `.dylib`), editor configs (`.vscode`, `.idea`), vendor folders, runtime logs, and test coverage artifacts from entering git. |
| **`go.mod`** | Go Module | Declares module `grpc` with Go version `1.26.3`. Consolidates dependencies including `hdrhistogram-go`, `gorilla/websocket`, `moby/client`, `franz-go`, `grpc`, and `protobuf`. |
| **`go.sum`** | Checksum | Contains SHA-256 cryptographic hashes and version locks for all direct and transitive Go dependencies. |
| **`STRUCTURE.md`** | Documentation | Complete reference document explaining directory organization, file contents, and component interaction. |

---

### `proto/` — Telemetry gRPC Protocol

| File | Type | Description |
|---|---|---|
| **`proto/telemetry.proto`** | Protocol Buffer | Defines the `TelemetryIngester` service with client-streaming RPC `StreamMetrics(stream MetricSnapshot) returns (IngestAck)`. Declares `MetricSnapshot` carrying `team_id`, `worker_id`, `timestamp_ns`, `total_sent`, `total_acks`, `hdr_histogram_blob`, and `invalid_fills`. |
| **`proto/telemetry.pb.go`** | Go Source (Generated) | Auto-generated protobuf code implementing binary encoding/decoding, struct field tags, and helper getters for `MetricSnapshot` and `IngestAck`. |
| **`proto/telemetry_grpc.pb.go`** | Go Source (Generated) | Auto-generated gRPC interface definitions, client implementations (`TelemetryIngesterClient`), and server registration functions (`RegisterTelemetryIngesterServer`). |

---

### `mock-exchange/` — Order Matching Engine & Gateway

| File | Type | Description |
|---|---|---|
| **`mock-exchange/dockerfile`** | Dockerfile | Multi-stage build targeting Alpine Linux. Builds a stripped, static Go binary (`-ldflags="-w -s"`). Sets runtime environment variables `GOMAXPROCS=2` and `GOMEMLIMIT=800MiB` to enforce predictable GC behavior. Exposes port `8080`. |
| **`mock-exchange/main.go`** | Go Source | Implements an in-memory price-time priority matching engine. Features:<br>• **Actor/Worker Architecture:** Decouples WebSocket handlers from matching logic via a 10,000-buffered channel (`orderChan chan OrderJob`), eliminating mutex contention.<br>• **OrderBook:** Maintains bids sorted descending and asks sorted ascending.<br>• **Execution:** Matches crossing orders (`buy.Price >= ask.Price` or `sell.Price <= bid.Price`), generates partial or full fills (`FILLED`), and enqueues resting orders (`ACK`). |

---

### `load-generator/` — Benchmark Client & Profiler

| File | Type | Description |
|---|---|---|
| **`load-generator/main.go`** | Go Source | Simulates high-rate market participants. Features:<br>• **10 Parallel Bots:** Connects via WebSockets to `ws://localhost:8080/ws` with target throughput of 2,000 TPS (pacing ~200 orders/sec per bot).<br>• **RTT Measurement:** Tracks pending orders in a `sync.Map` to calculate exact nanosecond duration from dispatch to ACK receipt.<br>• **HdrHistogram:** Records latency between 1 µs and 10 s with 3 significant digits of precision.<br>• **Real-time Telemetry:** Streams 1-second compressed histogram snapshots over gRPC to the Ingester (`localhost:50051`).<br>• **Summary Output:** Prints total sent, ACKs, throughput, and percentiles ($p50, p90, p99, p99.9, \text{Max}$). |

---

### `ingester/` — Telemetry Aggregator & Kafka Producer

| File | Type | Description |
|---|---|---|
| **`ingester/main.go`** | Go Source | Central telemetry service running on gRPC port `:50051`. Features:<br>• **Snapshot Ingestion:** Implements `StreamMetrics` receiving continuous snapshots.<br>• **Percentile Extraction:** Decodes binary `HdrHistogram` to extract $p50$, $p90$, and $p99$ latencies.<br>• **Composite Scoring:** Calculates $\text{Score} = \text{TPS} / p99_{\text{ms}}$ (penalizes high tail latencies).<br>• **Redpanda/Kafka Integration:** Serializes results to `ProcessedMetricEvent` JSON and publishes to Kafka topic `telemetry-metrics` using `franz-go`. |

---

### `validator/` — Deterministic Correctness Validator

| File | Type | Description |
|---|---|---|
| **`validator/main.go`** | Go Source | Automated correctness verification suite. Features:<br>• Connects to the trading engine over WebSocket with `TCP_NODELAY` enabled.<br>• Reads `test_case.json` test suites sequentially.<br>• Emits operations (`NEW_ORDER`, `CANCEL_ORDER`) and reads execution lines.<br>• Performs deep comparison on `order_id`, `status`, `matched_with`, `exec_price`, `exec_qty`, and `remaining_qty`.<br>• Enforces fail-fast termination on the first discrepancy. |
| **`validator/test_case.json`** | JSON Data | Comprehensive test suite (schema v2.0) containing golden test vectors covering empty order books, resting liquidity, exact price matches, multi-level partial fills, market orders, order cancellations, and invalid duplicate IDs. |

---

### `sandbox-runner/` — Docker Environment Orchestrator

| File | Type | Description |
|---|---|---|
| **`sandbox-runner/main.go`** | Go Source | Controls isolated test environments via Docker Moby SDK (`client.New(client.FromEnv)`). Features:<br>• **Strict Resource Cgroups:** Caps CPU to 2 cores (`CPUQuota: 200000`, `CPUPeriod: 100000`), sets 1 GB RAM ceiling, and locks threads to CPU cores 0 and 1 (`CpusetCpus: "0,1"`) for determinism.<br>• **Lifecycle Management:** Auto-cleans pre-existing containers, binds container port `8080` to host `127.0.0.1:8080`.<br>• **Readiness Probe:** Continuously polls TCP connection to ensure service is ready before benchmarking begins. |

---

## 3. Component Interaction Matrix

| Initiator | Receiver | Protocol / Channel | Purpose |
|---|---|---|---|
| `sandbox-runner` | Docker Daemon | Docker API (Moby SDK) | Spin up containerized matching engine with CPU pinning & RAM caps |
| `validator` | `mock-exchange` | WebSocket (`ws://localhost:8080/ws`) | Run deterministic golden correctness tests |
| `load-generator` | `mock-exchange` | WebSocket (`ws://localhost:8080/ws`) | Generate 2,000 TPS load & receive execution ACKs |
| `load-generator` | `ingester` | gRPC Client Streaming (`localhost:50051`) | Stream compressed 1-second `HdrHistogram` latency snapshots |
| `ingester` | Kafka / Redpanda | Kafka Protocol (`localhost:9092`) | Publish scored metric events to topic `telemetry-metrics` |

---

## 4. How to Run the Benchmark Flow

### Step 1: Start Redpanda / Kafka (for Ingester events)
```bash
docker run -d --name redpanda -p 9092:9092 vectorized/redpanda:latest
```

### Step 2: Start the Ingester Daemon
```bash
go run ./ingester/main.go
```

### Step 3: Run the Trading Engine (via Sandbox Runner or Standalone)
```bash
# Standalone
go run ./mock-exchange/main.go

# Or via Docker Sandbox Runner (requires Docker daemon)
go run ./sandbox-runner/main.go
```

### Step 4: Validate Correctness
```bash
cd validator
go run main.go
```

### Step 5: Execute Load Benchmark
```bash
go run ./load-generator/main.go
```
