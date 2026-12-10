import type { IncidentStatus } from '@prisma/client';

/**
 * Incident lifecycle: OPEN → INVESTIGATING → MITIGATED → RESOLVED → CLOSED
 * Steps may be skipped forwards (a trivial incident can go OPEN → RESOLVED),
 * MITIGATED can fall back to INVESTIGATING, and RESOLVED/CLOSED can be reopened.
 */
const TRANSITIONS: Record<IncidentStatus, readonly IncidentStatus[]> = {
  OPEN: ['INVESTIGATING', 'MITIGATED', 'RESOLVED'],
  INVESTIGATING: ['MITIGATED', 'RESOLVED'],
  MITIGATED: ['INVESTIGATING', 'RESOLVED'],
  RESOLVED: ['CLOSED', 'OPEN'],
  CLOSED: ['OPEN'],
};

export const ACTIVE_STATUSES: readonly IncidentStatus[] = ['OPEN', 'INVESTIGATING', 'MITIGATED'];

export function canTransition(from: IncidentStatus, to: IncidentStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function allowedTransitions(from: IncidentStatus): readonly IncidentStatus[] {
  return TRANSITIONS[from];
}

/**
 * Timestamp side-effects of a status change. Kept pure so the rules
 * behind MTTA/MTTR metrics are unit-testable.
 */
export function lifecycleTimestamps(
  current: { status: IncidentStatus; acknowledgedAt: Date | null },
  next: IncidentStatus,
  now = new Date(),
): { acknowledgedAt?: Date; resolvedAt?: Date | null; closedAt?: Date | null } {
  const patch: { acknowledgedAt?: Date; resolvedAt?: Date | null; closedAt?: Date | null } = {};
  // First move away from OPEN counts as acknowledgement (time-to-acknowledge).
  if (current.status === 'OPEN' && next !== 'OPEN' && !current.acknowledgedAt) {
    patch.acknowledgedAt = now;
  }
  if (next === 'RESOLVED') patch.resolvedAt = now;
  if (next === 'CLOSED') patch.closedAt = now;
  if (next === 'OPEN') {
    // Reopening clears resolution so MTTR reflects the final resolution.
    patch.resolvedAt = null;
    patch.closedAt = null;
  }
  return patch;
}
