import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { cached, cacheKeys } from '../lib/cache.js';

const CACHE_TTL_SECONDS = 60;

interface Summary {
  incidentsThisMonth: number;
  p1ThisMonth: number;
  openIncidents: number;
  openP1: number;
  mttrSeconds: number | null;
  mttaSeconds: number | null;
  avgResolutionSecondsAllTime: number | null;
}

/**
 * Dashboard metrics computed with SQL aggregates (the database does the work, not
 * Node). Results are cached per workspace in Redis and invalidated on incident writes.
 */
async function compute(workspaceId: string) {
  const ws = Prisma.sql`workspace_id = ${workspaceId}::uuid AND deleted_at IS NULL`;

  const [summaryRows, bySeverity, byStatus, byService, teamWorkload, trend] = await Promise.all([
    prisma.$queryRaw<Summary[]>(Prisma.sql`
      SELECT
        count(*) FILTER (WHERE created_at >= date_trunc('month', now()))::int                  AS "incidentsThisMonth",
        count(*) FILTER (WHERE severity = 'P1' AND created_at >= date_trunc('month', now()))::int AS "p1ThisMonth",
        count(*) FILTER (WHERE status IN ('OPEN','INVESTIGATING','MITIGATED'))::int             AS "openIncidents",
        count(*) FILTER (WHERE severity = 'P1' AND status IN ('OPEN','INVESTIGATING','MITIGATED'))::int AS "openP1",
        (avg(extract(epoch FROM resolved_at - created_at))
          FILTER (WHERE resolved_at >= now() - interval '30 days'))::float8                     AS "mttrSeconds",
        (avg(extract(epoch FROM acknowledged_at - created_at))
          FILTER (WHERE acknowledged_at IS NOT NULL AND created_at >= now() - interval '30 days'))::float8 AS "mttaSeconds",
        (avg(extract(epoch FROM resolved_at - created_at))
          FILTER (WHERE resolved_at IS NOT NULL))::float8                                       AS "avgResolutionSecondsAllTime"
      FROM incidents WHERE ${ws}
    `),
    prisma.$queryRaw<{ severity: string; count: number }[]>(Prisma.sql`
      SELECT severity::text, count(*)::int AS count FROM incidents
      WHERE ${ws} AND created_at >= now() - interval '30 days'
      GROUP BY severity ORDER BY severity
    `),
    prisma.$queryRaw<{ status: string; count: number }[]>(Prisma.sql`
      SELECT status::text, count(*)::int AS count FROM incidents WHERE ${ws} GROUP BY status
    `),
    prisma.$queryRaw<{ serviceId: string; name: string; count: number }[]>(Prisma.sql`
      SELECT s.id AS "serviceId", s.name, count(i.id)::int AS count
      FROM incidents i JOIN services s ON s.id = i.service_id
      WHERE i.workspace_id = ${workspaceId}::uuid AND i.deleted_at IS NULL
        AND i.created_at >= now() - interval '30 days'
      GROUP BY s.id, s.name ORDER BY count DESC LIMIT 10
    `),
    prisma.$queryRaw<
      { teamId: string; name: string; open: number; resolved30d: number }[]
    >(Prisma.sql`
      SELECT t.id AS "teamId", t.name,
        count(i.id) FILTER (WHERE i.status IN ('OPEN','INVESTIGATING','MITIGATED'))::int AS open,
        count(i.id) FILTER (WHERE i.resolved_at >= now() - interval '30 days')::int AS "resolved30d"
      FROM teams t
      LEFT JOIN incidents i ON i.team_id = t.id AND i.deleted_at IS NULL
      WHERE t.workspace_id = ${workspaceId}::uuid
      GROUP BY t.id, t.name ORDER BY open DESC, t.name
    `),
    prisma.$queryRaw<{ date: string; created: number; resolved: number }[]>(Prisma.sql`
      SELECT to_char(d.day, 'YYYY-MM-DD') AS date,
        (SELECT count(*) FROM incidents i WHERE i.workspace_id = ${workspaceId}::uuid AND i.deleted_at IS NULL
           AND i.created_at >= d.day AND i.created_at < d.day + interval '1 day')::int AS created,
        (SELECT count(*) FROM incidents i WHERE i.workspace_id = ${workspaceId}::uuid AND i.deleted_at IS NULL
           AND i.resolved_at >= d.day AND i.resolved_at < d.day + interval '1 day')::int AS resolved
      FROM generate_series(date_trunc('day', now()) - interval '29 days', date_trunc('day', now()), interval '1 day') AS d(day)
      ORDER BY d.day
    `),
  ]);

  return {
    summary: summaryRows[0]!,
    bySeverity,
    byStatus,
    byService,
    teamWorkload,
    trend,
    generatedAt: new Date().toISOString(),
  };
}

export const analyticsService = {
  dashboard(workspaceId: string) {
    return cached(cacheKeys.analytics(workspaceId), CACHE_TTL_SECONDS, () => compute(workspaceId));
  },
};
