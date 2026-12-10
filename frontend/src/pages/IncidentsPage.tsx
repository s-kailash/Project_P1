import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { clsx } from 'clsx';
import { useCan, useIncidents, useServices, useTeams } from '../hooks/queries';
import type { IncidentFilters } from '../services/endpoints';
import { SEVERITIES, STATUSES, type IncidentStatus, type Severity } from '../types';
import {
  Button,
  EmptyState,
  ErrorBanner,
  Input,
  PageHeader,
  PageLoader,
  Pagination,
  Select,
} from '../components/ui';
import { SeverityBadge, StatusBadge } from '../components/badges';
import { CreateIncidentModal } from '../components/CreateIncidentModal';
import { relativeTime, titleCase } from '../utils/format';

const ACTIVE: IncidentStatus[] = ['OPEN', 'INVESTIGATING', 'MITIGATED'];

/** Filters live in the URL, so views are shareable and survive reloads. */
function useFilters(): [IncidentFilters, (patch: Partial<IncidentFilters>) => void] {
  const [params, setParams] = useSearchParams();
  const list = <T extends string>(key: string) =>
    (params.get(key)?.split(',').filter(Boolean) as T[] | undefined) ?? undefined;
  const filters: IncidentFilters = {
    status: list<IncidentStatus>('status'),
    severity: list<Severity>('severity'),
    serviceId: params.get('serviceId') ?? undefined,
    teamId: params.get('teamId') ?? undefined,
    q: params.get('q') ?? undefined,
    sort: params.get('sort') ?? '-createdAt',
    page: Number(params.get('page') ?? 1),
    limit: 20,
  };
  const update = (patch: Partial<IncidentFilters>) => {
    const next = { ...filters, page: 1, ...patch };
    const out = new URLSearchParams();
    for (const [k, v] of Object.entries(next)) {
      if (k === 'limit' || v === undefined || v === '' || (Array.isArray(v) && v.length === 0))
        continue;
      if (k === 'page' && v === 1) continue;
      if (k === 'sort' && v === '-createdAt') continue;
      out.set(k, Array.isArray(v) ? v.join(',') : String(v));
    }
    setParams(out, { replace: true });
  };
  return [filters, update];
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={clsx(
        'rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset',
        active
          ? 'bg-indigo-600 text-white ring-indigo-600'
          : 'bg-white text-slate-600 ring-slate-300 hover:bg-slate-50',
      )}
    >
      {children}
    </button>
  );
}

const toggle = <T,>(arr: T[] | undefined, value: T) =>
  arr?.includes(value) ? arr.filter((v) => v !== value) : [...(arr ?? []), value];

export function IncidentsPage() {
  const [filters, setFilters] = useFilters();
  const [search, setSearch] = useState(filters.q ?? '');
  const [creating, setCreating] = useState(false);
  const canCreate = useCan('incident:create');
  const services = useServices();
  const teams = useTeams();
  const { data, isLoading, error, isFetching } = useIncidents(filters);

  // Debounce search input before it hits the URL/API.
  useEffect(() => {
    const t = setTimeout(() => {
      if ((filters.q ?? '') !== search) setFilters({ q: search || undefined });
    }, 300);
    return () => clearTimeout(t);
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps

  const activeOnly =
    filters.status?.length === ACTIVE.length && ACTIVE.every((s) => filters.status?.includes(s));

  return (
    <>
      <PageHeader
        title="Incidents"
        description="Track, triage and resolve production incidents."
        actions={canCreate && <Button onClick={() => setCreating(true)}>Declare incident</Button>}
      />

      <div className="mb-4 space-y-3 rounded-lg bg-white p-4 shadow-xs ring-1 ring-slate-200">
        <div className="flex flex-wrap gap-3">
          <Input
            type="search"
            aria-label="Search incidents"
            placeholder="Search titles, descriptions and comments…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="max-w-md flex-1"
          />
          <Select
            aria-label="Filter by service"
            value={filters.serviceId ?? ''}
            onChange={(e) => setFilters({ serviceId: e.target.value || undefined })}
            className="w-44"
          >
            <option value="">All services</option>
            {services.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter by team"
            value={filters.teamId ?? ''}
            onChange={(e) => setFilters({ teamId: e.target.value || undefined })}
            className="w-40"
          >
            <option value="">All teams</option>
            {teams.data?.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Sort"
            value={filters.sort}
            onChange={(e) => setFilters({ sort: e.target.value })}
            className="w-40"
          >
            <option value="-createdAt">Newest first</option>
            <option value="createdAt">Oldest first</option>
            <option value="severity">Severity</option>
            <option value="-updatedAt">Recently updated</option>
          </Select>
        </div>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Status filters">
          <Chip
            active={activeOnly}
            onClick={() => setFilters({ status: activeOnly ? undefined : ACTIVE })}
          >
            Active
          </Chip>
          {STATUSES.map((s) => (
            <Chip
              key={s}
              active={!!filters.status?.includes(s)}
              onClick={() => setFilters({ status: toggle(filters.status, s) })}
            >
              {titleCase(s)}
            </Chip>
          ))}
          <span className="mx-1 h-4 w-px bg-slate-200" />
          {SEVERITIES.map((s) => (
            <Chip
              key={s}
              active={!!filters.severity?.includes(s)}
              onClick={() => setFilters({ severity: toggle(filters.severity, s) })}
            >
              {s}
            </Chip>
          ))}
        </div>
      </div>

      <ErrorBanner error={error} />
      {isLoading ? (
        <PageLoader />
      ) : !data || data.data.length === 0 ? (
        <EmptyState
          title="No incidents match these filters"
          description="Try widening your search or clearing filters."
        />
      ) : (
        <div
          className={clsx(
            'overflow-hidden rounded-lg bg-white shadow-xs ring-1 ring-slate-200',
            isFetching && 'opacity-70',
          )}
        >
          <ul className="divide-y divide-slate-100" aria-label="Incidents">
            {data.data.map((i) => (
              <li key={i.id}>
                <Link
                  to={`/incidents/${i.id}`}
                  className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-slate-50"
                >
                  <SeverityBadge severity={i.severity} />
                  <span className="w-16 text-xs tabular-nums text-slate-400">INC-{i.number}</span>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-900">
                    {i.title}
                  </span>
                  {i.service && (
                    <span className="hidden text-xs text-slate-500 md:inline">
                      {i.service.name}
                    </span>
                  )}
                  <span className="hidden w-28 truncate text-xs text-slate-500 md:inline">
                    {i.assignee?.name ?? 'Unassigned'}
                  </span>
                  <StatusBadge status={i.status} />
                  <span className="w-24 text-right text-xs text-slate-400">
                    {relativeTime(i.createdAt)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      {data && (
        <Pagination
          page={data.meta.page}
          totalPages={data.meta.totalPages}
          onChange={(page) => setFilters({ page })}
        />
      )}
      <CreateIncidentModal open={creating} onClose={() => setCreating(false)} />
    </>
  );
}
