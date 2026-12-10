import type { RequestHandler } from 'express';
import { rateLimit, type Options } from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { env } from '../config/env.js';
import { getRedis } from '../lib/redis.js';

const passThrough: RequestHandler = (_req, _res, next) => next();

/**
 * Redis-backed limiter, so limits hold across multiple API instances.
 * Disabled entirely when RATE_LIMIT_ENABLED=false (test suite).
 */
function limiter(prefix: string, options: Partial<Options>): RequestHandler {
  if (!env.RATE_LIMIT_ENABLED) return passThrough;
  return rateLimit({
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    store: new RedisStore({
      prefix: `rl:${prefix}:`,
      sendCommand: (command: string, ...args: string[]) =>
        getRedis().call(command, ...args) as Promise<never>,
    }),
    handler: (req, res) => {
      res.status(429).json({
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many requests, please try again later',
          requestId: req.id,
        },
      });
    },
    ...options,
  });
}

/** Brute-force protection for credential endpoints: per IP + submitted email. */
export const authRateLimit = limiter('auth', {
  windowMs: 15 * 60 * 1000,
  limit: 10,
  keyGenerator: (req) => `${req.ip}:${String(req.body?.email ?? '').toLowerCase()}`,
  skipSuccessfulRequests: true,
});

/** Coarser per-IP limit for all unauthenticated auth endpoints. */
export const publicAuthRateLimit = limiter('auth-ip', { windowMs: 15 * 60 * 1000, limit: 100 });

/** General API limit, keyed by API key / user when authenticated, else by IP. */
export const apiRateLimit = limiter('api', {
  windowMs: 60 * 1000,
  limit: 300,
  keyGenerator: (req) => req.auth?.apiKey?.id ?? req.auth?.userId ?? req.ip ?? 'unknown',
});

/** Webhook test sends trigger outbound HTTP; keep them tight. */
export const webhookTestRateLimit = limiter('webhook-test', {
  windowMs: 60 * 1000,
  limit: 10,
  keyGenerator: (req) => req.workspace?.id ?? req.ip ?? 'unknown',
});
