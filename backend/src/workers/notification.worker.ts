import type { Job } from 'bullmq';
import type { Role } from '@prisma/client';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { memberRepository } from '../repositories/workspace.repository.js';
import { teamRepository } from '../repositories/catalog.repository.js';
import { getQueue, QueueName } from '../jobs/queues.js';
import type { EventJobData } from './webhook.worker.js';

interface IncidentSnapshot {
  id: string;
  number: number;
  title: string;
  severity: string;
  status: string;
  teamId: string | null;
  assigneeId: string | null;
}

interface EventPayload {
  incident?: IncidentSnapshot;
  service?: { id: string; name: string };
  changes?: { eventType: string; metadata: Record<string, unknown> }[];
  actorId?: string;
}

const LEADERSHIP: Role[] = ['OWNER', 'ADMIN', 'MANAGER'];

async function leadership(workspaceId: string) {
  return (await memberRepository.listByRoles(workspaceId, LEADERSHIP)).map((m) => m.userId);
}

/**
 * Decides WHO should hear about an event and queues one email per recipient.
 * Recipients are deduplicated and the actor is never notified of their own action.
 */
export async function processNotification(job: Pick<Job<EventJobData>, 'data'>) {
  const { outboxId, workspaceId, type } = job.data;
  const payload = job.data.payload as EventPayload;
  if (!workspaceId) return { sent: 0 };

  const recipients = new Set<string>();
  let headline = '';
  const incident = payload.incident;

  switch (type) {
    case 'incident.created': {
      if (!incident) break;
      headline = `New ${incident.severity} incident`;
      if (incident.assigneeId) recipients.add(incident.assigneeId);
      if (incident.teamId)
        (await teamRepository.memberIds(incident.teamId)).forEach((id) => recipients.add(id));
      // Page leadership for high-severity incidents only.
      if (incident.severity === 'P1' || incident.severity === 'P2') {
        (await leadership(workspaceId)).forEach((id) => recipients.add(id));
      }
      break;
    }
    case 'incident.updated': {
      if (!incident) break;
      const assigned = payload.changes?.find((c) => c.eventType === 'ASSIGNEE_CHANGED');
      if (assigned && typeof assigned.metadata.to === 'string') {
        recipients.add(assigned.metadata.to);
        headline = 'You were assigned an incident';
      }
      const escalated = payload.changes?.find(
        (c) => c.eventType === 'SEVERITY_CHANGED' && c.metadata.to === 'P1',
      );
      if (escalated) {
        (await leadership(workspaceId)).forEach((id) => recipients.add(id));
        headline = 'Incident escalated to P1';
      }
      break;
    }
    case 'incident.resolved': {
      if (!incident) break;
      headline = 'Incident resolved';
      if (incident.assigneeId) recipients.add(incident.assigneeId);
      const responders = await prisma.incidentResponder.findMany({
        where: { incidentId: incident.id },
        select: { userId: true },
      });
      responders.forEach((r) => recipients.add(r.userId));
      const creator = await prisma.incident.findUnique({
        where: { id: incident.id },
        select: { createdById: true },
      });
      if (creator) recipients.add(creator.createdById);
      break;
    }
    case 'incident.comment.created': {
      if (!incident) break;
      headline = 'New comment on incident';
      if (incident.assigneeId) recipients.add(incident.assigneeId);
      break;
    }
    case 'service.down': {
      if (!payload.service) break;
      const members = await memberRepository.listByRoles(workspaceId, ['OWNER', 'ADMIN']);
      const emails = members.filter((m) => m.userId !== payload.actorId).map((m) => m.user.email);
      const queue = getQueue(QueueName.EMAIL);
      await queue.addBulk(
        emails.map((to) => ({
          name: 'email.send',
          data: {
            payload: {
              template: 'incident-notification',
              to,
              data: {
                headline: `Service ${payload.service!.name} is DOWN`,
                title: `${payload.service!.name} reported as down`,
                number: 0,
                severity: 'SERVICE',
                status: 'DOWN',
                url: `${env.APP_URL}/services`,
              },
            },
          },
          opts: { jobId: `${outboxId}-${to}` },
        })),
      );
      return { sent: emails.length };
    }
    default:
      return { sent: 0 };
  }

  if (payload.actorId) recipients.delete(payload.actorId);
  if (!incident || recipients.size === 0 || !headline) return { sent: 0 };

  const users = await prisma.user.findMany({
    where: { id: { in: [...recipients] } },
    select: { id: true, email: true },
  });
  await getQueue(QueueName.EMAIL).addBulk(
    users.map((u) => ({
      name: 'email.send',
      data: {
        payload: {
          template: 'incident-notification',
          to: u.email,
          data: {
            headline,
            title: incident.title,
            number: incident.number,
            severity: incident.severity,
            status: incident.status,
            url: `${env.APP_URL}/incidents/${incident.id}`,
          },
        },
      },
      // Deterministic id: a retried notification job never double-sends.
      opts: { jobId: `${outboxId}-${u.id}` },
    })),
  );
  return { sent: users.length };
}
