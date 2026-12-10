import crypto from 'node:crypto';
import type { Job } from 'bullmq';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { storage } from '../lib/s3.js';
import { sendMail } from '../lib/mailer.js';
import { renderEmail } from '../jobs/emailTemplates.js';
import { getQueue, QueueName } from '../jobs/queues.js';
import { sessionRepository, userTokenRepository } from '../repositories/user.repository.js';
import { attachmentRepository } from '../repositories/incident.repository.js';

// ─── Email ───────────────────────────────────────────────────────────────────

export async function processEmail(
  job: Pick<Job<{ payload: { template: string; to: string; data: unknown } }>, 'data'>,
) {
  const { template, to, data } = job.data.payload;
  const message = renderEmail(template, data);
  await sendMail({ to, ...message });
  logger.info({ template, jobId: (job as Job).id }, 'email sent');
}

// ─── Files ───────────────────────────────────────────────────────────────────

/** Post-upload processing: computes an integrity checksum for the stored object. */
export async function processFile(job: Pick<Job<{ payload: { attachmentId: string } }>, 'data'>) {
  const attachment = await prisma.attachment.findUnique({
    where: { id: job.data.payload.attachmentId },
  });
  if (!attachment) return;
  const buffer = await storage.getBuffer(attachment.s3Key);
  const checksum = crypto.createHash('sha256').update(buffer).digest('hex');
  await attachmentRepository.setChecksum(attachment.id, checksum);
}

// ─── Maintenance ─────────────────────────────────────────────────────────────

const DAY = 24 * 60 * 60 * 1000;

export async function cleanup() {
  const now = Date.now();
  const [sessions, tokens, outbox] = await Promise.all([
    sessionRepository.deleteExpired(new Date(now - DAY)),
    userTokenRepository.deleteExpired(new Date(now - DAY)),
    prisma.outboxEvent.deleteMany({ where: { processedAt: { lt: new Date(now - 7 * DAY) } } }),
  ]);
  logger.info(
    { sessions: sessions.count, tokens: tokens.count, outbox: outbox.count },
    'cleanup completed',
  );
}

export async function weeklyReport() {
  const since = new Date(Date.now() - 7 * DAY);
  const workspaces = await prisma.workspace.findMany({ select: { id: true, name: true } });
  const emailQueue = getQueue(QueueName.EMAIL);
  const week = new Date().toISOString().slice(0, 10);

  for (const ws of workspaces) {
    const base = { workspaceId: ws.id, deletedAt: null };
    const [created, resolved, open, p1, resolvedRows, recipients] = await Promise.all([
      prisma.incident.count({ where: { ...base, createdAt: { gte: since } } }),
      prisma.incident.count({ where: { ...base, resolvedAt: { gte: since } } }),
      prisma.incident.count({
        where: { ...base, status: { in: ['OPEN', 'INVESTIGATING', 'MITIGATED'] } },
      }),
      prisma.incident.count({ where: { ...base, severity: 'P1', createdAt: { gte: since } } }),
      prisma.incident.findMany({
        where: { ...base, resolvedAt: { gte: since } },
        select: { createdAt: true, resolvedAt: true },
      }),
      prisma.workspaceMember.findMany({
        where: { workspaceId: ws.id, role: { in: ['OWNER', 'ADMIN'] } },
        select: { user: { select: { id: true, email: true } } },
      }),
    ]);
    if (created === 0 && resolved === 0 && open === 0) continue;
    const mttrMinutes = resolvedRows.length
      ? Math.round(
          resolvedRows.reduce(
            (sum, r) => sum + (r.resolvedAt!.getTime() - r.createdAt.getTime()),
            0,
          ) /
            resolvedRows.length /
            60_000,
        )
      : null;
    await emailQueue.addBulk(
      recipients.map(({ user }) => ({
        name: 'email.send',
        data: {
          payload: {
            template: 'weekly-report',
            to: user.email,
            data: {
              workspaceName: ws.name,
              created,
              resolved,
              open,
              p1,
              mttrMinutes,
              url: `${env.APP_URL}/dashboard`,
            },
          },
        },
        opts: { jobId: `weekly-${week}-${ws.id}-${user.id}` },
      })),
    );
  }
}

export async function processMaintenance(job: Pick<Job, 'name'>) {
  if (job.name === 'cleanup') return cleanup();
  if (job.name === 'weekly-report') return weeklyReport();
  logger.warn({ name: job.name }, 'unknown maintenance job');
}
