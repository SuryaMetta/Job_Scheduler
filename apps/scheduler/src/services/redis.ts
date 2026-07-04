import { createClient } from 'redis';

const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379/0';

export const redis = createClient({
  url: redisUrl,
});

redis.on('error', (err) => console.error('Redis Client Error', err));

export async function connectRedis() {
  if (!redis.isOpen) {
    await redis.connect();
    console.log('Scheduler connected to Redis successfully');
  }
}
