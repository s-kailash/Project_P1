import type { Role } from '@prisma/client';
import { prisma, type Db } from '../lib/prisma.js';
import { publicUserSelect } from './user.repository.js';

export const workspaceRepository = {
  create(data: { name: string; slug: string; createdById: string }, db: Db = prisma) {
    return db.workspace.create({ data });
  },

  findById(id: string, db: Db = prisma) {
    return db.workspace.findUnique({ where: { id } });
  },

  update(id: string, data: { name?: string }, db: Db = prisma) {
    return db.workspace.update({ where: { id }, data });
  },

  listForUser(userId: string, db: Db = prisma) {
    return db.workspaceMember.findMany({
      where: { userId },
      include: { workspace: { select: { id: true, name: true, slug: true, createdAt: true } } },
      orderBy: { createdAt: 'asc' },
    });
  },

  /** Atomically allocates the next incident number for a workspace. */
  async nextIncidentNumber(workspaceId: string, db: Db) {
    const ws = await db.workspace.update({
      where: { id: workspaceId },
      data: { incidentCounter: { increment: 1 } },
      select: { incidentCounter: true },
    });
    return ws.incidentCounter;
  },
};

export const memberRepository = {
  find(workspaceId: string, userId: string, db: Db = prisma) {
    return db.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
    });
  },

  create(data: { workspaceId: string; userId: string; role: Role }, db: Db = prisma) {
    return db.workspaceMember.create({ data });
  },

  list(workspaceId: string, db: Db = prisma) {
    return db.workspaceMember.findMany({
      where: { workspaceId },
      include: { user: { select: publicUserSelect } },
      orderBy: { createdAt: 'asc' },
    });
  },

  listByRoles(workspaceId: string, roles: Role[], db: Db = prisma) {
    return db.workspaceMember.findMany({
      where: { workspaceId, role: { in: roles } },
      include: { user: { select: publicUserSelect } },
    });
  },

  updateRole(workspaceId: string, userId: string, role: Role, db: Db = prisma) {
    return db.workspaceMember.update({
      where: { workspaceId_userId: { workspaceId, userId } },
      data: { role },
    });
  },

  remove(workspaceId: string, userId: string, db: Db = prisma) {
    return db.workspaceMember.delete({ where: { workspaceId_userId: { workspaceId, userId } } });
  },

  countOwners(workspaceId: string, db: Db = prisma) {
    return db.workspaceMember.count({ where: { workspaceId, role: 'OWNER' } });
  },

  /** True if every id is a member of the workspace (tenant check for user references). */
  async allMembers(workspaceId: string, userIds: string[], db: Db = prisma) {
    if (userIds.length === 0) return true;
    const unique = [...new Set(userIds)];
    const count = await db.workspaceMember.count({
      where: { workspaceId, userId: { in: unique } },
    });
    return count === unique.length;
  },
};

export const invitationRepository = {
  create(
    data: {
      workspaceId: string;
      email: string;
      role: Role;
      tokenHash: string;
      invitedById: string;
      expiresAt: Date;
    },
    db: Db = prisma,
  ) {
    return db.invitation.create({ data });
  },

  findPending(workspaceId: string, email: string, db: Db = prisma) {
    return db.invitation.findFirst({
      where: {
        workspaceId,
        email,
        acceptedAt: null,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
    });
  },

  findValidByToken(tokenHash: string, db: Db = prisma) {
    return db.invitation.findFirst({
      where: { tokenHash, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      include: { workspace: { select: { id: true, name: true } } },
    });
  },

  listPending(workspaceId: string, db: Db = prisma) {
    return db.invitation.findMany({
      where: { workspaceId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
  },

  async markAccepted(id: string, db: Db = prisma) {
    const { count } = await db.invitation.updateMany({
      where: { id, acceptedAt: null },
      data: { acceptedAt: new Date() },
    });
    return count === 1;
  },

  revoke(workspaceId: string, id: string, db: Db = prisma) {
    return db.invitation.updateMany({
      where: { id, workspaceId, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  },
};
