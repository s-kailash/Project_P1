import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/lib/prisma.js';
import { as, registerUser, resetDb, workspaceWithRoles, createWorkspace } from '../helpers.js';

type Ws = Awaited<ReturnType<typeof workspaceWithRoles>>;

async function createIncident(ws: Ws, body: Record<string, unknown> = {}, user = ws.engineer) {
  const res = await as(user, ws.workspaceId)
    .post('/api/v1/incidents')
    .send({ title: 'Payment API returning 500s', severity: 'P1', ...body });
  expect(res.status).toBe(201);
  return res.body;
}

describe('incidents API', () => {
  let ws: Ws;
  beforeEach(async () => {
    await resetDb();
    ws = await workspaceWithRoles();
  });

  it('creates incidents with sequential numbers, a timeline event, audit log and outbox event', async () => {
    const a = await createIncident(ws);
    const b = await createIncident(ws, { title: 'Auth latency', severity: 'P3' });
    expect(a).toMatchObject({ number: 1, status: 'OPEN', severity: 'P1' });
    expect(b.number).toBe(2);

    const timeline = await as(ws.viewer, ws.workspaceId).get(`/api/v1/incidents/${a.id}/timeline`);
    expect(timeline.body.data.map((e: { eventType: string }) => e.eventType)).toEqual(['CREATED']);
    expect(await prisma.auditLog.count({ where: { action: 'INCIDENT_CREATED' } })).toBe(2);
    expect(await prisma.outboxEvent.count({ where: { type: 'incident.created' } })).toBe(2);
  });

  it('VIEWER cannot create incidents', async () => {
    const res = await as(ws.viewer, ws.workspaceId)
      .post('/api/v1/incidents')
      .send({ title: 'Nope nope', severity: 'P2' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('rejects invalid input with field-level details', async () => {
    const res = await as(ws.engineer, ws.workspaceId)
      .post('/api/v1/incidents')
      .send({ title: 'x', severity: 'P9' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.body.fieldErrors).toHaveProperty('title');
    expect(res.body.error.details.body.fieldErrors).toHaveProperty('severity');
  });

  it('requires a valid workspace header and membership', async () => {
    const outsider = await registerUser('Outsider');
    expect((await as(ws.engineer).get('/api/v1/incidents')).status).toBe(400);
    expect((await as(outsider, ws.workspaceId).get('/api/v1/incidents')).status).toBe(403);
  });

  describe('tenant isolation', () => {
    it('a user from workspace B cannot read or modify workspace A incidents, even with the id', async () => {
      const incident = await createIncident(ws);
      const intruder = await registerUser('Intruder');
      const otherWs = await createWorkspace(intruder, 'Evil Corp');

      // Using their own workspace header: the incident simply does not exist there.
      expect((await as(intruder, otherWs).get(`/api/v1/incidents/${incident.id}`)).status).toBe(
        404,
      );
      expect(
        (
          await as(intruder, otherWs)
            .patch(`/api/v1/incidents/${incident.id}`)
            .send({ status: 'RESOLVED' })
        ).status,
      ).toBe(404);
      expect(
        (
          await as(intruder, otherWs)
            .post(`/api/v1/incidents/${incident.id}/comments`)
            .send({ content: 'hi' })
        ).status,
      ).toBe(404);
      expect(
        (await as(intruder, otherWs).get(`/api/v1/incidents/${incident.id}/timeline`)).status,
      ).toBe(404);
      // Spoofing workspace A's header: rejected because they are not a member.
      expect(
        (await as(intruder, ws.workspaceId).get(`/api/v1/incidents/${incident.id}`)).status,
      ).toBe(403);

      const list = await as(intruder, otherWs).get('/api/v1/incidents');
      expect(list.body.data).toHaveLength(0);
      const unchanged = await prisma.incident.findUniqueOrThrow({ where: { id: incident.id } });
      expect(unchanged.status).toBe('OPEN');
    });

    it('rejects references to another workspace’s services and users', async () => {
      const intruder = await registerUser('Intruder');
      const otherWs = await createWorkspace(intruder, 'Other');
      const foreignService = await prisma.service.create({
        data: { workspaceId: otherWs, name: 'Foreign' },
      });

      const svc = await as(ws.engineer, ws.workspaceId)
        .post('/api/v1/incidents')
        .send({ title: 'Bad ref', severity: 'P2', serviceId: foreignService.id });
      expect(svc.status).toBe(400);
      const assignee = await as(ws.manager, ws.workspaceId)
        .post('/api/v1/incidents')
        .send({ title: 'Bad ref', severity: 'P2', assigneeId: intruder.id });
      expect(assignee.status).toBe(400);
    });
  });

  describe('updates & lifecycle', () => {
    it('records every change in the timeline and sets lifecycle timestamps', async () => {
      const incident = await createIncident(ws, { severity: 'P2' });
      const res = await as(ws.engineer, ws.workspaceId)
        .patch(`/api/v1/incidents/${incident.id}`)
        .send({ status: 'INVESTIGATING', severity: 'P1' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ status: 'INVESTIGATING', severity: 'P1' });
      expect(res.body.acknowledgedAt).not.toBeNull();

      const resolved = await as(ws.engineer, ws.workspaceId)
        .patch(`/api/v1/incidents/${incident.id}`)
        .send({ status: 'RESOLVED' });
      expect(resolved.body.resolvedAt).not.toBeNull();

      const timeline = await as(ws.viewer, ws.workspaceId).get(
        `/api/v1/incidents/${incident.id}/timeline`,
      );
      expect(timeline.body.data.map((e: { eventType: string }) => e.eventType)).toEqual([
        'CREATED',
        'SEVERITY_CHANGED',
        'STATUS_CHANGED',
        'STATUS_CHANGED',
      ]);
      expect(await prisma.outboxEvent.count({ where: { type: 'incident.resolved' } })).toBe(1);
    });

    it('rejects invalid status transitions with 409', async () => {
      const incident = await createIncident(ws);
      const res = await as(ws.engineer, ws.workspaceId)
        .patch(`/api/v1/incidents/${incident.id}`)
        .send({ status: 'CLOSED' });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('INVALID_STATUS_TRANSITION');
    });

    it('timeline is append-only at the database level', async () => {
      const incident = await createIncident(ws);
      await expect(
        prisma.incidentEvent.updateMany({
          where: { incidentId: incident.id },
          data: { eventType: 'TAMPERED' },
        }),
      ).rejects.toThrow(/append-only/);
    });

    it('ENGINEERs can only modify incidents in their scope; MANAGERs can modify any', async () => {
      const otherEngineer = await registerUser('Engineer2');
      await prisma.workspaceMember.create({
        data: { workspaceId: ws.workspaceId, userId: otherEngineer.id, role: 'ENGINEER' },
      });
      const incident = await createIncident(ws, {}, ws.manager);

      const denied = await as(otherEngineer, ws.workspaceId)
        .patch(`/api/v1/incidents/${incident.id}`)
        .send({ status: 'INVESTIGATING' });
      expect(denied.status).toBe(403);

      // Self-assigning is allowed; assigning someone else is not.
      expect(
        (
          await as(ws.manager, ws.workspaceId)
            .patch(`/api/v1/incidents/${incident.id}`)
            .send({ assigneeId: otherEngineer.id })
        ).status,
      ).toBe(200);
      const allowed = await as(otherEngineer, ws.workspaceId)
        .patch(`/api/v1/incidents/${incident.id}`)
        .send({ status: 'INVESTIGATING' });
      expect(allowed.status).toBe(200);
      const reassign = await as(otherEngineer, ws.workspaceId)
        .patch(`/api/v1/incidents/${incident.id}`)
        .send({ assigneeId: ws.engineer.id });
      expect(reassign.status).toBe(403);
    });

    it('only ADMIN+ can delete, and deletion is soft', async () => {
      const incident = await createIncident(ws);
      expect(
        (await as(ws.manager, ws.workspaceId).delete(`/api/v1/incidents/${incident.id}`)).status,
      ).toBe(403);
      expect(
        (await as(ws.admin, ws.workspaceId).delete(`/api/v1/incidents/${incident.id}`)).status,
      ).toBe(204);
      expect(
        (await as(ws.admin, ws.workspaceId).get(`/api/v1/incidents/${incident.id}`)).status,
      ).toBe(404);
      expect(await prisma.incident.count({ where: { id: incident.id } })).toBe(1);
      expect(await prisma.auditLog.count({ where: { action: 'INCIDENT_DELETED' } })).toBe(1);
    });
  });

  describe('comments', () => {
    it('adds comments, records a timeline event, and blocks viewers', async () => {
      const incident = await createIncident(ws);
      const res = await as(ws.engineer, ws.workspaceId)
        .post(`/api/v1/incidents/${incident.id}/comments`)
        .send({ content: 'Connection pool exhausted' });
      expect(res.status).toBe(201);
      expect(res.body.author.id).toBe(ws.engineer.id);
      expect(
        (
          await as(ws.viewer, ws.workspaceId)
            .post(`/api/v1/incidents/${incident.id}/comments`)
            .send({ content: 'hi' })
        ).status,
      ).toBe(403);
      const comments = await as(ws.viewer, ws.workspaceId).get(
        `/api/v1/incidents/${incident.id}/comments`,
      );
      expect(comments.body.data).toHaveLength(1);
    });
  });

  describe('listing, filtering, search & pagination', () => {
    beforeEach(async () => {
      await createIncident(ws, { title: 'Database connection pool exhausted', severity: 'P1' });
      await createIncident(ws, { title: 'Login page slow', severity: 'P3' });
      const c = await createIncident(ws, { title: 'Checkout errors', severity: 'P2' });
      await as(ws.engineer, ws.workspaceId)
        .post(`/api/v1/incidents/${c.id}/comments`)
        .send({ content: 'Root cause: stale DNS cache on the gateway' });
      await as(ws.engineer, ws.workspaceId)
        .patch(`/api/v1/incidents/${c.id}`)
        .send({ status: 'INVESTIGATING' });
    });

    it('filters by status and severity (case-insensitive, comma-separated)', async () => {
      const res = await as(ws.viewer, ws.workspaceId).get(
        '/api/v1/incidents?status=open&severity=P1,P3',
      );
      expect(res.status).toBe(200);
      expect(res.body.data.map((i: { title: string }) => i.title).sort()).toEqual([
        'Database connection pool exhausted',
        'Login page slow',
      ]);
    });

    it('paginates and sorts with metadata', async () => {
      const res = await as(ws.viewer, ws.workspaceId).get(
        '/api/v1/incidents?page=2&limit=2&sort=number',
      );
      expect(res.body.meta).toEqual({ page: 2, limit: 2, total: 3, totalPages: 2 });
      expect(res.body.data.map((i: { number: number }) => i.number)).toEqual([3]);
    });

    it('rejects unknown sort fields', async () => {
      const res = await as(ws.viewer, ws.workspaceId).get('/api/v1/incidents?sort=-password');
      expect(res.status).toBe(400);
    });

    it('full-text searches titles, descriptions and comments', async () => {
      const byTitle = await as(ws.viewer, ws.workspaceId).get('/api/v1/incidents?q=database');
      expect(byTitle.body.data.map((i: { title: string }) => i.title)).toEqual([
        'Database connection pool exhausted',
      ]);
      const byComment = await as(ws.viewer, ws.workspaceId).get('/api/v1/incidents?q=dns');
      expect(byComment.body.data.map((i: { title: string }) => i.title)).toEqual([
        'Checkout errors',
      ]);
      const stemmed = await as(ws.viewer, ws.workspaceId).get('/api/v1/incidents?q=errored');
      expect(stemmed.body.data).toHaveLength(1);
    });
  });

  it('serves dashboard analytics', async () => {
    const incident = await createIncident(ws);
    await as(ws.engineer, ws.workspaceId)
      .patch(`/api/v1/incidents/${incident.id}`)
      .send({ status: 'RESOLVED' });
    const res = await as(ws.viewer, ws.workspaceId).get('/api/v1/analytics/dashboard');
    expect(res.status).toBe(200);
    expect(res.body.summary).toMatchObject({
      incidentsThisMonth: 1,
      p1ThisMonth: 1,
      openIncidents: 0,
    });
    expect(res.body.trend).toHaveLength(30);
  });
});
