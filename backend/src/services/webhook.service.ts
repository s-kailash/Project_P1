import { prisma } from '../lib/prisma.js';
import { outboxRepository, webhookRepository } from '../repositories/governance.repository.js';
import { AppError } from '../utils/errors.js';
import { decrypt, encrypt, hmacSha256, randomToken } from '../utils/crypto.js';
import { assertSafeOutboundUrl } from '../utils/ssrf.js';
import type { ActorContext } from '../utils/context.js';
import { paginated, toSkipTake, type Pagination } from '../utils/pagination.js';
import { auditService, AuditAction } from './audit.service.js';

export const WEBHOOK_EVENTS = [
  'incident.created',
  'incident.updated',
  'incident.resolved',
  'incident.comment.created',
  'service.down',
] as const;

export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

/**
 * Signature scheme (documented for receivers in docs/api.md):
 *   X-OpsHub-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>
 * Including the timestamp lets receivers reject replays older than a tolerance window.
 */
export function signWebhookPayload(
  secret: string,
  body: string,
  timestamp = Math.floor(Date.now() / 1000),
) {
  return `t=${timestamp},v1=${hmacSha256(secret, `${timestamp}.${body}`)}`;
}

type WebhookRow = Awaited<ReturnType<typeof webhookRepository.list>>[number];

/** Never return the encrypted secret; expose only a masked hint. */
function toDto(w: WebhookRow) {
  const { secretEncrypted: _secret, ...rest } = w;
  return { ...rest, secretHint: 'whsec_••••' };
}

const auditMeta = (ctx: ActorContext) => ({
  workspaceId: ctx.workspaceId,
  actorId: ctx.userId,
  ipAddress: ctx.ipAddress,
  userAgent: ctx.userAgent,
});

export const webhookService = {
  async list(ctx: ActorContext) {
    return (await webhookRepository.list(ctx.workspaceId)).map(toDto);
  },

  async create(
    ctx: ActorContext,
    input: { url: string; description?: string; events: WebhookEvent[] },
  ) {
    await assertSafeOutboundUrl(input.url);
    const secret = `whsec_${randomToken(32)}`;
    const webhook = await prisma.$transaction(async (tx) => {
      const created = await webhookRepository.create(
        {
          workspaceId: ctx.workspaceId,
          url: input.url,
          description: input.description,
          secretEncrypted: encrypt(secret),
          events: [...new Set(input.events)],
          createdById: ctx.userId,
        },
        tx,
      );
      await auditService.record(
        {
          action: AuditAction.WEBHOOK_CREATED,
          resourceType: 'webhook',
          resourceId: created.id,
          metadata: { url: input.url, events: input.events },
          ...auditMeta(ctx),
        },
        tx,
      );
      return created;
    });
    // The plaintext secret is shown exactly once, at creation.
    return { ...toDto(webhook), secret };
  },

  async update(
    ctx: ActorContext,
    id: string,
    input: {
      url?: string;
      description?: string | null;
      events?: WebhookEvent[];
      enabled?: boolean;
    },
  ) {
    if (!(await webhookRepository.find(ctx.workspaceId, id))) throw AppError.notFound('Webhook');
    if (input.url) await assertSafeOutboundUrl(input.url);
    const updated = await prisma.$transaction(async (tx) => {
      const w = await webhookRepository.update(id, input, tx);
      await auditService.record(
        {
          action: AuditAction.WEBHOOK_UPDATED,
          resourceType: 'webhook',
          resourceId: id,
          metadata: input,
          ...auditMeta(ctx),
        },
        tx,
      );
      return w;
    });
    return toDto(updated);
  },

  async remove(ctx: ActorContext, id: string) {
    if (!(await webhookRepository.find(ctx.workspaceId, id))) throw AppError.notFound('Webhook');
    await prisma.$transaction(async (tx) => {
      await webhookRepository.delete(id, tx);
      await auditService.record(
        {
          action: AuditAction.WEBHOOK_DELETED,
          resourceType: 'webhook',
          resourceId: id,
          ...auditMeta(ctx),
        },
        tx,
      );
    });
  },

  /** Queues a signed test event through the normal delivery pipeline. */
  async sendTest(ctx: ActorContext, id: string) {
    const webhook = await webhookRepository.find(ctx.workspaceId, id);
    if (!webhook) throw AppError.notFound('Webhook');
    return prisma.$transaction(async (tx) => {
      const delivery = await tx.webhookDelivery.create({
        data: {
          webhookId: id,
          event: 'webhook.test',
          payload: {
            message: 'This is a test event from OpsHub',
            webhookId: id,
            sentAt: new Date().toISOString(),
          },
        },
      });
      await outboxRepository.add(
        {
          workspaceId: ctx.workspaceId,
          type: 'webhook.deliver',
          payload: { deliveryId: delivery.id },
        },
        tx,
      );
      return { deliveryId: delivery.id, status: delivery.status };
    });
  },

  async deliveries(ctx: ActorContext, id: string, query: Pagination) {
    if (!(await webhookRepository.find(ctx.workspaceId, id))) throw AppError.notFound('Webhook');
    const { rows, total } = await webhookRepository.deliveries(id, toSkipTake(query));
    return paginated(rows, total, query);
  },

  decryptSecret(secretEncrypted: string) {
    return decrypt(secretEncrypted);
  },
};
