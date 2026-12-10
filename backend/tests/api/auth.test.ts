import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/lib/prisma.js';
import { api, PASSWORD, registerUser, resetDb } from '../helpers.js';

const refresh = (cookie: string) =>
  api()
    .post('/api/v1/auth/refresh')
    .set('Cookie', cookie)
    .set('X-Requested-With', 'XMLHttpRequest');

function cookieOf(res: { headers: Record<string, unknown> }) {
  const raw = ([] as string[]).concat((res.headers['set-cookie'] as string[]) ?? [])[0];
  return raw?.split(';')[0] ?? '';
}

describe('auth', () => {
  beforeEach(resetDb);

  it('registers a user, hashes the password and sets an httpOnly refresh cookie', async () => {
    const res = await api()
      .post('/api/v1/auth/register')
      .send({ email: 'Alice@Example.com', password: PASSWORD, name: 'Alice' });
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ email: 'alice@example.com', name: 'Alice' });
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(res.body.accessToken).toEqual(expect.any(String));

    const setCookie = ([] as string[]).concat(res.headers['set-cookie'] ?? [])[0]!;
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Strict/i);
    expect(setCookie).toMatch(/Path=\/api\/v1\/auth/);

    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'alice@example.com' } });
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    // Verification email is queued via the outbox, in the same transaction.
    expect(await prisma.outboxEvent.count({ where: { type: 'email.send' } })).toBe(1);
  });

  it('rejects duplicate emails and weak/invalid input', async () => {
    const first = await api()
      .post('/api/v1/auth/register')
      .send({ email: 'x@example.com', password: PASSWORD, name: 'X' });
    expect(first.status).toBe(201);
    const again = await api()
      .post('/api/v1/auth/register')
      .send({ email: 'X@example.com', password: PASSWORD, name: 'X' });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('EMAIL_TAKEN');

    const weak = await api()
      .post('/api/v1/auth/register')
      .send({ email: 'y@example.com', password: 'short', name: 'Y' });
    expect(weak.status).toBe(400);
    expect(weak.body.error.code).toBe('VALIDATION_ERROR');
    expect(weak.body.error.requestId).toEqual(expect.any(String));
  });

  it('logs in with valid credentials and rejects invalid ones with a generic error', async () => {
    const user = await registerUser('Carol');
    const ok = await api()
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: PASSWORD });
    expect(ok.status).toBe(200);
    expect(ok.body.accessToken).toEqual(expect.any(String));

    const wrong = await api()
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: 'wrong-password-123' });
    const unknown = await api()
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@example.com', password: 'wrong-password-123' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    // No user enumeration: identical error for unknown email and wrong password.
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
  });

  it('rejects unauthenticated and invalid-token requests', async () => {
    expect((await api().get('/api/v1/auth/me')).status).toBe(401);
    expect((await api().get('/api/v1/incidents')).status).toBe(401);
    const bad = await api().get('/api/v1/auth/me').set('Authorization', 'Bearer not-a-jwt');
    expect(bad.status).toBe(401);
    expect(bad.body.error.code).toBe('INVALID_TOKEN');
  });

  it('rotates refresh tokens and returns a new access token', async () => {
    const user = await registerUser('Dan');
    const res = await refresh(user.cookie);
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toEqual(expect.any(String));
    const rotated = cookieOf(res);
    expect(rotated).not.toBe(user.cookie);
    expect((await refresh(rotated)).status).toBe(200);
  });

  it('requires the CSRF header on cookie-authenticated endpoints', async () => {
    const user = await registerUser('Erin');
    const res = await api().post('/api/v1/auth/refresh').set('Cookie', user.cookie);
    expect(res.status).toBe(403);
  });

  it('detects refresh-token reuse and revokes the whole session family', async () => {
    const user = await registerUser('Frank');
    const first = await refresh(user.cookie);
    const current = cookieOf(first);

    // Simulate an attacker replaying the old token after the grace window.
    await prisma.session.updateMany({
      where: { revokedAt: { not: null } },
      data: { revokedAt: new Date(Date.now() - 60_000) },
    });
    const replay = await refresh(user.cookie);
    expect(replay.status).toBe(401);

    // The legitimate (latest) token is now revoked too.
    expect((await refresh(current)).status).toBe(401);
    expect(await prisma.auditLog.count({ where: { action: 'REFRESH_TOKEN_REUSE' } })).toBe(1);
  });

  it('allows a just-rotated token to be replayed briefly (concurrent tabs), but not after logout', async () => {
    const user = await registerUser('Jill');
    const first = await refresh(user.cookie);
    expect(first.status).toBe(200);
    // Second tab sends the same (now rotated) cookie within the grace window.
    expect((await refresh(user.cookie)).status).toBe(200);

    await api()
      .post('/api/v1/auth/logout')
      .set('Cookie', cookieOf(first))
      .set('X-Requested-With', 'XMLHttpRequest');
    expect((await refresh(user.cookie)).status).toBe(401);
  });

  it('logout invalidates the refresh session', async () => {
    const user = await registerUser('Gina');
    const out = await api()
      .post('/api/v1/auth/logout')
      .set('Cookie', user.cookie)
      .set('X-Requested-With', 'XMLHttpRequest');
    expect(out.status).toBe(204);
    expect((await refresh(user.cookie)).status).toBe(401);
  });

  it('completes the forgot/reset password flow and signs out other sessions', async () => {
    const user = await registerUser('Hank');
    const forgot = await api().post('/api/v1/auth/forgot-password').send({ email: user.email });
    expect(forgot.status).toBe(202);
    // Unknown emails get the same response.
    expect(
      (await api().post('/api/v1/auth/forgot-password').send({ email: 'ghost@example.com' }))
        .status,
    ).toBe(202);

    const event = await prisma.outboxEvent.findFirstOrThrow({
      where: { type: 'email.send', payload: { path: ['template'], equals: 'reset-password' } },
    });
    const url = (event.payload as { data: { url: string } }).data.url;
    const token = new URL(url).searchParams.get('token')!;

    const reset = await api()
      .post('/api/v1/auth/reset-password')
      .send({ token, password: 'brand-new-password-1' });
    expect(reset.status).toBe(204);
    expect(
      (
        await api()
          .post('/api/v1/auth/reset-password')
          .send({ token, password: 'another-password-12' })
      ).status,
    ).toBe(400);
    expect((await refresh(user.cookie)).status).toBe(401);

    expect(
      (await api().post('/api/v1/auth/login').send({ email: user.email, password: PASSWORD }))
        .status,
    ).toBe(401);
    expect(
      (
        await api()
          .post('/api/v1/auth/login')
          .send({ email: user.email, password: 'brand-new-password-1' })
      ).status,
    ).toBe(200);
  });

  it('verifies email with a single-use token', async () => {
    const user = await registerUser('Ivy');
    const event = await prisma.outboxEvent.findFirstOrThrow({ where: { type: 'email.send' } });
    const token = new URL((event.payload as { data: { url: string } }).data.url).searchParams.get(
      'token',
    )!;
    expect((await api().post('/api/v1/auth/verify-email').send({ token })).status).toBe(204);
    expect((await api().post('/api/v1/auth/verify-email').send({ token })).status).toBe(400);
    const me = await api().get('/api/v1/auth/me').set('Authorization', `Bearer ${user.token}`);
    expect(me.body.user.emailVerifiedAt).not.toBeNull();
  });
});
