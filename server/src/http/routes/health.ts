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
    const mem = process.memoryUsage();
    res.json({
      ok: true,
      database: true,
      engines: { workers: engines.workers, inline: engines.inline, queued: engines.queued, busy: engines.busy, completed: engines.completed, timeouts: engines.timeouts, crashes: engines.crashes },
      available: engineAvailability().map((e) => ({ id: e.id, available: e.available })),
      budgets: { searchMs: ctx.config.ENGINE_TIME_BUDGET_MS, endgameMs: ctx.config.ENGINE_ENDGAME_BUDGET_MS },
      // process memory (MB); the main thread's RSS includes the engine worker threads
      memoryMb: { rss: Math.round(mem.rss / 1048576), heapUsed: Math.round(mem.heapUsed / 1048576) },
      uptimeSeconds: Math.round(process.uptime()),
    });
  });
  return r;
}
