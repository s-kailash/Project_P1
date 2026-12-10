import { api } from './api';
import type {
  ApiKey,
  Attachment,
  AuditLog,
  Comment,
  CurrentWorkspace,
  Dashboard,
  Incident,
  IncidentDetail,
  IncidentEvent,
  IncidentStatus,
  Invitation,
  Member,
  Paginated,
  Role,
  Service,
  ServiceStatus,
  Severity,
  Team,
  User,
  Webhook,
  WebhookDelivery,
  WorkspaceSummary,
} from '../types';

/** Typed API surface. Components never call fetch directly. */

export interface IncidentFilters {
  status?: IncidentStatus[];
  severity?: Severity[];
  serviceId?: string;
  teamId?: string;
  assigneeId?: string;
  q?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
  sort?: string;
}

export interface IncidentInput {
  title: string;
  description?: string;
  severity: Severity;
  serviceId?: string | null;
  teamId?: string | null;
  assigneeId?: string | null;
  tags?: string[];
}

type AuthResponse = { user: User; accessToken: string };

export const authApi = {
  login: (body: { email: string; password: string }) =>
    api.post<AuthResponse>('/auth/login', body, { workspace: false }),
  register: (body: { email: string; password: string; name: string }) =>
    api.post<AuthResponse>('/auth/register', body, { workspace: false }),
  logout: () => api.post<void>('/auth/logout', undefined, { workspace: false }),
  me: () =>
    api.get<{ user: User; workspaces: WorkspaceSummary[] }>('/auth/me', undefined, {
      workspace: false,
    }),
  forgotPassword: (email: string) =>
    api.post<{ message: string }>('/auth/forgot-password', { email }, { workspace: false }),
  resetPassword: (token: string, password: string) =>
    api.post<void>('/auth/reset-password', { token, password }, { workspace: false }),
  verifyEmail: (token: string) =>
    api.post<void>('/auth/verify-email', { token }, { workspace: false }),
  resendVerification: () =>
    api.post<void>('/auth/resend-verification', undefined, { workspace: false }),
};

export const workspaceApi = {
  create: (name: string) =>
    api.post<WorkspaceSummary>('/workspaces', { name }, { workspace: false }),
  current: () => api.get<CurrentWorkspace>('/workspaces/current'),
  update: (name: string) => api.patch<WorkspaceSummary>('/workspaces/current', { name }),
  members: () => api.get<{ data: Member[] }>('/members').then((r) => r.data),
  changeRole: (userId: string, role: Role) => api.patch(`/members/${userId}`, { role }),
  removeMember: (userId: string) => api.delete(`/members/${userId}`),
  invitations: () => api.get<{ data: Invitation[] }>('/invitations').then((r) => r.data),
  invite: (email: string, role: Role) => api.post<Invitation>('/invitations', { email, role }),
  revokeInvitation: (id: string) => api.delete(`/invitations/${id}`),
  previewInvitation: (token: string) =>
    api.post<{ workspaceName: string; email: string; role: Role }>(
      '/invitations/preview',
      { token },
      { workspace: false },
    ),
  acceptInvitation: (token: string) =>
    api.post<{ workspaceId: string; role: Role }>(
      '/invitations/accept',
      { token },
      { workspace: false },
    ),
};

export const incidentApi = {
  list: (filters: IncidentFilters) => api.get<Paginated<Incident>>('/incidents', { ...filters }),
  get: (id: string) => api.get<IncidentDetail>(`/incidents/${id}`),
  create: (body: IncidentInput) => api.post<Incident>('/incidents', body),
  update: (id: string, body: Partial<IncidentInput> & { status?: IncidentStatus }) =>
    api.patch<IncidentDetail>(`/incidents/${id}`, body),
  remove: (id: string) => api.delete(`/incidents/${id}`),
  timeline: (id: string) =>
    api.get<{ data: IncidentEvent[] }>(`/incidents/${id}/timeline`).then((r) => r.data),
  comments: (id: string) =>
    api.get<{ data: Comment[] }>(`/incidents/${id}/comments`).then((r) => r.data),
  addComment: (id: string, content: string) =>
    api.post<Comment>(`/incidents/${id}/comments`, { content }),
  addResponder: (id: string, userId: string) =>
    api.post<IncidentDetail>(`/incidents/${id}/responders`, { userId }),
  removeResponder: (id: string, userId: string) =>
    api.delete<IncidentDetail>(`/incidents/${id}/responders/${userId}`),
  attachments: (id: string) =>
    api.get<{ data: Attachment[] }>(`/incidents/${id}/attachments`).then((r) => r.data),
  upload: (id: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return api.post<Attachment>(`/incidents/${id}/attachments`, form);
  },
  downloadUrl: (id: string, attachmentId: string) =>
    api.get<{ url: string }>(`/incidents/${id}/attachments/${attachmentId}/download`),
  removeAttachment: (id: string, attachmentId: string) =>
    api.delete(`/incidents/${id}/attachments/${attachmentId}`),
};

export const catalogApi = {
  services: () => api.get<{ data: Service[] }>('/services').then((r) => r.data),
  createService: (body: { name: string; description?: string; ownerTeamId?: string | null }) =>
    api.post<Service>('/services', body),
  updateService: (
    id: string,
    body: { status?: ServiceStatus; name?: string; ownerTeamId?: string | null },
  ) => api.patch<Service>(`/services/${id}`, body),
  removeService: (id: string) => api.delete(`/services/${id}`),
  teams: () => api.get<{ data: Team[] }>('/teams').then((r) => r.data),
  createTeam: (body: { name: string; description?: string }) => api.post<Team>('/teams', body),
  removeTeam: (id: string) => api.delete(`/teams/${id}`),
  addTeamMember: (teamId: string, userId: string) =>
    api.post(`/teams/${teamId}/members`, { userId }),
  removeTeamMember: (teamId: string, userId: string) =>
    api.delete(`/teams/${teamId}/members/${userId}`),
};

export const governanceApi = {
  dashboard: () => api.get<Dashboard>('/analytics/dashboard'),
  auditLogs: (query: { page?: number; action?: string; resourceType?: string }) =>
    api.get<Paginated<AuditLog>>('/audit-logs', query),
  webhooks: () => api.get<{ data: Webhook[] }>('/webhooks').then((r) => r.data),
  createWebhook: (body: { url: string; description?: string; events: string[] }) =>
    api.post<Webhook>('/webhooks', body),
  updateWebhook: (id: string, body: { enabled?: boolean }) =>
    api.patch<Webhook>(`/webhooks/${id}`, body),
  removeWebhook: (id: string) => api.delete(`/webhooks/${id}`),
  testWebhook: (id: string) => api.post<{ deliveryId: string }>(`/webhooks/${id}/test`),
  deliveries: (id: string) =>
    api.get<Paginated<WebhookDelivery>>(`/webhooks/${id}/deliveries`, { limit: 20 }),
  apiKeys: () => api.get<{ data: ApiKey[] }>('/api-keys').then((r) => r.data),
  createApiKey: (body: { name: string; role: Role; expiresInDays?: number }) =>
    api.post<ApiKey>('/api-keys', body),
  revokeApiKey: (id: string) => api.delete(`/api-keys/${id}`),
};

export const WEBHOOK_EVENTS = [
  'incident.created',
  'incident.updated',
  'incident.resolved',
  'incident.comment.created',
  'service.down',
];
