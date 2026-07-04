import { Response, NextFunction } from 'express';
import { prisma } from '../services/db';
import { AuthenticatedRequest } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';

export async function createProject(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const { name, orgId } = req.body;
    if (!name || typeof name !== 'string') {
      return next(new AppError('BAD_REQUEST', 400, 'Project name is required'));
    }
    if (!orgId || typeof orgId !== 'string') {
      return next(new AppError('BAD_REQUEST', 400, 'Organization ID (orgId) is required'));
    }

    const userId = req.user?.id;
    if (!userId) {
      return next(new AppError('UNAUTHORIZED', 401, 'Unauthorized'));
    }

    // Create project and assign the creator as ADMIN in a transaction
    const project = await prisma.$transaction(async (tx) => {
      const proj = await tx.project.create({
        data: {
          name,
          orgId,
        },
      });

      await tx.projectMember.create({
        data: {
          projectId: proj.id,
          userId,
          role: 'ADMIN',
        },
      });

      return proj;
    });

    res.status(201).json(project);
  } catch (error) {
    next(error);
  }
}

export async function listProjects(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const limit = parseInt(req.query.limit as string, 10) || 10;
    const cursor = req.query.cursor as string | undefined;

    // Filter projects where current user is a member
    const userId = req.user?.id;

    const projects = await prisma.project.findMany({
      where: {
        members: {
          some: { userId },
        },
      },
      take: limit + 1,
      cursor: cursor ? { id: cursor } : undefined,
      orderBy: { createdAt: 'desc' },
    });

    let nextCursor: string | null = null;
    if (projects.length > limit) {
      const nextItem = projects.pop();
      nextCursor = nextItem!.id;
    }

    res.json({
      data: projects,
      nextCursor,
    });
  } catch (error) {
    next(error);
  }
}

export async function listProjectMembers(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const projectId = req.params.id;
    const limit = parseInt(req.query.limit as string, 10) || 10;
    const cursor = req.query.cursor as string | undefined;

    const members = await prisma.projectMember.findMany({
      where: { projectId },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            name: true,
          },
        },
      },
      take: limit + 1,
      cursor: cursor ? { id: cursor } : undefined,
      orderBy: { id: 'asc' },
    });

    let nextCursor: string | null = null;
    if (members.length > limit) {
      const nextItem = members.pop();
      nextCursor = nextItem!.id;
    }

    res.json({
      data: members,
      nextCursor,
    });
  } catch (error) {
    next(error);
  }
}

export async function addProjectMember(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const projectId = req.params.id;
    const { email, role } = req.body;

    if (!email || typeof email !== 'string') {
      return next(new AppError('BAD_REQUEST', 400, 'Member email is required'));
    }

    if (!role || !['ADMIN', 'MEMBER'].includes(role)) {
      return next(new AppError('BAD_REQUEST', 400, 'Valid role (ADMIN/MEMBER) is required'));
    }

    const user = await prisma.user.findUnique({
      where: { email },
    });

    if (!user) {
      return next(new AppError('NOT_FOUND', 404, 'User with this email not found'));
    }

    const existingMember = await prisma.projectMember.findUnique({
      where: {
        projectId_userId: {
          projectId,
          userId: user.id,
        },
      },
    });

    if (existingMember) {
      return next(new AppError('MEMBER_ALREADY_EXISTS', 400, 'User is already a member of this project'));
    }

    const member = await prisma.projectMember.create({
      data: {
        projectId,
        userId: user.id,
        role: role as any,
      },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            name: true,
          },
        },
      },
    });

    res.status(201).json(member);
  } catch (error) {
    next(error);
  }
}
