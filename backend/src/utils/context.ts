import type { Request } from 'express';
import type { Role } from '@prisma/client';
import { AppError } from './errors.js';

/** Request metadata recorded in audit logs. */
export interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
}

/** Everything a service needs to know about who is acting, and in which tenant. */
export interface ActorContext extends RequestMeta {
  userId: string;
  workspaceId: string;
  role: Role;
}

export function requestMeta(req: Request): RequestMeta {
  return { ipAddress: req.ip, userAgent: req.get('user-agent')?.slice(0, 512) };
}

export function userId(req: Request): string {
  if (!req.auth) throw AppError.unauthorized();
  return req.auth.userId;
}

export function actor(req: Request): ActorContext {
  if (!req.auth) throw AppError.unauthorized();
  if (!req.workspace) throw AppError.badRequest('Workspace context missing');
  return {
    userId: req.auth.userId,
    workspaceId: req.workspace.id,
    role: req.workspace.role,
    ...requestMeta(req),
  };
}

/** Route params are validated by middleware; this narrows the type. */
export function param(req: Request, name: string): string {
  const value = req.params[name];
  if (typeof value !== 'string') throw AppError.badRequest(`Missing path parameter: ${name}`);
  return value;
}
