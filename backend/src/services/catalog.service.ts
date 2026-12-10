import type { ServiceStatus } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { serviceRepository, teamRepository } from '../repositories/catalog.repository.js';
import { memberRepository } from '../repositories/workspace.repository.js';
import { outboxRepository } from '../repositories/governance.repository.js';
import { AppError } from '../utils/errors.js';
import type { ActorContext } from '../utils/context.js';
import { realtime } from '../websocket/index.js';
import { auditService, AuditAction } from './audit.service.js';

const auditMeta = (ctx: ActorContext) => ({
  workspaceId: ctx.workspaceId,
  actorId: ctx.userId,
  ipAddress: ctx.ipAddress,
  userAgent: ctx.userAgent,
});

async function assertTeamInWorkspace(ctx: ActorContext, teamId: string | null | undefined) {
  if (teamId && !(await teamRepository.find(ctx.workspaceId, teamId))) {
    throw AppError.badRequest('Team does not exist in this workspace');
  }
}

export const teamService = {
  async list(ctx: ActorContext) {
    const teams = await teamRepository.list(ctx.workspaceId);
    return teams.map(({ members, _count, ...t }) => ({
      ...t,
      serviceCount: _count.services,
      members: members.map((m) => m.user),
    }));
  },

  async create(ctx: ActorContext, data: { name: string; description?: string }) {
    return prisma.$transaction(async (tx) => {
      const team = await teamRepository.create(ctx.workspaceId, data, tx);
      await auditService.record(
        {
          action: AuditAction.TEAM_CREATED,
          resourceType: 'team',
          resourceId: team.id,
          metadata: data,
          ...auditMeta(ctx),
        },
        tx,
      );
      return team;
    });
  },

  async update(
    ctx: ActorContext,
    id: string,
    data: { name?: string; description?: string | null },
  ) {
    if (!(await teamRepository.find(ctx.workspaceId, id))) throw AppError.notFound('Team');
    return prisma.$transaction(async (tx) => {
      const team = await teamRepository.update(id, data, tx);
      await auditService.record(
        {
          action: AuditAction.TEAM_UPDATED,
          resourceType: 'team',
          resourceId: id,
          metadata: data,
          ...auditMeta(ctx),
        },
        tx,
      );
      return team;
    });
  },

  async remove(ctx: ActorContext, id: string) {
    const team = await teamRepository.find(ctx.workspaceId, id);
    if (!team) throw AppError.notFound('Team');
    await prisma.$transaction(async (tx) => {
      await teamRepository.delete(id, tx);
      await auditService.record(
        {
          action: AuditAction.TEAM_DELETED,
          resourceType: 'team',
          resourceId: id,
          metadata: { name: team.name },
          ...auditMeta(ctx),
        },
        tx,
      );
    });
  },

  async addMember(ctx: ActorContext, teamId: string, userId: string) {
    if (!(await teamRepository.find(ctx.workspaceId, teamId))) throw AppError.notFound('Team');
    if (!(await memberRepository.find(ctx.workspaceId, userId))) {
      throw AppError.badRequest('User is not a member of this workspace');
    }
    await teamRepository.addMember(teamId, userId);
  },

  async removeMember(ctx: ActorContext, teamId: string, userId: string) {
    if (!(await teamRepository.find(ctx.workspaceId, teamId))) throw AppError.notFound('Team');
    await teamRepository.removeMember(teamId, userId);
  },
};

export const serviceCatalog = {
  async list(ctx: ActorContext, filter: { status?: ServiceStatus; q?: string }) {
    const services = await serviceRepository.list(ctx.workspaceId, filter);
    return services.map(({ _count, ...s }) => ({ ...s, activeIncidents: _count.incidents }));
  },

  async get(ctx: ActorContext, id: string) {
    const service = await serviceRepository.find(ctx.workspaceId, id);
    if (!service) throw AppError.notFound('Service');
    return service;
  },

  async create(
    ctx: ActorContext,
    data: {
      name: string;
      description?: string;
      status?: ServiceStatus;
      ownerTeamId?: string | null;
    },
  ) {
    await assertTeamInWorkspace(ctx, data.ownerTeamId);
    const service = await prisma.$transaction(async (tx) => {
      const created = await serviceRepository.create(ctx.workspaceId, data, tx);
      await auditService.record(
        {
          action: AuditAction.SERVICE_CREATED,
          resourceType: 'service',
          resourceId: created.id,
          metadata: { name: created.name },
          ...auditMeta(ctx),
        },
        tx,
      );
      return created;
    });
    realtime.toWorkspace(ctx.workspaceId, 'service:changed', service);
    return service;
  },

  async update(
    ctx: ActorContext,
    id: string,
    data: {
      name?: string;
      description?: string | null;
      status?: ServiceStatus;
      ownerTeamId?: string | null;
    },
  ) {
    const existing = await serviceRepository.find(ctx.workspaceId, id);
    if (!existing) throw AppError.notFound('Service');
    await assertTeamInWorkspace(ctx, data.ownerTeamId);

    const service = await prisma.$transaction(async (tx) => {
      const updated = await serviceRepository.update(id, data, tx);
      await auditService.record(
        {
          action: AuditAction.SERVICE_UPDATED,
          resourceType: 'service',
          resourceId: id,
          metadata: { changes: data, previousStatus: existing.status },
          ...auditMeta(ctx),
        },
        tx,
      );
      if (data.status === 'DOWN' && existing.status !== 'DOWN') {
        await outboxRepository.add(
          {
            workspaceId: ctx.workspaceId,
            type: 'service.down',
            payload: {
              service: { id, name: updated.name, status: updated.status },
              actorId: ctx.userId,
            },
          },
          tx,
        );
      }
      return updated;
    });
    realtime.toWorkspace(ctx.workspaceId, 'service:changed', service);
    return service;
  },

  async remove(ctx: ActorContext, id: string) {
    const existing = await serviceRepository.find(ctx.workspaceId, id);
    if (!existing) throw AppError.notFound('Service');
    await prisma.$transaction(async (tx) => {
      await serviceRepository.delete(id, tx);
      await auditService.record(
        {
          action: AuditAction.SERVICE_DELETED,
          resourceType: 'service',
          resourceId: id,
          metadata: { name: existing.name },
          ...auditMeta(ctx),
        },
        tx,
      );
    });
  },
};
