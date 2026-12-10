import type { RequestHandler } from 'express';
import { auditService } from '../services/audit.service.js';
import { webhookService } from '../services/webhook.service.js';
import { apiKeyService } from '../services/apiKey.service.js';
import { analyticsService } from '../services/analytics.service.js';
import { actor, param } from '../utils/context.js';

export const auditController = {
  list: (async (req, res) => {
    res.json(await auditService.list(actor(req).workspaceId, req.query as never));
  }) satisfies RequestHandler,
};

export const analyticsController = {
  dashboard: (async (req, res) => {
    res.json(await analyticsService.dashboard(actor(req).workspaceId));
  }) satisfies RequestHandler,
};

export const webhookController = {
  list: (async (req, res) => {
    res.json({ data: await webhookService.list(actor(req)) });
  }) satisfies RequestHandler,
  create: (async (req, res) => {
    res.status(201).json(await webhookService.create(actor(req), req.body));
  }) satisfies RequestHandler,
  update: (async (req, res) => {
    res.json(await webhookService.update(actor(req), param(req, 'id'), req.body));
  }) satisfies RequestHandler,
  remove: (async (req, res) => {
    await webhookService.remove(actor(req), param(req, 'id'));
    res.status(204).end();
  }) satisfies RequestHandler,
  test: (async (req, res) => {
    res.status(202).json(await webhookService.sendTest(actor(req), param(req, 'id')));
  }) satisfies RequestHandler,
  deliveries: (async (req, res) => {
    res.json(await webhookService.deliveries(actor(req), param(req, 'id'), req.query as never));
  }) satisfies RequestHandler,
};

export const apiKeyController = {
  list: (async (req, res) => {
    res.json({ data: await apiKeyService.list(actor(req)) });
  }) satisfies RequestHandler,
  create: (async (req, res) => {
    res.status(201).json(await apiKeyService.create(actor(req), req.body));
  }) satisfies RequestHandler,
  revoke: (async (req, res) => {
    await apiKeyService.revoke(actor(req), param(req, 'id'));
    res.status(204).end();
  }) satisfies RequestHandler,
};
