import crypto from 'node:crypto';
import argon2 from 'argon2';
import { env, isTest } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import {
  sessionRepository,
  userRepository,
  userTokenRepository,
} from '../repositories/user.repository.js';
import { workspaceRepository } from '../repositories/workspace.repository.js';
import { outboxRepository } from '../repositories/governance.repository.js';
import { AppError } from '../utils/errors.js';
import { randomToken, sha256 } from '../utils/crypto.js';
import { signAccessToken } from '../utils/jwt.js';
import type { RequestMeta } from '../utils/context.js';
import { auditService, AuditAction } from './audit.service.js';

// OWASP-recommended Argon2id baseline (19 MiB, t=2). Cheaper params in tests only, for speed.
const ARGON2_OPTIONS = isTest
  ? { type: argon2.argon2id, memoryCost: 1024, timeCost: 2, parallelism: 1 }
  : { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 };
const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;
/** Window in which a just-rotated refresh token may be replayed (concurrent tabs). */
const REFRESH_REUSE_GRACE_MS = 30 * 1000;

// Precomputed hash so login takes the same time whether or not the email exists
// (prevents user enumeration via response timing).
const dummyHashPromise = argon2.hash('dummy-password-for-timing', ARGON2_OPTIONS);

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

const normalizeEmail = (email: string) => email.trim().toLowerCase();

async function issueSession(
  userId: string,
  meta: RequestMeta,
  familyId: string = crypto.randomUUID(),
) {
  const refreshToken = randomToken(48);
  const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
  const session = await sessionRepository.create({
    userId,
    familyId,
    tokenHash: sha256(refreshToken),
    expiresAt,
    userAgent: meta.userAgent,
    ipAddress: meta.ipAddress,
  });
  return {
    session,
    tokens: {
      accessToken: signAccessToken(userId, session.id),
      refreshToken,
      refreshExpiresAt: expiresAt,
    } satisfies IssuedTokens,
  };
}

async function queueVerificationEmail(user: { id: string; email: string; name: string }) {
  const token = randomToken();
  await prisma.$transaction(async (tx) => {
    await userTokenRepository.invalidateAll(user.id, 'EMAIL_VERIFICATION', tx);
    await userTokenRepository.create(
      {
        userId: user.id,
        type: 'EMAIL_VERIFICATION',
        tokenHash: sha256(token),
        expiresAt: new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS),
      },
      tx,
    );
    await outboxRepository.add(
      {
        type: 'email.send',
        payload: {
          template: 'verify-email',
          to: user.email,
          data: { name: user.name, url: `${env.APP_URL}/verify-email?token=${token}` },
        },
      },
      tx,
    );
  });
}

export const authService = {
  async register(input: { email: string; password: string; name: string }, meta: RequestMeta) {
    const email = normalizeEmail(input.email);
    if (await userRepository.findByEmail(email)) {
      throw AppError.conflict('An account with this email already exists', 'EMAIL_TAKEN');
    }
    const passwordHash = await argon2.hash(input.password, ARGON2_OPTIONS);
    const user = await userRepository.create({ email, name: input.name.trim(), passwordHash });
    await auditService.record({
      action: AuditAction.USER_REGISTERED,
      resourceType: 'user',
      resourceId: user.id,
      actorId: user.id,
      ...meta,
    });
    await queueVerificationEmail(user);
    const { tokens } = await issueSession(user.id, meta);
    return { user, tokens };
  },

  async login(input: { email: string; password: string }, meta: RequestMeta) {
    const email = normalizeEmail(input.email);
    const user = await userRepository.findByEmail(email);
    const valid = user
      ? await argon2.verify(user.passwordHash, input.password)
      : await argon2.verify(await dummyHashPromise, input.password).then(() => false);

    if (!user || !valid) {
      if (user) {
        await auditService.record({
          action: AuditAction.LOGIN_FAILED,
          resourceType: 'user',
          resourceId: user.id,
          actorId: user.id,
          ...meta,
        });
      }
      // Same message for unknown email and wrong password.
      throw AppError.unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
    }
    if (env.REQUIRE_EMAIL_VERIFICATION && !user.emailVerifiedAt) {
      throw new AppError(403, 'EMAIL_NOT_VERIFIED', 'Please verify your email address first');
    }

    // Transparently upgrade hashes if parameters were strengthened.
    if (argon2.needsRehash(user.passwordHash, ARGON2_OPTIONS)) {
      await userRepository.updatePassword(
        user.id,
        await argon2.hash(input.password, ARGON2_OPTIONS),
      );
    }

    const { tokens } = await issueSession(user.id, meta);
    await auditService.record({
      action: AuditAction.LOGIN,
      resourceType: 'user',
      resourceId: user.id,
      actorId: user.id,
      ...meta,
    });
    const publicUser = await userRepository.findById(user.id);
    return { user: publicUser!, tokens };
  },

  /**
   * Refresh-token rotation with reuse detection:
   *  - every refresh revokes the presented token and issues a new one in the same family;
   *  - presenting an already-rotated token (outside a short grace window for concurrent
   *    tabs) means the token was stolen, so the whole family is revoked.
   */
  async refresh(refreshToken: string, meta: RequestMeta): Promise<IssuedTokens> {
    const session = await sessionRepository.findByTokenHash(sha256(refreshToken));
    if (!session) throw AppError.unauthorized('Invalid refresh token', 'INVALID_REFRESH_TOKEN');

    if (session.expiresAt <= new Date()) {
      throw AppError.unauthorized('Refresh token expired', 'INVALID_REFRESH_TOKEN');
    }

    if (session.revokedAt) {
      // Revoked by logout / password reset / an earlier reuse detection: just reject.
      if (!session.replacedById) {
        throw AppError.unauthorized('Session has been revoked', 'INVALID_REFRESH_TOKEN');
      }
      const familyStillActive =
        (await prisma.session.count({ where: { familyId: session.familyId, revokedAt: null } })) >
        0;
      const rotatedRecently =
        familyStillActive && Date.now() - session.revokedAt.getTime() < REFRESH_REUSE_GRACE_MS;
      if (!familyStillActive) {
        throw AppError.unauthorized('Session has been revoked', 'INVALID_REFRESH_TOKEN');
      }
      if (!rotatedRecently) {
        await sessionRepository.revokeFamily(session.familyId);
        await auditService.record({
          action: AuditAction.REFRESH_TOKEN_REUSE,
          resourceType: 'session',
          resourceId: session.id,
          actorId: session.userId,
          ...meta,
        });
        logger.warn(
          { userId: session.userId, familyId: session.familyId },
          'refresh token reuse detected',
        );
        throw AppError.unauthorized('Session has been revoked', 'INVALID_REFRESH_TOKEN');
      }
      const { tokens } = await issueSession(session.userId, meta, session.familyId);
      return tokens;
    }

    const { session: next, tokens } = await issueSession(session.userId, meta, session.familyId);
    const won = await sessionRepository.revokeIfActive(session.id, next.id);
    if (!won) {
      // A concurrent request rotated it first; ours is still a valid sibling in the family.
      logger.debug({ sessionId: session.id }, 'concurrent refresh');
    }
    return tokens;
  },

  async logout(refreshToken: string | undefined, meta: RequestMeta) {
    if (!refreshToken) return;
    const session = await sessionRepository.findByTokenHash(sha256(refreshToken));
    if (!session) return;
    await sessionRepository.revokeFamily(session.familyId);
    await auditService.record({
      action: AuditAction.LOGOUT,
      resourceType: 'session',
      resourceId: session.id,
      actorId: session.userId,
      ...meta,
    });
  },

  async me(userId: string) {
    const user = await userRepository.findById(userId);
    if (!user) throw AppError.unauthorized();
    const memberships = await workspaceRepository.listForUser(userId);
    return {
      user,
      workspaces: memberships.map((m) => ({ ...m.workspace, role: m.role })),
    };
  },

  async resendVerification(userId: string) {
    const user = await userRepository.findById(userId);
    if (!user) throw AppError.unauthorized();
    if (user.emailVerifiedAt)
      throw AppError.conflict('Email is already verified', 'ALREADY_VERIFIED');
    await queueVerificationEmail(user);
  },

  async verifyEmail(token: string, meta: RequestMeta) {
    const record = await userTokenRepository.findValid(sha256(token), 'EMAIL_VERIFICATION');
    if (!record) throw AppError.badRequest('Verification link is invalid or has expired');
    await prisma.$transaction(async (tx) => {
      if (!(await userTokenRepository.consume(record.id, tx))) {
        throw AppError.badRequest('Verification link has already been used');
      }
      await userRepository.markEmailVerified(record.userId, tx);
      await auditService.record(
        {
          action: AuditAction.EMAIL_VERIFIED,
          resourceType: 'user',
          resourceId: record.userId,
          actorId: record.userId,
          ...meta,
        },
        tx,
      );
    });
  },

  /** Always succeeds from the caller's perspective, so it cannot be used to probe emails. */
  async forgotPassword(emailInput: string) {
    const user = await userRepository.findByEmail(normalizeEmail(emailInput));
    if (!user) return;
    const token = randomToken();
    await prisma.$transaction(async (tx) => {
      await userTokenRepository.invalidateAll(user.id, 'PASSWORD_RESET', tx);
      await userTokenRepository.create(
        {
          userId: user.id,
          type: 'PASSWORD_RESET',
          tokenHash: sha256(token),
          expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MS),
        },
        tx,
      );
      await outboxRepository.add(
        {
          type: 'email.send',
          payload: {
            template: 'reset-password',
            to: user.email,
            data: { name: user.name, url: `${env.APP_URL}/reset-password?token=${token}` },
          },
        },
        tx,
      );
    });
  },

  async resetPassword(token: string, password: string, meta: RequestMeta) {
    const record = await userTokenRepository.findValid(sha256(token), 'PASSWORD_RESET');
    if (!record) throw AppError.badRequest('Reset link is invalid or has expired');
    const passwordHash = await argon2.hash(password, ARGON2_OPTIONS);
    await prisma.$transaction(async (tx) => {
      if (!(await userTokenRepository.consume(record.id, tx))) {
        throw AppError.badRequest('Reset link has already been used');
      }
      await userRepository.updatePassword(record.userId, passwordHash, tx);
      // Resetting a password signs the user out everywhere.
      await sessionRepository.revokeAllForUser(record.userId, tx);
      await auditService.record(
        {
          action: AuditAction.PASSWORD_RESET,
          resourceType: 'user',
          resourceId: record.userId,
          actorId: record.userId,
          ...meta,
        },
        tx,
      );
    });
  },
};
