import { Request, Response, NextFunction } from 'express';
import { redis } from '../services/redis';
import { AppError } from './errorHandler';

const BUCKET_CAPACITY = 100;
const REFILL_RATE_PER_MS = 100 / 60000; // 100 tokens per minute

interface UserAuthRequest extends Request {
  user?: {
    id: string;
    email: string;
    role: string;
  };
}

export async function rateLimiter(
  req: UserAuthRequest,
  res: Response,
  next: NextFunction
) {
  // If Redis is not connected, fallback to letting requests pass to keep API active
  if (!redis.isOpen) {
    return next();
  }

  const identifier = req.user?.id || req.ip || 'anonymous';
  const key = `rate_limit:${identifier}`;
  const now = Date.now();

  try {
    const data = await redis.hGetAll(key);

    if (!data || !data.tokens) {
      // First request: initialize bucket
      await redis.hSet(key, {
        tokens: (BUCKET_CAPACITY - 1).toString(),
        lastRefill: now.toString(),
      });
      await redis.expire(key, 60);
      return next();
    }

    const lastTokens = parseFloat(data.tokens);
    const lastRefill = parseInt(data.lastRefill, 10);

    const elapsed = now - lastRefill;
    const tokensToAdd = elapsed * REFILL_RATE_PER_MS;
    const currentTokens = Math.min(BUCKET_CAPACITY, lastTokens + tokensToAdd);

    if (currentTokens >= 1) {
      await redis.hSet(key, {
        tokens: (currentTokens - 1).toString(),
        lastRefill: now.toString(),
      });
      await redis.expire(key, 60);
      next();
    } else {
      next(new AppError('TOO_MANY_REQUESTS', 429, 'Rate limit exceeded. Please try again later.'));
    }
  } catch (err) {
    // If Redis fails, log the error but allow the request to proceed (fail-open)
    console.error('Rate Limiter Redis Error:', err);
    next();
  }
}
