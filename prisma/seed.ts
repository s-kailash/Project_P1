/**
 * Demo data: one workspace with a user per role, teams, services and a realistic
 * incident history (with timelines and comments) so the dashboard has something to show.
 * Idempotent: re-running wipes and recreates only the demo workspace.
 *
 *   npm run db:seed
 *
 * All demo users share the password: Password123!
 */
import { PrismaClient, type IncidentStatus, type Role, type Severity } from '@prisma/client';
import argon2 from 'argon2';

const prisma = new PrismaClient();
const DEMO_SLUG = 'acme-demo';
const PASSWORD = 'Password123!';

const people: { name: string; email: string; role: Role }[] = [
  { name: 'Olivia Owner', email: 'owner@opshub.dev', role: 'OWNER' },
  { name: 'Adam Admin', email: 'admin@opshub.dev', role: 'ADMIN' },
  { name: 'Maya Manager', email: 'manager@opshub.dev', role: 'MANAGER' },
  { name: 'Ethan Engineer', email: 'engineer@opshub.dev', role: 'ENGINEER' },
  { name: 'Priya Patel', email: 'priya@opshub.dev', role: 'ENGINEER' },
  { name: 'Victor Viewer', email: 'viewer@opshub.dev', role: 'VIEWER' },
];

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000);

async function main() {
  const existing = await prisma.workspace.findUnique({ where: { slug: DEMO_SLUG } });
  if (existing) await prisma.workspace.delete({ where: { id: existing.id } });

  const passwordHash = await argon2.hash(PASSWORD, {
    type: argon2.argon2id,
    memoryCost: 19_456,
    timeCost: 2,
    parallelism: 1,
  });
  const users = await Promise.all(
    people.map((p) =>
      prisma.user.upsert({
        where: { email: p.email },
        update: { name: p.name, passwordHash },
        create: { email: p.email, name: p.name, passwordHash, emailVerifiedAt: new Date() },
      }),
    ),
  );
  const byEmail = new Map(users.map((u) => [u.email, u]));
  const u = (email: string) => byEmail.get(email)!.id;

  const ws = await prisma.workspace.create({
    data: {
      name: 'Acme Corp',
      slug: DEMO_SLUG,
      createdById: u('owner@opshub.dev'),
      members: { create: people.map((p) => ({ userId: u(p.email), role: p.role })) },
    },
  });

  const backend = await prisma.team.create({
    data: {
      workspaceId: ws.id,
      name: 'Backend',
      description: 'APIs and data stores',
      members: {
        create: [{ userId: u('engineer@opshub.dev') }, { userId: u('manager@opshub.dev') }],
      },
    },
  });
  const platform = await prisma.team.create({
    data: {
      workspaceId: ws.id,
      name: 'Platform',
      description: 'Infrastructure, networking and CI/CD',
      members: { create: [{ userId: u('priya@opshub.dev') }] },
    },
  });

  const svc = async (
    name: string,
    description: string,
    ownerTeamId: string,
    status: 'OPERATIONAL' | 'DEGRADED' | 'DOWN' = 'OPERATIONAL',
  ) =>
    prisma.service.create({ data: { workspaceId: ws.id, name, description, ownerTeamId, status } });
  const payment = await svc('Payment API', 'Card payments and refunds', backend.id, 'DEGRADED');
  const auth = await svc('Auth API', 'Login, sessions and tokens', backend.id);
  const db = await svc('Primary Database', 'PostgreSQL cluster', platform.id);
  const gateway = await svc('API Gateway', 'Edge routing and TLS termination', platform.id);

  interface Seed {
    title: string;
    description: string;
    severity: Severity;
    status: IncidentStatus;
    serviceId: string;
    teamId: string;
    assignee: string;
    createdHoursAgo: number;
    resolvedAfterHours?: number;
    tags: string[];
    comments: string[];
  }

  const incidents: Seed[] = [
    {
      title: 'Payment API returning 500s for card payments',
      description: 'Spike in HTTP 500 from /v1/charges since deploy 4f2a.',
      severity: 'P1',
      status: 'INVESTIGATING',
      serviceId: payment.id,
      teamId: backend.id,
      assignee: 'engineer@opshub.dev',
      createdHoursAgo: 2,
      tags: ['payments', 'customer-impact'],
      comments: [
        'Error rate at 12%. Rolling back deploy 4f2a.',
        'Rollback did not help — looking at DB connection pool saturation.',
      ],
    },
    {
      title: 'Elevated login latency',
      description: 'p95 login latency above 2s in eu-west.',
      severity: 'P2',
      status: 'MITIGATED',
      serviceId: auth.id,
      teamId: backend.id,
      assignee: 'manager@opshub.dev',
      createdHoursAgo: 6,
      tags: ['latency'],
      comments: ['Scaled auth pods from 4 to 8; latency recovering.'],
    },
    {
      title: 'Database connection pool exhausted',
      description: 'Max connections reached on primary.',
      severity: 'P1',
      status: 'RESOLVED',
      serviceId: db.id,
      teamId: platform.id,
      assignee: 'priya@opshub.dev',
      createdHoursAgo: 30,
      resolvedAfterHours: 1.5,
      tags: ['database'],
      comments: [
        'Increased pool size from 50 to 120 and added PgBouncer.',
        'Stable for 30 minutes, resolving.',
      ],
    },
    {
      title: 'TLS certificate expiring in 7 days',
      description: 'Gateway wildcard certificate renewal.',
      severity: 'P4',
      status: 'CLOSED',
      serviceId: gateway.id,
      teamId: platform.id,
      assignee: 'priya@opshub.dev',
      createdHoursAgo: 120,
      resolvedAfterHours: 20,
      tags: ['tls', 'maintenance'],
      comments: ['Renewed via cert-manager.'],
    },
    {
      title: 'Intermittent 502s at the edge',
      description: 'Sporadic 502s from upstream health checks.',
      severity: 'P3',
      status: 'RESOLVED',
      serviceId: gateway.id,
      teamId: platform.id,
      assignee: 'priya@opshub.dev',
      createdHoursAgo: 200,
      resolvedAfterHours: 4,
      tags: ['networking'],
      comments: ['Root cause: stale DNS cache on the gateway nodes.'],
    },
    {
      title: 'Refund webhooks delayed',
      description: 'Refund notifications delivered 10+ minutes late.',
      severity: 'P3',
      status: 'OPEN',
      serviceId: payment.id,
      teamId: backend.id,
      assignee: 'engineer@opshub.dev',
      createdHoursAgo: 1,
      tags: ['payments'],
      comments: [],
    },
    {
      title: 'Password reset emails not arriving',
      description: 'SMTP provider throttling.',
      severity: 'P2',
      status: 'RESOLVED',
      serviceId: auth.id,
      teamId: backend.id,
      assignee: 'engineer@opshub.dev',
      createdHoursAgo: 400,
      resolvedAfterHours: 3,
      tags: ['email'],
      comments: ['Switched to secondary SMTP relay.'],
    },
    {
      title: 'Slow analytics queries',
      description: 'Dashboard queries > 5s.',
      severity: 'P4',
      status: 'RESOLVED',
      serviceId: db.id,
      teamId: platform.id,
      assignee: 'priya@opshub.dev',
      createdHoursAgo: 600,
      resolvedAfterHours: 30,
      tags: ['performance'],
      comments: ['Added composite index on (workspace_id, created_at).'],
    },
  ];

  let number = 0;
  for (const s of incidents) {
    number += 1;
    const createdAt = hoursAgo(s.createdHoursAgo);
    const acknowledgedAt = s.status === 'OPEN' ? null : new Date(createdAt.getTime() + 8 * 60_000);
    const resolvedAt = s.resolvedAfterHours
      ? new Date(createdAt.getTime() + s.resolvedAfterHours * 3600_000)
      : null;
    const reporter = u('manager@opshub.dev');
    const incident = await prisma.incident.create({
      data: {
        workspaceId: ws.id,
        number,
        title: s.title,
        description: s.description,
        severity: s.severity,
        status: s.status,
        serviceId: s.serviceId,
        teamId: s.teamId,
        assigneeId: u(s.assignee),
        createdById: reporter,
        tags: s.tags,
        createdAt,
        acknowledgedAt,
        resolvedAt,
        closedAt: s.status === 'CLOSED' ? resolvedAt : null,
        responders: { create: [{ userId: u(s.assignee) }] },
      },
    });

    let t = createdAt.getTime();
    const event = (eventType: string, actorId: string, metadata: object, minutes: number) => {
      t += minutes * 60_000;
      return {
        incidentId: incident.id,
        workspaceId: ws.id,
        actorId,
        eventType,
        metadata,
        createdAt: new Date(t),
      };
    };
    const events = [
      {
        incidentId: incident.id,
        workspaceId: ws.id,
        actorId: reporter,
        eventType: 'CREATED',
        metadata: { severity: s.severity, title: s.title },
        createdAt,
      },
      event('TEAM_ASSIGNED', reporter, { teamId: s.teamId }, 2),
      event('ASSIGNEE_CHANGED', reporter, { from: null, to: u(s.assignee) }, 1),
    ];
    if (s.status !== 'OPEN')
      events.push(event('STATUS_CHANGED', u(s.assignee), { from: 'OPEN', to: 'INVESTIGATING' }, 5));
    for (const content of s.comments) {
      const c = await prisma.comment.create({
        data: {
          incidentId: incident.id,
          workspaceId: ws.id,
          authorId: u(s.assignee),
          content,
          createdAt: new Date(t + 4 * 60_000),
        },
      });
      events.push(
        event(
          'COMMENT_ADDED',
          u(s.assignee),
          { commentId: c.id, excerpt: content.slice(0, 140) },
          4,
        ),
      );
    }
    if (s.status === 'MITIGATED')
      events.push(
        event('STATUS_CHANGED', u(s.assignee), { from: 'INVESTIGATING', to: 'MITIGATED' }, 10),
      );
    if (resolvedAt)
      events.push({
        ...event('STATUS_CHANGED', u(s.assignee), { from: 'INVESTIGATING', to: 'RESOLVED' }, 0),
        createdAt: resolvedAt,
      });
    if (s.status === 'CLOSED')
      events.push({
        ...event('STATUS_CHANGED', reporter, { from: 'RESOLVED', to: 'CLOSED' }, 0),
        createdAt: new Date(resolvedAt!.getTime() + 60_000),
      });
    await prisma.incidentEvent.createMany({ data: events });
  }
  await prisma.workspace.update({ where: { id: ws.id }, data: { incidentCounter: number } });

  await prisma.auditLog.create({
    data: {
      workspaceId: ws.id,
      actorId: u('owner@opshub.dev'),
      action: 'WORKSPACE_CREATED',
      resourceType: 'workspace',
      resourceId: ws.id,
    },
  });

  console.log(`Seeded workspace "${ws.name}" with ${incidents.length} incidents.`);
  console.log(`Log in as any of: ${people.map((p) => `${p.email} (${p.role})`).join(', ')}`);
  console.log(`Password: ${PASSWORD}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
