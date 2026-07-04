import { Response, NextFunction } from 'express';
import { prisma } from '../services/db';
import { AuthenticatedRequest } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';

export async function createQueue(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const {
      projectId,
      name,
      priorityDefault,
      concurrencyLimit,
      shardKey,
      retryPolicy,
    } = req.body;

    if (!projectId || !name) {
      return next(new AppError('BAD_REQUEST', 400, 'projectId and name are required'));
    }

    // Verify user is member of project
    const member = await prisma.projectMember.findUnique({
      where: {
        projectId_userId: {
          projectId,
          userId: req.user!.id,
        },
      },
    });

    if (!member) {
      return next(new AppError('FORBIDDEN', 403, 'Access denied to this project'));
    }

    let retryPolicyId: string | undefined;

    if (retryPolicy) {
      const { strategy, baseDelayMs, maxAttempts, maxDelayMs } = retryPolicy;
      if (!strategy || !baseDelayMs || !maxAttempts || !maxDelayMs) {
        return next(new AppError('BAD_REQUEST', 400, 'Invalid retryPolicy configuration'));
      }
      const policy = await prisma.retryPolicy.create({
        data: {
          strategy: strategy as any,
          baseDelayMs,
          maxAttempts,
          maxDelayMs,
        },
      });
      retryPolicyId = policy.id;
    }

    const queue = await prisma.queue.create({
      data: {
        projectId,
        name,
        priorityDefault: priorityDefault ?? 0,
        concurrencyLimit: concurrencyLimit ?? 5,
        shardKey: shardKey ?? 0,
        retryPolicyId,
      },
      include: {
        retryPolicy: true,
      },
    });

    res.status(201).json(queue);
  } catch (error) {
    next(error);
  }
}

export async function listQueues(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const limit = parseInt(req.query.limit as string, 10) || 10;
    const cursor = req.query.cursor as string | undefined;
    const projectId = req.query.projectId as string | undefined;

    const userId = req.user!.id;

    const queues = await prisma.queue.findMany({
      where: {
        projectId: projectId || undefined,
        project: {
          members: {
            some: { userId },
          },
        },
      },
      take: limit + 1,
      cursor: cursor ? { id: cursor } : undefined,
      orderBy: { createdAt: 'desc' },
      include: {
        retryPolicy: true,
      },
    });

    let nextCursor: string | null = null;
    if (queues.length > limit) {
      const nextItem = queues.pop();
      nextCursor = nextItem!.id;
    }

    res.json({
      data: queues,
      nextCursor,
    });
  } catch (error) {
    next(error);
  }
}

export async function getQueue(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const queue = await prisma.queue.findUnique({
      where: { id: req.params.id },
      include: {
        retryPolicy: true,
      },
    });

    if (!queue) {
      return next(new AppError('NOT_FOUND', 404, 'Queue not found'));
    }

    // Verify user is member of project
    const member = await prisma.projectMember.findUnique({
      where: {
        projectId_userId: {
          projectId: queue.projectId,
          userId: req.user!.id,
        },
      },
    });

    if (!member) {
      return next(new AppError('FORBIDDEN', 403, 'Access denied'));
    }

    res.json(queue);
  } catch (error) {
    next(error);
  }
}

export async function patchQueue(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const { isPaused, concurrencyLimit, retryPolicy } = req.body;
    const queueId = req.params.id;

    const existingQueue = await prisma.queue.findUnique({
      where: { id: queueId },
    });

    if (!existingQueue) {
      return next(new AppError('NOT_FOUND', 404, 'Queue not found'));
    }

    // Verify user is ADMIN of project to configure queue
    const member = await prisma.projectMember.findUnique({
      where: {
        projectId_userId: {
          projectId: existingQueue.projectId,
          userId: req.user!.id,
        },
      },
    });

    if (!member || member.role !== 'ADMIN') {
      return next(new AppError('FORBIDDEN', 403, 'Admin privileges required to modify queue configuration'));
    }

    let retryPolicyId = existingQueue.retryPolicyId;

    if (retryPolicy) {
      const { strategy, baseDelayMs, maxAttempts, maxDelayMs } = retryPolicy;
      if (!strategy || !baseDelayMs || !maxAttempts || !maxDelayMs) {
        return next(new AppError('BAD_REQUEST', 400, 'Invalid retryPolicy configuration'));
      }

      if (retryPolicyId) {
        // Update existing policy
        await prisma.retryPolicy.update({
          where: { id: retryPolicyId },
          data: {
            strategy: strategy as any,
            baseDelayMs,
            maxAttempts,
            maxDelayMs,
          },
        });
      } else {
        // Create new policy
        const policy = await prisma.retryPolicy.create({
          data: {
            strategy: strategy as any,
            baseDelayMs,
            maxAttempts,
            maxDelayMs,
          },
        });
        retryPolicyId = policy.id;
      }
    }

    const updatedQueue = await prisma.queue.update({
      where: { id: queueId },
      data: {
        isPaused: isPaused !== undefined ? !!isPaused : undefined,
        concurrencyLimit: concurrencyLimit !== undefined ? parseInt(concurrencyLimit, 10) : undefined,
        retryPolicyId,
      },
      include: {
        retryPolicy: true,
      },
    });

    res.json(updatedQueue);
  } catch (error) {
    next(error);
  }
}
