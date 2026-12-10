import type { IncidentEvent, Member } from '../types';
import { dateTime, titleCase } from '../utils/format';

function describe(e: IncidentEvent, nameOf: (id: unknown) => string): string {
  const m = e.metadata;
  switch (e.eventType) {
    case 'CREATED':
      return `declared the incident (${String(m.severity)})`;
    case 'STATUS_CHANGED':
      return `changed status ${titleCase(String(m.from))} → ${titleCase(String(m.to))}`;
    case 'SEVERITY_CHANGED':
      return `changed severity ${String(m.from)} → ${String(m.to)}`;
    case 'ASSIGNEE_CHANGED':
      return m.to ? `assigned the incident to ${nameOf(m.to)}` : 'unassigned the incident';
    case 'TEAM_ASSIGNED':
      return m.teamName
        ? `assigned the incident to team ${String(m.teamName)}`
        : m.teamId
          ? 'assigned a team'
          : 'removed the team';
    case 'SERVICE_CHANGED':
      return 'changed the affected service';
    case 'FIELD_UPDATED':
      return m.field === 'title'
        ? `renamed the incident to “${String(m.to)}”`
        : `updated the ${String(m.field)}`;
    case 'TAGS_CHANGED':
      return `updated tags: ${(m.to as string[]).join(', ') || 'none'}`;
    case 'RESPONDER_ADDED':
      return `added ${nameOf(m.userId)} as a responder`;
    case 'RESPONDER_REMOVED':
      return `removed ${nameOf(m.userId)} from responders`;
    case 'COMMENT_ADDED':
      return `commented: “${String(m.excerpt)}”`;
    case 'ATTACHMENT_ADDED':
      return `attached ${String(m.filename)}`;
    case 'ATTACHMENT_REMOVED':
      return `removed attachment ${String(m.filename)}`;
    default:
      return titleCase(e.eventType);
  }
}

const dotColor: Record<string, string> = {
  CREATED: 'bg-red-500',
  STATUS_CHANGED: 'bg-indigo-500',
  SEVERITY_CHANGED: 'bg-orange-500',
  COMMENT_ADDED: 'bg-slate-400',
};

/** Append-only, chronological incident history. */
export function IncidentTimeline({
  events,
  members,
}: {
  events: IncidentEvent[];
  members: Member[];
}) {
  const nameOf = (id: unknown) => members.find((m) => m.id === id)?.name ?? 'someone';
  return (
    <ol
      className="relative space-y-4 border-l border-slate-200 pl-5"
      aria-label="Incident timeline"
    >
      {events.map((e) => (
        <li key={e.id} className="relative">
          <span
            className={`absolute -left-[26px] top-1.5 h-2.5 w-2.5 rounded-full ring-4 ring-white ${dotColor[e.eventType] ?? 'bg-slate-300'}`}
          />
          <p className="text-sm text-slate-700">
            <span className="font-medium text-slate-900">{e.actor?.name ?? 'System'}</span>{' '}
            {describe(e, nameOf)}
          </p>
          <time className="text-xs text-slate-400" dateTime={e.createdAt}>
            {dateTime(e.createdAt)}
          </time>
        </li>
      ))}
    </ol>
  );
}
