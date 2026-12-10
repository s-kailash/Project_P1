import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/lib/prisma.js';
import { api, as, registerUser, resetDb, workspaceWithRoles } from '../helpers.js';

type Ws = Awaited<ReturnType<typeof workspaceWithRoles>>;

describe('workspaces, members & RBAC', () => {
  let ws: Ws;
  beforeEach(async () => {
    await resetDb();
    ws = await workspaceWithRoles();
  });

  it('lists the user’s workspaces with their role', async () => {
    const me = await api().get('/api/v1/auth/me').set('Authorization', `Bearer ${ws.admin.token}`);
    expect(me.body.workspaces).toEqual([
      expect.objectContaining({ id: ws.workspaceId, role: 'ADMIN' }),
    ]);
    const current = await as(ws.engineer, ws.workspaceId).get('/api/v1/workspaces/current');
    expect(current.body.permissions).toContain('incident:create');
    expect(current.body.permissions).not.toContain('audit:read');
  });

  it('ADMIN can change lower roles but cannot grant OWNER or modify an OWNER', async () => {
    const ok = await as(ws.admin, ws.workspaceId)
      .patch(`/api/v1/members/${ws.viewer.id}`)
      .send({ role: 'ENGINEER' });
    expect(ok.status).toBe(200);
    expect(
      (
        await as(ws.admin, ws.workspaceId)
          .patch(`/api/v1/members/${ws.viewer.id}`)
          .send({ role: 'OWNER' })
      ).status,
    ).toBe(403);
    expect(
      (
        await as(ws.admin, ws.workspaceId)
          .patch(`/api/v1/members/${ws.owner.id}`)
          .send({ role: 'VIEWER' })
      ).status,
    ).toBe(403);
    expect(
      (
        await as(ws.manager, ws.workspaceId)
          .patch(`/api/v1/members/${ws.viewer.id}`)
          .send({ role: 'ENGINEER' })
      ).status,
    ).toBe(403);
    expect(await prisma.auditLog.count({ where: { action: 'ROLE_CHANGED' } })).toBe(1);
  });

  it('protects the last owner', async () => {
    const res = await as(ws.owner, ws.workspaceId).delete(`/api/v1/members/${ws.owner.id}`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('LAST_OWNER');
  });

  it('invites a user who accepts and joins with the invited role', async () => {
    const invitee = await registerUser('Invitee');
    const invite = await as(ws.admin, ws.workspaceId)
      .post('/api/v1/invitations')
      .send({ email: invitee.email, role: 'ENGINEER' });
    expect(invite.status).toBe(201);
    expect(
      await prisma.outboxEvent.count({
        where: { type: 'email.send', payload: { path: ['template'], equals: 'invitation' } },
      }),
    ).toBe(1);

    const preview = await api()
      .post('/api/v1/invitations/preview')
      .send({ token: invite.body.token });
    expect(preview.body).toMatchObject({ workspaceName: 'Acme', role: 'ENGINEER' });

    // Someone else cannot redeem it.
    const stranger = await registerUser('Stranger');
    expect(
      (await as(stranger).post('/api/v1/invitations/accept').send({ token: invite.body.token }))
        .status,
    ).toBe(403);

    const accept = await as(invitee)
      .post('/api/v1/invitations/accept')
      .send({ token: invite.body.token });
    expect(accept.status).toBe(200);
    expect(accept.body).toMatchObject({ workspaceId: ws.workspaceId, role: 'ENGINEER' });
    expect(
      (await as(invitee).post('/api/v1/invitations/accept').send({ token: invite.body.token }))
        .status,
    ).toBe(400);
  });

  it('VIEWER cannot read audit logs; ADMIN can', async () => {
    expect((await as(ws.viewer, ws.workspaceId).get('/api/v1/audit-logs')).status).toBe(403);
    const res = await as(ws.admin, ws.workspaceId).get(
      '/api/v1/audit-logs?action=WORKSPACE_CREATED',
    );
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].actor.id).toBe(ws.owner.id);
  });

  it('manages services: SERVICE_CREATED audit and service.down outbox event', async () => {
    const created = await as(ws.admin, ws.workspaceId)
      .post('/api/v1/services')
      .send({ name: 'Payment API' });
    expect(created.status).toBe(201);
    expect(
      (await as(ws.engineer, ws.workspaceId).post('/api/v1/services').send({ name: 'X' })).status,
    ).toBe(403);
    expect(
      (await as(ws.admin, ws.workspaceId).post('/api/v1/services').send({ name: 'Payment API' }))
        .status,
    ).toBe(409);

    await as(ws.admin, ws.workspaceId)
      .patch(`/api/v1/services/${created.body.id}`)
      .send({ status: 'DOWN' });
    expect(await prisma.outboxEvent.count({ where: { type: 'service.down' } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: 'SERVICE_CREATED' } })).toBe(1);
  });

  it('API keys authenticate with a role capped by the key', async () => {
    const created = await as(ws.admin, ws.workspaceId)
      .post('/api/v1/api-keys')
      .send({ name: 'Monitoring', role: 'VIEWER' });
    expect(created.status).toBe(201);
    const key: string = created.body.key;
    expect(key).toMatch(/^ohk_/);
    expect(await prisma.apiKey.count({ where: { keyHash: key } })).toBe(0); // only the hash is stored

    const read = await api().get('/api/v1/incidents').set('X-API-Key', key);
    expect(read.status).toBe(200);
    const write = await api()
      .post('/api/v1/incidents')
      .set('X-API-Key', key)
      .send({ title: 'From key', severity: 'P4' });
    expect(write.status).toBe(403);

    await as(ws.admin, ws.workspaceId).delete(`/api/v1/api-keys/${created.body.id}`);
    expect((await api().get('/api/v1/incidents').set('X-API-Key', key)).status).toBe(401);
  });

  it('an ADMIN cannot mint an API key above their own role', async () => {
    const res = await as(ws.admin, ws.workspaceId)
      .post('/api/v1/api-keys')
      .send({ name: 'x', role: 'ADMIN' });
    expect(res.status).toBe(403);
  });
});
