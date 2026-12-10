import type { RequestHandler } from 'express';
import { z } from 'zod';
import { AppError } from '../utils/errors.js';
import { verifyAccessToken } from '../utils/jwt.js';
import { hasPermission, lowerRole, type Permission } from '../utils/permissions.js';
import { memberRepository } from '../repositories/workspace.repository.js';
import { apiKeyService } from '../services/apiKey.service.js';

/**
 * authenticate(): establishes WHO is calling, from either
 *  - `Authorization: Bearer <JWT access token>` (browser sessions), or
 *  - `X-API-Key: ohk_...` (machine integrations).
 */
export const authenticate: RequestHandler = async (req, _res, next) => {
  const apiKey = req.get('x-api-key');
  if (apiKey) {
    req.auth = await apiKeyService.authenticate(apiKey);
    return next();
  }
  const header = req.get('authorization');
  if (!header?.startsWith('Bearer ')) throw AppError.unauthorized();
  const payload = verifyAccessToken(header.slice('Bearer '.length).trim());
  req.auth = { userId: payload.sub, sessionId: payload.sid };
  next();
};

const workspaceIdSchema = z.string().uuid();

/**
 * resolveWorkspace(): establishes WHICH TENANT the request acts in.
 * The client names the workspace (X-Workspace-Id) but it is never trusted:
 * membership is verified against the database on every request, and the role
 * used for authorization comes from the DB, not from the token or the client.
 */
export const resolveWorkspace: RequestHandler = async (req, _res, next) => {
  if (!req.auth) throw AppError.unauthorized();
  const headerId = req.get('x-workspace-id');
  const keyWorkspace = req.auth.apiKey?.workspaceId;

  if (keyWorkspace && headerId && headerId !== keyWorkspace) {
    throw AppError.forbidden('API key is not valid for this workspace');
  }
  const workspaceId = keyWorkspace ?? headerId;
  if (!workspaceId || !workspaceIdSchema.safeParse(workspaceId).success) {
    throw AppError.badRequest('A valid X-Workspace-Id header is required');
  }

  const membership = await memberRepository.find(workspaceId, req.auth.userId);
  if (!membership) throw AppError.forbidden('You are not a member of this workspace');

  const role = req.auth.apiKey ? lowerRole(membership.role, req.auth.apiKey.role) : membership.role;
  req.workspace = { id: workspaceId, role };
  next();
};

/** authorize(permission): checks WHAT the caller may do in this workspace. */
export function authorize(permission: Permission): RequestHandler {
  return (req, _res, next) => {
    if (!req.workspace) throw AppError.unauthorized();
    if (!hasPermission(req.workspace.role, permission)) {
      throw AppError.forbidden(`Missing permission: ${permission}`);
    }
    next();
  };
}

/** Browser-session-only endpoints (account management) must not be usable with API keys. */
export const requireUserSession: RequestHandler = (req, _res, next) => {
  if (!req.auth || req.auth.apiKey)
    throw AppError.forbidden('This endpoint requires a user session');
  next();
};
