import { Response, NextFunction } from 'express';
import { prisma } from '../services/db';
import { AuthenticatedRequest } from '../middleware/auth';

export async function listWorkers(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const limit = parseInt(req.query.limit as string, 10) || 10;
    const cursor = req.query.cursor as string | undefined;

    const workers = await prisma.worker.findMany({
      take: limit + 1,
      cursor: cursor ? { id: cursor } : undefined,
      orderBy: { startedAt: 'desc' },
      include: {
        heartbeats: {
          orderBy: { lastSeen: 'desc' },
          take: 1,
        },
      },
    });

    let nextCursor: string | null = null;
    if (workers.length > limit) {
      const nextItem = workers.pop();
      nextCursor = nextItem!.id;
    }

    res.json({
      data: workers,
      nextCursor,
    });
  } catch (error) {
    next(error);
  }
}
