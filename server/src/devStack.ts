/**
 * DEV_INMEMORY: a local stack without Supabase – an embedded PostgreSQL cluster in a temp directory and an in-memory
 * credential store, seeded with one owner and one customer whose generated passwords are printed ONCE. Refused in
 * production by loadConfig().
 */
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Logger } from './log';
import { MemoryAuthProvider } from './auth/provider';

export interface DevStack {
  readonly databaseUrl: string;
  readonly auth: MemoryAuthProvider;
  stop(): Promise<void>;
}

export async function startDevStack(log: Logger, port = Number(process.env['DEV_PG_PORT'] ?? 54392)): Promise<DevStack> {
  const { default: EmbeddedPostgres } = await import('embedded-postgres');
  const dir = mkdtempSync(path.join(os.tmpdir(), '52p-dev-'));
  const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'password', port, persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => undefined, onError: () => undefined });
  await pg.initialise();
  await pg.start();
  log.info('dev database started', { port });
  return {
    databaseUrl: `postgres://postgres:password@127.0.0.1:${port}/postgres`,
    auth: new MemoryAuthProvider(),
    stop: async () => {
      try {
        await pg.stop();
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}
