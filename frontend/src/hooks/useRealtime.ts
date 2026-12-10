import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getSocket } from '../services/socket';
import { useAuthStore } from '../stores/auth';
import { qk } from './queries';

/** Subscribes to workspace-wide events and keeps list/dashboard caches fresh. */
export function useWorkspaceRealtime() {
  const queryClient = useQueryClient();
  const ws = useAuthStore((s) => s.activeWorkspaceId);
  const token = useAuthStore((s) => s.accessToken);

  useEffect(() => {
    if (!ws || !token) return;
    const socket = getSocket();
    const join = () => socket.emit('workspace:join', ws);
    const onIncident = () => {
      void queryClient.invalidateQueries({ queryKey: qk.incidents(ws) });
      void queryClient.invalidateQueries({ queryKey: qk.dashboard(ws) });
    };
    const onService = () => void queryClient.invalidateQueries({ queryKey: qk.services(ws) });

    socket.on('connect', join);
    socket.on('incident:changed', onIncident);
    socket.on('service:changed', onService);
    if (socket.connected) join();
    else socket.connect();

    return () => {
      socket.off('connect', join);
      socket.off('incident:changed', onIncident);
      socket.off('service:changed', onService);
    };
  }, [ws, token, queryClient]);
}

export interface Viewer {
  id: string;
  name: string;
}

/** Live updates + presence ("who else is looking at this incident") for one incident. */
export function useIncidentRealtime(incidentId: string) {
  const queryClient = useQueryClient();
  const ws = useAuthStore((s) => s.activeWorkspaceId);
  const [viewers, setViewers] = useState<Viewer[]>([]);

  useEffect(() => {
    if (!ws) return;
    const socket = getSocket();
    const join = () => socket.emit('incident:join', incidentId);
    const refresh = (key: readonly unknown[]) => () =>
      void queryClient.invalidateQueries({ queryKey: key });
    const onUpdated = refresh(qk.incident(ws, incidentId));
    const onEvent = refresh(qk.timeline(ws, incidentId));
    const onComment = refresh(qk.comments(ws, incidentId));
    const onAttachments = refresh(qk.attachments(ws, incidentId));
    const onPresence = (p: { incidentId: string; users: Viewer[] }) => {
      if (p.incidentId === incidentId) setViewers(p.users);
    };

    socket.on('connect', join);
    socket.on('incident:updated', onUpdated);
    socket.on('incident:event', onEvent);
    socket.on('incident:comment', onComment);
    socket.on('incident:attachments', onAttachments);
    socket.on('incident:presence', onPresence);
    if (socket.connected) join();

    return () => {
      socket.emit('incident:leave', incidentId);
      socket.off('connect', join);
      socket.off('incident:updated', onUpdated);
      socket.off('incident:event', onEvent);
      socket.off('incident:comment', onComment);
      socket.off('incident:attachments', onAttachments);
      socket.off('incident:presence', onPresence);
    };
  }, [incidentId, ws, queryClient]);

  return { viewers };
}
