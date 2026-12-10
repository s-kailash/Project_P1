import { Link } from 'react-router-dom';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useDashboard } from '../hooks/queries';
import { Card, EmptyState, ErrorBanner, PageHeader, PageLoader } from '../components/ui';
import { duration } from '../utils/format';
import type { Severity } from '../types';

const SEVERITY_COLORS: Record<Severity, string> = {
  P1: '#dc2626',
  P2: '#ea580c',
  P3: '#ca8a04',
  P4: '#64748b',
};

function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: 'danger';
}) {
  return (
    <div className="rounded-lg bg-white p-4 shadow-xs ring-1 ring-slate-200">
      <p className="text-sm text-slate-500">{label}</p>
      <p
        className={`mt-1 text-2xl font-semibold tabular-nums ${tone === 'danger' ? 'text-red-600' : 'text-slate-900'}`}
      >
        {value}
      </p>
      {hint && <p className="mt-1 text-xs text-slate-400">{hint}</p>}
    </div>
  );
}

export function DashboardPage() {
  const { data, isLoading, error } = useDashboard();
  if (isLoading) return <PageLoader />;
  if (error || !data) return <ErrorBanner error={error ?? 'Failed to load dashboard'} />;

  const { summary } = data;
  const severityData = (['P1', 'P2', 'P3', 'P4'] as Severity[]).map((s) => ({
    severity: s,
    count: data.bySeverity.find((x) => x.severity === s)?.count ?? 0,
  }));

  return (
    <>
      <PageHeader title="Dashboard" description="Operational health across your workspace." />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
        <Stat label="Open incidents" value={summary.openIncidents} />
        <Stat
          label="Open P1"
          value={summary.openP1}
          tone={summary.openP1 > 0 ? 'danger' : undefined}
        />
        <Stat label="Incidents this month" value={summary.incidentsThisMonth} />
        <Stat label="P1 this month" value={summary.p1ThisMonth} />
        <Stat
          label="MTTR"
          value={duration(summary.mttrSeconds)}
          hint="Mean time to resolve · 30d"
        />
        <Stat
          label="MTTA"
          value={duration(summary.mttaSeconds)}
          hint="Mean time to acknowledge · 30d"
        />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card title="Incident trend · last 30 days" className="lg:col-span-2">
          <div
            className="h-64"
            role="img"
            aria-label="Incidents created and resolved per day over the last 30 days"
          >
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.trend} margin={{ left: -20, right: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis
                  dataKey="date"
                  tickFormatter={(d: string) => d.slice(5)}
                  tick={{ fontSize: 11 }}
                />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Area
                  type="monotone"
                  dataKey="created"
                  name="Created"
                  stroke="#4f46e5"
                  fill="#4f46e5"
                  fillOpacity={0.15}
                />
                <Area
                  type="monotone"
                  dataKey="resolved"
                  name="Resolved"
                  stroke="#059669"
                  fill="#059669"
                  fillOpacity={0.15}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card title="By severity · 30 days">
          <div className="h-64" role="img" aria-label="Incident count by severity">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={severityData} margin={{ left: -20 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="severity" tick={{ fontSize: 12 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="count" name="Incidents" radius={[4, 4, 0, 0]}>
                  {severityData.map((d) => (
                    <Cell key={d.severity} fill={SEVERITY_COLORS[d.severity]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card title="Incidents by service · 30 days">
          {data.byService.length === 0 ? (
            <EmptyState title="No service incidents yet" />
          ) : (
            <ul className="space-y-3">
              {data.byService.map((s) => {
                const max = Math.max(...data.byService.map((x) => x.count));
                return (
                  <li key={s.serviceId}>
                    <div className="flex justify-between text-sm">
                      <Link
                        to={`/incidents?serviceId=${s.serviceId}`}
                        className="font-medium text-slate-700 hover:text-indigo-600"
                      >
                        {s.name}
                      </Link>
                      <span className="tabular-nums text-slate-500">{s.count}</span>
                    </div>
                    <div className="mt-1 h-2 rounded-full bg-slate-100">
                      <div
                        className="h-2 rounded-full bg-indigo-500"
                        style={{ width: `${(s.count / max) * 100}%` }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        <Card title="Team workload">
          {data.teamWorkload.length === 0 ? (
            <EmptyState title="No teams yet" description="Create teams to see workload." />
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-500">
                  <th className="pb-2 font-medium">Team</th>
                  <th className="pb-2 text-right font-medium">Open</th>
                  <th className="pb-2 text-right font-medium">Resolved (30d)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.teamWorkload.map((t) => (
                  <tr key={t.teamId}>
                    <td className="py-2 font-medium text-slate-700">{t.name}</td>
                    <td className="py-2 text-right tabular-nums">{t.open}</td>
                    <td className="py-2 text-right tabular-nums text-slate-500">{t.resolved30d}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
      <p className="mt-4 text-right text-xs text-slate-400">
        Average resolution time (all time): {duration(summary.avgResolutionSecondsAllTime)}
      </p>
    </>
  );
}
