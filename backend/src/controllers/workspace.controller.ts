import type { RequestHandler } from 'express';
import { workspaceService } from '../services/workspace.service.js';
import { actor, param, requestMeta, userId } from '../utils/context.js';
import { permissionsFor } from '../utils/permissions.js';

export const workspaceController = {
  create: (async (req, res) => {
    res
      .status(201)
      .json(await workspaceService.create(userId(req), req.body.name, requestMeta(req)));
  }) satisfies RequestHandler,

  current: (async (req, res) => {
    const ctx = actor(req);
    res.json({ ...(await workspaceService.get(ctx)), permissions: permissionsFor(ctx.role) });
  }) satisfies RequestHandler,

  update: (async (req, res) => {
    res.json(await workspaceService.update(actor(req), req.body));
  }) satisfies RequestHandler,

  listMembers: (async (req, res) => {
    res.json({ data: await workspaceService.listMembers(actor(req)) });
  }) satisfies RequestHandler,

  changeRole: (async (req, res) => {
    res.json(await workspaceService.changeRole(actor(req), param(req, 'userId'), req.body.role));
  }) satisfies RequestHandler,

  removeMember: (async (req, res) => {
    await workspaceService.removeMember(actor(req), param(req, 'userId'));
    res.status(204).end();
  }) satisfies RequestHandler,

  invite: (async (req, res) => {
    res.status(201).json(await workspaceService.invite(actor(req), req.body));
  }) satisfies RequestHandler,

  listInvitations: (async (req, res) => {
    res.json({ data: await workspaceService.listInvitations(actor(req)) });
  }) satisfies RequestHandler,

  revokeInvitation: (async (req, res) => {
    await workspaceService.revokeInvitation(actor(req), param(req, 'id'));
    res.status(204).end();
  }) satisfies RequestHandler,

  previewInvitation: (async (req, res) => {
    res.json(await workspaceService.previewInvitation(req.body.token));
  }) satisfies RequestHandler,

  acceptInvitation: (async (req, res) => {
    res.json(
      await workspaceService.acceptInvitation(userId(req), req.body.token, requestMeta(req)),
    );
  }) satisfies RequestHandler,
};
