import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { qk, useCan, useMembers, useServices, useTeams, useWorkspaceId } from '../hooks/queries';
import { catalogApi } from '../services/endpoints';
import { SERVICE_STATUSES, type ServiceStatus } from '../types';
import {
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Field,
  Input,
  Modal,
  PageHeader,
  PageLoader,
  Select,
} from '../components/ui';
import { ServiceStatusBadge } from '../components/badges';
import { titleCase } from '../utils/format';

// ─── Services ────────────────────────────────────────────────────────────────

export function ServicesPage() {
  const ws = useWorkspaceId();
  const queryClient = useQueryClient();
  const services = useServices();
  const teams = useTeams();
  const canManage = useCan('service:manage');
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', description: '', ownerTeamId: '' });

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: qk.services(ws) });
  const create = useMutation({
    mutationFn: () =>
      catalogApi.createService({
        name: form.name,
        description: form.description || undefined,
        ownerTeamId: form.ownerTeamId || null,
      }),
    onSuccess: () => {
      invalidate();
      setOpen(false);
      setForm({ name: '', description: '', ownerTeamId: '' });
    },
  });
  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: ServiceStatus }) =>
      catalogApi.updateService(id, { status }),
    onSuccess: invalidate,
  });
  const remove = useMutation({ mutationFn: catalogApi.removeService, onSuccess: invalidate });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };

  return (
    <>
      <PageHeader
        title="Services"
        description="The systems your teams operate."
        actions={canManage && <Button onClick={() => setOpen(true)}>Add service</Button>}
      />
      <ErrorBanner error={setStatus.error ?? remove.error} />
      {services.isLoading ? (
        <PageLoader />
      ) : !services.data?.length ? (
        <EmptyState
          title="No services yet"
          description="Register services like Payment API or Database to link incidents to them."
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {services.data.map((s) => (
            <div key={s.id} className="rounded-lg bg-white p-4 shadow-xs ring-1 ring-slate-200">
              <div className="flex items-start justify-between gap-2">
                <h3 className="font-medium">{s.name}</h3>
                <ServiceStatusBadge status={s.status} />
              </div>
              {s.description && <p className="mt-1 text-sm text-slate-500">{s.description}</p>}
              <p className="mt-3 text-xs text-slate-500">
                Owner: {s.ownerTeam?.name ?? '—'} ·{' '}
                <Link
                  className="text-indigo-600 hover:underline"
                  to={`/incidents?serviceId=${s.id}&status=OPEN,INVESTIGATING,MITIGATED`}
                >
                  {s.activeIncidents} active incident{s.activeIncidents === 1 ? '' : 's'}
                </Link>
              </p>
              {canManage && (
                <div className="mt-3 flex gap-2">
                  <Select
                    aria-label={`Status of ${s.name}`}
                    value={s.status}
                    onChange={(e) =>
                      setStatus.mutate({ id: s.id, status: e.target.value as ServiceStatus })
                    }
                  >
                    {SERVICE_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {titleCase(st)}
                      </option>
                    ))}
                  </Select>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => confirm(`Delete ${s.name}?`) && remove.mutate(s.id)}
                  >
                    Delete
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="Add service">
        <form onSubmit={submit} className="space-y-4">
          <ErrorBanner error={create.error} />
          <Field label="Name">
            {(id) => (
              <Input
                id={id}
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            )}
          </Field>
          <Field label="Description">
            {(id) => (
              <Input
                id={id}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
              />
            )}
          </Field>
          <Field label="Owner team">
            {(id) => (
              <Select
                id={id}
                value={form.ownerTeamId}
                onChange={(e) => setForm({ ...form, ownerTeamId: e.target.value })}
              >
                <option value="">None</option>
                {teams.data?.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={create.isPending}>
              Create
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

// ─── Teams ───────────────────────────────────────────────────────────────────

export function TeamsPage() {
  const ws = useWorkspaceId();
  const queryClient = useQueryClient();
  const teams = useTeams();
  const members = useMembers();
  const canManage = useCan('team:manage');
  const [name, setName] = useState('');

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: qk.teams(ws) });
  const create = useMutation({
    mutationFn: () => catalogApi.createTeam({ name }),
    onSuccess: () => {
      setName('');
      invalidate();
    },
  });
  const remove = useMutation({ mutationFn: catalogApi.removeTeam, onSuccess: invalidate });
  const membership = useMutation({
    mutationFn: ({ teamId, userId, add }: { teamId: string; userId: string; add: boolean }) =>
      add ? catalogApi.addTeamMember(teamId, userId) : catalogApi.removeTeamMember(teamId, userId),
    onSuccess: invalidate,
  });

  return (
    <>
      <PageHeader
        title="Teams"
        description="Group responders; engineers can act on incidents assigned to their teams."
      />
      {canManage && (
        <form
          className="mb-6 flex max-w-md gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) create.mutate();
          }}
        >
          <Input
            aria-label="New team name"
            placeholder="New team name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Button type="submit" loading={create.isPending}>
            Add team
          </Button>
        </form>
      )}
      <ErrorBanner error={create.error ?? remove.error ?? membership.error} />
      {teams.isLoading ? (
        <PageLoader />
      ) : !teams.data?.length ? (
        <EmptyState title="No teams yet" />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {teams.data.map((t) => {
            const memberIds = new Set(t.members.map((m) => m.id));
            return (
              <Card
                key={t.id}
                title={t.name}
                actions={
                  canManage && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => confirm(`Delete team ${t.name}?`) && remove.mutate(t.id)}
                    >
                      Delete
                    </Button>
                  )
                }
              >
                {t.description && <p className="mb-3 text-sm text-slate-500">{t.description}</p>}
                <ul className="space-y-1 text-sm">
                  {t.members.map((m) => (
                    <li key={m.id} className="flex justify-between">
                      <span>{m.name}</span>
                      {canManage && (
                        <button
                          type="button"
                          className="text-xs text-slate-400 hover:text-red-600"
                          onClick={() =>
                            membership.mutate({ teamId: t.id, userId: m.id, add: false })
                          }
                        >
                          Remove
                        </button>
                      )}
                    </li>
                  ))}
                  {t.members.length === 0 && <li className="text-slate-400">No members.</li>}
                </ul>
                {canManage && (
                  <Select
                    aria-label={`Add member to ${t.name}`}
                    className="mt-3"
                    value=""
                    onChange={(e) =>
                      e.target.value &&
                      membership.mutate({ teamId: t.id, userId: e.target.value, add: true })
                    }
                  >
                    <option value="">+ Add member…</option>
                    {members.data
                      ?.filter((m) => !memberIds.has(m.id))
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                  </Select>
                )}
                <p className="mt-3 text-xs text-slate-400">
                  {t.serviceCount} service{t.serviceCount === 1 ? '' : 's'} owned
                </p>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
