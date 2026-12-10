import crypto from 'node:crypto';
import { prisma } from '../lib/prisma.js';
import { storage } from '../lib/s3.js';
import { logger } from '../lib/logger.js';
import {
  attachmentRepository,
  incidentEventRepository,
  incidentRepository,
} from '../repositories/incident.repository.js';
import { outboxRepository } from '../repositories/governance.repository.js';
import { AppError } from '../utils/errors.js';
import { detectAllowedType, sanitizeFilename } from '../utils/fileValidation.js';
import { hasPermission } from '../utils/permissions.js';
import type { ActorContext } from '../utils/context.js';
import { realtime } from '../websocket/index.js';
import { auditService, AuditAction } from './audit.service.js';
import { IncidentEventType, incidentService } from './incident.service.js';

export const attachmentService = {
  async list(ctx: ActorContext, incidentId: string) {
    if (!(await incidentRepository.find(ctx.workspaceId, incidentId)))
      throw AppError.notFound('Incident');
    return attachmentRepository.list(incidentId);
  },

  /**
   * Binary goes to object storage; Postgres only stores metadata and the object key.
   * The key is server-generated (never derived from the filename) to prevent path tricks.
   */
  async upload(
    ctx: ActorContext,
    incidentId: string,
    file: { buffer: Buffer; originalname: string; size: number },
  ) {
    await incidentService.requireModifiable(ctx, incidentId);
    const filename = sanitizeFilename(file.originalname);
    const contentType = detectAllowedType(file.buffer, filename);
    if (!contentType) {
      throw AppError.unsupportedMediaType(
        'Unsupported file type. Allowed: PNG, JPEG, GIF, WebP, PDF, and text files (.txt, .log, .md, .csv, .json)',
      );
    }

    const key = `${ctx.workspaceId}/${incidentId}/${crypto.randomUUID()}`;
    await storage.put(key, file.buffer, contentType);

    try {
      const { attachment, event } = await prisma.$transaction(async (tx) => {
        const attachment = await attachmentRepository.create(
          {
            incidentId,
            workspaceId: ctx.workspaceId,
            s3Key: key,
            filename,
            contentType,
            size: file.size,
            uploadedById: ctx.userId,
          },
          tx,
        );
        const event = await incidentEventRepository.append(
          {
            incidentId,
            workspaceId: ctx.workspaceId,
            actorId: ctx.userId,
            eventType: IncidentEventType.ATTACHMENT_ADDED,
            metadata: { attachmentId: attachment.id, filename },
          },
          tx,
        );
        await outboxRepository.add(
          {
            workspaceId: ctx.workspaceId,
            type: 'attachment.uploaded',
            payload: { attachmentId: attachment.id },
          },
          tx,
        );
        await auditService.record(
          {
            action: AuditAction.ATTACHMENT_UPLOADED,
            resourceType: 'attachment',
            resourceId: attachment.id,
            workspaceId: ctx.workspaceId,
            actorId: ctx.userId,
            metadata: { incidentId, filename, size: file.size, contentType },
            ipAddress: ctx.ipAddress,
            userAgent: ctx.userAgent,
          },
          tx,
        );
        return { attachment, event };
      });
      realtime.toIncident(incidentId, 'incident:event', event);
      realtime.toIncident(incidentId, 'incident:attachments', { incidentId });
      return attachment;
    } catch (err) {
      // Compensate: don't leave an orphaned object if the DB write failed.
      await storage.remove(key).catch((e) => logger.warn({ err: e, key }, 'orphan cleanup failed'));
      throw err;
    }
  },

  async downloadUrl(ctx: ActorContext, incidentId: string, attachmentId: string) {
    const attachment = await attachmentRepository.find(ctx.workspaceId, incidentId, attachmentId);
    if (!attachment) throw AppError.notFound('Attachment');
    const url = await storage.signedDownloadUrl(attachment.s3Key, attachment.filename);
    return { url, expiresIn: 300 };
  },

  async remove(ctx: ActorContext, incidentId: string, attachmentId: string) {
    const attachment = await attachmentRepository.find(ctx.workspaceId, incidentId, attachmentId);
    if (!attachment) throw AppError.notFound('Attachment');
    if (attachment.uploadedById !== ctx.userId && !hasPermission(ctx.role, 'incident:update:any')) {
      throw AppError.forbidden('Only the uploader or a manager can delete this attachment');
    }
    const event = await prisma.$transaction(async (tx) => {
      await attachmentRepository.delete(attachmentId, tx);
      await auditService.record(
        {
          action: AuditAction.ATTACHMENT_DELETED,
          resourceType: 'attachment',
          resourceId: attachmentId,
          workspaceId: ctx.workspaceId,
          actorId: ctx.userId,
          metadata: { incidentId, filename: attachment.filename },
          ipAddress: ctx.ipAddress,
          userAgent: ctx.userAgent,
        },
        tx,
      );
      return incidentEventRepository.append(
        {
          incidentId,
          workspaceId: ctx.workspaceId,
          actorId: ctx.userId,
          eventType: IncidentEventType.ATTACHMENT_REMOVED,
          metadata: { attachmentId, filename: attachment.filename },
        },
        tx,
      );
    });
    // Object deletion after commit; a failure leaves an orphan the cleanup job can sweep.
    await storage
      .remove(attachment.s3Key)
      .catch((err) => logger.warn({ err }, 'object delete failed'));
    realtime.toIncident(incidentId, 'incident:event', event);
    realtime.toIncident(incidentId, 'incident:attachments', { incidentId });
  },
};
