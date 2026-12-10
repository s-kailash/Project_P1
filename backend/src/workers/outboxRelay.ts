import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { getQueue, routeOutboxEvent } from '../jobs/queues.js';

const BATCH_SIZE = 100;
const POLL_INTERVAL_MS = 1_000;

interface OutboxRow {
  id: string;
  type: string;
  payload: Prisma.JsonValue;
  workspace_id: string | null;
}

/**
 * Transactional outbox relay.
 * API: business change + outbox row in ONE transaction → commit → respond.
 * Relay: claims unprocessed rows (FOR UPDATE SKIP LOCKED, so several relays can run
 * concurrently without double-claiming), enqueues jobs, then marks rows processed.
 * The job id is derived from the outbox id, so if the relay crashes between enqueue and
 * commit, the re-enqueue on the next tick is deduplicated by BullMQ (idempotent).
 */
export async function relayOnce(): Promise<number> {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<OutboxRow[]>`
      SELECT id, type, payload, workspace_id
      FROM outbox_events
      WHERE processed_at IS NULL
      ORDER BY created_at
      LIMIT ${BATCH_SIZE}
      FOR UPDATE SKIP LOCKED
    `;
    if (rows.length === 0) return 0;

    for (const row of rows) {
      const data = {
        outboxId: row.id,
        workspaceId: row.workspace_id,
        type: row.type,
        payload: row.payload,
      };
      for (const queue of routeOutboxEvent(row.type)) {
        await getQueue(queue).add(row.type, data, { jobId: `${row.id}-${queue}` });
      }
    }
    await tx.$executeRaw`
      UPDATE outbox_events SET processed_at = now(), attempts = attempts + 1
      WHERE id IN (${Prisma.join(rows.map((r) => Prisma.sql`${r.id}::uuid`))})
    `;
    return rows.length;
  });
}

export function startOutboxRelay() {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;

  const tick = async () => {
    if (stopped) return;
    try {
      // Drain quickly while there is a backlog, then fall back to polling.
      let relayed: number;
      do {
        relayed = await relayOnce();
        if (relayed > 0) logger.debug({ relayed }, 'outbox relayed');
      } while (relayed === BATCH_SIZE && !stopped);
    } catch (err) {
      logger.error({ err }, 'outbox relay failed');
    }
    if (!stopped) timer = setTimeout(tick, POLL_INTERVAL_MS);
  };
  void tick();

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
