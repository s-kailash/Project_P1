import { afterAll } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { closeRedis } from '../src/lib/redis.js';
import { closeQueues } from '../src/jobs/queues.js';

afterAll(async () => {
  await closeQueues();
  await closeRedis();
  await prisma.$disconnect();
});
