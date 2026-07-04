import { Response, NextFunction } from 'express';
import { prisma } from '../services/db';
import { AuthenticatedRequest } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';
import { notifyJobEvent } from '../services/realtime';

export async function createJob(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const queueId = req.params.id;
    const body = req.body;

    const queue = await prisma.queue.findUnique({
      where: { id: queueId },
      include: { project: true, retryPolicy: true },
    });

    if (!queue) {
      return next(new AppError('NOT_FOUND', 404, 'Queue not found'));
    }

    // Check if it's a batch request (array)
    if (Array.isArray(body)) {
      const createdJobs = await prisma.$transaction(async (tx) => {
        const jobsToCreate = [];
        
        for (const jobInput of body) {
          const { type, payload, priority, delayMs, runAt, idempotencyKey, parentJobId } = jobInput;
          if (!type) {
            throw new AppError('BAD_REQUEST', 400, 'Job type is required for all jobs in batch');
          }

          let calculatedRunAt = new Date();
          if (runAt) {
            calculatedRunAt = new Date(runAt);
          } else if (delayMs) {
            calculatedRunAt = new Date(Date.now() + parseInt(delayMs, 10));
          }

          const created = await tx.job.create({
            data: {
              queueId,
              type,
              payload: payload || {},
              status: 'QUEUED',
              priority: priority ?? queue.priorityDefault,
              maxAttempts: queue.retryPolicy ? 3 : 5, // Default max attempts
              runAt: calculatedRunAt,
              idempotencyKey,
              parentJobId,
            },
          });
          jobsToCreate.push(created);
        }
        return jobsToCreate;
      });

      // Notify and return
      for (const job of createdJobs) {
        await notifyJobEvent(job.id, queueId, 'QUEUED', queue.projectId);
      }

      return res.status(201).json(createdJobs);
    }

    // Single job creation
    const {
      type,
      payload,
      priority,
      delayMs,
      runAt,
      idempotencyKey,
      cronExpr,
      name,
      parentJobId,
      dependencies, // Array of job IDs that this job depends on
    } = body;

    // 1. Scheduled Job (Cron definition)
    if (cronExpr) {
      if (!name) {
        return next(new AppError('BAD_REQUEST', 400, 'Scheduled job name is required when using cronExpr'));
      }
      const scheduledJob = await prisma.scheduledJob.create({
        data: {
          queueId,
          name,
          cronExpr,
          jobTemplate: {
            type: type || 'default',
            payload: payload || {},
            priority: priority ?? queue.priorityDefault,
          },
          isActive: true,
        },
      });
      return res.status(201).json(scheduledJob);
    }

    // 2. Normal Job (Immediate or Delayed)
    if (!type) {
      return next(new AppError('BAD_REQUEST', 400, 'Job type is required'));
    }

    let calculatedRunAt = new Date();
    if (runAt) {
      calculatedRunAt = new Date(runAt);
    } else if (delayMs) {
      calculatedRunAt = new Date(Date.now() + parseInt(delayMs, 10));
    }

    const job = await prisma.$transaction(async (tx) => {
      // Create the main job
      const j = await tx.job.create({
        data: {
          queueId,
          type,
          payload: payload || {},
          status: 'QUEUED',
          priority: priority ?? queue.priorityDefault,
          maxAttempts: 5,
          runAt: calculatedRunAt,
          idempotencyKey,
          parentJobId,
        },
      });

      // Add workflow dependencies if present
      if (dependencies && Array.isArray(dependencies)) {
        for (const depId of dependencies) {
          await tx.jobDependency.create({
            data: {
              jobId: j.id,
              dependsOnJobId: depId,
            },
          });
        }
      }

      return j;
    });

    await notifyJobEvent(job.id, queueId, 'QUEUED', queue.projectId);
    res.status(201).json(job);
  } catch (error: any) {
    // Handle uniqueness error for (queueId, idempotencyKey)
    if (error.code === 'P2002') {
      return next(new AppError('CONFLICT', 409, 'Job with this idempotency key already exists in the queue'));
    }
    next(error);
  }
}

export async function getJob(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const job = await prisma.job.findUnique({
      where: { id: req.params.id },
      include: {
        queue: true,
        dependencies: {
          include: {
            dependsOnJob: true,
          },
        },
      },
    });

    if (!job) {
      return next(new AppError('NOT_FOUND', 404, 'Job not found'));
    }

    res.json(job);
  } catch (error) {
    next(error);
  }
}

export async function listJobs(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const limit = parseInt(req.query.limit as string, 10) || 20;
    const cursor = req.query.cursor as string | undefined;
    const status = req.query.status as string | undefined;
    const queueId = req.query.queueId as string | undefined;
    const type = req.query.type as string | undefined;
    const dateFrom = req.query.dateFrom as string | undefined;
    const dateTo = req.query.dateTo as string | undefined;

    const where: any = {};
    if (status) where.status = status;
    if (queueId) where.queueId = queueId;
    if (type) where.type = type;
    if (dateFrom || dateTo) {
      where.createdAt = {};
      if (dateFrom) where.createdAt.gte = new Date(dateFrom);
      if (dateTo) where.createdAt.lte = new Date(dateTo);
    }

    const jobs = await prisma.job.findMany({
      where,
      take: limit + 1,
      cursor: cursor ? { id: cursor } : undefined,
      orderBy: { createdAt: 'desc' },
      include: {
        queue: { select: { id: true, name: true } },
        executions: {
          orderBy: { startedAt: 'desc' },
          take: 1,
        },
      },
    });

    let nextCursor: string | null = null;
    if (jobs.length > limit) {
      const nextItem = jobs.pop();
      nextCursor = nextItem!.id;
    }

    res.json({ data: jobs, nextCursor });
  } catch (error) {
    next(error);
  }
}

export async function getJobLogs(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const logs = await prisma.jobLog.findMany({
      where: { jobId: req.params.id },
      orderBy: { createdAt: 'asc' },
    });

    res.json(logs);
  } catch (error) {
    next(error);
  }
}

export async function retryJob(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const jobId = req.params.id;

    const job = await prisma.job.findUnique({
      where: { id: jobId },
      include: { queue: true },
    });

    if (!job) {
      return next(new AppError('NOT_FOUND', 404, 'Job not found'));
    }

    // Reset status to QUEUED, attempts to 0, and clear dead letter if present
    const updatedJob = await prisma.$transaction(async (tx) => {
      // Delete from DeadLetterEntry if it exists
      await tx.deadLetterEntry.deleteMany({
        where: { jobId },
      });

      return await tx.job.update({
        where: { id: jobId },
        data: {
          status: 'QUEUED',
          attempts: 0,
          runAt: new Date(),
          claimedBy: null,
          claimedAt: null,
        },
      });
    });

    await notifyJobEvent(jobId, job.queueId, 'QUEUED', job.queue.projectId);

    res.json({ message: 'Job successfully requeued', job: updatedJob });
  } catch (error) {
    next(error);
  }
}

export async function cancelJob(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const jobId = req.params.id;

    const job = await prisma.job.findUnique({
      where: { id: jobId },
      include: { queue: true },
    });

    if (!job) {
      return next(new AppError('NOT_FOUND', 404, 'Job not found'));
    }

    if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(job.status)) {
      return next(new AppError('BAD_REQUEST', 400, `Cannot cancel job in terminal status: ${job.status}`));
    }

    const updatedJob = await prisma.job.update({
      where: { id: jobId },
      data: {
        status: 'CANCELLED',
        completedAt: new Date(),
      },
    });

    await notifyJobEvent(jobId, job.queueId, 'CANCELLED', job.queue.projectId);

    res.json({ message: 'Job successfully cancelled', job: updatedJob });
  } catch (error) {
    next(error);
  }
}

export async function listDLQ(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const limit = parseInt(req.query.limit as string, 10) || 10;
    const cursor = req.query.cursor as string | undefined;

    const dlqEntries = await prisma.deadLetterEntry.findMany({
      take: limit + 1,
      cursor: cursor ? { id: cursor } : undefined,
      orderBy: { movedAt: 'desc' },
      include: {
        job: {
          include: {
            queue: true,
          },
        },
      },
    });

    let nextCursor: string | null = null;
    if (dlqEntries.length > limit) {
      const nextItem = dlqEntries.pop();
      nextCursor = nextItem!.id;
    }

    res.json({
      data: dlqEntries,
      nextCursor,
    });
  } catch (error) {
    next(error);
  }
}

export async function requeueDLQEntry(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const dlqEntryId = req.params.id;

    const entry = await prisma.deadLetterEntry.findUnique({
      where: { id: dlqEntryId },
      include: {
        job: {
          include: { queue: true },
        },
      },
    });

    if (!entry) {
      return next(new AppError('NOT_FOUND', 404, 'DLQ entry not found'));
    }

    const updatedJob = await prisma.$transaction(async (tx) => {
      await tx.deadLetterEntry.delete({
        where: { id: dlqEntryId },
      });

      return await tx.job.update({
        where: { id: entry.jobId },
        data: {
          status: 'QUEUED',
          attempts: 0,
          runAt: new Date(),
          claimedBy: null,
          claimedAt: null,
        },
      });
    });

    await notifyJobEvent(entry.jobId, entry.job.queueId, 'QUEUED', entry.job.queue.projectId);

    res.json({ message: 'DLQ entry successfully requeued', job: updatedJob });
  } catch (error) {
    next(error);
  }
}
