import { Worker, type Processor } from 'bullmq';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { closeRedis } from './lib/redis.js';
import {
  closeQueues,
  getQueue,
  QueueName,
  queueConnection,
  type QueueNameType,
} from './jobs/queues.js';
import { startOutboxRelay } from './workers/outboxRelay.js';
import { processWebhookDelivery, processWebhookFanout } from './workers/webhook.worker.js';
import { processNotification } from './workers/notification.worker.js';
import { processEmail, processFile, processMaintenance } from './workers/misc.worker.js';

/**
 * Worker process: runs separately from the API so slow or failing background work
 * (SMTP, third-party webhooks) can never block request handling, and so the two
 * can be scaled independently.
 */
const processors: Record<QueueNameType, { processor: Processor; concurrency: number }> = {
  [QueueName.EMAIL]: { processor: (job) => processEmail(job), concurrency: 5 },
  [QueueName.NOTIFICATIONS]: { processor: (job) => processNotification(job), concurrency: 5 },
  [QueueName.WEBHOOK_FANOUT]: { processor: (job) => processWebhookFanout(job), concurrency: 5 },
  [QueueName.WEBHOOK_DELIVERY]: {
    processor: (job) => processWebhookDelivery(job),
    concurrency: 10,
  },
  [QueueName.FILES]: { processor: (job) => processFile(job), concurrency: 2 },
  [QueueName.MAINTENANCE]: { processor: (job) => processMaintenance(job), concurrency: 1 },
};

async function main() {
  const workers = Object.entries(processors).map(([name, { processor, concurrency }]) => {
    const worker = new Worker(name, processor, { connection: queueConnection(), concurrency });
    worker.on('failed', (job, err) =>
      logger.warn(
        { queue: name, jobId: job?.id, attempts: job?.attemptsMade, err: err.message },
        'job failed',
      ),
    );
    worker.on('error', (err) => logger.error({ queue: name, err }, 'worker error'));
    return worker;
  });

  // Recurring jobs (idempotent upsert, safe to run on every boot / every replica).
  const maintenance = getQueue(QueueName.MAINTENANCE);
  await maintenance.upsertJobScheduler('cleanup', { pattern: '0 3 * * *' }, { name: 'cleanup' });
  await maintenance.upsertJobScheduler(
    'weekly-report',
    { pattern: '0 8 * * 1' },
    { name: 'weekly-report' },
  );

  const stopRelay = startOutboxRelay();
  logger.info({ queues: Object.keys(processors) }, 'OpsHub worker started');

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'worker shutting down');
    stopRelay();
    // Worker.close() waits for in-flight jobs to finish.
    await Promise.allSettled(workers.map((w) => w.close()));
    await Promise.allSettled([closeQueues(), prisma.$disconnect(), closeRedis()]);
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  logger.fatal({ err }, 'worker failed to start');
  process.exit(1);
});
