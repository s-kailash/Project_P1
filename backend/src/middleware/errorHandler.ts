import type { ErrorRequestHandler, RequestHandler } from 'express';
import { Prisma } from '@prisma/client';
import multer from 'multer';
import { AppError } from '../utils/errors.js';
import { logger } from '../lib/logger.js';
import { env } from '../config/env.js';

export const notFoundHandler: RequestHandler = (req) => {
  throw new AppError(404, 'ROUTE_NOT_FOUND', `Route ${req.method} ${req.path} not found`);
};

function normalize(err: unknown): AppError {
  if (err instanceof AppError) return err;

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002')
      return AppError.conflict('A resource with these values already exists');
    if (err.code === 'P2025') return AppError.notFound();
  }
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return AppError.payloadTooLarge(`File exceeds the ${env.MAX_UPLOAD_BYTES} byte limit`);
    }
    return AppError.badRequest(err.message);
  }
  // Malformed JSON from express.json()
  if (err instanceof SyntaxError && 'body' in err)
    return AppError.badRequest('Malformed JSON body');
  if (typeof err === 'object' && err && 'type' in err && err.type === 'entity.too.large') {
    return AppError.payloadTooLarge('Request body too large');
  }
  return new AppError(500, 'INTERNAL_ERROR', 'An unexpected error occurred');
}

/**
 * Single place that turns errors into the API's predictable error shape:
 *   { error: { code, message, details?, requestId } }
 * Internal details of unexpected errors are logged but never sent to clients.
 */
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const appError = normalize(err);
  if (appError.status >= 500) {
    logger.error({ err, requestId: req.id }, 'unhandled error');
  }
  res.status(appError.status).json({
    error: {
      code: appError.code,
      message: appError.message,
      ...(appError.details !== undefined && { details: appError.details }),
      requestId: req.id,
    },
  });
};
