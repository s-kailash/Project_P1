import { Queue, type JobsOptions } from 'bullmq';
import type { Redis } from 'ioredis';
import { createRedis } from '../lib/redis.js';

export const QueueName = {
  EMAIL: 'email',
  NOTIFICATIONS: 'notifications',
  WEBHOOK_FANOUT: 'webhook-fanout',
  WEBHOOK_DELIVERY: 'webhook-delivery',
  FILES: 'files',
  MAINTENANCE: 'maintenance',
} as const;

export type QueueNameType = (typeof QueueName)[keyof typeof QueueName];

/** Transient failures retry with exponential backoff; history is bounded. */
export const defaultJobOptions: JobsOptions = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: { age: 24 * 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600 },
};

/** Webhooks get a longer retry horizon: 8 attempts ≈ 10s → ~21 min total. */
export const webhookDeliveryJobOptions: JobsOptions = {
  ...defaultJobOptions,
  attempts: 8,
  backoff: { type: 'exponential', delay: 10_000 },
};

let connection: Redis | undefined;
const queues = new Map<QueueNameType, Queue>();

/** BullMQ requires maxRetriesPerRequest: null on its connections. */
export function queueConnection(): Redis {
  connection ??= createRedis({ maxRetriesPerRequest: null });
  return connection;
}

export function getQueue(name: QueueNameType): Queue {
  let queue = queues.get(name);
  if (!queue) {
    queue = new Queue(name, {
      connection: queueConnection(),
      defaultJobOptions:
        name === QueueName.WEBHOOK_DELIVERY ? webhookDeliveryJobOptions : defaultJobOptions,
    });
    queues.set(name, queue);
  }
  return queue;
}

export async function closeQueues() {
  await Promise.all([...queues.values()].map((q) => q.close()));
  queues.clear();
  if (connection) {
    await connection.quit();
    connection = undefined;
  }
}

/**
 * Maps an outbox event type to the queues that must process it.
 * Domain events fan out to both webhooks and notifications.
 */
export function routeOutboxEvent(type: string): QueueNameType[] {
  if (type === 'email.send') return [QueueName.EMAIL];
  if (type === 'webhook.deliver') return [QueueName.WEBHOOK_DELIVERY];
  if (type === 'attachment.uploaded') return [QueueName.FILES];
  if (type.startsWith('incident.') || type.startsWith('service.')) {
    return [QueueName.WEBHOOK_FANOUT, QueueName.NOTIFICATIONS];
  }
  return [];
}
