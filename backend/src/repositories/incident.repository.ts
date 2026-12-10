import { Prisma, type IncidentStatus, type Severity } from '@prisma/client';
import { prisma, type Db } from '../lib/prisma.js';

const userSummary = { select: { id: true, name: true, email: true } } as const;

export const incidentListInclude = {
  service: { select: { id: true, name: true, status: true } },
  team: { select: { id: true, name: true } },
} satisfies Prisma.IncidentInclude;

export const incidentDetailInclude = {
  ...incidentListInclude,
  responders: { select: { userId: true, addedAt: true }, orderBy: { addedAt: 'asc' } },
  _count: { select: { comments: true, attachments: true } },
} satisfies Prisma.IncidentInclude;

export interface IncidentFilter {
  status?: IncidentStatus[];
  severity?: Severity[];
  serviceId?: string;
  teamId?: string;
  assigneeId?: string;
  from?: Date;
  to?: Date;
  ids?: string[];
}

function buildWhere(workspaceId: string, f: IncidentFilter): Prisma.IncidentWhereInput {
  const where: Prisma.IncidentWhereInput = { workspaceId, deletedAt: null };
  if (f.status?.length) where.status = { in: f.status };
  if (f.severity?.length) where.severity = { in: f.severity };
  if (f.serviceId) where.serviceId = f.serviceId;
  if (f.teamId) where.teamId = f.teamId;
  if (f.assigneeId) where.assigneeId = f.assigneeId;
  if (f.from || f.to) where.createdAt = { gte: f.from, lte: f.to };
  if (f.ids) where.id = { in: f.ids };
  return where;
}

/** Escapes LIKE wildcards so user input is matched literally. */
function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export const incidentRepository = {
  async list(
    workspaceId: string,
    filter: IncidentFilter,
    opts: { skip: number; take: number; orderBy: Prisma.IncidentOrderByWithRelationInput },
    db: Db = prisma,
  ) {
    const where = buildWhere(workspaceId, filter);
    const [rows, total] = await Promise.all([
      db.incident.findMany({
        where,
        include: incidentListInclude,
        orderBy: [opts.orderBy, { id: 'asc' }], // stable ordering for pagination
        skip: opts.skip,
        take: opts.take,
      }),
      db.incident.count({ where }),
    ]);
    return { rows, total };
  },

  /**
   * PostgreSQL full-text search over titles, descriptions and comments, scoped to one
   * workspace. Uses the GIN-indexed generated tsvector columns; a literal ILIKE on the
   * title catches partial words that stemming would miss.
   */
  async searchIds(workspaceId: string, query: string, db: Db = prisma): Promise<string[]> {
    const like = `%${escapeLike(query)}%`;
    const rows = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT i.id
      FROM incidents i
      WHERE i.workspace_id = ${workspaceId}::uuid
        AND i.deleted_at IS NULL
        AND (
          i.search_vector @@ websearch_to_tsquery('english', ${query})
          OR i.title ILIKE ${like}
          OR EXISTS (
            SELECT 1 FROM comments c
            WHERE c.incident_id = i.id
              AND c.search_vector @@ websearch_to_tsquery('english', ${query})
          )
        )
      LIMIT 1000
    `);
    return rows.map((r) => r.id);
  },

  find(workspaceId: string, id: string, db: Db = prisma) {
    return db.incident.findFirst({
      where: { id, workspaceId, deletedAt: null },
      include: incidentDetailInclude,
    });
  },

  create(data: Prisma.IncidentUncheckedCreateInput, db: Db = prisma) {
    return db.incident.create({ data, include: incidentDetailInclude });
  },

  update(id: string, data: Prisma.IncidentUncheckedUpdateInput, db: Db = prisma) {
    return db.incident.update({ where: { id }, data, include: incidentDetailInclude });
  },

  softDelete(id: string, db: Db = prisma) {
    return db.incident.update({ where: { id }, data: { deletedAt: new Date() } });
  },

  addResponder(incidentId: string, userId: string, db: Db = prisma) {
    return db.incidentResponder.upsert({
      where: { incidentId_userId: { incidentId, userId } },
      create: { incidentId, userId },
      update: {},
    });
  },

  removeResponder(incidentId: string, userId: string, db: Db = prisma) {
    return db.incidentResponder.deleteMany({ where: { incidentId, userId } });
  },

  isResponder(incidentId: string, userId: string, db: Db = prisma) {
    return db.incidentResponder
      .findUnique({ where: { incidentId_userId: { incidentId, userId } } })
      .then((r) => r !== null);
  },
};

export const incidentEventRepository = {
  append(
    data: {
      incidentId: string;
      workspaceId: string;
      actorId: string | null;
      eventType: string;
      metadata?: Prisma.InputJsonValue;
    },
    db: Db = prisma,
  ) {
    return db.incidentEvent.create({ data: { ...data, metadata: data.metadata ?? {} } });
  },

  list(incidentId: string, db: Db = prisma) {
    return db.incidentEvent.findMany({ where: { incidentId }, orderBy: { createdAt: 'asc' } });
  },
};

export const commentRepository = {
  create(
    data: { incidentId: string; workspaceId: string; authorId: string; content: string },
    db: Db = prisma,
  ) {
    return db.comment.create({ data });
  },

  list(incidentId: string, db: Db = prisma) {
    return db.comment.findMany({ where: { incidentId }, orderBy: { createdAt: 'asc' } });
  },
};

export const attachmentRepository = {
  create(data: Prisma.AttachmentUncheckedCreateInput, db: Db = prisma) {
    return db.attachment.create({ data });
  },

  list(incidentId: string, db: Db = prisma) {
    return db.attachment.findMany({ where: { incidentId }, orderBy: { createdAt: 'desc' } });
  },

  find(workspaceId: string, incidentId: string, id: string, db: Db = prisma) {
    return db.attachment.findFirst({ where: { id, incidentId, workspaceId } });
  },

  delete(id: string, db: Db = prisma) {
    return db.attachment.delete({ where: { id } });
  },

  setChecksum(id: string, checksum: string, db: Db = prisma) {
    return db.attachment.updateMany({ where: { id }, data: { checksum } });
  },
};

export const userSummarySelect = userSummary;
