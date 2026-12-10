import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { qk, useCan, useCurrentWorkspace, useMembers, useWorkspaceId } from '../hooks/queries';
import { governanceApi, WEBHOOK_EVENTS, workspaceApi } from '../services/endpoints';
import { useAuthStore } from '../stores/auth';
import { ROLES, type Role } from '../types';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Field,
  Input,
  PageHeader,
  PageLoader,
  Pagination,
  Select,
} from '../components/ui';
import { RoleBadge } from '../components/badges';
import { dateTime, relativeTime, titleCase } from '../utils/format';

// ─── Members & invitations ───────────────────────────────────────────────────

export function MembersPage() {
  const ws = useWorkspaceId();
  const me = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();
  const members = useMembers();
  const canManage = useCan('member:manage');
  const canInvite = useCan('member:invite');
  const invitations = useQuery({
    queryKey: qk.invitations(ws),
    queryFn: workspaceApi.invitations,
    enabled: canInvite,
  });
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('ENGINEER');
  const [lastInviteLink, setLastInviteLink] = useState<string | null>(null);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: qk.members(ws) });
    void queryClient.invalidateQueries({ queryKey: qk.invitations(ws) });
  };
  const invite = useMutation({
    mutationFn: () => workspaceApi.invite(email, role),
    onSuccess: (inv) => {
      setEmail('');
      // The token is only returned outside production (no email needed for demos).
      setLastInviteLink(
        inv.token ? `${window.location.origin}/accept-invite?token=${inv.token}` : null,
      );
      refresh();
    },
  });
  const changeRole = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: Role }) =>
      workspaceApi.changeRole(userId, role),
    onSuccess: refresh,
  });
  const remove = useMutation({ mutationFn: workspaceApi.removeMember, onSuccess: refresh });
  const revoke = useMutation({ mutationFn: workspaceApi.revokeInvitation, onSuccess: refresh });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    invite.mutate();
  };

  return (
    <>
      <PageHeader title="Members" description="People in this workspace and their roles." />
      <ErrorBanner error={changeRole.error ?? remove.error ?? revoke.error} />
      {canInvite && (
        <Card title="Invite a teammate" className="mb-6">
          <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
            <div className="min-w-64 flex-1">
              <Field label="Email">
                {(id) => (
                  <Input
                    id={id}
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                )}
              </Field>
            </div>
            <Field label="Role">
              {(id) => (
                <Select id={id} value={role} onChange={(e) => setRole(e.target.value as Role)}>
                  {ROLES.filter((r) => r !== 'OWNER').map((r) => (
                    <option key={r} value={r}>
                      {titleCase(r)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Button type="submit" loading={invite.isPending}>
              Send invite
            </Button>
          </form>
          <div className="mt-3">
            <ErrorBanner error={invite.error} />
          </div>
          {lastInviteLink && (
            <p className="mt-3 break-all rounded bg-slate-50 p-2 text-xs text-slate-600">
              Invitation emailed. Dev link: <code>{lastInviteLink}</code>
            </p>
          )}
        </Card>
      )}

      {members.isLoading ? (
        <PageLoader />
      ) : (
        <div className="overflow-x-auto rounded-lg bg-white shadow-xs ring-1 ring-slate-200">
          <table className="min-w-full divide-y divide-slate-100 text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">Name</th>
                <th className="px-4 py-2 font-medium">Email</th>
                <th className="px-4 py-2 font-medium">Role</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {members.data?.map((m) => (
                <tr key={m.id}>
                  <td className="px-4 py-2 font-medium">
                    {m.name}
                    {m.id === me?.id && <span className="ml-1 text-xs text-slate-400">(you)</span>}
                  </td>
                  <td className="px-4 py-2 text-slate-500">{m.email}</td>
                  <td className="px-4 py-2">
                    {canManage && m.id !== me?.id ? (
                      <Select
                        aria-label={`Role for ${m.name}`}
                        className="w-36"
                        value={m.role}
                        onChange={(e) =>
                          changeRole.mutate({ userId: m.id, role: e.target.value as Role })
                        }
                      >
                        {ROLES.map((r) => (
                          <option key={r} value={r}>
                            {titleCase(r)}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      <RoleBadge role={m.role} />
                    )}
                  </td>
                  <td className="px-4 py-2 text-right">
                    {canManage && m.id !== me?.id && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          confirm(`Remove ${m.name} from the workspace?`) && remove.mutate(m.id)
                        }
                      >
                        Remove
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {canInvite && !!invitations.data?.length && (
        <Card title="Pending invitations" className="mt-6">
          <ul className="divide-y divide-slate-100 text-sm">
            {invitations.data.map((inv) => (
              <li key={inv.id} className="flex items-center justify-between py-2">
                <span>
                  {inv.email} · <RoleBadge role={inv.role} />{' '}
                  <span className="text-xs text-slate-400">
                    expires {relativeTime(inv.expiresAt)}
                  </span>
                </span>
                <Button variant="ghost" size="sm" onClick={() => revoke.mutate(inv.id)}>
                  Revoke
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

// ─── Audit log ───────────────────────────────────────────────────────────────

export function AuditLogPage() {
  const ws = useWorkspaceId();
  const [page, setPage] = useState(1);
  const [action, setAction] = useState('');
  const query = { page, action: action || undefined };
  const logs = useQuery({
    queryKey: qk.audit(ws, query),
    queryFn: () => governanceApi.auditLogs(query),
  });

  return (
    <>
      <PageHeader
        title="Audit log"
        description="Security-sensitive and operational actions in this workspace."
      />
      <div className="mb-4 max-w-xs">
        <Input
          aria-label="Filter by action"
          placeholder="Filter by action, e.g. ROLE_CHANGED"
          value={action}
          onChange={(e) => {
            setAction(e.target.value.toUpperCase());
            setPage(1);
          }}
        />
      </div>
      {logs.isLoading ? (
        <PageLoader />
      ) : !logs.data?.data.length ? (
        <EmptyState title="No audit entries" />
      ) : (
        <div className="overflow-x-auto rounded-lg bg-white shadow-xs ring-1 ring-slate-200">
          <table className="min-w-full divide-y divide-slate-100 text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">When</th>
                <th className="px-4 py-2 font-medium">Actor</th>
                <th className="px-4 py-2 font-medium">Action</th>
                <th className="px-4 py-2 font-medium">Resource</th>
                <th className="px-4 py-2 font-medium">IP</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.data.data.map((l) => (
                <tr key={l.id}>
                  <td className="whitespace-nowrap px-4 py-2 text-slate-500">
                    {dateTime(l.createdAt)}
                  </td>
                  <td className="px-4 py-2">{l.actor?.name ?? 'System'}</td>
                  <td className="px-4 py-2">
                    <Badge className="bg-slate-50 font-mono text-slate-700 ring-slate-300">
                      {l.action}
                    </Badge>
                  </td>
                  <td className="px-4 py-2 text-slate-500">
                    {l.resourceType}
                    {l.resourceId && (
                      <span className="ml-1 font-mono text-xs text-slate-400">
                        {l.resourceId.slice(0, 8)}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2 font-mono text-xs text-slate-400">
                    {l.ipAddress ?? '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {logs.data && (
        <Pagination
          page={logs.data.meta.page}
          totalPages={logs.data.meta.totalPages}
          onChange={setPage}
        />
      )}
    </>
  );
}

// ─── Webhooks ────────────────────────────────────────────────────────────────

export function WebhooksPage() {
  const ws = useWorkspaceId();
  const queryClient = useQueryClient();
  const webhooks = useQuery({ queryKey: qk.webhooks(ws), queryFn: governanceApi.webhooks });
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState<string[]>(['incident.created', 'incident.resolved']);
  const [secret, setSecret] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const refresh = () => void queryClient.invalidateQueries({ queryKey: qk.webhooks(ws) });
  const create = useMutation({
    mutationFn: () => governanceApi.createWebhook({ url, events }),
    onSuccess: (w) => {
      setSecret(w.secret ?? null);
      setUrl('');
      refresh();
    },
  });
  const toggle = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      governanceApi.updateWebhook(id, { enabled }),
    onSuccess: refresh,
  });
  const remove = useMutation({ mutationFn: governanceApi.removeWebhook, onSuccess: refresh });
  const test = useMutation({
    mutationFn: governanceApi.testWebhook,
    onSuccess: (_d, id) => {
      setSelected(id);
      setTimeout(
        () => void queryClient.invalidateQueries({ queryKey: qk.deliveries(ws, id) }),
        2000,
      );
    },
  });

  return (
    <>
      <PageHeader
        title="Webhooks"
        description="Push incident events to external systems. Payloads are signed with HMAC-SHA256."
      />
      <Card title="New endpoint" className="mb-6">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
          className="space-y-3"
        >
          <Field label="Endpoint URL">
            {(id) => (
              <Input
                id={id}
                type="url"
                required
                placeholder="https://example.com/webhooks/opshub"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            )}
          </Field>
          <fieldset>
            <legend className="text-sm font-medium text-slate-700">Events</legend>
            <div className="mt-1 flex flex-wrap gap-3">
              {WEBHOOK_EVENTS.map((ev) => (
                <label key={ev} className="flex items-center gap-1.5 text-sm">
                  <input
                    type="checkbox"
                    checked={events.includes(ev)}
                    onChange={() =>
                      setEvents(
                        events.includes(ev) ? events.filter((x) => x !== ev) : [...events, ev],
                      )
                    }
                  />
                  <code className="text-xs">{ev}</code>
                </label>
              ))}
            </div>
          </fieldset>
          <ErrorBanner error={create.error} />
          <Button type="submit" loading={create.isPending} disabled={!events.length}>
            Add endpoint
          </Button>
        </form>
        {secret && (
          <div className="mt-4 rounded-md bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
            <p className="font-medium">Signing secret — copy it now, it won’t be shown again:</p>
            <code className="mt-1 block break-all">{secret}</code>
          </div>
        )}
      </Card>

      <ErrorBanner error={toggle.error ?? remove.error ?? test.error} />
      {webhooks.isLoading ? (
        <PageLoader />
      ) : !webhooks.data?.length ? (
        <EmptyState title="No webhooks configured" />
      ) : (
        <div className="space-y-4">
          {webhooks.data.map((w) => (
            <Card
              key={w.id}
              title={<code className="text-xs">{w.url}</code>}
              actions={
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={test.isPending && test.variables === w.id}
                    onClick={() => test.mutate(w.id)}
                  >
                    Send test
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => toggle.mutate({ id: w.id, enabled: !w.enabled })}
                  >
                    {w.enabled ? 'Disable' : 'Enable'}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setSelected(selected === w.id ? null : w.id)}
                  >
                    Deliveries
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => confirm('Delete this webhook?') && remove.mutate(w.id)}
                  >
                    Delete
                  </Button>
                </div>
              }
            >
              <p className="text-xs text-slate-500">
                {w.enabled ? 'Enabled' : 'Disabled'} · {w.events.join(', ')}
              </p>
              {selected === w.id && <Deliveries webhookId={w.id} />}
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

function Deliveries({ webhookId }: { webhookId: string }) {
  const ws = useWorkspaceId();
  const deliveries = useQuery({
    queryKey: qk.deliveries(ws, webhookId),
    queryFn: () => governanceApi.deliveries(webhookId),
    refetchInterval: 5000,
  });
  if (deliveries.isLoading) return <PageLoader />;
  if (!deliveries.data?.data.length)
    return <p className="mt-3 text-sm text-slate-400">No deliveries yet.</p>;
  const tone = {
    SUCCEEDED: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
    FAILED: 'bg-red-50 text-red-700 ring-red-600/20',
    PENDING: 'bg-amber-50 text-amber-800 ring-amber-600/20',
  };
  return (
    <table className="mt-3 w-full text-xs">
      <thead className="text-left text-slate-500">
        <tr>
          <th className="py-1">Event</th>
          <th>Status</th>
          <th>Attempts</th>
          <th>Response</th>
          <th>When</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {deliveries.data.data.map((d) => (
          <tr key={d.id}>
            <td className="py-1 font-mono">{d.event}</td>
            <td>
              <Badge className={tone[d.status]}>{d.status}</Badge>
            </td>
            <td className="tabular-nums">{d.attempts}</td>
            <td className="font-mono">
              {d.responseCode ?? (d.lastError ? <span title={d.lastError}>error</span> : '—')}
            </td>
            <td className="text-slate-500">{relativeTime(d.createdAt)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ─── API keys ────────────────────────────────────────────────────────────────

export function ApiKeysPage() {
  const ws = useWorkspaceId();
  const queryClient = useQueryClient();
  const keys = useQuery({ queryKey: qk.apiKeys(ws), queryFn: governanceApi.apiKeys });
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role>('VIEWER');
  const [created, setCreated] = useState<string | null>(null);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: qk.apiKeys(ws) });
  const create = useMutation({
    mutationFn: () => governanceApi.createApiKey({ name, role }),
    onSuccess: (k) => {
      setCreated(k.key ?? null);
      setName('');
      refresh();
    },
  });
  const revoke = useMutation({ mutationFn: governanceApi.revokeApiKey, onSuccess: refresh });

  return (
    <>
      <PageHeader
        title="API keys"
        description="Machine credentials for integrations. Send as the X-API-Key header."
      />
      <Card title="Create key" className="mb-6">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
          className="flex flex-wrap items-end gap-3"
        >
          <div className="min-w-64 flex-1">
            <Field label="Name">
              {(id) => (
                <Input
                  id={id}
                  required
                  placeholder="e.g. Datadog alerts"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              )}
            </Field>
          </div>
          <Field label="Role">
            {(id) => (
              <Select id={id} value={role} onChange={(e) => setRole(e.target.value as Role)}>
                {(['MANAGER', 'ENGINEER', 'VIEWER'] as Role[]).map((r) => (
                  <option key={r} value={r}>
                    {titleCase(r)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Button type="submit" loading={create.isPending}>
            Create key
          </Button>
        </form>
        <div className="mt-3">
          <ErrorBanner error={create.error} />
        </div>
        {created && (
          <div className="mt-3 rounded-md bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
            <p className="font-medium">
              Copy this key now — only a hash is stored, so it can’t be shown again:
            </p>
            <code className="mt-1 block break-all">{created}</code>
          </div>
        )}
      </Card>
      <ErrorBanner error={revoke.error} />
      {keys.isLoading ? (
        <PageLoader />
      ) : !keys.data?.length ? (
        <EmptyState title="No API keys" />
      ) : (
        <div className="overflow-x-auto rounded-lg bg-white shadow-xs ring-1 ring-slate-200">
          <table className="min-w-full divide-y divide-slate-100 text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">Name</th>
                <th className="px-4 py-2 font-medium">Key</th>
                <th className="px-4 py-2 font-medium">Role</th>
                <th className="px-4 py-2 font-medium">Last used</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {keys.data.map((k) => (
                <tr key={k.id} className={k.revokedAt ? 'opacity-50' : ''}>
                  <td className="px-4 py-2 font-medium">{k.name}</td>
                  <td className="px-4 py-2 font-mono text-xs">{k.prefix}…</td>
                  <td className="px-4 py-2">
                    <RoleBadge role={k.role} />
                  </td>
                  <td className="px-4 py-2 text-slate-500">
                    {k.lastUsedAt ? relativeTime(k.lastUsedAt) : 'Never'}
                  </td>
                  <td className="px-4 py-2 text-right">
                    {k.revokedAt ? (
                      <span className="text-xs text-slate-400">Revoked</span>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => confirm(`Revoke ${k.name}?`) && revoke.mutate(k.id)}
                      >
                        Revoke
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

// ─── Settings ────────────────────────────────────────────────────────────────

export function SettingsPage() {
  const ws = useWorkspaceId();
  const queryClient = useQueryClient();
  const current = useCurrentWorkspace();
  const canManage = useCan('workspace:manage');
  const [name, setName] = useState<string | null>(null);
  const update = useMutation({
    mutationFn: () => workspaceApi.update(name ?? ''),
    onSuccess: (w) => {
      const store = useAuthStore.getState();
      store.setSession(
        store.user!,
        store.workspaces.map((x) => (x.id === w.id ? { ...x, name: w.name } : x)),
      );
      void queryClient.invalidateQueries({ queryKey: qk.current(ws) });
      setName(null);
    },
  });

  if (current.isLoading || !current.data) return <PageLoader />;
  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Workspace">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              update.mutate();
            }}
            className="space-y-3"
          >
            <Field label="Name">
              {(id) => (
                <Input
                  id={id}
                  disabled={!canManage}
                  value={name ?? current.data.name}
                  onChange={(e) => setName(e.target.value)}
                />
              )}
            </Field>
            <ErrorBanner error={update.error} />
            {canManage && (
              <Button type="submit" loading={update.isPending} disabled={name === null}>
                Save
              </Button>
            )}
          </form>
        </Card>
        <Card title="Your permissions">
          <p className="mb-2 text-sm text-slate-500">
            Role: <RoleBadge role={current.data.role} />
          </p>
          <ul className="flex flex-wrap gap-1">
            {current.data.permissions.map((p) => (
              <li key={p}>
                <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">{p}</code>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
