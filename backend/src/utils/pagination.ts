import { z } from 'zod';

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type Pagination = z.infer<typeof paginationSchema>;

export interface Paginated<T> {
  data: T[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}

export function toSkipTake({ page, limit }: Pagination) {
  return { skip: (page - 1) * limit, take: limit };
}

export function paginated<T>(data: T[], total: number, { page, limit }: Pagination): Paginated<T> {
  return { data, meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } };
}

/**
 * Parses a `sort` query value like "-createdAt" against a whitelist of fields,
 * returning a Prisma orderBy. Unknown fields are rejected by the validator.
 */
export function sortSchema<const T extends readonly [string, ...string[]]>(
  fields: T,
  fallback: string,
) {
  const allowed = new Set<string>(fields);
  return z
    .string()
    .default(fallback)
    .refine((v) => allowed.has(v.replace(/^-/, '')), {
      message: `sort must be one of: ${fields.map((f) => `${f}, -${f}`).join(', ')}`,
    })
    .transform((v) => {
      const desc = v.startsWith('-');
      const field = desc ? v.slice(1) : v;
      return { [field]: desc ? 'desc' : 'asc' } as Record<T[number], 'asc' | 'desc'>;
    });
}
