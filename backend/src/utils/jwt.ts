import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { AppError } from './errors.js';

const ISSUER = 'opshub';
const AUDIENCE = 'opshub-api';

export interface AccessTokenPayload {
  sub: string; // user id
  sid: string; // session id (refresh-token family member that minted this token)
}

export function signAccessToken(userId: string, sessionId: string): string {
  return jwt.sign({ sid: sessionId }, env.JWT_ACCESS_SECRET, {
    subject: userId,
    issuer: ISSUER,
    audience: AUDIENCE,
    algorithm: 'HS256',
    expiresIn: env.JWT_ACCESS_TTL as jwt.SignOptions['expiresIn'],
  });
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  try {
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ['HS256'], // pin the algorithm: prevents alg-confusion attacks
    });
    if (typeof decoded === 'string' || !decoded.sub || typeof decoded.sid !== 'string') {
      throw new Error('malformed token');
    }
    return { sub: decoded.sub, sid: decoded.sid };
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      throw AppError.unauthorized('Access token expired', 'TOKEN_EXPIRED');
    }
    throw AppError.unauthorized('Invalid access token', 'INVALID_TOKEN');
  }
}
