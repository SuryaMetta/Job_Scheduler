const { PrismaClient } = require('@prisma/client');
const { spawn } = require('child_process');
const path = require('path');

const prisma = new PrismaClient();

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runTest() {
  console.log('=== STARTING JOB SCHEDULER INTEGRATION TEST ===');

  // 1. Clear database tables
  console.log('Cleaning up database...');
  await prisma.deadLetterEntry.deleteMany({});
  await prisma.jobDependency.deleteMany({});
  await prisma.jobExecution.deleteMany({});
  await prisma.jobLog.deleteMany({});
  await prisma.job.deleteMany({});
  await prisma.scheduledJob.deleteMany({});
  await prisma.workerHeartbeat.deleteMany({});
  await prisma.worker.deleteMany({});
  await prisma.queue.deleteMany({});
  await prisma.projectMember.deleteMany({});
  await prisma.project.deleteMany({});
  await prisma.organization.deleteMany({});
  await prisma.user.deleteMany({});

  // 2. Seed data
  console.log('Seeding initial records...');
  const user = await prisma.user.create({
    data: {
      email: 'test@example.com',
      passwordHash: 'dummyhash',
      name: 'Test User',
    },
  });

  const org = await prisma.organization.create({
    data: {
      name: 'Test Org',
    },
  });

  const project = await prisma.project.create({
    data: {
      name: 'Test Project',
      orgId: org.id,
    },
  });

  // Create a RetryPolicy
  const retryPolicy = await prisma.retryPolicy.create({
    data: {
      strategy: 'FIXED',
      baseDelayMs: 2000,
      maxAttempts: 3,
      maxDelayMs: 10000,
    },
  });

  // Create a Queue
  const queue = await prisma.queue.create({
    data: {
      projectId: project.id,
      name: 'main-queue',
      priorityDefault: 1,
      concurrencyLimit: 2,
      shardKey: 1,
      retryPolicyId: retryPolicy.id,
    },
  });

  // 3. Create test jobs
  console.log('Creating test jobs...');

  // Job A: Standard echo job
  const jobEcho = await prisma.job.create({
    data: {
      queueId: queue.id,
      type: 'echo',
      payload: { text: 'Hello, Antigravity!' },
      status: 'QUEUED',
      priority: 10,
      maxAttempts: 3,
      runAt: new Date(),
    },
  });

  // Job B: Dependent job (depends on Job A)
  const jobDependent = await prisma.job.create({
    data: {
      queueId: queue.id,
      type: 'echo',
      payload: { text: 'I ran after Job A succeeded!' },
      status: 'SCHEDULED',
      priority: 5,
      maxAttempts: 3,
      runAt: new Date(Date.now() + 10000), // Only runs if dependencies complete
    },
  });

  // Create Dependency relation
  await prisma.jobDependency.create({
    data: {
      jobId: jobDependent.id,
      dependsOnJobId: jobEcho.id,
    },
  });

  // Job C: Flaky job
  const jobFlaky = await prisma.job.create({
    data: {
      queueId: queue.id,
      type: 'flaky',
      payload: {},
      status: 'QUEUED',
      priority: 5,
      maxAttempts: 3,
      runAt: new Date(),
    },
  });

  // Job D: Failing job
  const jobFail = await prisma.job.create({
    data: {
      queueId: queue.id,
      type: 'fail',
      payload: {},
      status: 'QUEUED',
      priority: 2,
      maxAttempts: 2,
      runAt: new Date(),
    },
  });

  // Job E: Sleep job
  const jobSleep = await prisma.job.create({
    data: {
      queueId: queue.id,
      type: 'sleep',
      payload: { durationMs: 1500 },
      status: 'QUEUED',
      priority: 8,
      maxAttempts: 3,
      runAt: new Date(),
    },
  });

  console.log('Seed completed successfully.');

  // 4. Start Worker and Scheduler processes
  console.log('Spawning Worker and Scheduler processes...');
  const rootDir = '/Users/suryatejametta/Desktop/job_scheduler';

  // Spawn Worker
  const workerProc = spawn('npx', ['ts-node', 'src/index.ts'], {
    cwd: path.join(rootDir, 'apps/worker'),
    env: {
      ...process.env,
      WORKER_CONCURRENCY: '3',
      WORKER_SHARDS: '0',
      TOTAL_SHARDS: '1',
      HEARTBEAT_INTERVAL_MS: '2000',
    },
  });

  workerProc.stdout.on('data', (data) => {
    console.log(`[WORKER OUT] ${data.toString().trim()}`);
  });
  workerProc.stderr.on('data', (data) => {
    console.error(`[WORKER ERR] ${data.toString().trim()}`);
  });

  // Spawn Scheduler
  const schedulerProc = spawn('npx', ['ts-node', 'src/index.ts'], {
    cwd: path.join(rootDir, 'apps/scheduler'),
    env: {
      ...process.env,
      HEARTBEAT_TIMEOUT_MS: '6000',
      CRON_TICK_MS: '2000',
      PROMOTER_TICK_MS: '2000',
      REAPER_TICK_MS: '3000',
    },
  });

  schedulerProc.stdout.on('data', (data) => {
    console.log(`[SCHEDULER OUT] ${data.toString().trim()}`);
  });
  schedulerProc.stderr.on('data', (data) => {
    console.error(`[SCHEDULER ERR] ${data.toString().trim()}`);
  });

  // 5. Monitor statuses in database
  console.log('Monitoring job states in database...');
  const startTime = Date.now();
  const timeoutLimit = 40000;
  let allResolved = false;

  while (Date.now() - startTime < timeoutLimit) {
    await sleep(2000);

    const jobs = await prisma.job.findMany({
      orderBy: { type: 'asc' },
    });

    console.log('\n--- Job Status Check ---');
    for (const job of jobs) {
      console.log(`Job ID: ${job.id.substring(0, 8)} | Type: ${job.type.padEnd(10)} | Status: ${job.status.padEnd(12)} | Attempts: ${job.attempts}/${job.maxAttempts}`);
    }

    const completed = jobs.filter((j) => j.status === 'COMPLETED');
    const dlq = jobs.filter((j) => j.status === 'DEAD_LETTER');

    if (completed.length === 4 && dlq.length === 1) {
      console.log('\nAll jobs have reached their expected terminal states successfully!');
      allResolved = true;
      break;
    }
  }

  // 6. Test Worker Graceful Shutdown
  console.log('\nTesting Graceful Shutdown...');
  console.log('Sending SIGTERM to Worker and Scheduler...');

  workerProc.kill('SIGTERM');
  schedulerProc.kill('SIGTERM');

  await sleep(4000);

  // Check worker status in DB
  const workers = await prisma.worker.findMany();
  console.log('\nWorker status in DB after shutdown:');
  for (const w of workers) {
    console.log(`Worker: ${w.id.substring(0, 8)} | Status: ${w.status} | StoppedAt: ${w.stoppedAt}`);
  }

  const allDead = workers.every((w) => w.status === 'DEAD');
  if (allDead && allResolved) {
    console.log('\n=== INTEGRATION TEST PASSED SUCCESSFULLY! ===');
  } else {
    console.error('\n=== INTEGRATION TEST FAILED! ===');
  }

  await prisma.$disconnect();
}

runTest().catch((err) => {
  console.error('Fatal test execution error:', err);
  process.exit(1);
});
