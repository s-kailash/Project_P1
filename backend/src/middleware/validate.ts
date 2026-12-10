import type { RequestHandler } from 'express';
import type { ZodTypeAny } from 'zod';
import { AppError } from '../utils/errors.js';

interface Schemas {
  body?: ZodTypeAny;
  query?: ZodTypeAny;
  params?: ZodTypeAny;
}

/**
 * Validates and normalizes request input BEFORE it reaches business logic.
 * Parsed values replace the raw ones, so controllers only ever see validated data
 * (unknown body keys are stripped by Zod's default object behaviour).
 */
export function validate(schemas: Schemas): RequestHandler {
  return (req, _res, next) => {
    const errors: Record<string, unknown> = {};
    for (const part of ['params', 'query', 'body'] as const) {
      const schema = schemas[part];
      if (!schema) continue;
      const result = schema.safeParse(req[part] ?? {});
      if (!result.success) {
        errors[part] = result.error.flatten();
        continue;
      }
      // Express 5 exposes req.query as a getter, so redefine it rather than assigning.
      Object.defineProperty(req, part, { value: result.data, writable: true, configurable: true });
    }
    if (Object.keys(errors).length > 0) throw AppError.validation(errors);
    next();
  };
}
