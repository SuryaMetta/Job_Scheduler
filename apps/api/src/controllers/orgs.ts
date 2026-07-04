import { Response, NextFunction } from 'express';
import { prisma } from '../services/db';
import { AuthenticatedRequest } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';

export async function createOrganization(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const { name } = req.body;
    if (!name || typeof name !== 'string') {
      return next(new AppError('BAD_REQUEST', 400, 'Organization name is required'));
    }

    const org = await prisma.organization.create({
      data: { name },
    });

    res.status(201).json(org);
  } catch (error) {
    next(error);
  }
}

export async function listOrganizations(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const limit = parseInt(req.query.limit as string, 10) || 10;
    const cursor = req.query.cursor as string | undefined;

    const orgs = await prisma.organization.findMany({
      take: limit + 1,
      cursor: cursor ? { id: cursor } : undefined,
      orderBy: { createdAt: 'desc' },
    });

    let nextCursor: string | null = null;
    if (orgs.length > limit) {
      const nextItem = orgs.pop();
      nextCursor = nextItem!.id;
    }

    res.json({
      data: orgs,
      nextCursor,
    });
  } catch (error) {
    next(error);
  }
}
