import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../src/lib/prisma.js';
import { hmacSha256 } from '../../src/utils/crypto.js';
import { getQueue, QueueName } from '../../src/jobs/queues.js';
import { processWebhookDelivery, processWebhookFanout } from '../../src/workers/webhook.worker.js';
import { relayOnce } from '../../src/workers/outboxRelay.js';
import { as, resetDb, workspaceWithRoles } from '../helpers.js';

type Ws = Awaited<ReturnType<typeof workspaceWithRoles>>;

const job = <T extends object>(data: T, attemptsMade = 0, attempts = 8) => ({
  data,
  attemptsMade,
  opts: { attempts },
});

describe('webhooks', () => {
  let ws: Ws;
  let webhook: { id: string; secret: string };

  beforeEach(async () => {
    await resetDb();
    ws = await workspaceWithRoles();
    const res = await as(ws.admin, ws.workspaceId)
      .post('/api/v1/webhooks')
      .send({
        url: 'https://hooks.example.com/opshub',
        events: ['incident.created', 'incident.resolved'],
      });
    expect(res.status).toBe(201);
    webhook = res.body;
    await Promise.all(Object.values(QueueName).map((q) => getQueue(q).obliterate({ force: true })));
  });

  it('returns the secret once and never exposes it afterwards', async () => {
    expect(webhook.secret).toMatch(/^whsec_/);
    const list = await as(ws.admin, ws.workspaceId).get('/api/v1/webhooks');
    expect(JSON.stringify(list.body)).not.toContain(webhook.secret);
    const row = await prisma.webhook.findUniqueOrThrow({ where: { id: webhook.id } });
    expect(row.secretEncrypted).not.toContain(webhook.secret);
  });

  it('only ADMIN+ can manage webhooks', async () => {
    expect((await as(ws.manager, ws.workspaceId).get('/api/v1/webhooks')).status).toBe(403);
  });

  it('fans out an event to subscribers idempotently', async () => {
    await as(ws.engineer, ws.workspaceId)
      .post('/api/v1/incidents')
      .send({ title: 'Webhook me', severity: 'P2' });
    const outbox = await prisma.outboxEvent.findFirstOrThrow({
      where: { type: 'incident.created' },
    });
    const data = {
      outboxId: outbox.id,
      workspaceId: ws.workspaceId,
      type: outbox.type,
      payload: outbox.payload,
    };

    expect(await processWebhookFanout(job(data))).toEqual({ deliveries: 1 });
    // A retried fan-out job must not create duplicate deliveries.
    await processWebhookFanout(job(data));
    expect(await prisma.webhookDelivery.count()).toBe(1);

    // Unsubscribed events produce nothing.
    expect(await processWebhookFanout(job({ ...data, type: 'incident.updated' }))).toEqual({
      deliveries: 0,
    });
  });

  async function pendingDelivery() {
    return prisma.webhookDelivery.create({
      data: {
        webhookId: webhook.id,
        event: 'incident.created',
        payload: { incident: { id: 'x' } },
      },
    });
  }

  it('delivers with a verifiable HMAC signature', async () => {
    const delivery = await pendingDelivery();
    const fetchMock = vi.fn().mockResolvedValue(new Response('ok', { status: 200 }));

    const result = await processWebhookDelivery(job({ deliveryId: delivery.id }), fetchMock);
    expect(result.outcome).toBe('success');

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://hooks.example.com/opshub');
    const headers = init.headers as Record<string, string>;
    expect(headers['X-OpsHub-Delivery']).toBe(delivery.id);
    const [, t, v1] = headers['X-OpsHub-Signature']!.match(/^t=(\d+),v1=([a-f0-9]+)$/)!;
    // This is exactly what a receiver does to verify authenticity:
    expect(v1).toBe(hmacSha256(webhook.secret, `${t}.${init.body}`));

    const row = await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } });
    expect(row).toMatchObject({ status: 'SUCCEEDED', attempts: 1, responseCode: 200 });
  });

  it('retries transient failures (throws for BullMQ backoff) and keeps the delivery pending', async () => {
    const delivery = await pendingDelivery();
    const fetchMock = vi.fn().mockResolvedValue(new Response('down', { status: 503 }));
    await expect(
      processWebhookDelivery(job({ deliveryId: delivery.id }, 0), fetchMock),
    ).rejects.toThrow(/will retry/);
    const row = await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } });
    expect(row).toMatchObject({ status: 'PENDING', attempts: 1, responseCode: 503 });
  });

  it('retries network errors, and marks FAILED on the final attempt without rethrowing', async () => {
    const delivery = await pendingDelivery();
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    await expect(
      processWebhookDelivery(job({ deliveryId: delivery.id }, 6, 8), fetchMock),
    ).rejects.toThrow();
    const result = await processWebhookDelivery(job({ deliveryId: delivery.id }, 7, 8), fetchMock);
    expect(result.outcome).toBe('retry');
    const row = await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } });
    expect(row).toMatchObject({ status: 'FAILED', attempts: 2, lastError: 'fetch failed' });
  });

  it('does not retry permanent 4xx rejections', async () => {
    const delivery = await pendingDelivery();
    const fetchMock = vi.fn().mockResolvedValue(new Response('bad', { status: 400 }));
    const result = await processWebhookDelivery(job({ deliveryId: delivery.id }), fetchMock);
    expect(result.outcome).toBe('fail');
    expect(
      (await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } })).status,
    ).toBe('FAILED');
  });

  it('skips deliveries that already succeeded (idempotent re-processing)', async () => {
    const delivery = await pendingDelivery();
    await prisma.webhookDelivery.update({
      where: { id: delivery.id },
      data: { status: 'SUCCEEDED' },
    });
    const fetchMock = vi.fn();
    expect(
      (await processWebhookDelivery(job({ deliveryId: delivery.id }), fetchMock)).outcome,
    ).toBe('skipped');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('test endpoint queues a delivery through the outbox, visible in the deliveries log', async () => {
    const res = await as(ws.admin, ws.workspaceId).post(`/api/v1/webhooks/${webhook.id}/test`);
    expect(res.status).toBe(202);
    expect(await relayOnce()).toBeGreaterThanOrEqual(1);
    const queued = await getQueue(QueueName.WEBHOOK_DELIVERY).getJobs([
      'waiting',
      'delayed',
      'prioritized',
    ]);
    expect(queued.some((j) => j.data.payload?.deliveryId === res.body.deliveryId)).toBe(true);
    const log = await as(ws.admin, ws.workspaceId).get(`/api/v1/webhooks/${webhook.id}/deliveries`);
    expect(log.body.data[0]).toMatchObject({ event: 'webhook.test', status: 'PENDING' });
  });
});

describe('outbox relay', () => {
  beforeEach(async () => {
    await resetDb();
    await Promise.all(Object.values(QueueName).map((q) => getQueue(q).obliterate({ force: true })));
  });

  it('enqueues each event to its queues once and marks it processed', async () => {
    const ws = await workspaceWithRoles();
    await as(ws.engineer, ws.workspaceId)
      .post('/api/v1/incidents')
      .send({ title: 'Relay me', severity: 'P1' });

    const relayed = await relayOnce();
    expect(relayed).toBeGreaterThanOrEqual(1);
    expect(await prisma.outboxEvent.count({ where: { processedAt: null } })).toBe(0);
    expect(await relayOnce()).toBe(0);

    const fanout = await getQueue(QueueName.WEBHOOK_FANOUT).getJobs(['waiting']);
    const notifications = await getQueue(QueueName.NOTIFICATIONS).getJobs(['waiting']);
    expect(fanout.filter((j) => j.name === 'incident.created')).toHaveLength(1);
    expect(notifications.filter((j) => j.name === 'incident.created')).toHaveLength(1);
  });
});
