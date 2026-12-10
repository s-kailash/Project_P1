import type { Role } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { apiKeyRepository } from '../repositories/governance.repository.js';
import { memberRepository } from '../repositories/workspace.repository.js';
import { AppError } from '../utils/errors.js';
import { randomToken, sha256 } from '../utils/crypto.js';
import { canManageRole } from '../utils/permissions.js';
import type { ActorContext } from '../utils/context.js';
import { auditService, AuditAction } from './audit.service.js';

const KEY_PREFIX = 'ohk_';
const TOUCH_INTERVAL_MS = 60_000;

export const apiKeyService = {
  list(ctx: ActorContext) {
    return apiKeyRepository.list(ctx.workspaceId);
  },

  async create(ctx: ActorContext, input: { name: string; role: Role; expiresInDays?: number }) {
    if (input.role === 'OWNER' || !canManageRole(ctx.role, input.role)) {
      throw AppError.forbidden('API key role must be below your own role');
    }
    const key = `${KEY_PREFIX}${randomToken(32)}`;
    const created = await prisma.$transaction(async (tx) => {
      const apiKey = await apiKeyRepository.create(
        {
          workspaceId: ctx.workspaceId,
          name: input.name,
          prefix: key.slice(0, 12),
          keyHash: sha256(key),
          role: input.role,
          createdById: ctx.userId,
          expiresAt: input.expiresInDays
            ? new Date(Date.now() + input.expiresInDays * 24 * 60 * 60 * 1000)
            : undefined,
        },
        tx,
      );
      await auditService.record(
        {
          action: AuditAction.API_KEY_CREATED,
          resourceType: 'api_key',
          resourceId: apiKey.id,
          workspaceId: ctx.workspaceId,
          actorId: ctx.userId,
          metadata: { name: input.name, role: input.role },
          ipAddress: ctx.ipAddress,
          userAgent: ctx.userAgent,
        },
        tx,
      );
      return apiKey;
    });
    const { keyHash: _hash, ...safe } = created;
    // The plaintext key is returned exactly once; only its hash is stored.
    return { ...safe, key };
  },

  async revoke(ctx: ActorContext, id: string) {
    const { count } = await apiKeyRepository.revoke(ctx.workspaceId, id);
    if (count === 0) throw AppError.notFound('API key');
    await auditService.record({
      action: AuditAction.API_KEY_REVOKED,
      resourceType: 'api_key',
      resourceId: id,
      workspaceId: ctx.workspaceId,
      actorId: ctx.userId,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });
  },

  /**
   * Authenticates an API key. The key acts on behalf of its creator, with the
   * lower of the key's role and the creator's CURRENT role, so demoting or removing
   * a user immediately reduces the power of keys they created.
   */
  async authenticate(rawKey: string) {
    if (!rawKey.startsWith(KEY_PREFIX))
      throw AppError.unauthorized('Invalid API key', 'INVALID_API_KEY');
    const apiKey = await apiKeyRepository.findByHash(sha256(rawKey));
    if (!apiKey || apiKey.revokedAt || (apiKey.expiresAt && apiKey.expiresAt <= new Date())) {
      throw AppError.unauthorized('Invalid API key', 'INVALID_API_KEY');
    }
    const creator = await memberRepository.find(apiKey.workspaceId, apiKey.createdById);
    if (!creator)
      throw AppError.unauthorized('API key owner is no longer a member', 'INVALID_API_KEY');

    if (!apiKey.lastUsedAt || Date.now() - apiKey.lastUsedAt.getTime() > TOUCH_INTERVAL_MS) {
      void apiKeyRepository.touch(apiKey.id).catch(() => undefined);
    }
    return {
      userId: apiKey.createdById,
      apiKey: { id: apiKey.id, workspaceId: apiKey.workspaceId, role: apiKey.role },
    };
  },
};
