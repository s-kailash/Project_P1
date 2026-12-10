import type { IncidentStatus, Role, ServiceStatus, Severity } from '../types';
import { titleCase } from '../utils/format';
import { Badge } from './ui';

const severityStyles: Record<Severity, string> = {
  P1: 'bg-red-50 text-red-700 ring-red-600/20',
  P2: 'bg-orange-50 text-orange-700 ring-orange-600/20',
  P3: 'bg-yellow-50 text-yellow-800 ring-yellow-600/20',
  P4: 'bg-slate-50 text-slate-600 ring-slate-500/20',
};

const severityLabel: Record<Severity, string> = {
  P1: 'Critical',
  P2: 'High',
  P3: 'Medium',
  P4: 'Low',
};

export function SeverityBadge({ severity }: { severity: Severity }) {
  return (
    <Badge className={severityStyles[severity]}>
      <span title={severityLabel[severity]}>{severity}</span>
    </Badge>
  );
}

const statusStyles: Record<IncidentStatus, string> = {
  OPEN: 'bg-red-50 text-red-700 ring-red-600/20',
  INVESTIGATING: 'bg-amber-50 text-amber-800 ring-amber-600/20',
  MITIGATED: 'bg-sky-50 text-sky-700 ring-sky-600/20',
  RESOLVED: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  CLOSED: 'bg-slate-50 text-slate-600 ring-slate-500/20',
};

export function StatusBadge({ status }: { status: IncidentStatus }) {
  return <Badge className={statusStyles[status]}>{titleCase(status)}</Badge>;
}

const serviceStyles: Record<ServiceStatus, { badge: string; dot: string }> = {
  OPERATIONAL: {
    badge: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
    dot: 'bg-emerald-500',
  },
  DEGRADED: { badge: 'bg-amber-50 text-amber-800 ring-amber-600/20', dot: 'bg-amber-500' },
  DOWN: { badge: 'bg-red-50 text-red-700 ring-red-600/20', dot: 'bg-red-500' },
  MAINTENANCE: { badge: 'bg-sky-50 text-sky-700 ring-sky-600/20', dot: 'bg-sky-500' },
};

export function ServiceStatusBadge({ status }: { status: ServiceStatus }) {
  return (
    <Badge className={serviceStyles[status].badge}>
      <span
        className={`mr-1.5 h-1.5 w-1.5 rounded-full ${serviceStyles[status].dot}`}
        aria-hidden="true"
      />
      {titleCase(status)}
    </Badge>
  );
}

export function RoleBadge({ role }: { role: Role }) {
  return (
    <Badge className="bg-indigo-50 text-indigo-700 ring-indigo-600/20">{titleCase(role)}</Badge>
  );
}
