import type { RequestHandler } from 'express';
import { incidentService, type ListIncidentsQuery } from '../services/incident.service.js';
import { attachmentService } from '../services/attachment.service.js';
import { actor, param } from '../utils/context.js';
import { AppError } from '../utils/errors.js';

export const incidentController = {
  list: (async (req, res) => {
    res.json(await incidentService.list(actor(req), req.query as unknown as ListIncidentsQuery));
  }) satisfies RequestHandler,

  get: (async (req, res) => {
    res.json(await incidentService.get(actor(req), param(req, 'id')));
  }) satisfies RequestHandler,

  create: (async (req, res) => {
    const incident = await incidentService.create(actor(req), req.body);
    res.status(201).location(`/api/v1/incidents/${incident.id}`).json(incident);
  }) satisfies RequestHandler,

  update: (async (req, res) => {
    res.json(await incidentService.update(actor(req), param(req, 'id'), req.body));
  }) satisfies RequestHandler,

  remove: (async (req, res) => {
    await incidentService.remove(actor(req), param(req, 'id'));
    res.status(204).end();
  }) satisfies RequestHandler,

  timeline: (async (req, res) => {
    res.json({ data: await incidentService.timeline(actor(req), param(req, 'id')) });
  }) satisfies RequestHandler,

  listComments: (async (req, res) => {
    res.json({ data: await incidentService.listComments(actor(req), param(req, 'id')) });
  }) satisfies RequestHandler,

  addComment: (async (req, res) => {
    res
      .status(201)
      .json(await incidentService.addComment(actor(req), param(req, 'id'), req.body.content));
  }) satisfies RequestHandler,

  addResponder: (async (req, res) => {
    res.json(await incidentService.addResponder(actor(req), param(req, 'id'), req.body.userId));
  }) satisfies RequestHandler,

  removeResponder: (async (req, res) => {
    res.json(
      await incidentService.removeResponder(actor(req), param(req, 'id'), param(req, 'userId')),
    );
  }) satisfies RequestHandler,

  listAttachments: (async (req, res) => {
    res.json({ data: await attachmentService.list(actor(req), param(req, 'id')) });
  }) satisfies RequestHandler,

  uploadAttachment: (async (req, res) => {
    if (!req.file) throw AppError.badRequest('A file is required (multipart field "file")');
    res.status(201).json(await attachmentService.upload(actor(req), param(req, 'id'), req.file));
  }) satisfies RequestHandler,

  downloadAttachment: (async (req, res) => {
    res.json(
      await attachmentService.downloadUrl(actor(req), param(req, 'id'), param(req, 'attachmentId')),
    );
  }) satisfies RequestHandler,

  removeAttachment: (async (req, res) => {
    await attachmentService.remove(actor(req), param(req, 'id'), param(req, 'attachmentId'));
    res.status(204).end();
  }) satisfies RequestHandler,
};
