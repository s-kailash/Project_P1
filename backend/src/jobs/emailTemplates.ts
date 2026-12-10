import { z } from 'zod';

/** Escape user-controlled values before interpolating into HTML email bodies. */
function esc(value: unknown) {
  return String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function layout(title: string, body: string) {
  return `<!doctype html><html><body style="font-family:system-ui,sans-serif;background:#f6f7f9;padding:24px">
  <div style="max-width:560px;margin:auto;background:#fff;border-radius:8px;padding:24px;border:1px solid #e5e7eb">
    <h2 style="margin-top:0;color:#111827">${esc(title)}</h2>${body}
    <p style="color:#6b7280;font-size:12px;margin-top:32px">OpsHub · Incident & Operations Platform</p>
  </div></body></html>`;
}

function button(url: string, label: string) {
  return `<p><a href="${esc(url)}" style="display:inline-block;background:#4f46e5;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">${esc(label)}</a></p>
  <p style="color:#6b7280;font-size:12px">Or paste this link into your browser:<br>${esc(url)}</p>`;
}

const templates = {
  'verify-email': {
    schema: z.object({ name: z.string(), url: z.string().url() }),
    render: (d: { name: string; url: string }) => ({
      subject: 'Verify your OpsHub email address',
      text: `Hi ${d.name},\n\nConfirm your email address: ${d.url}\n\nThis link expires in 24 hours.`,
      html: layout(
        'Verify your email',
        `<p>Hi ${esc(d.name)},</p><p>Confirm your email address to finish setting up your account.</p>${button(d.url, 'Verify email')}<p>This link expires in 24 hours.</p>`,
      ),
    }),
  },
  'reset-password': {
    schema: z.object({ name: z.string(), url: z.string().url() }),
    render: (d: { name: string; url: string }) => ({
      subject: 'Reset your OpsHub password',
      text: `Hi ${d.name},\n\nReset your password: ${d.url}\n\nThis link expires in 1 hour. If you did not request this, ignore this email.`,
      html: layout(
        'Reset your password',
        `<p>Hi ${esc(d.name)},</p>${button(d.url, 'Reset password')}<p>This link expires in 1 hour. If you did not request this, you can ignore this email.</p>`,
      ),
    }),
  },
  invitation: {
    schema: z.object({
      workspaceName: z.string(),
      inviterName: z.string(),
      role: z.string(),
      url: z.string().url(),
    }),
    render: (d: { workspaceName: string; inviterName: string; role: string; url: string }) => ({
      subject: `${d.inviterName} invited you to ${d.workspaceName} on OpsHub`,
      text: `${d.inviterName} invited you to join ${d.workspaceName} as ${d.role}.\n\nAccept: ${d.url}\n\nThis invitation expires in 7 days.`,
      html: layout(
        `Join ${d.workspaceName}`,
        `<p><strong>${esc(d.inviterName)}</strong> invited you to join <strong>${esc(d.workspaceName)}</strong> as <strong>${esc(d.role)}</strong>.</p>${button(d.url, 'Accept invitation')}<p>This invitation expires in 7 days.</p>`,
      ),
    }),
  },
  'incident-notification': {
    schema: z.object({
      headline: z.string(),
      title: z.string(),
      number: z.number(),
      severity: z.string(),
      status: z.string(),
      url: z.string().url(),
      detail: z.string().optional(),
    }),
    render: (d: {
      headline: string;
      title: string;
      number: number;
      severity: string;
      status: string;
      url: string;
      detail?: string;
    }) => ({
      subject: `[${d.severity}] INC-${d.number}: ${d.headline}`,
      text: `${d.headline}\n\nINC-${d.number} ${d.title}\nSeverity: ${d.severity}\nStatus: ${d.status}\n${d.detail ?? ''}\n\n${d.url}`,
      html: layout(
        d.headline,
        `<p><strong>INC-${d.number}</strong> ${esc(d.title)}</p><p>Severity: <strong>${esc(d.severity)}</strong> · Status: <strong>${esc(d.status)}</strong></p>${d.detail ? `<p>${esc(d.detail)}</p>` : ''}${button(d.url, 'Open incident')}`,
      ),
    }),
  },
  'weekly-report': {
    schema: z.object({
      workspaceName: z.string(),
      created: z.number(),
      resolved: z.number(),
      open: z.number(),
      p1: z.number(),
      mttrMinutes: z.number().nullable(),
      url: z.string().url(),
    }),
    render: (d: {
      workspaceName: string;
      created: number;
      resolved: number;
      open: number;
      p1: number;
      mttrMinutes: number | null;
      url: string;
    }) => {
      const mttr = d.mttrMinutes === null ? 'n/a' : `${d.mttrMinutes} min`;
      return {
        subject: `OpsHub weekly report: ${d.workspaceName}`,
        text: `Last 7 days in ${d.workspaceName}\nCreated: ${d.created}\nResolved: ${d.resolved}\nOpen now: ${d.open}\nP1: ${d.p1}\nMTTR: ${mttr}\n\n${d.url}`,
        html: layout(
          `Weekly report · ${d.workspaceName}`,
          `<table cellpadding="6"><tr><td>Created</td><td><strong>${d.created}</strong></td></tr><tr><td>Resolved</td><td><strong>${d.resolved}</strong></td></tr><tr><td>Open now</td><td><strong>${d.open}</strong></td></tr><tr><td>P1 incidents</td><td><strong>${d.p1}</strong></td></tr><tr><td>MTTR</td><td><strong>${mttr}</strong></td></tr></table>${button(d.url, 'Open dashboard')}`,
        ),
      };
    },
  },
} as const;

export type TemplateName = keyof typeof templates;

export function renderEmail(template: string, data: unknown) {
  const def = templates[template as TemplateName];
  if (!def) throw new Error(`Unknown email template: ${template}`);
  const parsed = def.schema.parse(data);
  return (def.render as (d: typeof parsed) => { subject: string; text: string; html: string })(
    parsed,
  );
}
