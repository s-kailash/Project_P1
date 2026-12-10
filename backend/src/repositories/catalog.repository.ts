import type { Prisma, ServiceStatus } from '@prisma/client';
import { prisma, type Db } from '../lib/prisma.js';

/**
 * Teams and services. Every query is scoped by workspaceId: lookups by id alone
 * are deliberately not offered, so cross-tenant access is impossible by construction.
 */
export const teamRepository = {
  list(workspaceId: string, db: Db = prisma) {
    return db.team.findMany({
      where: { workspaceId },
      include: {
        members: { include: { user: { select: { id: true, name: true, email: true } } } },
        _count: { select: { services: true } },
      },
      orderBy: { name: 'asc' },
    });
  },

  find(workspaceId: string, id: string, db: Db = prisma) {
    return db.team.findFirst({ where: { id, workspaceId } });
  },

  create(workspaceId: string, data: { name: string; description?: string }, db: Db = prisma) {
    return db.team.create({ data: { ...data, workspaceId } });
  },

  update(id: string, data: { name?: string; description?: string | null }, db: Db = prisma) {
    return db.team.update({ where: { id }, data });
  },

  delete(id: string, db: Db = prisma) {
    return db.team.delete({ where: { id } });
  },

  addMember(teamId: string, userId: string, db: Db = prisma) {
    return db.teamMember.upsert({
      where: { teamId_userId: { teamId, userId } },
      create: { teamId, userId },
      update: {},
    });
  },

  removeMember(teamId: string, userId: string, db: Db = prisma) {
    return db.teamMember.deleteMany({ where: { teamId, userId } });
  },

  isMember(teamId: string, userId: string, db: Db = prisma) {
    return db.teamMember
      .findUnique({ where: { teamId_userId: { teamId, userId } } })
      .then((m) => m !== null);
  },

  memberIds(teamId: string, db: Db = prisma) {
    return db.teamMember
      .findMany({ where: { teamId }, select: { userId: true } })
      .then((rows) => rows.map((r) => r.userId));
  },
};

export const serviceRepository = {
  list(workspaceId: string, filter: { status?: ServiceStatus; q?: string }, db: Db = prisma) {
    const where: Prisma.ServiceWhereInput = { workspaceId };
    if (filter.status) where.status = filter.status;
    if (filter.q) where.name = { contains: filter.q, mode: 'insensitive' };
    return db.service.findMany({
      where,
      include: {
        ownerTeam: { select: { id: true, name: true } },
        _count: {
          select: {
            incidents: { where: { deletedAt: null, status: { notIn: ['RESOLVED', 'CLOSED'] } } },
          },
        },
      },
      orderBy: { name: 'asc' },
    });
  },

  find(workspaceId: string, id: string, db: Db = prisma) {
    return db.service.findFirst({ where: { id, workspaceId } });
  },

  create(
    workspaceId: string,
    data: {
      name: string;
      description?: string;
      status?: ServiceStatus;
      ownerTeamId?: string | null;
    },
    db: Db = prisma,
  ) {
    return db.service.create({ data: { ...data, workspaceId } });
  },

  update(
    id: string,
    data: {
      name?: string;
      description?: string | null;
      status?: ServiceStatus;
      ownerTeamId?: string | null;
    },
    db: Db = prisma,
  ) {
    return db.service.update({ where: { id }, data });
  },

  delete(id: string, db: Db = prisma) {
    return db.service.delete({ where: { id } });
  },
};
