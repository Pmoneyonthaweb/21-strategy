import { closeUsageStreams } from './http/routes/usage';
/**
 * Process entry: configuration → database (migrated) → auth provider → engine workers → HTTP. One Render web
 * service serves the built frontend (dist/) and the API from the same origin.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app';
import { loadConfig } from './config';
import { createLogger } from './log';
import { createPool, migrate } from './db/pool';
import { Repo } from './db/repo';
import { MemoryAuthProvider, SupabaseAuthProvider, type AuthProvider } from './auth/provider';
import { RateLimiter } from './auth/rateLimit';
import { EnginePool } from './engine/pool';
import { engineAvailability } from './engine/registry';
import { scheduleCleanup } from './cleanup';
import type { ServerContext } from './services/context';
import { startDevStack } from './devStack';
import { seedDev } from './devSeed';

async function main(): Promise<void> {
  const config = loadConfig();
  const log = createLogger(config.LOG_LEVEL);
  const here = path.dirname(fileURLToPath(import.meta.url));
  const root = existsSync(path.join(here, '..', '..', 'package.json')) ? path.join(here, '..', '..') : path.join(here, '..', '..', '..');

  let databaseUrl = config.DATABASE_URL;
  let auth: AuthProvider;
  let stopDev: (() => Promise<void>) | null = null;
  if (config.inMemory) {
    const dev = await startDevStack(log);
    databaseUrl = dev.databaseUrl;
    auth = dev.auth;
    stopDev = dev.stop;
  } else {
    auth = new SupabaseAuthProvider({ url: config.SUPABASE_URL!, anonKey: config.SUPABASE_ANON_KEY!, serviceRoleKey: config.SUPABASE_SERVICE_ROLE_KEY! });
  }

  const pool = createPool({ connectionString: databaseUrl!, ssl: (process.env['DATABASE_SSL'] as 'require' | 'no-verify' | 'disable' | undefined) ?? (config.inMemory ? 'disable' : undefined) });
  const migrated = await migrate(pool, existsSync(path.join(here, 'migrations')) ? path.join(here, 'migrations') : undefined);
  if (migrated.applied.length > 0) log.info('migrations applied', { applied: migrated.applied });

  const workerUrl = existsSync(path.join(here, 'engineWorker.js')) ? new URL(`file://${path.join(here, 'engineWorker.js').replace(/\\/g, '/')}`) : new URL('./engine/worker.ts', import.meta.url);
  const engines = new EnginePool({
    workers: config.engineWorkers,
    timeoutMs: config.ENGINE_TIMEOUT_MS,
    queueMax: config.ENGINE_QUEUE_MAX,
    perAccountMax: config.ENGINE_PER_ACCOUNT_MAX,
    workerUrl,
    onEvent: (e) => (e.type === 'worker_started' ? log.debug(e.type) : log.warn(e.type, { detail: e.detail })),
  });

  const ctx: ServerContext = { config, repo: new Repo(pool), auth, engines, limiter: new RateLimiter(), log };
  for (const e of engineAvailability()) log.info('engine', { id: e.id, game: e.game, available: e.available, reason: e.reason });
  await engines.ready();
  if (config.inMemory) await seedDev(ctx);

  const staticDir = path.join(root, 'dist');
  const app = createApp(ctx, { staticDir: existsSync(staticDir) ? staticDir : null });
  const stopCleanup = scheduleCleanup(ctx);
  const onListen = () =>
    log.info('listening', {
      port: config.PORT,
      host: config.HOST ?? '(all interfaces)',
      trustProxy: config.TRUST_PROXY,
      clientIpHeader: config.CLIENT_IP_HEADER ?? null,
      env: config.NODE_ENV,
      inMemory: config.inMemory,
      authProvider: config.inMemory ? 'memory (DEV ONLY)' : 'supabase',
      static: existsSync(staticDir),
      engineWorkersSetting: config.ENGINE_WORKERS,
      engineWorkers: engines.stats().workers,
      inline: engines.stats().inline,
      cookieSecure: config.cookieSecure,
      adminMfaRequired: config.adminMfaRequired,
      identityDomain: config.identityDomain,
      budgets: { searchMs: config.ENGINE_TIME_BUDGET_MS, endgameMs: config.ENGINE_ENDGAME_BUDGET_MS },
    });
  const server = config.HOST ? app.listen(config.PORT, config.HOST, onListen) : app.listen(config.PORT, onListen);

  const shutdown = async (signal: string) => {
    log.info('shutting down', { signal });
    stopCleanup();
    server.close();
    await closeUsageStreams(ctx);
    await engines.close();
    await pool.end().catch(() => undefined);
    if (stopDev) await stopDev();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((error: unknown) => {
  process.stderr.write(`fatal: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exit(1);
});

export { MemoryAuthProvider };

