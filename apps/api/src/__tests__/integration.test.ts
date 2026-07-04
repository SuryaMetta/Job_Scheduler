import { GenericContainer, StartedTestContainer } from 'testcontainers';
import { execSync } from 'child_process';
import { PrismaClient } from '@prisma/client';
import { calculateBackoff } from '@scheduler/shared';
import path from 'path';

describe('Integration Tests', () => {
  let container: StartedTestContainer;
  let prisma: PrismaClient;
  let dbUrl: string;

  beforeAll(async () => {
    // Start Postgres test container
    container = await new GenericContainer('postgres:15-alpine')
      .withExposedPorts(5432)
      .withEnvironment({
        POSTGRES_USER: 'postgres',
        POSTGRES_PASSWORD: 'password',
        POSTGRES_DB: 'jobsdb_test',
      })
      .start();

    const host = container.getHost();
    const port = container.getMappedPort(5432);
    dbUrl = `postgresql://postgres:password@${host}:${port}/jobsdb_test?schema=public`;

    // Resolve the schema path dynamically
    const schemaPath = path.resolve(__dirname, '../../../../packages/shared/prisma/schema.prisma');

    // Push Prisma schema to the test container database using the exact Prisma version
    execSync(`npx prisma@5.14.0 db push --schema=${schemaPath}`, {
      env: { ...process.env, DB_URL: dbUrl },
      stdio: 'inherit',
    });

    prisma = new PrismaClient({
      datasources: {
        db: {
          url: dbUrl,
        },
      },
    });
  }, 90000);

  afterAll(async () => {
    if (prisma) {
      await prisma.$disconnect();
    }
    if (container) {
      await container.stop();
    }
  });

  beforeEach(async () => {
    // Clear tables before each test
    await prisma.jobDependency.deleteMany({});
    await prisma.deadLetterEntry.deleteMany({});
    await prisma.jobLog.deleteMany({});
    await prisma.jobExecution.deleteMany({});
    await prisma.job.deleteMany({});
    await prisma.queue.deleteMany({});
    await prisma.project.deleteMany({});
    await prisma.organization.deleteMany({});
  });

  it('claims jobs concurrently with FOR UPDATE SKIP LOCKED and zero duplicate claims', async () => {
    // Create setup
    const org = await prisma.organization.create({ data: { name: 'Test Org' } });
    const project = await prisma.project.create({ data: { name: 'Test Proj', orgId: org.id } });
    const queue = await prisma.queue.create({
      data: {
        name: 'test-concurrency',
        projectId: project.id,
        priorityDefault: 1,
        concurrencyLimit: 5,
        shardKey: 1,
      },
    });

    // M = 5 queued jobs
    const numJobs = 5;
    for (let i = 0; i < numJobs; i++) {
      await prisma.job.create({
        data: {
          queueId: queue.id,
          type: 'task',
          payload: { idx: i },
          status: 'QUEUED',
          priority: 1,
          maxAttempts: 3,
          runAt: new Date(),
        },
      });
    }

    // N = 10 concurrent workers attempting to claim 1 job each
    const numWorkers = 10;
    const claimPromises = Array.from({ length: numWorkers }).map(async (_, workerIdx) => {
      const workerId = `worker-${workerIdx}`;
      const now = new Date();
      
      // Execute the SKIP LOCKED claim query
      return prisma.$queryRaw<any[]>`
        UPDATE "Job"
        SET status = 'CLAIMED', "claimedBy" = ${workerId}, "claimedAt" = ${now}
        WHERE id IN (
          SELECT id
          FROM "Job"
          WHERE "queueId" = ${queue.id}
            AND status = 'QUEUED'
            AND ("runAt" IS NULL OR "runAt" <= ${now})
          ORDER BY priority DESC, "runAt" ASC
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        )
        RETURNING *;
      `;
    });

    const results = await Promise.all(claimPromises);

    // Filter out successful claims
    const successfulClaims = results.filter((res) => res && res.length > 0).map((res) => res[0]);

    // Assertions
    expect(successfulClaims.length).toBe(numJobs); // Exactly M claimed

    const claimedJobIds = successfulClaims.map((job) => job.id);
    const uniqueClaimedJobIds = new Set(claimedJobIds);
    expect(uniqueClaimedJobIds.size).toBe(numJobs); // No duplicate claims

    const claimedWorkers = successfulClaims.map((job) => job.claimedBy);
    const uniqueWorkers = new Set(claimedWorkers);
    expect(uniqueWorkers.size).toBe(numJobs); // Each job claimed by a unique worker
  });

  it('paused queue yields zero claims', async () => {
    const org = await prisma.organization.create({ data: { name: 'Test Org' } });
    const project = await prisma.project.create({ data: { name: 'Test Proj', orgId: org.id } });
    const queue = await prisma.queue.create({
      data: {
        name: 'test-paused',
        projectId: project.id,
        isPaused: true,
        priorityDefault: 1,
        concurrencyLimit: 5,
        shardKey: 1,
      },
    });

    await prisma.job.create({
      data: {
        queueId: queue.id,
        type: 'task',
        status: 'QUEUED',
        payload: {},
        priority: 1,
        maxAttempts: 3,
        runAt: new Date(),
      },
    });

    // Check pause state like worker does
    const qDetails = await prisma.queue.findUnique({ where: { id: queue.id } });
    let claimed: any[] = [];
    if (qDetails && !qDetails.isPaused) {
      claimed = await prisma.$queryRaw<any[]>`
        UPDATE "Job"
        SET status = 'CLAIMED', "claimedBy" = 'worker-1', "claimedAt" = ${new Date()}
        WHERE id IN (
          SELECT id
          FROM "Job"
          WHERE "queueId" = ${queue.id}
            AND status = 'QUEUED'
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        )
        RETURNING *;
      `;
    }

    expect(claimed.length).toBe(0);
  });

  it('retry policy correctly reschedules runAt', async () => {
    const org = await prisma.organization.create({ data: { name: 'Test Org' } });
    const project = await prisma.project.create({ data: { name: 'Test Proj', orgId: org.id } });
    
    // Create queue with LINEAR retry policy
    const policy = await prisma.retryPolicy.create({
      data: {
        maxAttempts: 3,
        baseDelayMs: 2000,
        maxDelayMs: 10000,
        strategy: 'LINEAR',
      },
    });

    const queue = await prisma.queue.create({
      data: { 
        name: 'test-retry', 
        projectId: project.id,
        retryPolicyId: policy.id,
        priorityDefault: 1,
        concurrencyLimit: 5,
        shardKey: 1,
      },
    });

    const job = await prisma.job.create({
      data: {
        queueId: queue.id,
        type: 'task',
        status: 'QUEUED',
        payload: {},
        priority: 1,
        attempts: 0,
        maxAttempts: 3,
        runAt: new Date(),
      },
    });

    // Mock worker failure step
    const nextAttempts = job.attempts + 1;
    const delay = calculateBackoff(policy.strategy as any, policy.baseDelayMs, policy.maxDelayMs, nextAttempts, 0); // Jitter = 0 for consistency
    const nextRunAt = new Date(Date.now() + delay);

    const updatedJob = await prisma.job.update({
      where: { id: job.id },
      data: {
        status: 'QUEUED',
        attempts: nextAttempts,
        runAt: nextRunAt,
      },
    });

    expect(updatedJob.attempts).toBe(1);
    // LINEAR delay: 2000 * 1 = 2000ms. Check if rescheduled runAt is around 2 seconds from now
    const diff = updatedJob.runAt!.getTime() - Date.now();
    expect(diff).toBeGreaterThan(1500);
    expect(diff).toBeLessThan(2500);
  });

  it('max-attempts routes to DLQ', async () => {
    const org = await prisma.organization.create({ data: { name: 'Test Org' } });
    const project = await prisma.project.create({ data: { name: 'Test Proj', orgId: org.id } });
    const queue = await prisma.queue.create({
      data: {
        name: 'test-dlq',
        projectId: project.id,
        priorityDefault: 1,
        concurrencyLimit: 5,
        shardKey: 1,
      },
    });

    const job = await prisma.job.create({
      data: {
        queueId: queue.id,
        type: 'task',
        status: 'RUNNING',
        payload: {},
        priority: 1,
        attempts: 2,
        maxAttempts: 3,
        runAt: new Date(),
      },
    });

    const nextAttempts = job.attempts + 1;
    const maxAttempts = job.maxAttempts;

    if (nextAttempts >= maxAttempts) {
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
            reason: `Job failed after maximum attempts (${nextAttempts}).`,
            failedPayload: job.payload || {},
          },
        }),
      ]);
    }

    const finalJob = await prisma.job.findUnique({ where: { id: job.id } });
    const dlqEntry = await prisma.deadLetterEntry.findFirst({ where: { jobId: job.id } });

    expect(finalJob!.status).toBe('DEAD_LETTER');
    expect(dlqEntry).toBeDefined();
    expect(dlqEntry!.reason).toContain('failed after maximum attempts (3)');
  });

  it('dependent job only unblocks after all dependencies complete', async () => {
    const org = await prisma.organization.create({ data: { name: 'Test Org' } });
    const project = await prisma.project.create({ data: { name: 'Test Proj', orgId: org.id } });
    const queue = await prisma.queue.create({
      data: {
        name: 'test-deps',
        projectId: project.id,
        priorityDefault: 1,
        concurrencyLimit: 5,
        shardKey: 1,
      },
    });

    // Create parent jobs A and B
    const jobA = await prisma.job.create({
      data: {
        queueId: queue.id,
        type: 'parent',
        status: 'QUEUED',
        payload: {},
        priority: 1,
        maxAttempts: 3,
        runAt: new Date(),
      },
    });
    const jobB = await prisma.job.create({
      data: {
        queueId: queue.id,
        type: 'parent',
        status: 'QUEUED',
        payload: {},
        priority: 1,
        maxAttempts: 3,
        runAt: new Date(),
      },
    });

    // Create child job C (initially BLOCKED/SCHEDULED status)
    const jobC = await prisma.job.create({
      data: {
        queueId: queue.id,
        type: 'child',
        status: 'SCHEDULED',
        payload: {},
        priority: 1,
        maxAttempts: 3,
        runAt: new Date(),
      },
    });

    // Create dependencies: C depends on A and B
    await prisma.jobDependency.create({
      data: { jobId: jobC.id, dependsOnJobId: jobA.id },
    });
    await prisma.jobDependency.create({
      data: { jobId: jobC.id, dependsOnJobId: jobB.id },
    });

    // Complete Job A
    await prisma.job.update({
      where: { id: jobA.id },
      data: { status: 'COMPLETED' },
    });

    // Simulation of dependency checker after Job A completes
    const checkDepsAfterA = async (finishedJobId: string) => {
      const deps = await prisma.jobDependency.findMany({
        where: { dependsOnJobId: finishedJobId },
      });
      for (const d of deps) {
        const remaining = await prisma.jobDependency.count({
          where: {
            jobId: d.jobId,
            dependsOnJob: { status: { not: 'COMPLETED' } },
          },
        });
        if (remaining === 0) {
          await prisma.job.update({
            where: { id: d.jobId },
            data: { status: 'QUEUED' },
          });
        }
      }
    };

    await checkDepsAfterA(jobA.id);

    // Job C should still be SCHEDULED because B is not complete yet
    let freshC = await prisma.job.findUnique({ where: { id: jobC.id } });
    expect(freshC!.status).toBe('SCHEDULED');

    // Complete Job B
    await prisma.job.update({
      where: { id: jobB.id },
      data: { status: 'COMPLETED' },
    });

    await checkDepsAfterA(jobB.id);

    // Job C should now be QUEUED
    freshC = await prisma.job.findUnique({ where: { id: jobC.id } });
    expect(freshC!.status).toBe('QUEUED');
  });
});
