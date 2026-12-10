import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useAuthStore } from '../stores/auth';
import {
  catalogApi,
  governanceApi,
  incidentApi,
  workspaceApi,
  type IncidentFilters,
} from '../services/endpoints';

/**
 * Query-key factory. Every key is namespaced by workspace id, so switching tenants
 * can never show cached data from another workspace.
 */
export const qk = {
  all: (ws: string | null) => ['ws', ws] as const,
  current: (ws: string | null) => ['ws', ws, 'current'] as const,
  incidents: (ws: string | null) => ['ws', ws, 'incidents'] as const,
  incidentList: (ws: string | null, f: IncidentFilters) =>
    ['ws', ws, 'incidents', 'list', f] as const,
  incident: (ws: string | null, id: string) => ['ws', ws, 'incidents', 'detail', id] as const,
  timeline: (ws: string | null, id: string) =>
    ['ws', ws, 'incidents', 'detail', id, 'timeline'] as const,
  comments: (ws: string | null, id: string) =>
    ['ws', ws, 'incidents', 'detail', id, 'comments'] as const,
  attachments: (ws: string | null, id: string) =>
    ['ws', ws, 'incidents', 'detail', id, 'attachments'] as const,
  services: (ws: string | null) => ['ws', ws, 'services'] as const,
  teams: (ws: string | null) => ['ws', ws, 'teams'] as const,
  members: (ws: string | null) => ['ws', ws, 'members'] as const,
  invitations: (ws: string | null) => ['ws', ws, 'invitations'] as const,
  dashboard: (ws: string | null) => ['ws', ws, 'dashboard'] as const,
  audit: (ws: string | null, q: object) => ['ws', ws, 'audit', q] as const,
  webhooks: (ws: string | null) => ['ws', ws, 'webhooks'] as const,
  deliveries: (ws: string | null, id: string) => ['ws', ws, 'webhooks', id, 'deliveries'] as const,
  apiKeys: (ws: string | null) => ['ws', ws, 'api-keys'] as const,
};

export const useWorkspaceId = () => useAuthStore((s) => s.activeWorkspaceId);

export function useCurrentWorkspace() {
  const ws = useWorkspaceId();
  return useQuery({
    queryKey: qk.current(ws),
    queryFn: workspaceApi.current,
    enabled: !!ws,
    staleTime: 60_000,
  });
}

/** UI-level permission check. The API enforces the same rules; this only hides controls. */
export function useCan(permission: string): boolean {
  const { data } = useCurrentWorkspace();
  return data?.permissions.includes(permission) ?? false;
}

export function useIncidents(filters: IncidentFilters) {
  const ws = useWorkspaceId();
  return useQuery({
    queryKey: qk.incidentList(ws, filters),
    queryFn: () => incidentApi.list(filters),
    enabled: !!ws,
    placeholderData: keepPreviousData, // no flicker while paginating/filtering
  });
}

export function useIncident(id: string) {
  const ws = useWorkspaceId();
  return useQuery({
    queryKey: qk.incident(ws, id),
    queryFn: () => incidentApi.get(id),
    enabled: !!ws,
  });
}

export function useTimeline(id: string) {
  const ws = useWorkspaceId();
  return useQuery({
    queryKey: qk.timeline(ws, id),
    queryFn: () => incidentApi.timeline(id),
    enabled: !!ws,
  });
}

export function useComments(id: string) {
  const ws = useWorkspaceId();
  return useQuery({
    queryKey: qk.comments(ws, id),
    queryFn: () => incidentApi.comments(id),
    enabled: !!ws,
  });
}

export function useAttachments(id: string) {
  const ws = useWorkspaceId();
  return useQuery({
    queryKey: qk.attachments(ws, id),
    queryFn: () => incidentApi.attachments(id),
    enabled: !!ws,
  });
}

export function useServices() {
  const ws = useWorkspaceId();
  return useQuery({
    queryKey: qk.services(ws),
    queryFn: catalogApi.services,
    enabled: !!ws,
    staleTime: 30_000,
  });
}

export function useTeams() {
  const ws = useWorkspaceId();
  return useQuery({
    queryKey: qk.teams(ws),
    queryFn: catalogApi.teams,
    enabled: !!ws,
    staleTime: 30_000,
  });
}

export function useMembers() {
  const ws = useWorkspaceId();
  return useQuery({
    queryKey: qk.members(ws),
    queryFn: workspaceApi.members,
    enabled: !!ws,
    staleTime: 30_000,
  });
}

export function useDashboard() {
  const ws = useWorkspaceId();
  return useQuery({ queryKey: qk.dashboard(ws), queryFn: governanceApi.dashboard, enabled: !!ws });
}
