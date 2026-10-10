/**
 * The Express application (no listening, no process state) – built from a ServerContext so tests can run it against
 * an in-memory auth store and an embedded database.
 */
import express, { type Express } from 'express';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { ServerContext } from './services/context';
import { attachSession, auth, errorHandler, requireSession, securityHeaders } from './http/middleware';
import { buildMe, siteInfo } from './services/me';
import { authRoutes } from './http/routes/auth';
import { engineRoutes } from './http/routes/engine';
import { gameRoutes } from './http/routes/games';
import { presenceRoutes } from './http/routes/presence';
import { adminRoutes } from './http/routes/admin';
import { healthRoutes } from './http/routes/health';

export interface AppOptions {
  /** Directory of the built frontend (dist). Omit to serve the API only. */
  readonly staticDir?: string | null;
}

export function createApp(ctx: ServerContext, options: AppOptions = {}): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', ctx.config.TRUST_PROXY);
  app.set('etag', false);

  app.use(securityHeaders(ctx));
  app.use(healthRoutes(ctx));

  const api = express.Router();
  api.use(express.json({ limit: '64kb', type: ['application/json'] }));
  // sendBeacon posts text/plain (no preflight); only the presence `leave` route reads it
  api.use('/presence/leave', express.text({ limit: '1kb', type: ['text/plain', 'application/json'] }));
  api.use(attachSession(ctx));
  api.use('/auth', authRoutes(ctx));
  // public: the login and expired screens need the site name and the Instagram contact before any session exists
  api.get('/site', async (_req, res) => {
    res.json(await siteInfo(ctx));
  });
  api.get('/me', requireSession, async (_req, res) => {
    const a = auth(res);
    res.json(await buildMe(ctx, a.account, a.session));
  });
  api.use('/engine', engineRoutes(ctx));
  api.use('/games', express.json({ limit: `${ctx.config.MAX_GAME_RECORD_BYTES + 65_536}b`, type: ['application/json'] }), gameRoutes(ctx));
  api.use('/presence', presenceRoutes(ctx));
  api.use('/admin', adminRoutes(ctx));
  api.use((_req, res) => {
    res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
  });
  app.use('/api', api);

  const staticDir = options.staticDir ?? null;
  if (staticDir && existsSync(path.join(staticDir, 'index.html'))) {
    app.use('/assets', express.static(path.join(staticDir, 'assets'), { immutable: true, maxAge: '1y', index: false, fallthrough: false }));
    app.use(express.static(staticDir, { index: false, maxAge: '1h', setHeaders: (res, file) => (file.endsWith('sw.js') ? res.setHeader('Cache-Control', 'no-cache') : undefined) }));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  }

  app.use(errorHandler(ctx));
  return app;
}
