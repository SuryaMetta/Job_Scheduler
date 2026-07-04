# Design Decisions

## Why Postgres as Queue Instead of Kafka or SQS

**Context:** Zero budget, moderate scale (thousands of jobs/day, dozens of queues).

**Decision:** Use PostgreSQL with `FOR UPDATE SKIP LOCKED` as the job queue, rather than introducing Kafka, RabbitMQ, or SQS.

**Rationale:**
- Zero additional infrastructure — Postgres is already required for persistence.
- `FOR UPDATE SKIP LOCKED` (Postgres 9.5+) provides safe concurrent claiming without external coordination.
- The job model (status, attempts, retry policy, dependencies) maps naturally to relational rows.
- A dedicated broker adds operational complexity (partition management, consumer groups, DLQ setup) with no benefit at this scale.
- At very high throughput (100k+ jobs/second), Postgres row locking becomes a bottleneck — but at that point, the architecture would shift to a stream-based approach anyway.

**Trade-off:** Poll-based claiming (every 1s per queue worker) is less efficient than push-based brokers. The 1s latency is acceptable for the target use case.

## Why Prisma + Raw SQL Hybrid

**Decision:** Use Prisma ORM for standard CRUD but drop to raw `$queryRaw` for the critical claim query.

**Rationale:**
- Prisma provides type safety, migrations, and a clean API for 90% of operations.
- The claim query (`FOR UPDATE SKIP LOCKED` with `LIMIT` and `ORDER BY`) must be precisely controlled — Prisma's query engine does not expose `SKIP LOCKED`.
- The raw query is isolated in the worker's `pollQueue` function and is tested with integration tests.

## Sharding Strategy and Its Limits

**Decision:** Shard queues by `shardKey % totalShards`. Each worker instance polls only the queues whose shard assignment matches its configured shard IDs.

**How it works:**
- When creating a queue, assign a `shardKey` (default 0).
- Workers configure `WORKER_SHARDS` (total shard count) and `WORKER_SHARD_ID` (which shard this worker handles).
- A worker polls queues where `queue.shardKey % WORKER_SHARDS === WORKER_SHARD_ID`.

**Limits:**
- Shard assignment is static (set at queue creation). Rebalancing requires updating `shardKey` values.
- Uneven queue distribution can overload one shard while others are idle.
- At 100x scale, a dynamic partition assignment (e.g., consistent hashing with a registry) would replace this static scheme.

## What Would Change at 100x Scale

1. **Postgres as queue → Kafka/RabbitMQ**: At 100k+ jobs/second, Postgres row locking and MVCC overhead would become a bottleneck. A partitioned Kafka topic per queue would be the replacement.
2. **Poll-based → Push-based**: Workers would consume from Kafka partitions with automatic rebalancing, eliminating the 1s poll latency.
3. **Sharding → Partition-based auto-scaling**: Kubernetes HPA on consumer lag, with dynamic partition assignment.
4. **Single Postgres → Read replicas + sharding**: Metrics queries would hit read replicas. The job queue would be partitioned across multiple Postgres instances.
5. **In-memory JWT → HTTP-only cookies + PKCE**: For multi-service deployments, a centralized auth service with short-lived session cookies would replace in-memory tokens.
6. **Socket.io → Server-sent events or WebSocket gateway**: Socket.io would be replaced by a dedicated real-time gateway (e.g., Centrifugo, or native WebSocket with a load balancer).

## JWT Storage: In-Memory vs LocalStorage

**Decision:** Access and refresh tokens are stored in JavaScript variables, not localStorage.

**Rationale:** localStorage is accessible to any JavaScript running on the same origin, making it vulnerable to XSS attacks. In-memory storage limits the window of exposure — a token hijack requires compromising the running page, not just injecting a script.

**Trade-off:** Tokens are lost on page refresh. The refresh token mechanism handles this gracefully — the user is redirected to login only if the refresh also fails. For production, consider HTTP-only cookies with a backend auth service.

## Retry Strategy Defaults

| Strategy | Formula | Use Case |
|----------|---------|----------|
| `FIXED` | `baseDelayMs + jitter` | Simple retries with constant spacing |
| `LINEAR` | `baseDelayMs * attempts + jitter` | Gradual backoff for rate-limited APIs |
| `EXPONENTIAL` | `baseDelayMs * 2^attempts + jitter` | Aggressive backoff for transient failures |

All strategies include jitter (0–20% random addition) to avoid thundering herd on requeue, and are capped at `maxDelayMs`.
