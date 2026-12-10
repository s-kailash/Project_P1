import request from 'supertest';
import type { Role } from '@prisma/client';
import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';

export const app = createApp();
export const api = () => request(app);

export const PASSWORD = 'correct-horse-battery';

/** Wipes all application tables between tests (fast TRUNCATE, keeps migrations). */
export async function resetDb() {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
  `;
  const list = tables.map((t) => `"public"."${t.tablename}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
}

let counter = 0;

export interface TestUser {
  id: string;
  email: string;
  token: string;
  cookie: string;
}

export async function registerUser(name = 'User'): Promise<TestUser> {
  counter += 1;
  const email = `${name.toLowerCase().replace(/\W/g, '')}${counter}@example.com`;
  const res = await api().post('/api/v1/auth/register').send({ email, password: PASSWORD, name });
  if (res.status !== 201)
    throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  const cookie = ([] as string[]).concat(res.headers['set-cookie'] ?? [])[0]!.split(';')[0]!;
  return { id: res.body.user.id, email, token: res.body.accessToken, cookie };
}

export async function createWorkspace(owner: TestUser, name = 'Acme') {
  const res = await api()
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${owner.token}`)
    .send({ name });
  if (res.status !== 201) throw new Error(`workspace failed: ${res.status}`);
  return res.body.id as string;
}

export async function addMember(workspaceId: string, user: TestUser, role: Role) {
  await prisma.workspaceMember.create({ data: { workspaceId, userId: user.id, role } });
}

/** A workspace with one user per role. */
export async function workspaceWithRoles(name = 'Acme') {
  const owner = await registerUser('Owner');
  const workspaceId = await createWorkspace(owner, name);
  const admin = await registerUser('Admin');
  const manager = await registerUser('Manager');
  const engineer = await registerUser('Engineer');
  const viewer = await registerUser('Viewer');
  await addMember(workspaceId, admin, 'ADMIN');
  await addMember(workspaceId, manager, 'MANAGER');
  await addMember(workspaceId, engineer, 'ENGINEER');
  await addMember(workspaceId, viewer, 'VIEWER');
  return { workspaceId, owner, admin, manager, engineer, viewer };
}

/** Authenticated request builder scoped to a workspace. */
export function as(user: TestUser, workspaceId?: string) {
  const withHeaders = (r: request.Test) => {
    r.set('Authorization', `Bearer ${user.token}`);
    if (workspaceId) r.set('X-Workspace-Id', workspaceId);
    return r;
  };
  return {
    get: (url: string) => withHeaders(api().get(url)),
    post: (url: string) => withHeaders(api().post(url)),
    patch: (url: string) => withHeaders(api().patch(url)),
    delete: (url: string) => withHeaders(api().delete(url)),
  };
}
