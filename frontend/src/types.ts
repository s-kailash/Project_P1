export type Role = 'OWNER' | 'ADMIN' | 'MANAGER' | 'ENGINEER' | 'VIEWER';
export type Severity = 'P1' | 'P2' | 'P3' | 'P4';
export type IncidentStatus = 'OPEN' | 'INVESTIGATING' | 'MITIGATED' | 'RESOLVED' | 'CLOSED';
export type ServiceStatus = 'OPERATIONAL' | 'DEGRADED' | 'DOWN' | 'MAINTENANCE';

export const ROLES: Role[] = ['OWNER', 'ADMIN', 'MANAGER', 'ENGINEER', 'VIEWER'];
export const SEVERITIES: Severity[] = ['P1', 'P2', 'P3', 'P4'];
export const STATUSES: IncidentStatus[] = [
  'OPEN',
  'INVESTIGATING',
  'MITIGATED',
  'RESOLVED',
  'CLOSED',
];
export const SERVICE_STATUSES: ServiceStatus[] = ['OPERATIONAL', 'DEGRADED', 'DOWN', 'MAINTENANCE'];

/** Mirrors the backend state machine (the server remains the authority). */
export const TRANSITIONS: Record<IncidentStatus, IncidentStatus[]> = {
  OPEN: ['INVESTIGATING', 'MITIGATED', 'RESOLVED'],
  INVESTIGATING: ['MITIGATED', 'RESOLVED'],
  MITIGATED: ['INVESTIGATING', 'RESOLVED'],
  RESOLVED: ['CLOSED', 'OPEN'],
  CLOSED: ['OPEN'],
};

export interface UserSummary {
  id: string;
  name: string;
  email: string;
}

export interface User extends UserSummary {
  emailVerifiedAt: string | null;
  createdAt: string;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  slug: string;
  role: Role;
}

export interface CurrentWorkspace extends WorkspaceSummary {
  permissions: string[];
}

export interface Paginated<T> {
  data: T[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}

export interface Incident {
  id: string;
  number: number;
  title: string;
  description: string;
  severity: Severity;
  status: IncidentStatus;
  serviceId: string | null;
  teamId: string | null;
  assigneeId: string | null;
  createdById: string;
  tags: string[];
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
  service: { id: string; name: string; status: ServiceStatus } | null;
  team: { id: string; name: string } | null;
  assignee: UserSummary | null;
  createdBy: UserSummary | null;
}

export interface IncidentDetail extends Incident {
  responders: { userId: string; addedAt: string; user: UserSummary | null }[];
  _count: { comments: number; attachments: number };
  canModify: boolean;
}

export interface IncidentEvent {
  id: string;
  eventType: string;
  metadata: Record<string, unknown>;
  createdAt: string;
  actor: { id: string; name: string } | null;
}

export interface Comment {
  id: string;
  content: string;
  createdAt: string;
  author: UserSummary | null;
}

export interface Attachment {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  uploadedById: string;
  createdAt: string;
}

export interface Service {
  id: string;
  name: string;
  description: string | null;
  status: ServiceStatus;
  ownerTeam: { id: string; name: string } | null;
  ownerTeamId: string | null;
  activeIncidents: number;
}

export interface Team {
  id: string;
  name: string;
  description: string | null;
  serviceCount: number;
  members: UserSummary[];
}

export interface Member extends UserSummary {
  role: Role;
  joinedAt: string;
}

export interface Invitation {
  id: string;
  email: string;
  role: Role;
  expiresAt: string;
  createdAt: string;
  token?: string;
}

export interface AuditLog {
  id: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  ipAddress: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  actor: UserSummary | null;
}

export interface Webhook {
  id: string;
  url: string;
  description: string | null;
  events: string[];
  enabled: boolean;
  createdAt: string;
  secret?: string;
}

export interface WebhookDelivery {
  id: string;
  event: string;
  status: 'PENDING' | 'SUCCEEDED' | 'FAILED';
  attempts: number;
  responseCode: number | null;
  lastError: string | null;
  createdAt: string;
  deliveredAt: string | null;
}

export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  role: Role;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  key?: string;
}

export interface Dashboard {
  summary: {
    incidentsThisMonth: number;
    p1ThisMonth: number;
    openIncidents: number;
    openP1: number;
    mttrSeconds: number | null;
    mttaSeconds: number | null;
    avgResolutionSecondsAllTime: number | null;
  };
  bySeverity: { severity: Severity; count: number }[];
  byStatus: { status: IncidentStatus; count: number }[];
  byService: { serviceId: string; name: string; count: number }[];
  teamWorkload: { teamId: string; name: string; open: number; resolved30d: number }[];
  trend: { date: string; created: number; resolved: number }[];
  generatedAt: string;
}
