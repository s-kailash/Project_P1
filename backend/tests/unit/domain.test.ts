import { describe, expect, it } from 'vitest';
import { canManageRole, hasPermission, lowerRole } from '../../src/utils/permissions.js';
import {
  allowedTransitions,
  canTransition,
  lifecycleTimestamps,
} from '../../src/services/incidentStateMachine.js';
import { detectAllowedType, sanitizeFilename } from '../../src/utils/fileValidation.js';
import { decrypt, encrypt, hmacSha256 } from '../../src/utils/crypto.js';
import { signWebhookPayload } from '../../src/services/webhook.service.js';
import { classifyResponse } from '../../src/workers/webhook.worker.js';
import { routeOutboxEvent } from '../../src/jobs/queues.js';

describe('RBAC', () => {
  it('grants permissions by role', () => {
    expect(hasPermission('VIEWER', 'incident:read')).toBe(true);
    expect(hasPermission('VIEWER', 'incident:create')).toBe(false);
    expect(hasPermission('ENGINEER', 'incident:create')).toBe(true);
    expect(hasPermission('ENGINEER', 'incident:update:any')).toBe(false);
    expect(hasPermission('MANAGER', 'incident:assign')).toBe(true);
    expect(hasPermission('MANAGER', 'audit:read')).toBe(false);
    expect(hasPermission('ADMIN', 'audit:read')).toBe(true);
    expect(hasPermission('ADMIN', 'workspace:manage')).toBe(false);
    expect(hasPermission('OWNER', 'workspace:manage')).toBe(true);
  });

  it('only allows managing strictly lower roles (owners manage everyone)', () => {
    expect(canManageRole('ADMIN', 'MANAGER')).toBe(true);
    expect(canManageRole('ADMIN', 'ADMIN')).toBe(false);
    expect(canManageRole('ADMIN', 'OWNER')).toBe(false);
    expect(canManageRole('OWNER', 'OWNER')).toBe(true);
    expect(canManageRole('ENGINEER', 'VIEWER')).toBe(true);
  });

  it('caps roles to the lower of two', () => {
    expect(lowerRole('OWNER', 'VIEWER')).toBe('VIEWER');
    expect(lowerRole('ENGINEER', 'ADMIN')).toBe('ENGINEER');
  });
});

describe('incident state machine', () => {
  it('allows forward progress and reopening', () => {
    expect(canTransition('OPEN', 'INVESTIGATING')).toBe(true);
    expect(canTransition('OPEN', 'RESOLVED')).toBe(true);
    expect(canTransition('MITIGATED', 'INVESTIGATING')).toBe(true);
    expect(canTransition('RESOLVED', 'CLOSED')).toBe(true);
    expect(canTransition('CLOSED', 'OPEN')).toBe(true);
  });

  it('rejects invalid transitions', () => {
    expect(canTransition('OPEN', 'CLOSED')).toBe(false);
    expect(canTransition('CLOSED', 'RESOLVED')).toBe(false);
    expect(canTransition('INVESTIGATING', 'OPEN')).toBe(false);
    expect(allowedTransitions('CLOSED')).toEqual(['OPEN']);
  });

  it('sets acknowledgement once, and resolution/closure timestamps', () => {
    const now = new Date('2026-01-01T10:00:00Z');
    expect(
      lifecycleTimestamps({ status: 'OPEN', acknowledgedAt: null }, 'INVESTIGATING', now),
    ).toEqual({ acknowledgedAt: now });
    expect(
      lifecycleTimestamps({ status: 'MITIGATED', acknowledgedAt: now }, 'RESOLVED', now),
    ).toEqual({ resolvedAt: now });
    expect(lifecycleTimestamps({ status: 'RESOLVED', acknowledgedAt: now }, 'CLOSED', now)).toEqual(
      { closedAt: now },
    );
  });

  it('clears resolution when reopening', () => {
    const ack = new Date();
    expect(lifecycleTimestamps({ status: 'CLOSED', acknowledgedAt: ack }, 'OPEN')).toEqual({
      resolvedAt: null,
      closedAt: null,
    });
  });
});

describe('file validation', () => {
  it('detects types by magic bytes, not by name', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
    expect(detectAllowedType(png, 'evil.txt')).toBe('image/png');
    expect(detectAllowedType(Buffer.from('%PDF-1.7 ...'), 'report.pdf')).toBe('application/pdf');
  });

  it('accepts text only for text extensions and real text content', () => {
    expect(detectAllowedType(Buffer.from('2026-01-01 ERROR db timeout\n'), 'app.log')).toBe(
      'text/plain',
    );
    expect(detectAllowedType(Buffer.from([0x4d, 0x5a, 0x90, 0x00]), 'app.log')).toBeNull(); // binary
    expect(detectAllowedType(Buffer.from('hello'), 'script.exe')).toBeNull();
  });

  it('sanitizes filenames', () => {
    expect(sanitizeFilename('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFilename('C:\\temp\\a"b<c>.log')).toBe('a_b_c_.log');
  });
});

describe('crypto & webhook signatures', () => {
  it('round-trips encrypted secrets and detects tampering', () => {
    const enc = encrypt('whsec_abc');
    expect(enc).not.toContain('whsec_abc');
    expect(decrypt(enc)).toBe('whsec_abc');
    const [iv, tag, ct] = enc.split('.') as [string, string, string];
    const tampered = Buffer.from(ct, 'base64url');
    tampered[0] = tampered[0]! ^ 0xff; // flip one ciphertext byte
    expect(() => decrypt([iv, tag, tampered.toString('base64url')].join('.'))).toThrow();
  });

  it('signs payloads with timestamped HMAC-SHA256', () => {
    const sig = signWebhookPayload('secret', '{"a":1}', 1700000000);
    expect(sig).toBe(`t=1700000000,v1=${hmacSha256('secret', '1700000000.{"a":1}')}`);
  });

  it('classifies delivery responses for retry', () => {
    expect(classifyResponse(200)).toBe('success');
    expect(classifyResponse(204)).toBe('success');
    expect(classifyResponse(500)).toBe('retry');
    expect(classifyResponse(503)).toBe('retry');
    expect(classifyResponse(429)).toBe('retry');
    expect(classifyResponse(408)).toBe('retry');
    expect(classifyResponse(400)).toBe('fail');
    expect(classifyResponse(410)).toBe('fail');
  });

  it('routes outbox events to the right queues', () => {
    expect(routeOutboxEvent('email.send')).toEqual(['email']);
    expect(routeOutboxEvent('incident.created')).toEqual(['webhook-fanout', 'notifications']);
    expect(routeOutboxEvent('service.down')).toEqual(['webhook-fanout', 'notifications']);
    expect(routeOutboxEvent('webhook.deliver')).toEqual(['webhook-delivery']);
    expect(routeOutboxEvent('unknown')).toEqual([]);
  });
});
