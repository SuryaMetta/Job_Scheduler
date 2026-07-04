# Database Architecture and Relations (Phase 1)

This document explains the reasoning behind the foreign keys (FKs), indices, and cascade rules defined in the `schema.prisma`.

## Entity Relationship Diagram

```mermaid
erDiagram
    User {
        string id PK
        string email UK
        string passwordHash
        string name "nullable"
        datetime createdAt
    }

    Organization {
        string id PK
        string name
        datetime createdAt
    }

    Project {
        string id PK
        string orgId FK
        string name
        datetime createdAt
    }

    ProjectMember {
        string id PK
        string projectId FK
        string userId FK
        enum role "ADMIN | MEMBER"
    }

    Queue {
        string id PK
        string projectId FK
        string name
        int priorityDefault
        int concurrencyLimit
        bool isPaused
        string retryPolicyId FK "nullable"
        int shardKey
        datetime createdAt
    }

    RetryPolicy {
        string id PK
        enum strategy "FIXED | LINEAR | EXPONENTIAL"
        int baseDelayMs
        int maxAttempts
        int maxDelayMs
    }

    Job {
        string id PK
        string queueId FK
        string type
        json payload
        enum status "QUEUED | SCHEDULED | CLAIMED | RUNNING | COMPLETED | FAILED | DEAD_LETTER | CANCELLED"
        int priority
        int attempts
        int maxAttempts
        datetime runAt
        string idempotencyKey UK "nullable"
        string claimedBy "nullable"
        datetime claimedAt "nullable"
        datetime startedAt "nullable"
        datetime completedAt "nullable"
        string parentJobId FK "nullable"
        datetime createdAt
        datetime updatedAt
    }

    JobDependency {
        string id PK
        string jobId FK
        string dependsOnJobId FK
    }

    JobExecution {
        string id PK
        string jobId FK
        string workerId
        string status
        string error "nullable"
        datetime startedAt
        datetime finishedAt "nullable"
        int durationMs "nullable"
    }

    JobLog {
        string id PK
        string jobId FK
        string executionId FK "nullable"
        enum level "INFO | WARN | ERROR"
        string message
        datetime createdAt
    }

    ScheduledJob {
        string id PK
        string queueId FK
        string name
        string cronExpr
        json jobTemplate
        bool isActive
        datetime nextRunAt "nullable"
        datetime lastRunAt "nullable"
    }

    Worker {
        string id PK
        string hostname
        int pid
        enum status "ACTIVE | DRAINING | DEAD"
        datetime startedAt
        datetime stoppedAt "nullable"
    }

    WorkerHeartbeat {
        string id PK
        string workerId FK
        datetime lastSeen
        int currentJobCount
    }

    DeadLetterEntry {
        string id PK
        string jobId FK UK
        string reason
        json failedPayload
        datetime movedAt
    }

    Organization ||--o{ Project : "has"
    Project ||--o{ Queue : "has"
    Project ||--o{ ProjectMember : "has"
    User ||--o{ ProjectMember : "has"
    Queue ||--o{ Job : "has"
    Queue ||--o{ ScheduledJob : "has"
    RetryPolicy ||--o{ Queue : "configures"
    Job ||--o{ JobExecution : "traces"
    Job ||--o{ JobLog : "logs"
    Job ||--o{ DeadLetterEntry : "dead-letter"
    Job ||--o{ JobDependency : "depends on"
    Job ||--o{ JobDependency : "blocked by"
    Worker ||--o{ WorkerHeartbeat : "beats"
    JobExecution ||--o{ JobLog : "execution-logs"
```

## Foreign Keys & Cascading Rules

| Relationship | Cascade Rule | Rationale |
| :--- | :--- | :--- |
| `Organization` ➔ `Project` | **Cascade** | A Project has no context without its Organization. Deleting an Organization should purge all its projects. |
| `Project` ➔ `Queue` | **Cascade** | Queues belong entirely to a Project. Deleting a Project should cleanly remove all associated Queues. |
| `Project` ➔ `ProjectMember` | **Cascade** | If a project is deleted, the RBAC memberships tied to it should also be removed. |
| `User` ➔ `ProjectMember` | **Cascade** | If a User is deleted from the platform, their project memberships must be revoked automatically. |
| `Queue` ➔ `Job` | **Restrict** | **Crucial:** We use `Restrict` here. A Queue cannot be accidentally deleted if there are jobs (especially active ones) still tied to it. This prevents orphaned processing tasks and data loss. |
| `Queue` ➔ `ScheduledJob` | **Cascade** | Scheduled Jobs (crons) are just configurations for a Queue. If a Queue is safely deleted, the cron definitions should go with it. |
| `RetryPolicy` ➔ `Queue` | **SetNull** | If a shared RetryPolicy is deleted, we shouldn't delete the Queues using it. Instead, we remove the policy link (`SetNull`) and the Queues can fallback to default retry logic. |
| `Job` ➔ `JobExecution` | **Cascade** | An execution trace is meaningless without the Job it belongs to. |
| `Job` ➔ `JobLog` | **Cascade** | Logs are tightly bound to the Job lifecycle. |
| `JobExecution` ➔ `JobLog` | **SetNull** | If an execution record is pruned/deleted but the Job remains, we keep the logs but nullify the execution reference to maintain historical context. |
| `Job` ➔ `DeadLetterEntry`| **Cascade** | A DeadLetter entry is just a failure state for a Job. If the Job is hard-deleted, the DeadLetter entry goes with it. |
| `Worker` ➔ `WorkerHeartbeat` | **Cascade** | Heartbeats are ephemeral. If a Worker node record is deleted, its heartbeats are no longer relevant. |
| `Job` ➔ `JobDependency` | **Cascade** | For both `job` and `dependsOnJob`, if either is deleted, the dependency rule is broken and should be removed. |

## Indices

1. **`Job` Composite Index**: `@@index([queueId, status, runAt])`
   - **Rationale:** This is the primary index for the worker polling daemon. Workers will query for jobs where `status = QUEUED` (or `SCHEDULED`), for a specific `queueId`, and `runAt <= now()`. This composite index perfectly covers that query, allowing highly efficient B-tree traversal for job claiming.

2. **`Job` Unique Index**: `@@unique([queueId, idempotencyKey])`
   - **Rationale:** Prevents duplicate jobs from being inserted in the same queue if they share an idempotency key. In Postgres, a unique constraint on columns where one is nullable allows multiple null values, which perfectly matches the requirement "where idempotencyKey is not null".

3. **`WorkerHeartbeat` Index**: `@@index([lastSeen])`
   - **Rationale:** The scheduler daemon will frequently query `lastSeen` to find workers that have stopped responding (e.g., `lastSeen < now() - timeout`) to mark them as `DEAD` or `DRAINING` and re-assign their active jobs.

4. **`ScheduledJob` Composite Index**: `@@index([isActive, nextRunAt])`
   - **Rationale:** The cron-polling daemon needs to wake up and query for all `ScheduledJob`s where `isActive = true` and `nextRunAt <= now()`. This index makes that query instant.

## The SKIP LOCKED Claim Query

The core mechanism that prevents duplicate job execution is the `FOR UPDATE SKIP LOCKED` query, executed by worker nodes:

```sql
UPDATE "Job"
SET status = 'CLAIMED', "claimedBy" = $1, "claimedAt" = $2
WHERE id IN (
  SELECT id
  FROM "Job"
  WHERE "queueId" = $3
    AND status = 'QUEUED'
    AND "runAt" <= NOW()
  ORDER BY priority DESC, "runAt" ASC
  LIMIT $4
  FOR UPDATE SKIP LOCKED
)
RETURNING *;
```

### How it works

1. **Subquery with `FOR UPDATE SKIP LOCKED`**: The inner `SELECT ... FOR UPDATE SKIP LOCKED` locks the matching rows and skips any that are already locked by another transaction. This is the key difference from a plain `FOR UPDATE` — without `SKIP LOCKED`, concurrent claim attempts would block each other, creating a serial bottleneck.

2. **`LIMIT` with `ORDER BY priority DESC, runAt ASC`**: Jobs with higher priority and earlier run times are claimed first. The `@@index([queueId, status, runAt])` composite index makes this ordering efficient.

3. **Atomic `UPDATE ... RETURNING`**: The outer `UPDATE` atomically transitions the locked rows from `QUEUED` to `CLAIMED`. The `RETURNING *` clause returns the claimed rows to the worker so it can process them immediately without a follow-up query.

### Why no duplicates

- Two concurrent transactions both run the subquery.
- Transaction A locks rows 1–5 with `SKIP LOCKED`.
- Transaction B's subquery sees rows 1–5 as locked, skips them, and picks rows 6–10 (if available).
- Each row is updated exactly once because the `UPDATE` only affects rows that were locked by the current transaction's subquery.

This is proven by the concurrency integration test which spins up 10 concurrent claimers against 5 jobs and asserts exactly 5 successful claims with no duplicate job IDs.
