import { createClient } from 'redis';

const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379/0';

export const redis = createClient({
  url: redisUrl,
});

redis.on('error', (err) => console.error('Redis Client Error', err));

export async function connectRedis() {
  if (!redis.isOpen) {
    await redis.connect();
    console.log('Worker connected to Redis successfully');
  }
}

/**
 * Acquire a simple Redis lock (NX = set only if not exists, PX = set expire time in ms).
 */
export async function acquireLock(key: string, value: string, ttlMs: number): Promise<boolean> {
  try {
    const result = await redis.set(key, value, {
      NX: true,
      PX: ttlMs,
    });
    return result === 'OK';
  } catch (err) {
    console.error(`Error acquiring Redis lock for ${key}:`, err);
    return false;
  }
}

/**
 * Release a Redis lock safely only if the stored value matches the one that set it.
 */
export async function releaseLock(key: string, value: string): Promise<boolean> {
  try {
    const script = `
      if redis.call("get", KEYS[1]) == ARGV[1] then
        return redis.call("del", KEYS[1])
      else
        return 0
      end
    `;
    const result = await redis.eval(script, {
      keys: [key],
      arguments: [value],
    });
    return result === 1;
  } catch (err) {
    console.error(`Error releasing Redis lock for ${key}:`, err);
    return false;
  }
}
