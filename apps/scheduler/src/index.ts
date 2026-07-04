import dotenv from 'dotenv';
import cronParser from 'cron-parser';
import { prisma } from './services/db';
import { connectRedis } from './services/redis';
import { JobStatus, summarizeFailure, calculateBackoff } from '@scheduler/shared';

// Load environment variables
dotenv.config();

// Configs
const LOCK_ID = 8675309; // Advisory lock key (numeric value)
const HEARTBEAT_TIMEOUT_MS = parseInt(process.env.HEARTBEAT_TIMEOUT_MS || '15000', 10);
const CRON_TICK_MS = parseInt(process.env.CRON_TICK_MS || '5000', 10);
const PROMOTER_TICK_MS = parseInt(process.env.PROMOTER_TICK_MS || '5000', 10);
const REAPER_TICK_MS = parseInt(process.env.REAPER_TICK_MS || '10000', 10);

let isLeader = false;
let isShuttingDown = false;
let leaderCheckTimer: NodeJS.Timeout | null = null;

// Scheduler loops timers
let cronLoopTimer: NodeJS.Timeout | null = null;
let promoterLoopTimer: NodeJS.Timeout | null = null;
let reaperLoopTimer: NodeJS.Timeout | null = null;

// Lock and leader election logic
async function tryAcquireLeadership(): Promise<boolean> {
  try {
    // pg_try_advisory_lock returns true if lock was acquired, false otherwise
    const result = await prisma.$queryRaw<any[]>`SELECT pg_try_advisory_lock(${LOCK_ID}) AS locked;`;
    const locked = result[0]?.locked;
    
    // In pg, it could be returned as boolean true, or 1, or string "true" depending on client configuration
    const acquired = locked === true || locked === 1 || String(locked) === 'true';
    
    if (acquired) {
      if (!isLeader) {
        isLeader = true;
        console.log('[Scheduler] Successfully acquired Postgres advisory lock. Promoted to LEADER.');
        startSchedulerLoops();
      }
      return true;
    } else {
      if (isLeader) {
        isLeader = false;
        console.log('[Scheduler] Lost Postgres advisory lock. Stepping down.');
        stopSchedulerLoops();
      }
      console.log('[Scheduler] Lock held by another scheduler replica. Running as follower...');
      return false;
    }
  } catch (err) {
    console.error('[Scheduler] Error attempting leadership lock acquisition:', err);
    return false;
  }
}

// Start active loops when promoted
function startSchedulerLoops() {
  if (cronLoopTimer || promoterLoopTimer || reaperLoopTimer) return;

  console.log('[Scheduler] Starting scheduler processing loops...');
  
  cronLoopTimer = setInterval(runCronMaterializer, CRON_TICK_MS);
  promoterLoopTimer = setInterval(runDelayPromoter, PROMOTER_TICK_MS);
  reaperLoopTimer = setInterval(runReaper, REAPER_TICK_MS);

  // Trigger first ticks immediately
  runCronMaterializer();
  runDelayPromoter();
  runReaper();
}

// Stop loops when stepping down
function stopSchedulerLoops() {
  console.log('[Scheduler] Stopping scheduler loops...');
  if (cronLoopTimer) clearInterval(cronLoopTimer);
  if (promoterLoopTimer) clearInterval(promoterLoopTimer);
  if (reaperLoopTimer) clearInterval(reaperLoopTimer);
  
  cronLoopTimer = null;
  promoterLoopTimer = null;
  reaperLoopTimer = null;
}

// Loop 1: Cron Materializer
async function runCronMaterializer() {
  if (isShuttingDown || !isLeader) return;

  try {
    const now = new Date();
    
    // Find active cron jobs that need materialization or lack nextRunAt
    const scheduledJobs = await prisma.scheduledJob.findMany({
      where: {
        isActive: true,
        OR: [
          { nextRunAt: null },
          { nextRunAt: { lte: now } }
        ]
      },
      include: {
        queue: true
      }
    });

    if (scheduledJobs.length === 0) return;

    console.log(`[Scheduler] Cron Materializer: Found ${scheduledJobs.length} active scheduled jobs to check/materialize.`);

    for (const sJob of scheduledJobs) {
      try {
        const interval = cronParser.parse(sJob.cronExpr);
        const nextRun = interval.next().toDate();

        if (!sJob.nextRunAt) {
          // Newly initialized cron job: calculate and record its first scheduled run date without queueing yet
          await prisma.scheduledJob.update({
            where: { id: sJob.id },
            data: { nextRunAt: nextRun }
          });
          console.log(`[Scheduler] Initialized ScheduledJob "${sJob.name}" nextRunAt: ${nextRun.toISOString()}`);
          continue;
        }

        // Materialize the job template into the queue
        const template = sJob.jobTemplate as any;
        
        await prisma.$transaction([
          prisma.job.create({
            data: {
              queueId: sJob.queueId,
              type: template.type || 'default',
              payload: template.payload || {},
              status: 'QUEUED',
              priority: template.priority ?? sJob.queue.priorityDefault,
              maxAttempts: 5, // Default maximum attempts
              runAt: now,
            }
          }),
          prisma.scheduledJob.update({
            where: { id: sJob.id },
            data: {
              lastRunAt: now,
              nextRunAt: nextRun
            }
          })
        ]);

        console.log(`[Scheduler] Materialized job from ScheduledJob "${sJob.name}". Next schedule: ${nextRun.toISOString()}`);
      } catch (err: any) {
        console.error(`[Scheduler] Error materializing cron job "${sJob.name}" (${sJob.id}):`, err);
      }
    }
  } catch (err) {
    console.error('[Scheduler] Cron Materializer Loop Error:', err);
  }
}

// Loop 2: Delay Promoter
async function runDelayPromoter() {
  if (isShuttingDown || !isLeader) return;

  try {
    const now = new Date();
    
    // Promote SCHEDULED/delayed jobs whose runAt <= now to QUEUED
    const promoted = await prisma.job.updateMany({
      where: {
        status: 'SCHEDULED',
        runAt: { lte: now }
      },
      data: {
        status: 'QUEUED'
      }
    });

    if (promoted.count > 0) {
      console.log(`[Scheduler] Delay Promoter: Promoted ${promoted.count} jobs from SCHEDULED to QUEUED.`);
    }
  } catch (err) {
    console.error('[Scheduler] Delay Promoter Loop Error:', err);
  }
}

// Loop 3: Reaper
async function runReaper() {
  if (isShuttingDown || !isLeader) return;

  try {
    const now = new Date();
    const threshold = new Date(now.getTime() - HEARTBEAT_TIMEOUT_MS);

    // Identify dead workers that are active/draining but haven't reported in HEARTBEAT_TIMEOUT_MS
    const deadWorkers = await prisma.worker.findMany({
      where: {
        status: { in: ['ACTIVE', 'DRAINING'] },
        startedAt: { lt: threshold }, // Ensure it started before the heartbeat timeout threshold
        OR: [
          {
            heartbeats: {
              none: {
                lastSeen: { gte: threshold }
              }
            }
          }
        ]
      }
    });

    if (deadWorkers.length === 0) return;

    console.log(`[Scheduler] Reaper: Identified ${deadWorkers.length} dead workers.`);

    for (const worker of deadWorkers) {
      console.log(`[Scheduler] Reaper: Worker ${worker.id} has gone stale. Cleaning up...`);

      // 1. Mark worker status as DEAD
      await prisma.worker.update({
        where: { id: worker.id },
        data: {
          status: 'DEAD',
          stoppedAt: now
        }
      });

      // 2. Requeue all CLAIMED/RUNNING jobs assigned to this worker
      const jobsToRequeue = await prisma.job.findMany({
        where: {
          claimedBy: worker.id,
          status: { in: ['CLAIMED', 'RUNNING'] }
        },
        include: {
          queue: {
            include: { retryPolicy: true }
          }
        }
      });

      for (const job of jobsToRequeue) {
        try {
          const nextAttempts = job.attempts + 1;
          const policy = job.queue.retryPolicy;
          const maxAttempts = policy ? policy.maxAttempts : job.maxAttempts;
          if (nextAttempts >= maxAttempts) {
            let failureSummary = '';
            try {
              failureSummary = await summarizeFailure(job.id, prisma);
            } catch (sumErr) {
              console.error('[Scheduler] Failed to generate failure summary:', sumErr);
            }

            // DLQ transition
            await prisma.$transaction([
              prisma.job.update({
                where: { id: job.id },
                data: {
                  status: 'DEAD_LETTER',
                  attempts: nextAttempts,
                  completedAt: now
                }
              }),
              prisma.deadLetterEntry.create({
                data: {
                  jobId: job.id,
                  reason: `Reaped: Assigned worker ${worker.id} died, and job reached maximum retry attempts (${nextAttempts}).${failureSummary ? ` Summary: ${failureSummary}` : ''}`,
                  failedPayload: job.payload || {}
                }
              })
            ]);

            await prisma.jobLog.create({
              data: {
                jobId: job.id,
                level: 'ERROR',
                message: `Worker ${worker.id} crashed. Job reached max attempts (${maxAttempts}). Sent to Dead Letter Queue.`
              }
            });
            console.log(`[Scheduler] Reaper: Moved job ${job.id} to Dead Letter Queue.`);
          } else {
             // Compute backoff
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
                claimedAt: null
              }
            });

            await prisma.jobLog.create({
              data: {
                jobId: job.id,
                level: 'WARN',
                message: `Worker ${worker.id} crashed. Job re-queued to run at ${nextRunAt.toISOString()} (attempt ${nextAttempts}/${maxAttempts}).`
              }
            });
            console.log(`[Scheduler] Reaper: Requeued job ${job.id} for run at ${nextRunAt.toISOString()}`);
          }
        } catch (jobErr) {
          console.error(`[Scheduler] Reaper failed to requeue job ${job.id}:`, jobErr);
        }
      }
    }
  } catch (err) {
    console.error('[Scheduler] Reaper Loop Error:', err);
  }
}

// Graceful Shutdown
async function shutdown(signal: string) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`\n[Scheduler] Received ${signal}. Shutting down...`);

  // Stop loops
  stopSchedulerLoops();

  if (leaderCheckTimer) clearInterval(leaderCheckTimer);

  // Release PG advisory lock if we held it
  if (isLeader) {
    try {
      await prisma.$queryRaw`SELECT pg_advisory_unlock(${LOCK_ID});`;
      console.log('[Scheduler] Advisory lock released.');
    } catch (err) {
      console.error('[Scheduler] Error releasing advisory lock:', err);
    }
  }

  try {
    await prisma.$disconnect();
    console.log('[Scheduler] DB disconnected successfully.');
  } catch (err) {
    console.error('[Scheduler] Error disconnecting DB:', err);
  }

  console.log('[Scheduler] Graceful shutdown completed. Exiting.');
  process.exit(0);
}

// Start Daemon
async function main() {
  console.log('[Scheduler] Starting scheduler daemon...');

  // Connect to Redis (required if scheduler uses lock helpers)
  await connectRedis();

  // Try to acquire leadership immediately
  await tryAcquireLeadership();

  // If not leader, start polling to retry
  if (!isLeader) {
    leaderCheckTimer = setInterval(async () => {
      await tryAcquireLeadership();
      if (isLeader && leaderCheckTimer) {
        clearInterval(leaderCheckTimer);
        leaderCheckTimer = null;
      }
    }, 5000);
  }

  // Graceful shutdown listeners
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[Scheduler] Fatal startup error:', err);
  process.exit(1);
});
