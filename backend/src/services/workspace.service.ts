import type { Role } from '@prisma/client';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import {
  invitationRepository,
  memberRepository,
  workspaceRepository,
} from '../repositories/workspace.repository.js';
import { outboxRepository } from '../repositories/governance.repository.js';
import { userRepository } from '../repositories/user.repository.js';
import { AppError } from '../utils/errors.js';
import { randomToken, sha256 } from '../utils/crypto.js';
import { canManageRole } from '../utils/permissions.js';
import type { ActorContext, RequestMeta } from '../utils/context.js';
import { auditService, AuditAction } from './audit.service.js';

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function slugify(name: string) {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `${base || 'workspace'}-${randomToken(4)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')}`;
}

export const workspaceService = {
  async create(userId: string, name: string, meta: RequestMeta) {
    return prisma.$transaction(async (tx) => {
      const workspace = await workspaceRepository.create(
        { name: name.trim(), slug: slugify(name), createdById: userId },
        tx,
      );
      await memberRepository.create({ workspaceId: workspace.id, userId, role: 'OWNER' }, tx);
      await auditService.record(
        {
          action: AuditAction.WORKSPACE_CREATED,
          resourceType: 'workspace',
          resourceId: workspace.id,
          workspaceId: workspace.id,
          actorId: userId,
          ...meta,
        },
        tx,
      );
      return { ...workspace, role: 'OWNER' as Role };
    });
  },

  async get(ctx: ActorContext) {
    const workspace = await workspaceRepository.findById(ctx.workspaceId);
    if (!workspace) throw AppError.notFound('Workspace');
    return { ...workspace, role: ctx.role };
  },

  async update(ctx: ActorContext, data: { name: string }) {
    return prisma.$transaction(async (tx) => {
      const workspace = await workspaceRepository.update(
        ctx.workspaceId,
        { name: data.name.trim() },
        tx,
      );
      await auditService.record(
        {
          action: AuditAction.WORKSPACE_UPDATED,
          resourceType: 'workspace',
          resourceId: ctx.workspaceId,
          workspaceId: ctx.workspaceId,
          actorId: ctx.userId,
          metadata: data,
          ipAddress: ctx.ipAddress,
          userAgent: ctx.userAgent,
        },
        tx,
      );
      return workspace;
    });
  },

  // ─── Members ───────────────────────────────────────────────────────────────

  async listMembers(ctx: ActorContext) {
    const members = await memberRepository.list(ctx.workspaceId);
    return members.map((m) => ({ ...m.user, role: m.role, joinedAt: m.createdAt }));
  },

  async changeRole(ctx: ActorContext, targetUserId: string, role: Role) {
    if (targetUserId === ctx.userId) throw AppError.badRequest('You cannot change your own role');
    return prisma.$transaction(async (tx) => {
      const target = await memberRepository.find(ctx.workspaceId, targetUserId, tx);
      if (!target) throw AppError.notFound('Member');
      // Must outrank both the member's current role and the role being granted.
      if (!canManageRole(ctx.role, target.role) || !canManageRole(ctx.role, role)) {
        throw AppError.forbidden('You cannot assign or modify a role at or above your own');
      }
      if (target.role === 'OWNER' && role !== 'OWNER') {
        if ((await memberRepository.countOwners(ctx.workspaceId, tx)) <= 1) {
          throw AppError.conflict('A workspace must keep at least one owner', 'LAST_OWNER');
        }
      }
      await memberRepository.updateRole(ctx.workspaceId, targetUserId, role, tx);
      await auditService.record(
        {
          action: AuditAction.ROLE_CHANGED,
          resourceType: 'member',
          resourceId: targetUserId,
          workspaceId: ctx.workspaceId,
          actorId: ctx.userId,
          metadata: { from: target.role, to: role },
          ipAddress: ctx.ipAddress,
          userAgent: ctx.userAgent,
        },
        tx,
      );
      return { userId: targetUserId, role };
    });
  },

  async removeMember(ctx: ActorContext, targetUserId: string) {
    await prisma.$transaction(async (tx) => {
      const target = await memberRepository.find(ctx.workspaceId, targetUserId, tx);
      if (!target) throw AppError.notFound('Member');
      const leavingSelf = targetUserId === ctx.userId;
      if (!leavingSelf && !canManageRole(ctx.role, target.role)) {
        throw AppError.forbidden('You cannot remove a member at or above your own role');
      }
      if (
        target.role === 'OWNER' &&
        (await memberRepository.countOwners(ctx.workspaceId, tx)) <= 1
      ) {
        throw AppError.conflict('A workspace must keep at least one owner', 'LAST_OWNER');
      }
      await memberRepository.remove(ctx.workspaceId, targetUserId, tx);
      // Remove from the workspace's teams too.
      await tx.teamMember.deleteMany({
        where: { userId: targetUserId, team: { workspaceId: ctx.workspaceId } },
      });
      await auditService.record(
        {
          action: AuditAction.MEMBER_REMOVED,
          resourceType: 'member',
          resourceId: targetUserId,
          workspaceId: ctx.workspaceId,
          actorId: ctx.userId,
          metadata: { role: target.role, self: leavingSelf },
          ipAddress: ctx.ipAddress,
          userAgent: ctx.userAgent,
        },
        tx,
      );
    });
  },

  // ─── Invitations ───────────────────────────────────────────────────────────

  async invite(ctx: ActorContext, input: { email: string; role: Role }) {
    const email = input.email.trim().toLowerCase();
    if (!canManageRole(ctx.role, input.role)) {
      throw AppError.forbidden('You cannot invite someone with a role at or above your own');
    }
    const existingUser = await userRepository.findByEmail(email);
    if (existingUser && (await memberRepository.find(ctx.workspaceId, existingUser.id))) {
      throw AppError.conflict('This user is already a member', 'ALREADY_MEMBER');
    }
    if (await invitationRepository.findPending(ctx.workspaceId, email)) {
      throw AppError.conflict('An invitation is already pending for this email', 'INVITE_PENDING');
    }

    const token = randomToken();
    const workspace = await workspaceRepository.findById(ctx.workspaceId);
    const inviter = await userRepository.findById(ctx.userId);

    return prisma.$transaction(async (tx) => {
      const invitation = await invitationRepository.create(
        {
          workspaceId: ctx.workspaceId,
          email,
          role: input.role,
          tokenHash: sha256(token),
          invitedById: ctx.userId,
          expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
        },
        tx,
      );
      await outboxRepository.add(
        {
          workspaceId: ctx.workspaceId,
          type: 'email.send',
          payload: {
            template: 'invitation',
            to: email,
            data: {
              workspaceName: workspace?.name ?? 'a workspace',
              inviterName: inviter?.name ?? 'A teammate',
              role: input.role,
              url: `${env.APP_URL}/accept-invite?token=${token}`,
            },
          },
        },
        tx,
      );
      await auditService.record(
        {
          action: AuditAction.USER_INVITED,
          resourceType: 'invitation',
          resourceId: invitation.id,
          workspaceId: ctx.workspaceId,
          actorId: ctx.userId,
          metadata: { email, role: input.role },
          ipAddress: ctx.ipAddress,
          userAgent: ctx.userAgent,
        },
        tx,
      );
      return {
        id: invitation.id,
        email,
        role: invitation.role,
        expiresAt: invitation.expiresAt,
        // Returned only outside production so the flow is testable without email.
        ...(env.NODE_ENV !== 'production' && { token }),
      };
    });
  },

  listInvitations(ctx: ActorContext) {
    return invitationRepository.listPending(ctx.workspaceId);
  },

  async revokeInvitation(ctx: ActorContext, invitationId: string) {
    const { count } = await invitationRepository.revoke(ctx.workspaceId, invitationId);
    if (count === 0) throw AppError.notFound('Invitation');
    await auditService.record({
      action: AuditAction.INVITATION_REVOKED,
      resourceType: 'invitation',
      resourceId: invitationId,
      workspaceId: ctx.workspaceId,
      actorId: ctx.userId,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });
  },

  async previewInvitation(token: string) {
    const invitation = await invitationRepository.findValidByToken(sha256(token));
    if (!invitation) throw AppError.notFound('Invitation');
    return {
      workspaceName: invitation.workspace.name,
      email: invitation.email,
      role: invitation.role,
    };
  },

  async acceptInvitation(userId: string, token: string, meta: RequestMeta) {
    const invitation = await invitationRepository.findValidByToken(sha256(token));
    if (!invitation) throw AppError.badRequest('Invitation is invalid or has expired');
    const user = await userRepository.findById(userId);
    if (!user || user.email !== invitation.email) {
      throw AppError.forbidden('This invitation was sent to a different email address');
    }
    return prisma.$transaction(async (tx) => {
      if (!(await invitationRepository.markAccepted(invitation.id, tx))) {
        throw AppError.badRequest('Invitation has already been used');
      }
      const existing = await memberRepository.find(invitation.workspaceId, userId, tx);
      if (!existing) {
        await memberRepository.create(
          { workspaceId: invitation.workspaceId, userId, role: invitation.role },
          tx,
        );
      }
      await auditService.record(
        {
          action: AuditAction.USER_JOINED,
          resourceType: 'member',
          resourceId: userId,
          workspaceId: invitation.workspaceId,
          actorId: userId,
          metadata: { role: invitation.role, invitationId: invitation.id },
          ...meta,
        },
        tx,
      );
      return { workspaceId: invitation.workspaceId, role: existing?.role ?? invitation.role };
    });
  },
};
