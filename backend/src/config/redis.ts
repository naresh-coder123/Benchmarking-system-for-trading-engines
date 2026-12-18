import Redis from 'ioredis';
import dotenv from 'dotenv';

dotenv.config();

const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';

export const redis = new Redis(redisUrl, {
  maxRetriesPerRequest: 3,
  retryStrategy(times) {
    return Math.min(times * 100, 3000);
  },
  lazyConnect: true,
});

export const redisSub = new Redis(redisUrl, {
  maxRetriesPerRequest: 3,
  retryStrategy(times) {
    return Math.min(times * 100, 3000);
  },
  lazyConnect: true,
});

redis.on('error', (err) => {
  console.warn('⚠️ Redis client warning:', err.message);
});

redisSub.on('error', (err) => {
  console.warn('⚠️ Redis subscriber warning:', err.message);
});

export async function initRedis() {
  try {
    if (redis.status === 'wait') {
      await redis.connect();
    }
    if (redisSub.status === 'wait') {
      await redisSub.connect();
    }
    console.log('✅ Connected to Redis (client & subscriber).');
  } catch (err) {
    console.warn('⚠️ Warning: Failed to connect to Redis:', err);
  }
}

