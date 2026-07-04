import dotenv from 'dotenv';
import os from 'os';
import { prisma } from './services/db';
import { connectRedis, acquireLock, releaseLock } from './services/redis';
import { JobStatus, summarizeFailure, calculateBackoff } from '@scheduler/shared';

// Load environment variables
dotenv.config();

// Configuration
const HEARTBEAT_INTERVAL_MS = parseInt(process.env.HEARTBEAT_INTERVAL_MS || '5000', 10);
const POLL_INTERVAL_MS = parseInt(process.env.POLL_INTERVAL_MS || '1000', 10);
const WORKER_CONCURRENCY = parseInt(process.env.WORKER_CONCURRENCY || '5', 10);
const CLAIM_BATCH_SIZE = parseInt(process.env.CLAIM_BATCH_SIZE || '5', 10);

// Shard Settings
let totalShards = 1;
let configuredShards: number[] = [0];

if (process.env.TOTAL_SHARDS) {
  totalShards = parseInt(process.env.TOTAL_SHARDS, 10);
}

if (process.env.WORKER_SHARDS) {
  if (process.env.WORKER_SHARDS.includes(',')) {
    configuredShards = process.env.WORKER_SHARDS.split(',')
      .map((s) => parseInt(s.trim(), 10))
      .filter((x) => !isNaN(x));
    if (!process.env.TOTAL_SHARDS) {
      totalShards = Math.max(...configuredShards) + 1;
    }
  } else {
    const val = parseInt(process.env.WORKER_SHARDS, 10);
    if (!isNaN(val)) {
      if (process.env.WORKER_SHARD_ID !== undefined) {
        totalShards = val;
        configuredShards = [parseInt(process.env.WORKER_SHARD_ID, 10)];
      } else {
        configuredShards = [val];
        if (!process.env.TOTAL_SHARDS) {
          totalShards = val + 1;
        }
      }
    }
  }
}

// Semaphore implementation for capping global concurrency
class Semaphore {
  private activeCount = 0;
  private queue: (() => void)[] = [];

  constructor(private limit: number) {}

  async acquire(): Promise<void> {
    if (this.activeCount < this.limit) {
      this.activeCount++;
      return;
    }
    return new Promise<void>((resolve) => {
      this.queue.push(resolve);
    });
  }

  release(): void {
    if (this.queue.length > 0) {
      const next = this.queue.shift();
      if (next) next();
    } else {
      this.activeCount--;
    }
  }

  getActiveCount(): number {
    return this.activeCount;
  }
}

const globalSemaphore = new Semaphore(WORKER_CONCURRENCY);

// In-memory tracking
let workerId: string = '';
let isShuttingDown = false;
let heartbeatTimer: NodeJS.Timeout | null = null;
let queueSyncTimer: NodeJS.Timeout | null = null;
let heartbeatId: string | null = null;

const queueRunningCounts = new Map<string, number>();
const activePolls = new Map<string, NodeJS.Timeout>();
const isPolling = new Map<string, boolean>();

// Pluggable Handler Registry
type JobHandler = (payload: any, job: any) => Promise<any>;

const handlerRegistry: Record<string, JobHandler> = {
  echo: async (payload) => {
    console.log(`[Echo Handler] Executing. Payload:`, payload);
    return payload;
  },
  'http-request': async (payload) => {
    const { url, method = 'GET', headers = {}, body } = payload;
    if (!url) {
      throw new Error("HTTP Request handler requires 'url' in payload");
    }
    console.log(`[HTTP Handler] Requesting ${method} ${url}`);
    const response = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) {
      throw new Error(`HTTP Request failed with status ${response.status}: ${await response.text()}`);
    }
    return { status: response.status, statusText: response.statusText };
  },
  sleep: async (payload) => {
    const durationMs = payload.durationMs || 1000;
    console.log(`[Sleep Handler] Sleeping for ${durationMs}ms`);
    await new Promise((resolve) => setTimeout(resolve, durationMs));
    return { slept: durationMs };
  },
  flaky: async (payload, job) => {
    console.log(`[Flaky Handler] Attempt number: ${job.attempts}`);
    if (job.attempts < 2) {
      throw new Error(`Flaky simulation: attempt ${job.attempts} failed on purpose.`);
    }
    console.log(`[Flaky Handler] Attempt ${job.attempts} succeeded.`);
    return { success: true, attempts: job.attempts };
  },
  fail: async () => {
    console.log(`[Fail Handler] Throwing intentional exception...`);
    throw new Error("Intentional task failure for DLQ validation.");
  },
};

// Register Worker
async function registerWorker() {
  const hostname = os.hostname();
  const pid = process.pid;

  const worker = await prisma.worker.create({
    data: {
      hostname,
      pid,
      status: 'ACTIVE',
    },
  });

  workerId = worker.id;
  console.log(`[Worker] Registered with ID: ${workerId} (Host: ${hostname}, PID: ${pid})`);
  console.log(`[Worker] Shard Config: Polling shards ${configuredShards.join(',')} of total ${totalShards}`);
}

// Heartbeat Upsert
async function sendHeartbeat() {
  if (isShuttingDown || !workerId) return;

  try {
    const currentJobCount = globalSemaphore.getActiveCount();

    if (heartbeatId) {
      try {
        await prisma.workerHeartbeat.update({
          where: { id: heartbeatId },
          data: {
            lastSeen: new Date(),
            currentJobCount,
          },
        });
      } catch {
        heartbeatId = null;
      }
    }

    if (!heartbeatId) {
      const hb = await prisma.workerHeartbeat.create({
        data: {
          workerId,
          lastSeen: new Date(),
          currentJobCount,
        },
      });
      heartbeatId = hb.id;
    }
  } catch (err) {
    console.error('[Worker] Error sending heartbeat:', err);
  }
}

// Sync Active Queues to Poll
async function syncQueues() {
  if (isShuttingDown) return;

  try {
    const queues = await prisma.queue.findMany({
      where: { isPaused: false },
      include: { retryPolicy: true },
    });

    // Filter by sharding
    const myQueues = queues.filter((q) => {
      const mod = q.shardKey % totalShards;
      return configuredShards.includes(mod);
    });

    const myQueueIds = new Set(myQueues.map((q) => q.id));

    // Clear poll loops for queues that are no longer ours or paused
    for (const [queueId, intervalId] of activePolls.entries()) {
      if (!myQueueIds.has(queueId)) {
        clearInterval(intervalId);
        activePolls.delete(queueId);
        isPolling.delete(queueId);
        console.log(`[Worker] Stopped polling queue: ${queueId}`);
      }
    }

    // Start poll loops for new queues
    for (const queue of myQueues) {
      if (!activePolls.has(queue.id)) {
        isPolling.set(queue.id, false);
        const timer = setInterval(() => pollQueue(queue.id), POLL_INTERVAL_MS);
        activePolls.set(queue.id, timer);
        console.log(`[Worker] Started polling queue "${queue.name}" (${queue.id}) every ${POLL_INTERVAL_MS}ms`);
      }
    }
  } catch (err) {
    console.error('[Worker] Error syncing queues:', err);
  }
}

// Polling Queue Logic
async function pollQueue(queueId: string) {
  if (isShuttingDown) return;
  if (isPolling.get(queueId)) return;
  isPolling.set(queueId, true);

  try {
    const queue = await prisma.queue.findUnique({
      where: { id: queueId },
      include: { retryPolicy: true },
    });

    if (!queue || queue.isPaused) {
      isPolling.set(queueId, false);
      return;
    }

    // Check concurrency limits
    const inMemoryCount = queueRunningCounts.get(queueId) || 0;
    const dbRunningCount = await prisma.job.count({
      where: { queueId, status: 'RUNNING' },
    });

    if (inMemoryCount + dbRunningCount >= queue.concurrencyLimit) {
      isPolling.set(queueId, false);
      return;
    }

    const globalRunning = globalSemaphore.getActiveCount();
    if (globalRunning >= WORKER_CONCURRENCY) {
      isPolling.set(queueId, false);
      return;
    }

    // Calculate maximum safe batch to claim
    const queueCapacity = queue.concurrencyLimit - (inMemoryCount + dbRunningCount);
    const globalCapacity = WORKER_CONCURRENCY - globalRunning;
    const batchSize = Math.max(0, Math.min(queueCapacity, globalCapacity, CLAIM_BATCH_SIZE));

    if (batchSize <= 0) {
      isPolling.set(queueId, false);
      return;
    }

    // Claim jobs using FOR UPDATE SKIP LOCKED
    const claimedJobs = await prisma.$queryRaw<any[]>`
      UPDATE "Job"
      SET status = 'CLAIMED', "claimedBy" = ${workerId}, "claimedAt" = ${new Date()}
      WHERE id IN (
        SELECT id
        FROM "Job"
        WHERE "queueId" = ${queueId}
          AND status = 'QUEUED'
          AND "runAt" <= ${new Date()}
        ORDER BY priority DESC, "runAt" ASC
        LIMIT ${batchSize}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING *;
    `;

    if (claimedJobs && claimedJobs.length > 0) {
      console.log(`[Worker] Claimed ${claimedJobs.length} jobs from queue "${queue.name}"`);
      for (const job of claimedJobs) {
        // Track count in memory
        queueRunningCounts.set(queueId, (queueRunningCounts.get(queueId) || 0) + 1);
        runJobAsync(job, queue);
      }
    }
  } catch (err) {
    console.error(`[Worker] Error polling queue ${queueId}:`, err);
  } finally {
    isPolling.set(queueId, false);
  }
}

// Asynchronous execution runner
async function runJobAsync(job: any, queue: any) {
  // Acquire a slot in the worker's global concurrency semaphore
  await globalSemaphore.acquire();

  let executionId: string | null = null;
  const startTime = Date.now();

  try {
    if (isShuttingDown) {
      // Requeue job immediately if shutting down before starting execution
      await prisma.job.update({
        where: { id: job.id },
        data: {
          status: 'QUEUED',
          claimedBy: null,
          claimedAt: null,
        },
      });
      return;
    }

    // 1. Idempotency Check
    if (job.idempotencyKey) {
      const completedJob = await prisma.job.findFirst({
        where: {
          queueId: queue.id,
          idempotencyKey: job.idempotencyKey,
          status: 'COMPLETED',
          NOT: { id: job.id },
        },
      });

      if (completedJob) {
        console.log(`[Worker] Skipping Job ${job.id} due to duplicate idempotencyKey: ${job.idempotencyKey}`);
        await prisma.job.update({
          where: { id: job.id },
          data: {
            status: 'COMPLETED',
            completedAt: new Date(),
          },
        });

        // Write execution trace
        await prisma.jobExecution.create({
          data: {
            jobId: job.id,
            workerId,
            status: 'COMPLETED',
            startedAt: new Date(),
            finishedAt: new Date(),
            durationMs: 0,
            error: 'Skipped: Duplicate idempotency key',
          },
        });

        await prisma.jobLog.create({
          data: {
            jobId: job.id,
            level: 'INFO',
            message: `Job execution skipped. Completed sibling job with key "${job.idempotencyKey}" already exists.`,
          },
        });
        return;
      }
    }

    // 2. Transition to RUNNING
    await prisma.job.update({
      where: { id: job.id },
      data: {
        status: 'RUNNING',
        startedAt: new Date(),
      },
    });

    const execution = await prisma.jobExecution.create({
      data: {
        jobId: job.id,
        workerId,
        status: 'RUNNING',
        startedAt: new Date(),
      },
    });
    executionId = execution.id;

    await prisma.jobLog.create({
      data: {
        jobId: job.id,
        executionId,
        level: 'INFO',
        message: `Job execution started by worker ${workerId}`,
      },
    });

    // 3. Invoke Job Handler
    const handler = handlerRegistry[job.type];
    if (!handler) {
      throw new Error(`No registered handler found for job type "${job.type}"`);
    }

    await handler(job.payload, job);
    const durationMs = Date.now() - startTime;

    // 4. Success Completion Transaction
    await prisma.job.update({
      where: { id: job.id },
      data: {
        status: 'COMPLETED',
        completedAt: new Date(),
      },
    });

    await prisma.jobExecution.update({
      where: { id: executionId },
      data: {
        status: 'COMPLETED',
        finishedAt: new Date(),
        durationMs,
      },
    });

    await prisma.jobLog.create({
      data: {
        jobId: job.id,
        executionId,
        level: 'INFO',
        message: `Job completed successfully in ${durationMs}ms`,
      },
    });

    // 5. Dependency Unblocking with Redis Locks
    const dependencies = await prisma.jobDependency.findMany({
      where: { dependsOnJobId: job.id },
    });

    for (const dep of dependencies) {
      const depJobId = dep.jobId;
      const lockKey = `lock:dependent-job:${depJobId}`;
      const lockVal = `${workerId}-${Date.now()}`;
      
      const lockAcquired = await acquireLock(lockKey, lockVal, 5000);
      if (lockAcquired) {
        try {
          // Check if all parent dependencies are COMPLETED
          const siblingDeps = await prisma.jobDependency.findMany({
            where: { jobId: depJobId },
          });

          const depJobIds = siblingDeps.map((d) => d.dependsOnJobId);
          const incompleteCount = await prisma.job.count({
            where: {
              id: { in: depJobIds },
              NOT: { status: 'COMPLETED' },
            },
          });

          if (incompleteCount === 0) {
            // Unblock and queue
            await prisma.job.update({
              where: { id: depJobId },
              data: {
                status: 'QUEUED',
                runAt: new Date(),
              },
            });
            console.log(`[Worker] Unblocked dependent job ${depJobId}. Queueing...`);
          }
        } catch (err) {
          console.error(`[Worker] Error checking dependencies for job ${depJobId}:`, err);
        } finally {
          await releaseLock(lockKey, lockVal);
        }
      }
    }
  } catch (error: any) {
    const durationMs = Date.now() - startTime;
    const errorMsg = error instanceof Error ? error.message : String(error);
    const nextAttempts = job.attempts + 1;
    const policy = queue.retryPolicy;
    const maxAttempts = policy ? policy.maxAttempts : job.maxAttempts;

    console.error(`[Worker] Job ${job.id} execution failed: ${errorMsg}`);

    if (nextAttempts >= maxAttempts) {
      // 6a. Permanent Failure -> Dead Letter Queue
      let failureSummary = '';
      try {
        failureSummary = await summarizeFailure(job.id, prisma);
      } catch (sumErr) {
        console.error('[Worker] Failed to generate failure summary:', sumErr);
      }

      await prisma.$transaction([
        prisma.job.update({
          where: { id: job.id },
          data: {
            status: 'DEAD_LETTER',
            attempts: nextAttempts,
            completedAt: new Date(),
          },
        }),
        prisma.deadLetterEntry.create({
          data: {
            jobId: job.id,
            reason: `Job failed after maximum attempts (${nextAttempts}). Last error: ${errorMsg}${failureSummary ? `. Summary: ${failureSummary}` : ''}`,
            failedPayload: job.payload || {},
          },
        }),
      ]);

      if (executionId) {
        await prisma.jobExecution.update({
          where: { id: executionId },
          data: {
            status: 'FAILED',
            finishedAt: new Date(),
            durationMs,
            error: errorMsg,
          },
        });
      }

      await prisma.jobLog.create({
        data: {
          jobId: job.id,
          executionId,
          level: 'ERROR',
          message: `Job reached max attempts (${maxAttempts}). Moved to DLQ. Error: ${errorMsg}`,
        },
      });
    } else {
      // 6b. Requeue with Backoff
      const baseDelayMs = policy ? policy.baseDelayMs : 5000;
      const maxDelayMs = policy ? policy.maxDelayMs : 60000;
      const strategy = policy ? policy.strategy : 'FIXED';

      const delay = calculateBackoff(strategy as any, baseDelayMs, maxDelayMs, nextAttempts);
      const nextRunAt = new Date(Date.now() + delay);

      await prisma.job.update({
        where: { id: job.id },
        data: {
          status: 'QUEUED',
          attempts: nextAttempts,
          runAt: nextRunAt,
          claimedBy: null,
          claimedAt: null,
        },
      });

      if (executionId) {
        await prisma.jobExecution.update({
          where: { id: executionId },
          data: {
            status: 'FAILED',
            finishedAt: new Date(),
            durationMs,
            error: errorMsg,
          },
        });
      }

      await prisma.jobLog.create({
        data: {
          jobId: job.id,
          executionId,
          level: 'WARN',
          message: `Job failed. Requeued for ${nextRunAt.toISOString()} (Attempt ${nextAttempts}/${maxAttempts}). Error: ${errorMsg}`,
        },
      });
    }
  } finally {
    // Release concurrency resources
    globalSemaphore.release();
    queueRunningCounts.set(queue.id, Math.max(0, (queueRunningCounts.get(queue.id) || 0) - 1));
  }
}

// Graceful Shutdown
async function shutdown(signal: string) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`\n[Worker] Received ${signal}. Starting graceful shutdown...`);

  // Stop polling intervals
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  if (queueSyncTimer) clearInterval(queueSyncTimer);
  for (const timer of activePolls.values()) {
    clearInterval(timer);
  }
  activePolls.clear();

  // Update Worker Status to DRAINING
  if (workerId) {
    try {
      await prisma.worker.update({
        where: { id: workerId },
        data: { status: 'DRAINING' },
      });
      console.log('[Worker] Status updated to DRAINING. Waiting for active jobs...');
    } catch (err) {
      console.error('[Worker] Error marking worker as DRAINING:', err);
    }
  }

  // Await in-flight jobs (Bounded timeout of 10s)
  const shutdownTimeout = 10000;
  const startShutdownTime = Date.now();

  while (globalSemaphore.getActiveCount() > 0 && Date.now() - startShutdownTime < shutdownTimeout) {
    console.log(`[Worker] Still processing ${globalSemaphore.getActiveCount()} jobs...`);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  const remaining = globalSemaphore.getActiveCount();
  if (remaining > 0) {
    console.log(`[Worker] Shutdown timeout reached. ${remaining} jobs left running in background.`);
  } else {
    console.log('[Worker] All jobs finished.');
  }

  // Update status to DEAD / Stopped
  if (workerId) {
    try {
      await prisma.worker.update({
        where: { id: workerId },
        data: {
          status: 'DEAD',
          stoppedAt: new Date(),
        },
      });
      console.log('[Worker] Status set to DEAD.');
    } catch (err) {
      console.error('[Worker] Error setting worker status to DEAD:', err);
    }
  }

  // Disconnect resources
  try {
    await prisma.$disconnect();
    await releaseLock(`lock:worker:${workerId}`, workerId); // Clean up locks if any
    console.log('[Worker] DB disconnected successfully.');
  } catch (err) {
    console.error('[Worker] Disconnect error:', err);
  }

  console.log('[Worker] Graceful shutdown completed. Exiting.');
  process.exit(0);
}

// Start Main Daemon
async function main() {
  console.log('Worker daemon starting...');
  
  // Connect to Redis
  await connectRedis();

  // Register worker in DB
  await registerWorker();

  // Start heartbeats
  await sendHeartbeat();
  heartbeatTimer = setInterval(sendHeartbeat, HEARTBEAT_INTERVAL_MS);

  // Sync queues
  await syncQueues();
  queueSyncTimer = setInterval(syncQueues, 10000); // sync new queues every 10s

  // Listen to shutdown signals
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[Worker] Fatal startup error:', err);
  process.exit(1);
});
