import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { incidentApi } from '../services/endpoints';
import { qk, useServices, useTeams, useWorkspaceId } from '../hooks/queries';
import { SEVERITIES } from '../types';
import { Button, ErrorBanner, Field, Input, Modal, Select, Textarea } from './ui';

const schema = z.object({
  title: z.string().trim().min(3, 'Title must be at least 3 characters').max(200),
  description: z.string().max(10_000).optional(),
  severity: z.enum(['P1', 'P2', 'P3', 'P4']),
  serviceId: z.string().optional(),
  teamId: z.string().optional(),
  tags: z.string().optional(),
});
type FormValues = z.infer<typeof schema>;

const SEVERITY_HELP: Record<string, string> = {
  P1: 'Critical — major outage or data loss',
  P2: 'High — significant degradation',
  P3: 'Medium — limited impact',
  P4: 'Low — minor issue',
};

export function CreateIncidentModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ws = useWorkspaceId();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const services = useServices();
  const teams = useTeams();
  const { register, handleSubmit, formState, reset, watch } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { severity: 'P3' },
  });

  const mutation = useMutation({
    mutationFn: (v: FormValues) =>
      incidentApi.create({
        title: v.title,
        description: v.description || undefined,
        severity: v.severity,
        serviceId: v.serviceId || null,
        teamId: v.teamId || null,
        tags: v.tags
          ? v.tags
              .split(',')
              .map((t) => t.trim().toLowerCase())
              .filter(Boolean)
          : [],
      }),
    onSuccess: (incident) => {
      void queryClient.invalidateQueries({ queryKey: qk.incidents(ws) });
      void queryClient.invalidateQueries({ queryKey: qk.dashboard(ws) });
      reset();
      onClose();
      navigate(`/incidents/${incident.id}`);
    },
  });

  return (
    <Modal open={open} onClose={onClose} title="Declare an incident">
      <form onSubmit={handleSubmit((v) => mutation.mutate(v))} className="space-y-4" noValidate>
        <ErrorBanner error={mutation.error} />
        <Field label="Title" error={formState.errors.title?.message}>
          {(id) => (
            <Input
              id={id}
              placeholder="e.g. Payment API returning 500s"
              invalid={!!formState.errors.title}
              {...register('title')}
            />
          )}
        </Field>
        <Field label="Severity" hint={SEVERITY_HELP[watch('severity')]}>
          {(id) => (
            <Select id={id} {...register('severity')}>
              {SEVERITIES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Service">
            {(id) => (
              <Select id={id} {...register('serviceId')}>
                <option value="">None</option>
                {services.data?.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Team">
            {(id) => (
              <Select id={id} {...register('teamId')}>
                <option value="">None</option>
                {teams.data?.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        <Field label="Description">
          {(id) => (
            <Textarea
              id={id}
              rows={4}
              placeholder="What is happening? Who is affected?"
              {...register('description')}
            />
          )}
        </Field>
        <Field label="Tags" hint="Comma-separated, e.g. payments, customer-impact">
          {(id) => <Input id={id} {...register('tags')} />}
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={mutation.isPending}>
            Declare incident
          </Button>
        </div>
      </form>
    </Modal>
  );
}
