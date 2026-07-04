import { Request, Response, NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { prisma } from '../services/db';
import { AppError } from '../middleware/errorHandler';
import { RegisterInputSchema, LoginInputSchema } from '@scheduler/shared';

const JWT_SECRET = process.env.JWT_SECRET || 'super-secret-access-token-key-change-in-production';
const JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'super-secret-refresh-token-key-change-in-production';

export async function register(req: Request, res: Response, next: NextFunction) {
  try {
    const data = RegisterInputSchema.parse(req.body);

    const existingUser = await prisma.user.findUnique({
      where: { email: data.email },
    });

    if (existingUser) {
      return next(new AppError('USER_ALREADY_EXISTS', 400, 'User with this email already exists'));
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(data.password, salt);

    const user = await prisma.user.create({
      data: {
        email: data.email,
        passwordHash,
        name: data.name,
      },
      select: {
        id: true,
        email: true,
        name: true,
        createdAt: true,
      },
    });

    res.status(201).json(user);
  } catch (error) {
    next(error);
  }
}

export async function login(req: Request, res: Response, next: NextFunction) {
  try {
    const data = LoginInputSchema.parse(req.body);

    const user = await prisma.user.findUnique({
      where: { email: data.email },
    });

    if (!user || !(await bcrypt.compare(data.password, user.passwordHash))) {
      return next(new AppError('INVALID_CREDENTIALS', 401, 'Invalid email or password'));
    }

    const accessToken = jwt.sign(
      { id: user.id, email: user.email },
      JWT_SECRET,
      { expiresIn: '15m' }
    );

    const refreshToken = jwt.sign(
      { id: user.id, email: user.email },
      JWT_REFRESH_SECRET,
      { expiresIn: '7d' }
    );

    res.json({
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function refresh(req: Request, res: Response, next: NextFunction) {
  try {
    const { refreshToken } = req.body;

    if (!refreshToken) {
      return next(new AppError('REFRESH_TOKEN_REQUIRED', 400, 'Refresh token is required'));
    }

    jwt.verify(refreshToken, JWT_REFRESH_SECRET, (err: any, decoded: any) => {
      if (err) {
        return next(new AppError('INVALID_REFRESH_TOKEN', 401, 'Invalid or expired refresh token'));
      }

      const payload = decoded as { id: string; email: string };

      const newAccessToken = jwt.sign(
        { id: payload.id, email: payload.email },
        JWT_SECRET,
        { expiresIn: '15m' }
      );

      const newRefreshToken = jwt.sign(
        { id: payload.id, email: payload.email },
        JWT_REFRESH_SECRET,
        { expiresIn: '7d' }
      );

      res.json({
        accessToken: newAccessToken,
        refreshToken: newRefreshToken,
      });
    });
  } catch (error) {
    next(error);
  }
}
