import type { RequestHandler } from 'express';
import { serviceCatalog, teamService } from '../services/catalog.service.js';
import { actor, param } from '../utils/context.js';

export const teamController = {
  list: (async (req, res) => {
    res.json({ data: await teamService.list(actor(req)) });
  }) satisfies RequestHandler,
  create: (async (req, res) => {
    res.status(201).json(await teamService.create(actor(req), req.body));
  }) satisfies RequestHandler,
  update: (async (req, res) => {
    res.json(await teamService.update(actor(req), param(req, 'id'), req.body));
  }) satisfies RequestHandler,
  remove: (async (req, res) => {
    await teamService.remove(actor(req), param(req, 'id'));
    res.status(204).end();
  }) satisfies RequestHandler,
  addMember: (async (req, res) => {
    await teamService.addMember(actor(req), param(req, 'id'), req.body.userId);
    res.status(204).end();
  }) satisfies RequestHandler,
  removeMember: (async (req, res) => {
    await teamService.removeMember(actor(req), param(req, 'id'), param(req, 'userId'));
    res.status(204).end();
  }) satisfies RequestHandler,
};

export const serviceController = {
  list: (async (req, res) => {
    res.json({ data: await serviceCatalog.list(actor(req), req.query as never) });
  }) satisfies RequestHandler,
  get: (async (req, res) => {
    res.json(await serviceCatalog.get(actor(req), param(req, 'id')));
  }) satisfies RequestHandler,
  create: (async (req, res) => {
    res.status(201).json(await serviceCatalog.create(actor(req), req.body));
  }) satisfies RequestHandler,
  update: (async (req, res) => {
    res.json(await serviceCatalog.update(actor(req), param(req, 'id'), req.body));
  }) satisfies RequestHandler,
  remove: (async (req, res) => {
    await serviceCatalog.remove(actor(req), param(req, 'id'));
    res.status(204).end();
  }) satisfies RequestHandler,
};
