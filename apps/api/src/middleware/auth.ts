import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { prisma } from '../services/db';
import { AppError } from './errorHandler';

const JWT_SECRET = process.env.JWT_SECRET || 'super-secret-access-token-key-change-in-production';

export interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    email: string;
    role?: string;
  };
}

export function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return next(new AppError('UNAUTHORIZED', 401, 'Authentication token required'));
  }

  const token = authHeader.split(' ')[1];

  try {
    const decoded = jwt.verify(token, JWT_SECRET) as {
      id: string;
      email: string;
    };
    req.user = decoded;
    next();
  } catch (error) {
    next(new AppError('INVALID_TOKEN', 401, 'Invalid or expired access token'));
  }
}

export function requireRole(
  projectIdKey: string,
  allowedRoles: ('ADMIN' | 'MEMBER')[]
) {
  return async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ) => {
    if (!req.user) {
      return next(new AppError('UNAUTHORIZED', 401, 'User not authenticated'));
    }

    // Retrieve projectId from body, params, or query
    const projectId = req.params[projectIdKey] || req.query[projectIdKey] || req.body[projectIdKey];

    if (!projectId || typeof projectId !== 'string') {
      return next(
        new AppError('BAD_REQUEST', 400, `Required parameter projectId (${projectIdKey}) not found`)
      );
    }

    try {
      const membership = await prisma.projectMember.findUnique({
        where: {
          projectId_userId: {
            projectId,
            userId: req.user.id,
          },
        },
      });

      if (!membership || !allowedRoles.includes(membership.role as any)) {
        return next(
          new AppError(
            'FORBIDDEN',
            403,
            'You do not have the required role to access this project resource'
          )
        );
      }

      next();
    } catch (error) {
      next(error);
    }
  };
}
