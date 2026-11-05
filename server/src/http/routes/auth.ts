import { Router } from 'express';
import { z } from 'zod';
import type { LoginResponse } from '../../../../shared/api';
import { login } from '../../services/login';
import { buildMe } from '../../services/me';
import { HttpError, type ServerContext } from '../../services/context';
import { clientIp, clientRegion, cookieHeader, requireCsrf } from '../middleware';

const LoginBody = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(256),
  code: z.string().max(16).optional().nullable(),
});

export function authRoutes(ctx: ServerContext): Router {
  const r = Router();

  r.post('/login', requireCsrf(ctx), async (req, res) => {
    const body = LoginBody.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'INVALID_REQUEST', 'username and password required');
    const outcome = await login(ctx, { ...body.data, code: body.data.code ?? null, ip: clientIp(req, ctx.config), region: clientRegion(req, ctx.config), userAgent: req.headers['user-agent'] ?? null });
    if (outcome.kind === 'rate_limited') {
      res.setHeader('Retry-After', String(Math.ceil(outcome.retryAfterMs / 1000)));
      throw new HttpError(429, 'RATE_LIMITED', 'Too many attempts – try again later');
    }
    if (outcome.kind === 'invalid') throw new HttpError(401, 'UNAUTHENTICATED', 'Invalid username or password');
    if (outcome.kind === 'mfa_required') {
      const reply: LoginResponse = { ok: false, mfaRequired: true };
      res.json(reply);
      return;
    }
    res.setHeader('Set-Cookie', cookieHeader(ctx, outcome.cookieValue));
    const me = await buildMe(ctx, outcome.account, outcome.session, outcome.account.role === 'owner' ? outcome.session.aal === 'aal2' : null);
    const reply: LoginResponse = { ok: true, me };
    res.json(reply);
  });

  r.post('/logout', requireCsrf(ctx), async (_req, res) => {
    const a = res.locals.auth;
    if (a) {
      await ctx.repo.revokeSession(a.session.id, 'logout');
      await ctx.repo.audit(a.account.id, 'session.logged_out', a.account.id, { sessionId: a.session.id, reason: 'logout', device: a.session.device_label }).catch(e => ctx.log.error('logout audit write failed', { accountId: a.account.id, message: String(e) }));
    }
    res.setHeader('Set-Cookie', cookieHeader(ctx, null));
    res.json({ ok: true });
  });

  return r;
}
