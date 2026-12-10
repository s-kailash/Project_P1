import type { TokenType } from '@prisma/client';
import { prisma, type Db } from '../lib/prisma.js';

/** Public-safe user projection: never select password_hash unless needed. */
export const publicUserSelect = {
  id: true,
  email: true,
  name: true,
  emailVerifiedAt: true,
  createdAt: true,
} as const;

export const userRepository = {
  findByEmail(email: string, db: Db = prisma) {
    return db.user.findUnique({ where: { email } });
  },

  findById(id: string, db: Db = prisma) {
    return db.user.findUnique({ where: { id }, select: publicUserSelect });
  },

  create(data: { email: string; name: string; passwordHash: string }, db: Db = prisma) {
    return db.user.create({ data, select: publicUserSelect });
  },

  updatePassword(id: string, passwordHash: string, db: Db = prisma) {
    return db.user.update({ where: { id }, data: { passwordHash } });
  },

  markEmailVerified(id: string, db: Db = prisma) {
    return db.user.update({ where: { id }, data: { emailVerifiedAt: new Date() } });
  },
};

export const sessionRepository = {
  create(
    data: {
      userId: string;
      familyId: string;
      tokenHash: string;
      expiresAt: Date;
      userAgent?: string;
      ipAddress?: string;
    },
    db: Db = prisma,
  ) {
    return db.session.create({ data });
  },

  findByTokenHash(tokenHash: string, db: Db = prisma) {
    return db.session.findUnique({ where: { tokenHash } });
  },

  /**
   * Atomically revokes a session only if it is still active.
   * Returns true when this caller won the race (count === 1).
   */
  async revokeIfActive(id: string, replacedById: string | null, db: Db = prisma) {
    const { count } = await db.session.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: new Date(), replacedById },
    });
    return count === 1;
  },

  revokeFamily(familyId: string, db: Db = prisma) {
    return db.session.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  },

  revokeAllForUser(userId: string, db: Db = prisma) {
    return db.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  },

  deleteExpired(olderThan: Date, db: Db = prisma) {
    return db.session.deleteMany({ where: { expiresAt: { lt: olderThan } } });
  },
};

export const userTokenRepository = {
  create(
    data: { userId: string; type: TokenType; tokenHash: string; expiresAt: Date },
    db: Db = prisma,
  ) {
    return db.userToken.create({ data });
  },

  findValid(tokenHash: string, type: TokenType, db: Db = prisma) {
    return db.userToken.findFirst({
      where: { tokenHash, type, usedAt: null, expiresAt: { gt: new Date() } },
    });
  },

  /** Marks a token used only if it has not been used yet (single-use guarantee). */
  async consume(id: string, db: Db = prisma) {
    const { count } = await db.userToken.updateMany({
      where: { id, usedAt: null },
      data: { usedAt: new Date() },
    });
    return count === 1;
  },

  invalidateAll(userId: string, type: TokenType, db: Db = prisma) {
    return db.userToken.updateMany({
      where: { userId, type, usedAt: null },
      data: { usedAt: new Date() },
    });
  },

  deleteExpired(olderThan: Date, db: Db = prisma) {
    return db.userToken.deleteMany({ where: { expiresAt: { lt: olderThan } } });
  },
};
