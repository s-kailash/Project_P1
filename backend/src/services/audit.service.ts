import type { Prisma } from '@prisma/client';
import { auditRepository } from '../repositories/governance.repository.js';
import { prisma, type Db } from '../lib/prisma.js';
import type { RequestMeta } from '../utils/context.js';
import { paginated, toSkipTake, type Pagination } from '../utils/pagination.js';

export const AuditAction = {
  USER_REGISTERED: 'USER_REGISTERED',
  LOGIN: 'LOGIN',
  LOGIN_FAILED: 'LOGIN_FAILED',
  LOGOUT: 'LOGOUT',
  PASSWORD_RESET: 'PASSWORD_RESET',
  EMAIL_VERIFIED: 'EMAIL_VERIFIED',
  REFRESH_TOKEN_REUSE: 'REFRESH_TOKEN_REUSE',
  WORKSPACE_CREATED: 'WORKSPACE_CREATED',
  WORKSPACE_UPDATED: 'WORKSPACE_UPDATED',
  USER_INVITED: 'USER_INVITED',
  INVITATION_REVOKED: 'INVITATION_REVOKED',
  USER_JOINED: 'USER_JOINED',
  ROLE_CHANGED: 'ROLE_CHANGED',
  MEMBER_REMOVED: 'MEMBER_REMOVED',
  TEAM_CREATED: 'TEAM_CREATED',
  TEAM_UPDATED: 'TEAM_UPDATED',
  TEAM_DELETED: 'TEAM_DELETED',
  SERVICE_CREATED: 'SERVICE_CREATED',
  SERVICE_UPDATED: 'SERVICE_UPDATED',
  SERVICE_DELETED: 'SERVICE_DELETED',
  INCIDENT_CREATED: 'INCIDENT_CREATED',
  INCIDENT_UPDATED: 'INCIDENT_UPDATED',
  INCIDENT_DELETED: 'INCIDENT_DELETED',
  ATTACHMENT_UPLOADED: 'ATTACHMENT_UPLOADED',
  ATTACHMENT_DELETED: 'ATTACHMENT_DELETED',
  API_KEY_CREATED: 'API_KEY_CREATED',
  API_KEY_REVOKED: 'API_KEY_REVOKED',
  WEBHOOK_CREATED: 'WEBHOOK_CREATED',
  WEBHOOK_UPDATED: 'WEBHOOK_UPDATED',
  WEBHOOK_DELETED: 'WEBHOOK_DELETED',
} as const;

export type AuditActionType = (typeof AuditAction)[keyof typeof AuditAction];

export const auditService = {
  /** Pass the transaction client so the audit row commits atomically with the change. */
  record(
    entry: {
      action: AuditActionType;
      resourceType: string;
      resourceId?: string | null;
      workspaceId?: string | null;
      actorId?: string | null;
      metadata?: Prisma.InputJsonValue;
    } & RequestMeta,
    db: Db = prisma,
  ) {
    return auditRepository.create(entry, db);
  },

  async list(
    workspaceId: string,
    query: Pagination & {
      action?: string;
      resourceType?: string;
      actorId?: string;
      from?: Date;
      to?: Date;
    },
  ) {
    const { page, limit, ...filter } = query;
    const { rows, total } = await auditRepository.list(
      workspaceId,
      filter,
      toSkipTake({ page, limit }),
    );
    // Resolve actor names in one query instead of N+1.
    const actorIds = [...new Set(rows.map((r) => r.actorId).filter((id): id is string => !!id))];
    const actors = await prisma.user.findMany({
      where: { id: { in: actorIds } },
      select: { id: true, name: true, email: true },
    });
    const byId = new Map(actors.map((a) => [a.id, a]));
    const data = rows.map((r) => ({
      ...r,
      actor: r.actorId ? (byId.get(r.actorId) ?? null) : null,
    }));
    return paginated(data, total, { page, limit });
  },
};
