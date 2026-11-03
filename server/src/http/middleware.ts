/**
 * HTTP plumbing: cookie sessions, CSRF, access guards, error shaping. Express 5 forwards rejected promises from
 * async handlers to the error middleware, so handlers simply throw HttpError.
 */
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { parseCookie as parseCookies, stringifySetCookie } from 'cookie';
import type { ApiErrorCode } from '../../../shared/api';
import { accessStatus } from '../access/entitlement';
import { csrfProblem } from '../auth/csrf';
import { hashMatches, parseCookieValue } from '../auth/sessions';
import type { AccountRow, SessionRow } from '../db/repo';
import { isIP } from 'node:net';
import type { ServerConfig } from '../config';
import { HttpError, type ServerContext } from '../services/context';

export interface AuthInfo {
  readonly session: SessionRow;
  readonly account: AccountRow;
}

declare module 'express-serve-static-core' {
  interface Locals {
    auth?: AuthInfo | null;
    /** The session cookie named a session that is no longer live (revoked / expired). */
    sessionRevoked?: boolean;
    requestId?: string;
  }
}

/**
 * The client address: by default what Express derives from X-Forwarded-For within TRUST_PROXY hops; when the
 * configuration names an authoritative proxy header (Cloudflare `cf-connecting-ip`) AND at least one proxy hop is
 * trusted, that header wins. With TRUST_PROXY=0 every forwarded header is ignored, so a direct client cannot forge it.
 */
export function clientIp(req: Request, config?: Pick<ServerConfig, 'TRUST_PROXY' | 'CLIENT_IP_HEADER'>): string | null {
  if (config && config.TRUST_PROXY > 0 && config.CLIENT_IP_HEADER) {
    const raw = req.headers[config.CLIENT_IP_HEADER.toLowerCase()];
    const v = (Array.isArray(raw) ? raw[0] : raw)?.trim();
    if (v && isIP(v)) return normaliseIp(v);
  }
  const ip = req.ip;
  if (!ip) return null;
  return normaliseIp(ip);
}

function normaliseIp(ip: string): string {
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
}

/** A coarse region code from a trusted proxy header (Cloudflare `cf-ipcountry`), else null. Never from the body. */
export function clientRegion(req: Request, config: Pick<ServerConfig, 'TRUST_PROXY' | 'CLIENT_REGION_HEADER'>): string | null {
  if (!(config.TRUST_PROXY > 0 && config.CLIENT_REGION_HEADER)) return null;
  const raw = req.headers[config.CLIENT_REGION_HEADER.toLowerCase()];
  const v = (Array.isArray(raw) ? raw[0] : raw)?.trim();
  return v && /^[A-Z0-9-]{1,16}$/i.test(v) ? v.toUpperCase() : null;
}

export function cookieHeader(ctx: ServerContext, value: string | null): string {
  return stringifySetCookie({
    name: ctx.config.COOKIE_NAME,
    value: value ?? '',
    httpOnly: true,
    secure: ctx.config.cookieSecure,
    sameSite: 'lax',
    path: '/',
    maxAge: value === null ? 0 : ctx.config.SESSION_ABSOLUTE_DAYS * 86_400,
  });
}

const TOUCH_INTERVAL_MS = 60_000;

/** Resolve the session cookie (if any) into res.locals.auth. Never rejects a request by itself. */
export function attachSession(ctx: ServerContext): RequestHandler {
  return async (req, res, next) => {
    res.locals.auth = null;
    try {
      const cookies = parseCookies(req.headers.cookie ?? '');
      const parsed = parseCookieValue(cookies[ctx.config.COOKIE_NAME]);
      if (!parsed) return next();
      const session = await ctx.repo.findLiveSession(parsed.sessionId);
      if (!session) {
        res.locals.sessionRevoked = (await ctx.repo.findSession(parsed.sessionId)) !== null;
        return next();
      }
      if (!hashMatches(ctx.config.SESSION_SECRET!, parsed.secret, session.token_hash)) return next();
      const account = await ctx.repo.getAccount(session.account_id);
      if (!account) return next();
      if (Date.now() - session.last_seen_at.getTime() > TOUCH_INTERVAL_MS) void ctx.repo.touchSession(session.id, ctx.config.SESSION_IDLE_HOURS).catch(() => undefined);
      res.locals.auth = { session, account };
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireSession(_req: Request, res: Response, next: NextFunction): void {
  if (!res.locals.auth) {
    next(new HttpError(401, res.locals.sessionRevoked ? 'SESSION_REVOKED' : 'UNAUTHENTICATED', res.locals.sessionRevoked ? 'This session was signed out' : 'Sign in required'));
    return;
  }
  next();
}

export function auth(res: Response): AuthInfo {
  const a = res.locals.auth;
  if (!a) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in required');
  return a;
}

/** Customers need an active subscription; the owner is never gated by the subscription clock. */
export function requireActiveAccess(opts: { allowExpired?: boolean } = {}): RequestHandler {
  return (_req, res, next): void => {
    const a = auth(res);
    if (a.account.role === 'owner') return next();
    const status = accessStatus(a.account, new Date());
    if (status === 'active') return next();
    if (status === 'expired' && opts.allowExpired) return next();
    const code: ApiErrorCode = status === 'disabled' ? 'ACCESS_DISABLED' : status === 'pending_activation' ? 'ACCESS_PENDING' : 'ACCESS_EXPIRED';
    next(new HttpError(403, code, status === 'disabled' ? 'This account is suspended' : status === 'pending_activation' ? 'This account is not active yet' : 'Your access has expired'));
  };
}

export function requireOwner(ctx: ServerContext, opts: { allowWithoutMfa?: boolean } = {}): RequestHandler {
  return (_req, res, next) => {
    const a = auth(res);
    if (a.account.role !== 'owner') return next(new HttpError(403, 'FORBIDDEN', 'Owner only'));
    if (!a.account.enabled) return next(new HttpError(403, 'ACCESS_DISABLED', 'This account is suspended'));
    if (ctx.config.adminMfaRequired && a.session.aal !== 'aal2' && !opts.allowWithoutMfa) return next(new HttpError(403, 'MFA_REQUIRED', 'Two-factor authentication is required for the dashboard'));
    next();
  };
}

export function requireCsrf(ctx: ServerContext, opts: { skipHeader?: boolean } = {}): RequestHandler {
  const allowed = ctx.config.APP_ORIGIN ? [ctx.config.APP_ORIGIN] : [];
  return (req, _res, next) => {
    const headers = opts.skipHeader ? { ...req.headers, 'x-requested-with': '52private' } : req.headers;
    const problem = csrfProblem({ method: req.method, headers, allowedOrigins: allowed, allowLocalhost: !ctx.config.isProduction });
    if (problem) return next(new HttpError(403, 'CSRF', `Request refused (${problem})`));
    next();
  };
}

export function rateLimited(ctx: ServerContext, keyOf: (req: Request, res: Response) => string, limit: number, windowMs: number): RequestHandler {
  return (req, res, next) => {
    const r = ctx.limiter.check(keyOf(req, res), limit, windowMs);
    if (!r.ok) {
      res.setHeader('Retry-After', String(Math.ceil(r.retryAfterMs / 1000)));
      return next(new HttpError(429, 'RATE_LIMITED', 'Too many requests – try again shortly'));
    }
    next();
  };
}

export function securityHeaders(ctx: ServerContext): RequestHandler {
  return (req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'geolocation=(), camera=(), microphone=()');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; manifest-src 'self'; worker-src 'self'");
    if (ctx.config.isProduction) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
    next();
  };
}

export function errorHandler(ctx: ServerContext) {
  return (error: unknown, req: Request, res: Response, _next: NextFunction): void => {
    if (error instanceof HttpError) {
      res.status(error.status).json({ error: error.message, code: error.code, ...error.extra });
      return;
    }
    const e = error as { type?: string; status?: number; message?: string };
    if (e && (e.type === 'entity.too.large' || e.status === 413)) {
      res.status(413).json({ error: 'Request too large', code: 'INVALID_REQUEST' });
      return;
    }
    if (e && e.status === 404) {
      res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
      return;
    }
    if (e && (e.type === 'entity.parse.failed' || e.status === 400)) {
      res.status(400).json({ error: 'Malformed request body', code: 'INVALID_REQUEST' });
      return;
    }
    ctx.log.error('unhandled error', { path: req.path, method: req.method, message: e?.message ?? String(error) });
    res.status(500).json({ error: 'Internal error', code: 'INTERNAL' });
  };
}
