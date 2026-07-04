# API Reference

## OpenAPI / Swagger

When the API server is running, interactive Swagger documentation is available at:

```
http://localhost:3000/docs
```

The raw OpenAPI 3.0 spec is available at:

```
http://localhost:3000/docs/json
```

The spec is auto-generated from Zod schemas using `@asteasolutions/zod-to-openapi`.

## Resources

### Authentication (`/auth`)

| Method | Path | Description | Auth |
|--------|------|-------------|------|
| POST | `/auth/register` | Register a new user | No |
| POST | `/auth/login` | Login, returns access + refresh tokens | No |
| POST | `/auth/refresh` | Exchange refresh token for new pair | No |

**Login response:**
```json
{
  "accessToken": "eyJ...",
  "refreshToken": "eyJ...",
  "user": { "id": "uuid", "email": "user@example.com", "name": "User" }
}
```

Tokens are short-lived (15m access, 7d refresh). The frontend stores them in-memory only.

### Organizations (`/organizations`)

| Method | Path | Description |
|--------|------|-------------|
| POST | `/organizations` | Create organization |
| GET | `/organizations` | List all organizations (cursor paginated) |

### Projects (`/projects`)

| Method | Path | Description | RBAC |
|--------|------|-------------|------|
| POST | `/projects` | Create project + auto-assign creator as ADMIN | Auth |
| GET | `/projects` | List projects where user is a member | Auth |
| GET | `/projects/:id/members` | List project members | ADMIN/MEMBER |
| POST | `/projects/:id/members` | Add member to project | ADMIN only |

### Queues (`/queues`)

| Method | Path | Description |
|--------|------|-------------|
| POST | `/queues` | Create queue (with optional retryPolicy) |
| GET | `/queues` | List queues (filter by projectId) |
| GET | `/queues/:id` | Get queue detail |
| PATCH | `/queues/:id` | Update concurrency, pause/resume, retry policy (ADMIN only) |
| POST | `/queues/:id/jobs` | Create job(s) in queue |

### Jobs (`/jobs`)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/jobs` | List jobs (filter by status, queueId, type, dateFrom/dateTo) |
| GET | `/jobs/:id` | Get job detail with executions and dependencies |
| GET | `/jobs/:id/logs` | Get logs for a job |
| POST | `/jobs/:id/retry` | Requeue a failed/dead-letter job |
| POST | `/jobs/:id/cancel` | Cancel a queued job |

**Job statuses:** `QUEUED`, `SCHEDULED`, `CLAIMED`, `RUNNING`, `COMPLETED`, `FAILED`, `DEAD_LETTER`, `CANCELLED`

### Workers (`/workers`)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/workers` | List workers with latest heartbeat |

### Dead Letter Queue (`/dlq`)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/dlq` | List dead letter entries |
| POST | `/dlq/:id/requeue` | Requeue a dead letter entry back to QUEUED |

### Metrics (`/metrics`)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/metrics` | Get success rate, queue depths, time-series throughput |

**Metrics response:**
```json
{
  "successRate": 99.44,
  "completedCount": 1430,
  "failedCount": 8,
  "queueDepths": { "queue-id": { "QUEUED": 5, "RUNNING": 2 } },
  "timeSeries": [
    { "time": "10:00 AM", "throughput": 60, "failures": 1 }
  ]
}
```

## Error Format

All errors follow a consistent structure:

```json
{
  "error": {
    "code": "FORBIDDEN",
    "message": "You do not have the required role",
    "details": null
  }
}
```

| HTTP Status | Code | Meaning |
|-------------|------|---------|
| 400 | `BAD_REQUEST` | Validation error or missing fields |
| 401 | `UNAUTHORIZED` | Missing or invalid token |
| 403 | `FORBIDDEN` | Insufficient role (RBAC) |
| 404 | `NOT_FOUND` | Resource not found |
| 409 | `CONFLICT` | Duplicate idempotency key |
| 429 | `TOO_MANY_REQUESTS` | Rate limit exceeded |
| 500 | `INTERNAL_SERVER_ERROR` | Unexpected server error |

## Pagination

List endpoints return cursor-based pagination:

```json
{
  "data": [ ... ],
  "nextCursor": "uuid-of-next-item"
}
```

Use `?cursor=<nextCursor>&limit=20` to fetch the next page.
