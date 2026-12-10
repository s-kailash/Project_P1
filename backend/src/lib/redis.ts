import { Redis, type RedisOptions } from 'ioredis';
import { env } from '../config/env.js';
import { logger } from './logger.js';

/**
 * Creates a new Redis connection. BullMQ workers and Socket.IO pub/sub need
 * dedicated connections, so callers that need one should use this factory.
 */
export function createRedis(options: RedisOptions = {}): Redis {
  const client = new Redis(env.REDIS_URL, { lazyConnect: false, ...options });
  client.on('error', (err) => logger.error({ err }, 'redis connection error'));
  return client;
}

let shared: Redis | undefined;

/** Shared general-purpose connection (cache, rate limiting). */
export function getRedis(): Redis {
  shared ??= createRedis();
  return shared;
}

export async function closeRedis(): Promise<void> {
  if (shared) {
    await shared.quit();
    shared = undefined;
  }
}
