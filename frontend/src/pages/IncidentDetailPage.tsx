import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  qk,
  useAttachments,
  useCan,
  useComments,
  useIncident,
  useMembers,
  useServices,
  useTeams,
  useTimeline,
  useWorkspaceId,
} from '../hooks/queries';
import { useIncidentRealtime } from '../hooks/useRealtime';
import { incidentApi, type IncidentInput } from '../services/endpoints';
import { useAuthStore } from '../stores/auth';
import { SEVERITIES, TRANSITIONS, type IncidentDetail, type IncidentStatus } from '../types';
import { Button, Card, ErrorBanner, PageLoader, Select, Textarea } from '../components/ui';
import { SeverityBadge, StatusBadge } from '../components/badges';
import { IncidentTimeline } from '../components/IncidentTimeline';
import { dateTime, duration, fileSize, relativeTime, titleCase } from '../utils/format';

const TRANSITION_LABEL: Partial<Record<IncidentStatus, string>> = {
  INVESTIGATING: 'Start investigating',
  MITIGATED: 'Mark mitigated',
  RESOLVED: 'Resolve',
  CLOSED: 'Close',
  OPEN: 'Reopen',
};

export function IncidentDetailPage() {
  const { id = '' } = useParams();
  const ws = useWorkspaceId();
  const me = useAuthStore((s) => s.user);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const incident = useIncident(id);
  const timeline = useTimeline(id);
  const comments = useComments(id);
  const attachments = useAttachments(id);
  const members = useMembers();
  const services = useServices();
  const teams = useTeams();
  const canAssign = useCan('incident:assign');
  const canDelete = useCan('incident:delete');
  const canComment = useCan('comment:create');
  const canUpload = useCan('attachment:upload');
  const { viewers } = useIncidentRealtime(id);

  const refreshAll = () => void queryClient.invalidateQueries({ queryKey: qk.incident(ws, id) });

  const update = useMutation({
    mutationFn: (patch: Partial<IncidentInput> & { status?: IncidentStatus }) =>
      incidentApi.update(id, patch),
    onSuccess: (data) => {
      queryClient.setQueryData<IncidentDetail>(qk.incident(ws, id), data);
      void queryClient.invalidateQueries({ queryKey: qk.timeline(ws, id) });
      void queryClient.invalidateQueries({ queryKey: qk.incidents(ws) });
    },
  });

  const responders = useMutation({
    mutationFn: ({ userId, add }: { userId: string; add: boolean }) =>
      add ? incidentApi.addResponder(id, userId) : incidentApi.removeResponder(id, userId),
    onSuccess: refreshAll,
  });

  const remove = useMutation({
    mutationFn: () => incidentApi.remove(id),
    onSuccess: () => navigate('/incidents', { replace: true }),
  });

  if (incident.isLoading) return <PageLoader />;
  if (incident.error || !incident.data) {
    return (
      <div className="space-y-4">
        <ErrorBanner error={incident.error ?? 'Incident not found'} />
        <Link to="/incidents" className="text-sm text-indigo-600">
          ← Back to incidents
        </Link>
      </div>
    );
  }

  const i = incident.data;
  const editable = i.canModify;
  const otherViewers = viewers.filter((v) => v.id !== me?.id);
  const responderIds = new Set(i.responders.map((r) => r.userId));

  return (
    <div className="space-y-6">
      <div>
        <Link to="/incidents" className="text-sm text-slate-500 hover:text-slate-700">
          ← Incidents
        </Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm tabular-nums text-slate-400">INC-{i.number}</span>
              <SeverityBadge severity={i.severity} />
              <StatusBadge status={i.status} />
            </div>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">{i.title}</h1>
            <p className="mt-1 text-sm text-slate-500">
              Declared {relativeTime(i.createdAt)} by {i.createdBy?.name ?? 'unknown'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {editable &&
              TRANSITIONS[i.status].map((s) => (
                <Button
                  key={s}
                  variant={s === 'RESOLVED' ? 'primary' : 'secondary'}
                  loading={update.isPending && update.variables?.status === s}
                  onClick={() => update.mutate({ status: s })}
                >
                  {TRANSITION_LABEL[s] ?? titleCase(s)}
                </Button>
              ))}
            {canDelete && (
              <Button
                variant="danger"
                onClick={() =>
                  confirm('Delete this incident? This is recorded in the audit log.') &&
                  remove.mutate()
                }
              >
                Delete
              </Button>
            )}
          </div>
        </div>
        {otherViewers.length > 0 && (
          <p
            className="mt-3 inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1 text-xs text-emerald-700"
            aria-live="polite"
          >
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
            Also viewing: {otherViewers.map((v) => v.name).join(', ')}
          </p>
        )}
        {!editable && (
          <p className="mt-3 text-xs text-slate-500">You have read-only access to this incident.</p>
        )}
      </div>

      <ErrorBanner error={update.error ?? responders.error ?? remove.error} />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title="Description">
            <p className="whitespace-pre-wrap text-sm text-slate-700">
              {i.description || <span className="text-slate-400">No description.</span>}
            </p>
            {i.tags.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1">
                {i.tags.map((t) => (
                  <span key={t} className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                    #{t}
                  </span>
                ))}
              </div>
            )}
          </Card>

          <Card title={`Comments (${comments.data?.length ?? 0})`}>
            <ul className="space-y-4">
              {comments.data?.map((c) => (
                <li key={c.id} className="rounded-md bg-slate-50 p-3">
                  <p className="text-xs text-slate-500">
                    <span className="font-medium text-slate-700">
                      {c.author?.name ?? 'Unknown'}
                    </span>{' '}
                    · {relativeTime(c.createdAt)}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{c.content}</p>
                </li>
              ))}
            </ul>
            {canComment && <CommentForm incidentId={id} />}
          </Card>

          <Card title="Timeline">
            {timeline.data ? (
              <IncidentTimeline events={timeline.data} members={members.data ?? []} />
            ) : (
              <PageLoader />
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <Card title="Details">
            <dl className="space-y-3 text-sm">
              <div>
                <dt className="text-xs text-slate-500">Severity</dt>
                <dd>
                  <Select
                    aria-label="Severity"
                    disabled={!editable || update.isPending}
                    value={i.severity}
                    onChange={(e) =>
                      update.mutate({ severity: e.target.value as IncidentDetail['severity'] })
                    }
                  >
                    {SEVERITIES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </Select>
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Assignee</dt>
                <dd className="space-y-1">
                  <Select
                    aria-label="Assignee"
                    disabled={!editable || !canAssign || update.isPending}
                    value={i.assigneeId ?? ''}
                    onChange={(e) => update.mutate({ assigneeId: e.target.value || null })}
                  >
                    <option value="">Unassigned</option>
                    {members.data?.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </Select>
                  {editable && !canAssign && i.assigneeId !== me?.id && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => update.mutate({ assigneeId: me!.id })}
                    >
                      Assign to me
                    </Button>
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Team</dt>
                <dd>
                  <Select
                    aria-label="Team"
                    disabled={!editable || !canAssign || update.isPending}
                    value={i.teamId ?? ''}
                    onChange={(e) => update.mutate({ teamId: e.target.value || null })}
                  >
                    <option value="">None</option>
                    {teams.data?.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </Select>
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Service</dt>
                <dd>
                  <Select
                    aria-label="Service"
                    disabled={!editable || update.isPending}
                    value={i.serviceId ?? ''}
                    onChange={(e) => update.mutate({ serviceId: e.target.value || null })}
                  >
                    <option value="">None</option>
                    {services.data?.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </Select>
                </dd>
              </div>
              <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-3 text-xs">
                <div>
                  <dt className="text-slate-500">Declared</dt>
                  <dd>{dateTime(i.createdAt)}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Acknowledged</dt>
                  <dd>{i.acknowledgedAt ? dateTime(i.acknowledgedAt) : '—'}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Resolved</dt>
                  <dd>{i.resolvedAt ? dateTime(i.resolvedAt) : '—'}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Time to resolve</dt>
                  <dd>
                    {i.resolvedAt
                      ? duration(
                          (new Date(i.resolvedAt).getTime() - new Date(i.createdAt).getTime()) /
                            1000,
                        )
                      : '—'}
                  </dd>
                </div>
              </div>
            </dl>
          </Card>

          <Card title="Responders">
            <ul className="space-y-2">
              {i.responders.map((r) => (
                <li key={r.userId} className="flex items-center justify-between text-sm">
                  <span>{r.user?.name ?? 'Unknown'}</span>
                  {editable && (
                    <button
                      type="button"
                      className="text-xs text-slate-400 hover:text-red-600"
                      onClick={() => responders.mutate({ userId: r.userId, add: false })}
                    >
                      Remove
                    </button>
                  )}
                </li>
              ))}
              {i.responders.length === 0 && (
                <li className="text-sm text-slate-400">No responders yet.</li>
              )}
            </ul>
            {editable && (
              <Select
                aria-label="Add responder"
                className="mt-3"
                value=""
                onChange={(e) =>
                  e.target.value && responders.mutate({ userId: e.target.value, add: true })
                }
              >
                <option value="">+ Add responder…</option>
                {members.data
                  ?.filter((m) => !responderIds.has(m.id))
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
              </Select>
            )}
          </Card>

          <Card title="Attachments">
            <ul className="space-y-2">
              {attachments.data?.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-2 text-sm">
                  <button
                    type="button"
                    className="truncate text-left text-indigo-600 hover:underline"
                    onClick={async () => {
                      const { url } = await incidentApi.downloadUrl(id, a.id);
                      window.open(url, '_blank', 'noopener');
                    }}
                  >
                    {a.filename}
                  </button>
                  <span className="shrink-0 text-xs text-slate-400">{fileSize(a.size)}</span>
                </li>
              ))}
              {attachments.data?.length === 0 && (
                <li className="text-sm text-slate-400">No attachments.</li>
              )}
            </ul>
            {canUpload && editable && <UploadButton incidentId={id} />}
          </Card>
        </div>
      </div>
    </div>
  );
}

function CommentForm({ incidentId }: { incidentId: string }) {
  const ws = useWorkspaceId();
  const queryClient = useQueryClient();
  const [content, setContent] = useState('');
  const mutation = useMutation({
    mutationFn: () => incidentApi.addComment(incidentId, content.trim()),
    onSuccess: () => {
      setContent('');
      void queryClient.invalidateQueries({ queryKey: qk.comments(ws, incidentId) });
      void queryClient.invalidateQueries({ queryKey: qk.timeline(ws, incidentId) });
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (content.trim()) mutation.mutate();
  };
  return (
    <form onSubmit={submit} className="mt-4 space-y-2">
      <Textarea
        aria-label="New comment"
        rows={3}
        value={content}
        onChange={(e) => setContent(e.target.value)}
        placeholder="Share an update with responders…"
      />
      <ErrorBanner error={mutation.error} />
      <div className="flex justify-end">
        <Button type="submit" size="sm" loading={mutation.isPending} disabled={!content.trim()}>
          Comment
        </Button>
      </div>
    </form>
  );
}

function UploadButton({ incidentId }: { incidentId: string }) {
  const ws = useWorkspaceId();
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const mutation = useMutation({
    mutationFn: (file: File) => incidentApi.upload(incidentId, file),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: qk.attachments(ws, incidentId) }),
  });
  return (
    <div className="mt-3 space-y-2">
      <input
        ref={input}
        type="file"
        className="hidden"
        accept="image/png,image/jpeg,image/gif,image/webp,application/pdf,.txt,.log,.md,.csv,.json"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) mutation.mutate(f);
          e.target.value = '';
        }}
      />
      <Button
        size="sm"
        variant="secondary"
        loading={mutation.isPending}
        onClick={() => input.current?.click()}
      >
        Upload file
      </Button>
      <p className="text-xs text-slate-400">Screenshots, PDFs or logs · max 10 MB</p>
      <ErrorBanner error={mutation.error} />
    </div>
  );
}
