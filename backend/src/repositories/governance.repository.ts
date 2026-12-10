import type { Prisma, Role } from '@prisma/client';
import { prisma, type Db } from '../lib/prisma.js';

export interface AuditEntry {
  workspaceId?: string | null;
  actorId?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  ipAddress?: string;
  userAgent?: string;
  metadata?: Prisma.InputJsonValue;
}

export const auditRepository = {
  create(entry: AuditEntry, db: Db = prisma) {
    return db.auditLog.create({ data: { ...entry, metadata: entry.metadata ?? {} } });
  },

  async list(
    workspaceId: string,
    filter: { action?: string; resourceType?: string; actorId?: string; from?: Date; to?: Date },
    opts: { skip: number; take: number },
    db: Db = prisma,
  ) {
    const where: Prisma.AuditLogWhereInput = { workspaceId };
    if (filter.action) where.action = filter.action;
    if (filter.resourceType) where.resourceType = filter.resourceType;
    if (filter.actorId) where.actorId = filter.actorId;
    if (filter.from || filter.to) where.createdAt = { gte: filter.from, lte: filter.to };
    const [rows, total] = await Promise.all([
      db.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, ...opts }),
      db.auditLog.count({ where }),
    ]);
    return { rows, total };
  },
};

export const outboxRepository = {
  /** Must be called with the same transaction client as the business write. */
  add(
    event: { workspaceId?: string | null; type: string; payload: Prisma.InputJsonValue },
    db: Db,
  ) {
    return db.outboxEvent.create({ data: event });
  },
};

export const webhookRepository = {
  create(
    data: {
      workspaceId: string;
      url: string;
      description?: string;
      secretEncrypted: string;
      events: string[];
      createdById: string;
    },
    db: Db = prisma,
  ) {
    return db.webhook.create({ data });
  },

  list(workspaceId: string, db: Db = prisma) {
    return db.webhook.findMany({ where: { workspaceId }, orderBy: { createdAt: 'desc' } });
  },

  find(workspaceId: string, id: string, db: Db = prisma) {
    return db.webhook.findFirst({ where: { id, workspaceId } });
  },

  update(
    id: string,
    data: { url?: string; description?: string | null; events?: string[]; enabled?: boolean },
    db: Db = prisma,
  ) {
    return db.webhook.update({ where: { id }, data });
  },

  delete(id: string, db: Db = prisma) {
    return db.webhook.delete({ where: { id } });
  },

  /** Enabled webhooks in a workspace subscribed to an event type. */
  subscribers(workspaceId: string, event: string, db: Db = prisma) {
    return db.webhook.findMany({
      where: { workspaceId, enabled: true, events: { has: event } },
      select: { id: true },
    });
  },

  async deliveries(webhookId: string, opts: { skip: number; take: number }, db: Db = prisma) {
    const where = { webhookId };
    const [rows, total] = await Promise.all([
      db.webhookDelivery.findMany({ where, orderBy: { createdAt: 'desc' }, ...opts }),
      db.webhookDelivery.count({ where }),
    ]);
    return { rows, total };
  },
};

export const apiKeyRepository = {
  create(
    data: {
      workspaceId: string;
      name: string;
      prefix: string;
      keyHash: string;
      role: Role;
      createdById: string;
      expiresAt?: Date;
    },
    db: Db = prisma,
  ) {
    return db.apiKey.create({ data });
  },

  list(workspaceId: string, db: Db = prisma) {
    return db.apiKey.findMany({
      where: { workspaceId },
      select: {
        id: true,
        name: true,
        prefix: true,
        role: true,
        createdById: true,
        lastUsedAt: true,
        expiresAt: true,
        revokedAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  },

  findByHash(keyHash: string, db: Db = prisma) {
    return db.apiKey.findUnique({ where: { keyHash } });
  },

  revoke(workspaceId: string, id: string, db: Db = prisma) {
    return db.apiKey.updateMany({
      where: { id, workspaceId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  },

  touch(id: string, db: Db = prisma) {
    return db.apiKey.update({ where: { id }, data: { lastUsedAt: new Date() } });
  },
};
