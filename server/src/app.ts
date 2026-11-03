import { usageRoutes } from './http/routes/usage';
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
import { gameRoutes, IMPORT_MAX_RECORDS } from './http/routes/games';
import { presenceRoutes } from './http/routes/presence';
import { lobbyRoutes } from './http/routes/lobby';
import { adminRoutes } from './http/routes/admin';
import { healthRoutes } from './http/routes/health';

export interface AppOptions {
  /** Directory of the built frontend (dist). Omit to serve the API only. */
  readonly staticDir?: string | null;
}

/** Request-body limits. A body parsed by an earlier parser is skipped by a later one, so the ORDER below matters. */
export function bodyLimits(maxRecordBytes: number): { readonly game: number; readonly import: number; readonly general: number } {
  return {
    // one record plus envelope
    game: maxRecordBytes + 65_536,
    // an import request is a bounded batch (the client splits larger imports; see IMPORT_MAX_RECORDS / IMPORT_MAX_BYTES)
    import: IMPORT_MAX_BYTES + 65_536,
    general: 65_536,
  };
}

/** Largest import request body the client may send (records are batched to stay under it). */
export const IMPORT_MAX_BYTES = 1_500_000;

export function createApp(ctx: ServerContext, options: AppOptions = {}): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', ctx.config.TRUST_PROXY);
  app.set('etag', false);

  app.use(securityHeaders(ctx));
  // public liveness / readiness: minimal on purpose (details are behind owner authentication: /api/admin/diagnostics)
  app.use(healthRoutes(ctx));

  const limits = bodyLimits(ctx.config.MAX_GAME_RECORD_BYTES);
  const api = express.Router();
  // the larger, route-specific parsers come FIRST: a body they parsed is not re-parsed (and not re-limited) below
  api.use('/games/import', express.json({ limit: limits.import, type: ['application/json'] }));
  api.use('/games', express.json({ limit: limits.game, type: ['application/json'] }));
  api.use(express.json({ limit: limits.general, type: ['application/json'] }));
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
  api.use('/games', gameRoutes(ctx));
  api.use('/presence', presenceRoutes(ctx));
  api.use('/presence', usageRoutes(ctx));
  api.use('/lobby', lobbyRoutes(ctx));
  api.use('/admin', adminRoutes(ctx));
  api.use((_req, res) => {
    res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
  });
  app.use('/api', api);

  const staticDir = options.staticDir ?? null;
  if (staticDir && existsSync(path.join(staticDir, 'index.html'))) {
    app.use('/assets', express.static(path.join(staticDir, 'assets'), { immutable: true, maxAge: '1y', index: false, fallthrough: false }));
    app.use(express.static(staticDir, { index: false, maxAge: '1h', setHeaders: (res, file) => (file.endsWith('sw.js') ? res.setHeader('Cache-Control', 'no-cache') : undefined) }));
    app.get(/^(?!\/api\/).*/, (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      // Only the exact owner bookmark serves the login/app shell. /admin, guesses and suffixes get no alias.
      // The shell contains no privileged data; /api/admin still independently enforces owner + MFA.
      if (!['/', '/history', '/privacy', '/lobby', ctx.config.adminPath].includes(req.path)) {
        res.status(404).type('text/plain').send('Not found');
        return;
      }
      if (req.path === ctx.config.adminPath) res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  }

  app.use(errorHandler(ctx));
  return app;
}

export { IMPORT_MAX_RECORDS };

