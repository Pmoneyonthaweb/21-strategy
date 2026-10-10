import { Router } from 'express';
import { engineAvailability } from '../../engine/registry';
import type { ServerContext } from '../../services/context';

export function healthRoutes(ctx: ServerContext): Router {
  const r = Router();
  r.get('/healthz', (_req, res) => {
    res.json({ ok: true });
  });
  r.get('/readyz', async (_req, res) => {
    try {
      await ctx.repo.now();
    } catch {
      res.status(503).json({ ok: false, database: false });
      return;
    }
    const engines = ctx.engines.stats();
    res.json({ ok: true, database: true, engines: { workers: engines.workers, inline: engines.inline, queued: engines.queued }, available: engineAvailability().map((e) => ({ id: e.id, available: e.available })) });
  });
  return r;
}
