/**
 * Public liveness and readiness – deliberately minimal (no versions, budgets, queue statistics, memory or uptime:
 * those are owner-only at GET /api/admin/diagnostics). The load balancer / Render health check only needs a status.
 */
import { Router } from 'express';
import type { ServerContext } from '../../services/context';

export function healthRoutes(ctx: ServerContext): Router {
  const r = Router();
  r.get('/healthz', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true });
  });
  r.get('/readyz', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      await ctx.repo.now();
    } catch {
      res.status(503).json({ ok: false });
      return;
    }
    res.json({ ok: true });
  });
  return r;
}

/** The detailed diagnostics document (served only to an authenticated owner at AAL2). */
export function diagnostics(ctx: ServerContext): Record<string, unknown> {
  const engines = ctx.engines.stats();
  const mem = process.memoryUsage();
  return {
    engines: { workers: engines.workers, inline: engines.inline, queued: engines.queued, busy: engines.busy, completed: engines.completed, failed: engines.failed, timeouts: engines.timeouts, crashes: engines.crashes },
    budgets: { searchMs: ctx.config.ENGINE_TIME_BUDGET_MS, endgameMs: ctx.config.ENGINE_ENDGAME_BUDGET_MS, timeoutMs: ctx.config.ENGINE_TIMEOUT_MS, queueMax: ctx.config.ENGINE_QUEUE_MAX, perAccountMax: ctx.config.ENGINE_PER_ACCOUNT_MAX },
    // process memory (MB); the main thread's RSS includes the engine worker threads
    memoryMb: { rss: Math.round(mem.rss / 1048576), heapUsed: Math.round(mem.heapUsed / 1048576), heapTotal: Math.round(mem.heapTotal / 1048576), external: Math.round(mem.external / 1048576) },
    uptimeSeconds: Math.round(process.uptime()),
    node: process.version,
    env: ctx.config.NODE_ENV,
    authProvider: ctx.config.inMemory ? 'memory (DEV ONLY)' : 'supabase',
  };
}
