import type { Role } from '@prisma/client';

/**
 * Central RBAC definition. Routes declare the permission they need;
 * roles map to permission sets. Adding a role or permission happens here only.
 */
export const PERMISSIONS = [
  'workspace:read',
  'workspace:manage',
  'member:read',
  'member:invite',
  'member:manage',
  'team:read',
  'team:manage',
  'service:read',
  'service:manage',
  'incident:read',
  'incident:create',
  'incident:update', // own scope only (creator / assignee / responder / team member)
  'incident:update:any',
  'incident:assign',
  'incident:delete',
  'comment:create',
  'attachment:upload',
  'analytics:read',
  'audit:read',
  'webhook:manage',
  'apikey:manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const VIEWER: Permission[] = [
  'workspace:read',
  'member:read',
  'team:read',
  'service:read',
  'incident:read',
  'analytics:read',
];

const ENGINEER: Permission[] = [
  ...VIEWER,
  'incident:create',
  'incident:update',
  'comment:create',
  'attachment:upload',
];

const MANAGER: Permission[] = [
  ...ENGINEER,
  'incident:update:any',
  'incident:assign',
  'team:manage',
];

const ADMIN: Permission[] = [
  ...MANAGER,
  'member:invite',
  'member:manage',
  'service:manage',
  'incident:delete',
  'audit:read',
  'webhook:manage',
  'apikey:manage',
];

const OWNER: Permission[] = [...ADMIN, 'workspace:manage'];

const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  OWNER: new Set(OWNER),
  ADMIN: new Set(ADMIN),
  MANAGER: new Set(MANAGER),
  ENGINEER: new Set(ENGINEER),
  VIEWER: new Set(VIEWER),
};

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}

export function permissionsFor(role: Role): Permission[] {
  return [...ROLE_PERMISSIONS[role]];
}

/** Higher number = more privileged. */
export const ROLE_RANK: Record<Role, number> = {
  VIEWER: 1,
  ENGINEER: 2,
  MANAGER: 3,
  ADMIN: 4,
  OWNER: 5,
};

export function lowerRole(a: Role, b: Role): Role {
  return ROLE_RANK[a] <= ROLE_RANK[b] ? a : b;
}

/**
 * An actor may grant/modify a role only if it is strictly below their own,
 * except OWNERs, who may manage anyone (including other owners).
 */
export function canManageRole(actor: Role, target: Role): boolean {
  if (actor === 'OWNER') return true;
  return ROLE_RANK[target] < ROLE_RANK[actor];
}
