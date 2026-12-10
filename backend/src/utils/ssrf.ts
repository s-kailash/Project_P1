import dns from 'node:dns/promises';
import net from 'node:net';
import { env } from '../config/env.js';
import { AppError } from './errors.js';

const blockList = new net.BlockList();
// IPv4 private, loopback, link-local (incl. cloud metadata 169.254.169.254), CGNAT, etc.
for (const [addr, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
] as const) {
  blockList.addSubnet(addr, prefix, 'ipv4');
}
for (const [addr, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['::ffff:0:0', 96], // IPv4-mapped; checked separately below
] as const) {
  blockList.addSubnet(addr, prefix, 'ipv6');
}

function isBlocked(ip: string) {
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped?.[1]) return blockList.check(mapped[1], 'ipv4');
  return blockList.check(ip, net.isIPv6(ip) ? 'ipv6' : 'ipv4');
}

/**
 * Server-Side Request Forgery protection for user-supplied webhook URLs:
 * only http(s), and the hostname must not resolve to an internal address.
 * (Re-checked right before every delivery, which also narrows DNS-rebinding windows.)
 */
export async function assertSafeOutboundUrl(rawUrl: string): Promise<void> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw AppError.badRequest('Invalid URL');
  }
  if (!['http:', 'https:'].includes(url.protocol))
    throw AppError.badRequest('URL must use http or https');
  if (url.username || url.password) throw AppError.badRequest('URL must not contain credentials');
  if (env.WEBHOOK_ALLOW_PRIVATE_URLS) return;

  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = net.isIP(host)
    ? [host]
    : (await dns.lookup(host, { all: true }).catch(() => [])).map((a) => a.address);
  if (addresses.length === 0) throw AppError.badRequest('URL hostname could not be resolved');
  if (addresses.some(isBlocked))
    throw AppError.badRequest('URL resolves to a private or reserved address');
}
