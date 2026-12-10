/**
 * File-type validation by content (magic bytes), not by the client-supplied
 * Content-Type or extension, which are trivially spoofed.
 */
const SIGNATURES: { type: string; check: (b: Buffer) => boolean }[] = [
  {
    type: 'image/png',
    check: (b) =>
      b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  { type: 'image/jpeg', check: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  {
    type: 'image/gif',
    check: (b) => ['GIF87a', 'GIF89a'].includes(b.subarray(0, 6).toString('ascii')),
  },
  {
    type: 'image/webp',
    check: (b) =>
      b.subarray(0, 4).toString('ascii') === 'RIFF' &&
      b.subarray(8, 12).toString('ascii') === 'WEBP',
  },
  { type: 'application/pdf', check: (b) => b.subarray(0, 5).toString('ascii') === '%PDF-' },
];

const TEXT_TYPES: Record<string, string> = {
  '.txt': 'text/plain',
  '.log': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.json': 'application/json',
};

function looksLikeText(buffer: Buffer) {
  const sample = buffer.subarray(0, 8192);
  if (sample.includes(0)) return false; // NUL bytes => binary
  return !new TextDecoder('utf-8', { fatal: false }).decode(sample).includes('�');
}

/** Returns the trusted content type, or null if the file type is not allowed. */
export function detectAllowedType(buffer: Buffer, filename: string): string | null {
  for (const sig of SIGNATURES) if (sig.check(buffer)) return sig.type;
  const ext = filename.toLowerCase().match(/\.[a-z0-9]+$/)?.[0];
  if (ext && TEXT_TYPES[ext] && looksLikeText(buffer)) return TEXT_TYPES[ext];
  return null;
}

/** Strips path components and control characters from a user-supplied filename. */
export function sanitizeFilename(name: string) {
  const base = name.split(/[\\/]/).pop() ?? 'file';
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f"<>|:*?]/g, '_').trim();
  return (cleaned || 'file').slice(0, 200);
}
