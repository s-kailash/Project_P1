import http from 'node:http';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { closeRedis } from './lib/redis.js';
import { storage } from './lib/s3.js';
import { createApp } from './app.js';
import { closeRealtime, initRealtime } from './websocket/index.js';

async function main() {
  const app = createApp();
  const server = http.createServer(app);
  initRealtime(server);
  await storage.ensureBucket();

  server.listen(env.PORT, () =>
    logger.info({ port: env.PORT, env: env.NODE_ENV }, 'OpsHub API listening'),
  );

  // Graceful shutdown: stop accepting connections, let in-flight requests finish,
  // then release DB/Redis connections. Orchestrators send SIGTERM before killing.
  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down');
    const force = setTimeout(() => process.exit(1), 15_000).unref();
    await closeRealtime();
    server.close(async () => {
      await Promise.allSettled([prisma.$disconnect(), closeRedis()]);
      clearTimeout(force);
      process.exit(0);
    });
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

process.on('unhandledRejection', (err) => logger.error({ err }, 'unhandled rejection'));

main().catch((err) => {
  logger.fatal({ err }, 'failed to start');
  process.exit(1);
});
