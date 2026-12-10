import { z } from 'zod';
import { IncidentStatus, Role, ServiceStatus, Severity } from '@prisma/client';
import { paginationSchema, sortSchema } from '../utils/pagination.js';
import { WEBHOOK_EVENTS } from '../services/webhook.service.js';

// ─── Shared ─────────────────────────────────────────────────────────────────

export const uuid = z.string().uuid();
export const idParams = z.object({ id: uuid });
const trimmed = (min: number, max: number) => z.string().trim().min(min).max(max);
const email = z.string().trim().toLowerCase().email().max(254);
/** NIST 800-63B style: length over composition rules; cap length to bound hashing cost. */
const password = z.string().min(10, 'Password must be at least 10 characters').max(128);

/** Accepts "a,b" or repeated params, case-insensitive (e.g. status=open,investigating). */
function enumList<T extends Record<string, string>>(e: T) {
  return z
    .union([z.string(), z.array(z.string())])
    .transform((v) =>
      (Array.isArray(v) ? v : v.split(',')).map((s) => s.trim().toUpperCase()).filter(Boolean),
    )
    .pipe(z.array(z.nativeEnum(e)).max(10));
}

const isoDate = z.coerce.date();

// ─── Auth ───────────────────────────────────────────────────────────────────

export const registerSchema = z.object({ email, password, name: trimmed(1, 100) });
export const loginSchema = z.object({ email, password: z.string().min(1).max(128) });
export const tokenSchema = z.object({ token: z.string().min(10).max(200) });
export const forgotPasswordSchema = z.object({ email });
export const resetPasswordSchema = z.object({ token: z.string().min(10).max(200), password });

// ─── Workspaces & members ───────────────────────────────────────────────────

export const workspaceSchema = z.object({ name: trimmed(2, 80) });
export const userIdParams = z.object({ userId: uuid });
export const changeRoleSchema = z.object({ role: z.nativeEnum(Role) });
export const inviteSchema = z.object({ email, role: z.nativeEnum(Role) });

// ─── Teams & services ───────────────────────────────────────────────────────

export const teamCreateSchema = z.object({
  name: trimmed(1, 80),
  description: z.string().trim().max(500).optional(),
});
export const teamUpdateSchema = z
  .object({ name: trimmed(1, 80), description: z.string().trim().max(500).nullable() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'At least one field is required');
export const teamMemberSchema = z.object({ userId: uuid });
export const teamMemberParams = z.object({ id: uuid, userId: uuid });

export const serviceCreateSchema = z.object({
  name: trimmed(1, 80),
  description: z.string().trim().max(500).optional(),
  status: z.nativeEnum(ServiceStatus).optional(),
  ownerTeamId: uuid.nullable().optional(),
});
export const serviceUpdateSchema = serviceCreateSchema
  .extend({ description: z.string().trim().max(500).nullable() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'At least one field is required');
export const serviceListQuery = z.object({
  status: z
    .string()
    .transform((s) => s.toUpperCase())
    .pipe(z.nativeEnum(ServiceStatus))
    .optional(),
  q: z.string().trim().max(100).optional(),
});

// ─── Incidents ──────────────────────────────────────────────────────────────

const tags = z
  .array(
    z
      .string()
      .trim()
      .toLowerCase()
      .min(1)
      .max(32)
      .regex(/^[a-z0-9._-]+$/),
  )
  .max(20);

export const incidentCreateSchema = z.object({
  title: trimmed(3, 200),
  description: z.string().max(10_000).optional(),
  severity: z.nativeEnum(Severity),
  serviceId: uuid.nullable().optional(),
  teamId: uuid.nullable().optional(),
  assigneeId: uuid.nullable().optional(),
  tags: tags.optional(),
});

export const incidentUpdateSchema = z
  .object({
    title: trimmed(3, 200),
    description: z.string().max(10_000),
    severity: z.nativeEnum(Severity),
    status: z.nativeEnum(IncidentStatus),
    serviceId: uuid.nullable(),
    teamId: uuid.nullable(),
    assigneeId: uuid.nullable(),
    tags,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'At least one field is required');

export const incidentListQuery = paginationSchema
  .extend({
    status: enumList(IncidentStatus).optional(),
    severity: enumList(Severity).optional(),
    serviceId: uuid.optional(),
    teamId: uuid.optional(),
    assigneeId: uuid.optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    q: z.string().trim().min(1).max(200).optional(),
    sort: sortSchema(
      ['createdAt', 'updatedAt', 'severity', 'status', 'number'] as const,
      '-createdAt',
    ),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, {
    message: '`from` must be before `to`',
    path: ['from'],
  });

export const commentSchema = z.object({ content: z.string().trim().min(1).max(10_000) });
export const responderSchema = z.object({ userId: uuid });
export const responderParams = z.object({ id: uuid, userId: uuid });
export const attachmentParams = z.object({ id: uuid, attachmentId: uuid });

// ─── Governance & integrations ──────────────────────────────────────────────

export const auditListQuery = paginationSchema.extend({
  action: z.string().trim().max(64).optional(),
  resourceType: z.string().trim().max(64).optional(),
  actorId: uuid.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});

const webhookEvents = z.array(z.enum(WEBHOOK_EVENTS)).min(1).max(WEBHOOK_EVENTS.length);
const webhookUrl = z.string().trim().url().max(2048);

export const webhookCreateSchema = z.object({
  url: webhookUrl,
  description: z.string().trim().max(200).optional(),
  events: webhookEvents,
});
export const webhookUpdateSchema = z
  .object({
    url: webhookUrl,
    description: z.string().trim().max(200).nullable(),
    events: webhookEvents,
    enabled: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'At least one field is required');

export const apiKeyCreateSchema = z.object({
  name: trimmed(1, 80),
  role: z.nativeEnum(Role),
  expiresInDays: z.number().int().min(1).max(365).optional(),
});

export { paginationSchema };
