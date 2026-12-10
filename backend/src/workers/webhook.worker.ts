import type { Job } from 'bullmq';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { webhookRepository } from '../repositories/governance.repository.js';
import { getQueue, QueueName } from '../jobs/queues.js';
import { signWebhookPayload, WEBHOOK_EVENTS, webhookService } from '../services/webhook.service.js';
import { assertSafeOutboundUrl } from '../utils/ssrf.js';
import { AppError } from '../utils/errors.js';

const DELIVERY_TIMEOUT_MS = 10_000;

export interface EventJobData {
  outboxId: string;
  workspaceId: string | null;
  type: string;
  payload: unknown;
}

type JobLike<T> = Pick<Job<T>, 'data' | 'attemptsMade' | 'opts'>;

/**
 * Fan-out: one domain event → one delivery row per subscribed webhook.
 * The (webhook_id, outbox_event_id) unique key makes this idempotent under retries.
 */
export async function processWebhookFanout(job: JobLike<EventJobData>) {
  const { outboxId, workspaceId, type, payload } = job.data;
  if (!workspaceId || !(WEBHOOK_EVENTS as readonly string[]).includes(type))
    return { deliveries: 0 };

  const subscribers = await webhookRepository.subscribers(workspaceId, type);
  if (subscribers.length === 0) return { deliveries: 0 };

  await prisma.webhookDelivery.createMany({
    data: subscribers.map((w) => ({
      webhookId: w.id,
      outboxEventId: outboxId,
      event: type,
      payload: payload as object,
    })),
    skipDuplicates: true,
  });
  const deliveries = await prisma.webhookDelivery.findMany({
    where: { outboxEventId: outboxId, status: 'PENDING' },
    select: { id: true },
  });
  const queue = getQueue(QueueName.WEBHOOK_DELIVERY);
  await queue.addBulk(
    deliveries.map((d) => ({
      name: type,
      data: { deliveryId: d.id },
      opts: { jobId: `delivery-${d.id}` },
    })),
  );
  return { deliveries: deliveries.length };
}

/** 2xx = delivered; 408/429/5xx = transient (retry); other 4xx = permanent (receiver rejected it). */
export function classifyResponse(status: number): 'success' | 'retry' | 'fail' {
  if (status >= 200 && status < 300) return 'success';
  if (status === 408 || status === 429 || status >= 500) return 'retry';
  return 'fail';
}

function deliveryIdOf(data: { deliveryId?: string; payload?: { deliveryId?: string } }) {
  return data.deliveryId ?? data.payload?.deliveryId;
}

/**
 * Delivers one webhook. Throwing makes BullMQ retry with exponential backoff;
 * permanent failures and the final attempt are recorded and NOT rethrown.
 * Receivers should dedupe on the X-OpsHub-Delivery header (at-least-once delivery).
 */
export async function processWebhookDelivery(
  job: JobLike<{ deliveryId?: string; payload?: { deliveryId?: string } }>,
  fetchImpl: typeof fetch = fetch,
) {
  const deliveryId = deliveryIdOf(job.data);
  if (!deliveryId) return { outcome: 'skipped' as const };
  const delivery = await prisma.webhookDelivery.findUnique({
    where: { id: deliveryId },
    include: { webhook: true },
  });
  if (!delivery || delivery.status !== 'PENDING') return { outcome: 'skipped' as const };

  const { webhook } = delivery;
  const isLastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);

  if (!webhook.enabled) {
    await prisma.webhookDelivery.update({
      where: { id: delivery.id },
      data: { status: 'FAILED', lastError: 'Webhook is disabled' },
    });
    return { outcome: 'fail' as const };
  }

  const body = JSON.stringify({
    id: delivery.id,
    event: delivery.event,
    createdAt: delivery.createdAt.toISOString(),
    data: delivery.payload,
  });

  let statusCode: number | undefined;
  let error: string | undefined;
  let permanent = false;
  try {
    await assertSafeOutboundUrl(webhook.url);
    const secret = webhookService.decryptSecret(webhook.secretEncrypted);
    const res = await fetchImpl(webhook.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'OpsHub-Webhooks/1.0',
        'X-OpsHub-Event': delivery.event,
        'X-OpsHub-Delivery': delivery.id,
        'X-OpsHub-Signature': signWebhookPayload(secret, body),
      },
      body,
      redirect: 'manual', // never follow redirects (SSRF via redirect)
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
    });
    statusCode = res.status;
    await res.body?.cancel().catch(() => undefined);
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
    permanent = err instanceof AppError; // unsafe URL: retrying will not help
  }

  const outcome =
    statusCode !== undefined ? classifyResponse(statusCode) : permanent ? 'fail' : 'retry';
  const giveUp = outcome === 'fail' || (outcome === 'retry' && isLastAttempt);

  await prisma.webhookDelivery.update({
    where: { id: delivery.id },
    data: {
      attempts: { increment: 1 },
      responseCode: statusCode ?? null,
      lastError: outcome === 'success' ? null : (error ?? `HTTP ${statusCode}`),
      status: outcome === 'success' ? 'SUCCEEDED' : giveUp ? 'FAILED' : 'PENDING',
      deliveredAt: outcome === 'success' ? new Date() : null,
    },
  });

  if (outcome === 'retry' && !isLastAttempt) {
    throw new Error(
      `Webhook delivery ${delivery.id} failed (${error ?? `HTTP ${statusCode}`}); will retry`,
    );
  }
  if (giveUp)
    logger.warn(
      { deliveryId: delivery.id, statusCode, error },
      'webhook delivery failed permanently',
    );
  return { outcome, statusCode };
}
