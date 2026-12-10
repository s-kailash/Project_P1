import type { Prisma } from '@prisma/client';
import { type Incident, type IncidentStatus, type Severity } from '@prisma/client';
import { prisma, type Db } from '../lib/prisma.js';
import {
  commentRepository,
  incidentEventRepository,
  incidentRepository,
  type IncidentFilter,
} from '../repositories/incident.repository.js';
import { serviceRepository, teamRepository } from '../repositories/catalog.repository.js';
import { memberRepository, workspaceRepository } from '../repositories/workspace.repository.js';
import { outboxRepository } from '../repositories/governance.repository.js';
import { AppError } from '../utils/errors.js';
import { hasPermission } from '../utils/permissions.js';
import type { ActorContext } from '../utils/context.js';
import { paginated, toSkipTake, type Pagination } from '../utils/pagination.js';
import { realtime } from '../websocket/index.js';
import { cacheKeys, invalidate } from '../lib/cache.js';
import { auditService, AuditAction } from './audit.service.js';
import { canTransition, lifecycleTimestamps } from './incidentStateMachine.js';

export const IncidentEventType = {
  CREATED: 'CREATED',
  STATUS_CHANGED: 'STATUS_CHANGED',
  SEVERITY_CHANGED: 'SEVERITY_CHANGED',
  FIELD_UPDATED: 'FIELD_UPDATED',
  SERVICE_CHANGED: 'SERVICE_CHANGED',
  TEAM_ASSIGNED: 'TEAM_ASSIGNED',
  ASSIGNEE_CHANGED: 'ASSIGNEE_CHANGED',
  TAGS_CHANGED: 'TAGS_CHANGED',
  RESPONDER_ADDED: 'RESPONDER_ADDED',
  RESPONDER_REMOVED: 'RESPONDER_REMOVED',
  COMMENT_ADDED: 'COMMENT_ADDED',
  ATTACHMENT_ADDED: 'ATTACHMENT_ADDED',
  ATTACHMENT_REMOVED: 'ATTACHMENT_REMOVED',
} as const;

type IncidentWithResponders = Incident & { responders: { userId: string }[] };

export interface CreateIncidentInput {
  title: string;
  description?: string;
  severity: Severity;
  serviceId?: string | null;
  teamId?: string | null;
  assigneeId?: string | null;
  tags?: string[];
}

export type UpdateIncidentInput = Partial<CreateIncidentInput> & { status?: IncidentStatus };

export interface ListIncidentsQuery extends Pagination {
  status?: IncidentStatus[];
  severity?: Severity[];
  serviceId?: string;
  teamId?: string;
  assigneeId?: string;
  from?: Date;
  to?: Date;
  q?: string;
  sort: Prisma.IncidentOrderByWithRelationInput;
}

/** Minimal, stable representation used in webhook and notification payloads. */
function snapshot(i: Incident) {
  return {
    id: i.id,
    number: i.number,
    title: i.title,
    severity: i.severity,
    status: i.status,
    serviceId: i.serviceId,
    teamId: i.teamId,
    assigneeId: i.assigneeId,
    tags: i.tags,
    createdAt: i.createdAt,
    resolvedAt: i.resolvedAt,
  };
}

/** Attaches user summaries (assignee, creator, responders) using a single query. */
async function hydrateUsers<
  T extends { assigneeId: string | null; createdById: string; responders?: { userId: string }[] },
>(incidents: T[]) {
  const ids = new Set<string>();
  for (const i of incidents) {
    if (i.assigneeId) ids.add(i.assigneeId);
    ids.add(i.createdById);
    i.responders?.forEach((r) => ids.add(r.userId));
  }
  const users = await prisma.user.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, name: true, email: true },
  });
  const byId = new Map(users.map((u) => [u.id, u]));
  return incidents.map((i) => ({
    ...i,
    assignee: i.assigneeId ? (byId.get(i.assigneeId) ?? null) : null,
    createdBy: byId.get(i.createdById) ?? null,
    ...(i.responders && {
      responders: i.responders.map((r) => ({ ...r, user: byId.get(r.userId) ?? null })),
    }),
  }));
}

/**
 * Validates that every referenced entity belongs to the caller's workspace.
 * This is the critical tenant-isolation check for foreign keys supplied by clients.
 */
async function assertReferences(ctx: ActorContext, input: Partial<CreateIncidentInput>, db: Db) {
  if (input.serviceId && !(await serviceRepository.find(ctx.workspaceId, input.serviceId, db))) {
    throw AppError.badRequest('Service does not exist in this workspace');
  }
  if (input.teamId && !(await teamRepository.find(ctx.workspaceId, input.teamId, db))) {
    throw AppError.badRequest('Team does not exist in this workspace');
  }
  if (input.assigneeId && !(await memberRepository.find(ctx.workspaceId, input.assigneeId, db))) {
    throw AppError.badRequest('Assignee is not a member of this workspace');
  }
}

/**
 * ENGINEERs may modify only incidents in their scope: ones they created, are assigned to,
 * are responding to, or that belong to one of their teams. MANAGER and above may modify any.
 */
async function canModify(ctx: ActorContext, incident: IncidentWithResponders, db: Db = prisma) {
  if (hasPermission(ctx.role, 'incident:update:any')) return true;
  if (!hasPermission(ctx.role, 'incident:update')) return false;
  if (incident.createdById === ctx.userId || incident.assigneeId === ctx.userId) return true;
  if (incident.responders.some((r) => r.userId === ctx.userId)) return true;
  if (incident.teamId && (await teamRepository.isMember(incident.teamId, ctx.userId, db)))
    return true;
  return false;
}

async function requireModifiable(ctx: ActorContext, id: string, db: Db = prisma) {
  const incident = await incidentRepository.find(ctx.workspaceId, id, db);
  if (!incident) throw AppError.notFound('Incident');
  if (!(await canModify(ctx, incident, db))) {
    throw AppError.forbidden('This incident is outside your scope');
  }
  return incident;
}

/** Row lock so concurrent updates to one incident serialize (no lost updates). */
async function lockIncident(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM incidents WHERE id = ${id}::uuid FOR UPDATE`;
}

function afterIncidentChange(workspaceId: string, incidentId: string, payload: unknown) {
  realtime.toIncident(incidentId, 'incident:updated', payload);
  realtime.toWorkspace(workspaceId, 'incident:changed', { id: incidentId });
  void invalidate(cacheKeys.analytics(workspaceId));
}

export const incidentService = {
  async list(ctx: ActorContext, query: ListIncidentsQuery) {
    const { page, limit, q, sort, ...filters } = query;
    const filter: IncidentFilter = { ...filters };
    if (q) filter.ids = await incidentRepository.searchIds(ctx.workspaceId, q);
    const { rows, total } = await incidentRepository.list(ctx.workspaceId, filter, {
      ...toSkipTake({ page, limit }),
      orderBy: sort,
    });
    return paginated(await hydrateUsers(rows), total, { page, limit });
  },

  async get(ctx: ActorContext, id: string) {
    const incident = await incidentRepository.find(ctx.workspaceId, id);
    if (!incident) throw AppError.notFound('Incident');
    const [hydrated] = await hydrateUsers([incident]);
    return { ...hydrated!, canModify: await canModify(ctx, incident) };
  },

  async create(ctx: ActorContext, input: CreateIncidentInput) {
    if (
      input.assigneeId &&
      input.assigneeId !== ctx.userId &&
      !hasPermission(ctx.role, 'incident:assign')
    ) {
      throw AppError.forbidden('You can only assign incidents to yourself');
    }
    const incident = await prisma.$transaction(async (tx) => {
      await assertReferences(ctx, input, tx);
      const number = await workspaceRepository.nextIncidentNumber(ctx.workspaceId, tx);
      const created = await incidentRepository.create(
        {
          workspaceId: ctx.workspaceId,
          number,
          title: input.title,
          description: input.description ?? '',
          severity: input.severity,
          serviceId: input.serviceId ?? null,
          teamId: input.teamId ?? null,
          assigneeId: input.assigneeId ?? null,
          tags: input.tags ?? [],
          createdById: ctx.userId,
        },
        tx,
      );
      await incidentEventRepository.append(
        {
          incidentId: created.id,
          workspaceId: ctx.workspaceId,
          actorId: ctx.userId,
          eventType: IncidentEventType.CREATED,
          metadata: { severity: created.severity, title: created.title },
        },
        tx,
      );
      await outboxRepository.add(
        {
          workspaceId: ctx.workspaceId,
          type: 'incident.created',
          payload: { incident: snapshot(created), actorId: ctx.userId },
        },
        tx,
      );
      await auditService.record(
        {
          action: AuditAction.INCIDENT_CREATED,
          resourceType: 'incident',
          resourceId: created.id,
          workspaceId: ctx.workspaceId,
          actorId: ctx.userId,
          metadata: { number, severity: created.severity },
          ipAddress: ctx.ipAddress,
          userAgent: ctx.userAgent,
        },
        tx,
      );
      return created;
    });
    const [dto] = await hydrateUsers([incident]);
    afterIncidentChange(ctx.workspaceId, incident.id, dto);
    return dto!;
  },

  async update(ctx: ActorContext, id: string, input: UpdateIncidentInput) {
    const result = await prisma.$transaction(async (tx) => {
      await lockIncident(tx, id);
      const current = await requireModifiable(ctx, id, tx);
      await assertReferences(ctx, input, tx);

      const data: Prisma.IncidentUncheckedUpdateInput = {};
      const events: { eventType: string; metadata: Prisma.InputJsonObject }[] = [];

      if (input.title !== undefined && input.title !== current.title) {
        data.title = input.title;
        events.push({
          eventType: IncidentEventType.FIELD_UPDATED,
          metadata: { field: 'title', from: current.title, to: input.title },
        });
      }
      if (input.description !== undefined && input.description !== current.description) {
        data.description = input.description;
        events.push({
          eventType: IncidentEventType.FIELD_UPDATED,
          metadata: { field: 'description' },
        });
      }
      if (input.severity && input.severity !== current.severity) {
        data.severity = input.severity;
        events.push({
          eventType: IncidentEventType.SEVERITY_CHANGED,
          metadata: { from: current.severity, to: input.severity },
        });
      }
      if (input.status && input.status !== current.status) {
        if (!canTransition(current.status, input.status)) {
          throw AppError.conflict(
            `Cannot change status from ${current.status} to ${input.status}`,
            'INVALID_STATUS_TRANSITION',
          );
        }
        Object.assign(data, {
          status: input.status,
          ...lifecycleTimestamps(current, input.status),
        });
        events.push({
          eventType: IncidentEventType.STATUS_CHANGED,
          metadata: { from: current.status, to: input.status },
        });
      }
      if (input.serviceId !== undefined && input.serviceId !== current.serviceId) {
        data.serviceId = input.serviceId;
        events.push({
          eventType: IncidentEventType.SERVICE_CHANGED,
          metadata: { from: current.serviceId, to: input.serviceId },
        });
      }
      if (input.teamId !== undefined && input.teamId !== current.teamId) {
        if (!hasPermission(ctx.role, 'incident:assign')) {
          throw AppError.forbidden('You do not have permission to reassign teams');
        }
        const team = input.teamId
          ? await teamRepository.find(ctx.workspaceId, input.teamId, tx)
          : null;
        data.teamId = input.teamId;
        events.push({
          eventType: IncidentEventType.TEAM_ASSIGNED,
          metadata: { teamId: input.teamId, teamName: team?.name ?? null },
        });
      }
      if (input.assigneeId !== undefined && input.assigneeId !== current.assigneeId) {
        // Engineers may take or release an incident themselves; reassigning others requires incident:assign.
        const selfService =
          input.assigneeId === ctx.userId ||
          (input.assigneeId === null && current.assigneeId === ctx.userId);
        if (!selfService && !hasPermission(ctx.role, 'incident:assign')) {
          throw AppError.forbidden('You can only assign incidents to yourself');
        }
        data.assigneeId = input.assigneeId;
        events.push({
          eventType: IncidentEventType.ASSIGNEE_CHANGED,
          metadata: { from: current.assigneeId, to: input.assigneeId },
        });
      }
      if (input.tags !== undefined) {
        const next = [...new Set(input.tags)].sort();
        if (next.join('\u0000') !== [...current.tags].sort().join('\u0000')) {
          data.tags = next;
          events.push({
            eventType: IncidentEventType.TAGS_CHANGED,
            metadata: { from: current.tags, to: next },
          });
        }
      }

      if (events.length === 0) return { incident: current, events: [] };

      const updated = await incidentRepository.update(id, data, tx);
      const createdEvents = [];
      for (const e of events) {
        createdEvents.push(
          await incidentEventRepository.append(
            { incidentId: id, workspaceId: ctx.workspaceId, actorId: ctx.userId, ...e },
            tx,
          ),
        );
      }
      await outboxRepository.add(
        {
          workspaceId: ctx.workspaceId,
          type: 'incident.updated',
          payload: { incident: snapshot(updated), changes: events, actorId: ctx.userId },
        },
        tx,
      );
      if (data.status === 'RESOLVED') {
        await outboxRepository.add(
          {
            workspaceId: ctx.workspaceId,
            type: 'incident.resolved',
            payload: { incident: snapshot(updated), actorId: ctx.userId },
          },
          tx,
        );
      }
      await auditService.record(
        {
          action: AuditAction.INCIDENT_UPDATED,
          resourceType: 'incident',
          resourceId: id,
          workspaceId: ctx.workspaceId,
          actorId: ctx.userId,
          metadata: { changes: events.map((e) => e.eventType) },
          ipAddress: ctx.ipAddress,
          userAgent: ctx.userAgent,
        },
        tx,
      );
      return { incident: updated, events: createdEvents };
    });

    const [dto] = await hydrateUsers([result.incident]);
    const response = { ...dto!, canModify: await canModify(ctx, result.incident) };
    if (result.events.length > 0) {
      afterIncidentChange(ctx.workspaceId, id, dto);
      for (const event of result.events) realtime.toIncident(id, 'incident:event', event);
    }
    return response;
  },

  async remove(ctx: ActorContext, id: string) {
    const incident = await incidentRepository.find(ctx.workspaceId, id);
    if (!incident) throw AppError.notFound('Incident');
    await prisma.$transaction(async (tx) => {
      await incidentRepository.softDelete(id, tx);
      await auditService.record(
        {
          action: AuditAction.INCIDENT_DELETED,
          resourceType: 'incident',
          resourceId: id,
          workspaceId: ctx.workspaceId,
          actorId: ctx.userId,
          metadata: { number: incident.number, title: incident.title },
          ipAddress: ctx.ipAddress,
          userAgent: ctx.userAgent,
        },
        tx,
      );
    });
    realtime.toWorkspace(ctx.workspaceId, 'incident:changed', { id, deleted: true });
    void invalidate(cacheKeys.analytics(ctx.workspaceId));
  },

  async timeline(ctx: ActorContext, id: string) {
    const incident = await incidentRepository.find(ctx.workspaceId, id);
    if (!incident) throw AppError.notFound('Incident');
    const events = await incidentEventRepository.list(id);
    const actorIds = [...new Set(events.map((e) => e.actorId).filter((x): x is string => !!x))];
    const actors = await prisma.user.findMany({
      where: { id: { in: actorIds } },
      select: { id: true, name: true },
    });
    const byId = new Map(actors.map((a) => [a.id, a]));
    return events.map((e) => ({ ...e, actor: e.actorId ? (byId.get(e.actorId) ?? null) : null }));
  },

  async addResponder(ctx: ActorContext, id: string, userId: string) {
    await requireModifiable(ctx, id);
    if (!(await memberRepository.find(ctx.workspaceId, userId))) {
      throw AppError.badRequest('User is not a member of this workspace');
    }
    const event = await prisma.$transaction(async (tx) => {
      if (await incidentRepository.isResponder(id, userId, tx)) return null;
      await incidentRepository.addResponder(id, userId, tx);
      return incidentEventRepository.append(
        {
          incidentId: id,
          workspaceId: ctx.workspaceId,
          actorId: ctx.userId,
          eventType: IncidentEventType.RESPONDER_ADDED,
          metadata: { userId },
        },
        tx,
      );
    });
    if (event) {
      realtime.toIncident(id, 'incident:event', event);
      realtime.toIncident(id, 'incident:updated', { id });
    }
    return this.get(ctx, id);
  },

  async removeResponder(ctx: ActorContext, id: string, userId: string) {
    await requireModifiable(ctx, id);
    const event = await prisma.$transaction(async (tx) => {
      const { count } = await incidentRepository.removeResponder(id, userId, tx);
      if (count === 0) return null;
      return incidentEventRepository.append(
        {
          incidentId: id,
          workspaceId: ctx.workspaceId,
          actorId: ctx.userId,
          eventType: IncidentEventType.RESPONDER_REMOVED,
          metadata: { userId },
        },
        tx,
      );
    });
    if (event) {
      realtime.toIncident(id, 'incident:event', event);
      realtime.toIncident(id, 'incident:updated', { id });
    }
    return this.get(ctx, id);
  },

  // ─── Comments ──────────────────────────────────────────────────────────────

  async listComments(ctx: ActorContext, id: string) {
    const incident = await incidentRepository.find(ctx.workspaceId, id);
    if (!incident) throw AppError.notFound('Incident');
    const comments = await commentRepository.list(id);
    const authors = await prisma.user.findMany({
      where: { id: { in: [...new Set(comments.map((c) => c.authorId))] } },
      select: { id: true, name: true, email: true },
    });
    const byId = new Map(authors.map((a) => [a.id, a]));
    return comments.map((c) => ({ ...c, author: byId.get(c.authorId) ?? null }));
  },

  async addComment(ctx: ActorContext, id: string, content: string) {
    const incident = await incidentRepository.find(ctx.workspaceId, id);
    if (!incident) throw AppError.notFound('Incident');
    const { comment, event } = await prisma.$transaction(async (tx) => {
      const comment = await commentRepository.create(
        { incidentId: id, workspaceId: ctx.workspaceId, authorId: ctx.userId, content },
        tx,
      );
      const event = await incidentEventRepository.append(
        {
          incidentId: id,
          workspaceId: ctx.workspaceId,
          actorId: ctx.userId,
          eventType: IncidentEventType.COMMENT_ADDED,
          metadata: { commentId: comment.id, excerpt: content.slice(0, 140) },
        },
        tx,
      );
      await outboxRepository.add(
        {
          workspaceId: ctx.workspaceId,
          type: 'incident.comment.created',
          payload: {
            incident: snapshot(incident),
            comment: { id: comment.id, content },
            actorId: ctx.userId,
          },
        },
        tx,
      );
      return { comment, event };
    });
    const author = await prisma.user.findUnique({
      where: { id: ctx.userId },
      select: { id: true, name: true, email: true },
    });
    const dto = { ...comment, author };
    realtime.toIncident(id, 'incident:comment', dto);
    realtime.toIncident(id, 'incident:event', event);
    return dto;
  },

  /** Exposed for the attachment service. */
  requireModifiable,
};
