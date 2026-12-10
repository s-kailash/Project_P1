import { getRedis } from './redis.js';
import { logger } from './logger.js';

/**
 * Read-through cache. Fails OPEN: if Redis is unavailable the value is computed
 * from the source of truth, so a cache outage degrades latency, not correctness.
 */
export async function cached<T>(
  key: string,
  ttlSeconds: number,
  load: () => Promise<T>,
): Promise<T> {
  const redis = getRedis();
  try {
    const hit = await redis.get(key);
    if (hit) return JSON.parse(hit) as T;
  } catch (err) {
    logger.warn({ err, key }, 'cache read failed');
  }
  const value = await load();
  try {
    await redis.set(key, JSON.stringify(value), 'EX', ttlSeconds);
  } catch (err) {
    logger.warn({ err, key }, 'cache write failed');
  }
  return value;
}

export async function invalidate(...keys: string[]): Promise<void> {
  try {
    await getRedis().del(...keys);
  } catch (err) {
    logger.warn({ err, keys }, 'cache invalidation failed');
  }
}

export const cacheKeys = {
  analytics: (workspaceId: string) => `cache:analytics:${workspaceId}`,
};
