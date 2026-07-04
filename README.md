# Distributed Job Scheduler Platform

A production-inspired, highly reliable, and distributed job scheduling platform built with Node.js, Express, React, PostgreSQL, Redis, Socket.io, and Prisma.

## Architecture Summary

```
                    ┌─────────────┐
                    │  Dashboard   │
                    │  (React/Vite)│
                    └──────┬──────┘
                           │ HTTP + WebSocket
                    ┌──────▼──────┐
                    │  API Server │◄──── Postgres LISTEN/NOTIFY
                    │  (Express)  │
                    └──┬───────┬──┘
                       │       │
              ┌────────▼─┐  ┌──▼────────┐
              │ Scheduler │  │  Worker(s)│
              │ (Daemon)  │  │ (Sharded) │
              └────────┬──┘  └─────┬─────┘
                       │           │
              ┌────────▼───────────▼──────┐
              │    PostgreSQL (Queue+DB)  │
              │    + Redis (Locks/Rate)   │
              └───────────────────────────┘
```

## Quick Start

### Prerequisites

- Node.js 18+
- Docker (for Postgres, Redis)
- npm

### Setup

```bash
# 1. Start infrastructure
docker compose up -d postgres redis

# 2. Install dependencies
npm install

# 3. Build shared package
npm run build -w packages/shared

# 4. Generate Prisma client + run migrations
npx prisma generate --schema=packages/shared/prisma/schema.prisma
npx prisma db push --schema=packages/shared/prisma/schema.prisma

# 5. Start all services (dev mode)
npm run dev
```

This starts:
- `apps/api` on port 3000
- `apps/scheduler` (background daemon)
- `apps/worker` (background job processor)
- `apps/web` on port 5173

### Environment Variables

Copy `.env.example` to `.env` and adjust as needed:

```bash
cp .env.example .env
```

Key variables:
| Variable | Default | Description |
|----------|---------|-------------|
| `DB_URL` | `postgresql://postgres:postgres@localhost:5432/jobsdb` | PostgreSQL connection string |
| `REDIS_URL` | `redis://localhost:6379/0` | Redis connection string |
| `JWT_SECRET` | (change in production) | Access token signing key |
| `JWT_REFRESH_SECRET` | (change in production) | Refresh token signing key |
| `WORKER_CONCURRENCY` | `5` | Max concurrent jobs per worker |
| `HEARTBEAT_INTERVAL_MS` | `5000` | Worker heartbeat frequency |
| `HEARTBEAT_TIMEOUT_MS` | `15000` | Time before reaper marks worker dead |

### Seed Script

A seed script is available to create test data:

```bash
# Start the API first, then:
curl -X POST http://localhost:3000/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@test.com","password":"password123","name":"Admin"}'

# Login to get a token, then create an org, project, and queue.
```

## Testing

```bash
# Unit tests (backoff calculator, cron, schemas, failure summarizer)
npm test -w apps/api

# Integration tests (PostgreSQL testcontainer, SKIP LOCKED, retry policy, DLQ, dependencies)
npm test -w apps/api

# API tests (auth flow, RBAC enforcement, pagination, error responses, rate limiting)
npm test -w apps/api
```

**Note:** Integration and API tests use [Testcontainers](https://testcontainers.com/) to spin up a temporary PostgreSQL instance. Docker must be running.

## Services

| Service | Directory | Description |
|---------|-----------|-------------|
| **API** | `apps/api` | Express REST API with JWT auth, RBAC, rate limiting, Socket.io |
| **Scheduler** | `apps/scheduler` | Leader-elected daemon: cron materializer, delay promoter, reaper |
| **Worker** | `apps/worker` | Shard-aware job processor with pluggable handlers |
| **Web** | `apps/web` | React dashboard with Recharts, live updates via Socket.io |

## Key Features

- **Safe concurrent claiming** — `FOR UPDATE SKIP LOCKED` prevents duplicate job execution
- **Three retry strategies** — FIXED, LINEAR, EXPONENTIAL with jitter and cap
- **Dead Letter Queue** — Jobs reaching max attempts are moved to DLQ with failure summaries
- **Cron scheduling** — Scheduled jobs materialize into queue at configured intervals
- **Job dependencies** — Dependent jobs unblock automatically when all parents complete
- **Dead worker detection** — Reaper requeues in-flight jobs from crashed workers
- **Real-time updates** — Postgres LISTEN/NOTIFY bridges events to Socket.io
- **RBAC** — Project-level ADMIN/MEMBER roles with API middleware enforcement

## Documentation

- [Architecture](docs/ARCHITECTURE.md) — Component diagrams and job lifecycle sequence
- [Database](docs/DATABASE.md) — Schema, indexes, cascade rules, SKIP LOCKED explanation
- [API Reference](docs/API.md) — Endpoint walkthrough, Swagger UI link, error format
- [Design Decisions](docs/DESIGN_DECISIONS.md) — Trade-offs, scaling limits, retry strategies
