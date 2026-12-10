import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { z } from 'zod';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { createRedis } from '../lib/redis.js';
import { prisma } from '../lib/prisma.js';
import { verifyAccessToken } from '../utils/jwt.js';
import { memberRepository } from '../repositories/workspace.repository.js';

interface SocketUser {
  id: string;
  name: string;
}
interface SocketData {
  user: SocketUser;
}

type Ack = (res: { ok: boolean; error?: string }) => void;

let io: Server | undefined;

const uuid = z.string().uuid();
const workspaceRoom = (id: string) => `workspace:${id}`;
const incidentRoom = (id: string) => `incident:${id}`;

/**
 * Real-time layer. Clients join a workspace room (incident list/dashboard updates)
 * and incident rooms (detail page updates + presence). Every join is authorized
 * against the database, so a client can never subscribe to another tenant's data.
 * The Redis adapter fans events out across multiple API instances.
 */
export function initRealtime(httpServer: HttpServer, opts: { redisAdapter?: boolean } = {}) {
  io = new Server(httpServer, {
    cors: { origin: env.CORS_ORIGINS, credentials: true },
    serveClient: false,
  });

  if (opts.redisAdapter ?? true) {
    const pub = createRedis();
    const sub = pub.duplicate();
    io.adapter(createAdapter(pub, sub));
  }

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (typeof token !== 'string') return next(new Error('UNAUTHORIZED'));
      const { sub } = verifyAccessToken(token);
      const user = await prisma.user.findUnique({
        where: { id: sub },
        select: { id: true, name: true },
      });
      if (!user) return next(new Error('UNAUTHORIZED'));
      socket.data.user = user;
      next();
    } catch {
      next(new Error('UNAUTHORIZED'));
    }
  });

  io.on('connection', (socket: Socket) => {
    const user = socket.data.user as SocketUser;

    socket.on('workspace:join', async (workspaceId: unknown, ack?: Ack) => {
      const id = uuid.safeParse(workspaceId);
      if (!id.success) return ack?.({ ok: false, error: 'INVALID_ID' });
      const member = await memberRepository.find(id.data, user.id);
      if (!member) return ack?.({ ok: false, error: 'FORBIDDEN' });
      for (const room of socket.rooms) {
        if (room.startsWith('workspace:')) await socket.leave(room);
      }
      await socket.join(workspaceRoom(id.data));
      ack?.({ ok: true });
    });

    socket.on('incident:join', async (incidentId: unknown, ack?: Ack) => {
      const id = uuid.safeParse(incidentId);
      if (!id.success) return ack?.({ ok: false, error: 'INVALID_ID' });
      // Authorized only if the user belongs to the incident's workspace.
      const incident = await prisma.incident.findFirst({
        where: {
          id: id.data,
          deletedAt: null,
          workspace: { members: { some: { userId: user.id } } },
        },
        select: { id: true },
      });
      if (!incident) return ack?.({ ok: false, error: 'NOT_FOUND' });
      await socket.join(incidentRoom(id.data));
      ack?.({ ok: true });
      await broadcastPresence(id.data);
    });

    socket.on('incident:leave', async (incidentId: unknown) => {
      const id = uuid.safeParse(incidentId);
      if (!id.success) return;
      await socket.leave(incidentRoom(id.data));
      await broadcastPresence(id.data);
    });

    socket.on('disconnecting', () => {
      const rooms = [...socket.rooms].filter((r) => r.startsWith('incident:'));
      // Broadcast after the socket has actually left its rooms.
      setImmediate(() => {
        for (const room of rooms) void broadcastPresence(room.slice('incident:'.length));
      });
    });
  });

  return io;
}

async function broadcastPresence(incidentId: string) {
  if (!io) return;
  try {
    const sockets = await io.in(incidentRoom(incidentId)).fetchSockets();
    const users = new Map<string, SocketUser>();
    for (const s of sockets) {
      const u = (s.data as SocketData).user;
      if (u) users.set(u.id, u);
    }
    io.to(incidentRoom(incidentId)).emit('incident:presence', {
      incidentId,
      users: [...users.values()],
    });
  } catch (err) {
    logger.warn({ err }, 'presence broadcast failed');
  }
}

/** Emitters used by services after a transaction commits. No-ops when io is not running (tests, worker). */
export const realtime = {
  toWorkspace(workspaceId: string, event: string, data: unknown) {
    io?.to(workspaceRoom(workspaceId)).emit(event, data);
  },
  toIncident(incidentId: string, event: string, data: unknown) {
    io?.to(incidentRoom(incidentId)).emit(event, data);
  },
};

export async function closeRealtime() {
  if (io) {
    await io.close();
    io = undefined;
  }
}
