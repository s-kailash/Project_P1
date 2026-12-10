import type { CookieOptions, Request, RequestHandler, Response } from 'express';
import { env } from '../config/env.js';
import { authService, type IssuedTokens } from '../services/auth.service.js';
import { requestMeta, userId } from '../utils/context.js';
import { AppError } from '../utils/errors.js';

export const REFRESH_COOKIE = 'opshub_rt';

/**
 * The refresh token lives only in an httpOnly cookie (unreadable by JS, so XSS
 * cannot exfiltrate it), scoped to the auth path and SameSite=Strict (CSRF).
 * The short-lived access token is returned in the body and kept in memory.
 */
const cookieOptions: CookieOptions = {
  httpOnly: true,
  secure: env.COOKIE_SECURE,
  sameSite: 'strict',
  path: '/api/v1/auth',
};

function setRefreshCookie(res: Response, tokens: IssuedTokens) {
  res.cookie(REFRESH_COOKIE, tokens.refreshToken, {
    ...cookieOptions,
    expires: tokens.refreshExpiresAt,
  });
}

function readRefreshCookie(req: Request): string | undefined {
  const value = req.cookies?.[REFRESH_COOKIE];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * Defence in depth for cookie-authenticated endpoints: browsers cannot attach a
 * custom header cross-origin without a CORS preflight, which our CORS policy rejects.
 */
export const requireCsrfHeader: RequestHandler = (req, _res, next) => {
  if (req.get('x-requested-with') !== 'XMLHttpRequest') {
    throw AppError.forbidden('Missing X-Requested-With header');
  }
  next();
};

export const authController = {
  register: (async (req, res) => {
    const { user, tokens } = await authService.register(req.body, requestMeta(req));
    setRefreshCookie(res, tokens);
    res.status(201).json({ user, accessToken: tokens.accessToken });
  }) satisfies RequestHandler,

  login: (async (req, res) => {
    const { user, tokens } = await authService.login(req.body, requestMeta(req));
    setRefreshCookie(res, tokens);
    res.json({ user, accessToken: tokens.accessToken });
  }) satisfies RequestHandler,

  refresh: (async (req, res) => {
    const token = readRefreshCookie(req);
    if (!token) throw AppError.unauthorized('No refresh token', 'INVALID_REFRESH_TOKEN');
    try {
      const tokens = await authService.refresh(token, requestMeta(req));
      setRefreshCookie(res, tokens);
      res.json({ accessToken: tokens.accessToken });
    } catch (err) {
      res.clearCookie(REFRESH_COOKIE, cookieOptions);
      throw err;
    }
  }) satisfies RequestHandler,

  logout: (async (req, res) => {
    await authService.logout(readRefreshCookie(req), requestMeta(req));
    res.clearCookie(REFRESH_COOKIE, cookieOptions);
    res.status(204).end();
  }) satisfies RequestHandler,

  me: (async (req, res) => {
    res.json(await authService.me(userId(req)));
  }) satisfies RequestHandler,

  verifyEmail: (async (req, res) => {
    await authService.verifyEmail(req.body.token, requestMeta(req));
    res.status(204).end();
  }) satisfies RequestHandler,

  resendVerification: (async (req, res) => {
    await authService.resendVerification(userId(req));
    res.status(202).json({ message: 'Verification email sent' });
  }) satisfies RequestHandler,

  forgotPassword: (async (req, res) => {
    await authService.forgotPassword(req.body.email);
    // Identical response whether or not the account exists.
    res
      .status(202)
      .json({ message: 'If an account exists for that email, a reset link has been sent' });
  }) satisfies RequestHandler,

  resetPassword: (async (req, res) => {
    await authService.resetPassword(req.body.token, req.body.password, requestMeta(req));
    res.status(204).end();
  }) satisfies RequestHandler,
};
