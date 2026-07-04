# Architecture

## Component Diagram

```mermaid
graph TB
    subgraph Clients
        WEB["apps/web<br/>React Dashboard<br/>Port 5173"]
    end

    subgraph "API Layer"
        API["apps/api<br/>Express REST API<br/>Port 3000"]
        SWAGGER["OpenAPI / Swagger<br/>/docs endpoint"]
    end

    subgraph "Background Services"
        SCHEDULER["apps/scheduler<br/>Leader-Elected Daemon"]
        WORKER1["apps/worker-1<br/>Shard 0/2"]
        WORKER2["apps/worker-2<br/>Shard 1/2"]
    end

    subgraph "Data Stores"
        PG[("PostgreSQL 15<br/>jobsdb")]
        REDIS[("Redis 7<br/>Rate Limit + Locks")]
    end

    subgraph "Real-time"
        SOCKET["Socket.io<br/>Project Rooms"]
        PGLISTEN["Postgres<br/>LISTEN/NOTIFY"]
    end

    WEB -->|HTTP / JWT| API
    WEB -->|WebSocket| SOCKET

    API --> PG
    API --> REDIS
    API --> PGLISTEN

    PGLISTEN -->|job_events, worker_heartbeats| SOCKET
    SOCKET -->|emit to project rooms| WEB

    SCHEDULER --> PG
    SCHEDULER --> REDIS

    WORKER1 --> PG
    WORKER1 --> REDIS
    WORKER2 --> PG
    WORKER2 --> REDIS

    PG -->|LISTEN| PGLISTEN
```

## Job Lifecycle Sequence

```mermaid
sequenceDiagram
    participant Client as Web / API Client
    participant API as Express API
    participant PG as PostgreSQL
    participant Scheduler as Scheduler Daemon
    participant Worker as Worker Node

    Note over Client,Worker: JOB CREATION

    Client->>API: POST /queues/:id/jobs
    API->>PG: INSERT Job (status=QUEUED, runAt=now|scheduled)
    API-->>Client: 201 Created

    Note over Scheduler,Worker: DELAY PROMOTION (if scheduled)

    Scheduler->>PG: UPDATE Job SET status=QUEUED<br/>WHERE status=SCHEDULED AND runAt <= now

    Note over Worker,PG: JOB CLAIMING (FOR UPDATE SKIP LOCKED)

    Worker->>PG: SELECT ... FOR UPDATE SKIP LOCKED
    PG-->>Worker: Claimed job (or none)
    Worker->>PG: UPDATE Job SET status=CLAIMED, claimedBy=workerId

    Note over Worker,PG: EXECUTION

    Worker->>Worker: Invoke handler(job.type)
    alt Success
        Worker->>PG: UPDATE Job SET status=COMPLETED
        Worker->>PG: INSERT JobExecution (status=COMPLETED)
        Worker->>PG: INSERT JobLog (level=INFO)
        Worker->>PG: Check JobDependency -> unblock dependents
    else Failure (attempts < maxAttempts)
        Worker->>Worker: Calculate backoff delay
        Worker->>PG: UPDATE Job SET status=QUEUED, runAt=now+backoff
        Worker->>PG: INSERT JobExecution (status=FAILED)
    else Failure (attempts >= maxAttempts)
        Worker->>Worker: summarizeFailure(jobId)
        Worker->>PG: UPDATE Job SET status=DEAD_LETTER
        Worker->>PG: INSERT DeadLetterEntry
    end

    Note over Scheduler,PG: REAPER (dead worker detection)

    Scheduler->>PG: Find workers with no recent heartbeat
    Scheduler->>PG: Mark worker as DEAD
    Scheduler->>PG: Requeue CLAIMED/RUNNING jobs
    alt Requeued job reaches maxAttempts
        Scheduler->>PG: Move to DeadLetterEntry
    end

    Note over API,PG: LIVE UPDATES

    PG-->>API: NOTIFY job_events / worker_heartbeats
    API->>API: Postgres LISTEN callback
    API->>Client: Socket.io emit (project room)
```

## Data Flow

| Component | Language | Role |
|-----------|----------|------|
| `apps/api` | TypeScript / Express | REST API with JWT auth, RBAC, rate limiting. Handles LISTEN/NOTIFY via raw `pg` client and bridges Postgres events to Socket.io. |
| `apps/scheduler` | TypeScript / Node | Leader-elected daemon (Postgres advisory lock). Runs three loops: cron materializer, delay promoter, and reaper (dead worker detection). |
| `apps/worker` | TypeScript / Node | Shard-aware worker pool. Uses `FOR UPDATE SKIP LOCKED` to claim jobs from Postgres. Pluggable handler registry. Sends heartbeats. |
| `apps/web` | React + Vite + Recharts | Dashboard with login/register, project/queue/job/worker/DLQ/metrics views. JWT stored in-memory. Socket.io for live updates. |
| `packages/shared` | TypeScript | Zod schemas, backoff calculators, cron next-run, failure summarizer. |

## Key Decisions

- **Postgres as queue**: No external broker needed for moderate scale. `FOR UPDATE SKIP LOCKED` provides safe concurrent claiming.
- **In-memory JWT**: Tokens stored in JavaScript variables (not localStorage) to prevent XSS token theft.
- **Leader election**: Postgres advisory lock (`pg_try_advisory_lock`) ensures exactly one scheduler instance is active.
- **Sharding**: Workers filter queues by `shardKey % totalShards`, allowing horizontal scaling.
