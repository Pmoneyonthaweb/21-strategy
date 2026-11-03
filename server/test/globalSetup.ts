/**
 * Starts ONE embedded PostgreSQL cluster for the whole server test run (a real Postgres, so the SQL, the
 * transactions, the row locks and the concurrent-login tests are exercised for real). Each test file creates its
 * own database (see testDb.ts). Set TEST_DATABASE_URL to use an existing server instead.
 */
import EmbeddedPostgres from 'embedded-postgres';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { TestProject } from 'vitest/node';

const PORT = 54391;

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  if (process.env['TEST_DATABASE_URL']) {
    project.provide('adminDatabaseUrl', process.env['TEST_DATABASE_URL']);
    return async () => undefined;
  }
  const dir = mkdtempSync(path.join(os.tmpdir(), '52p-pg-'));
  const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'password', port: PORT, persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => undefined, onError: () => undefined });
  await pg.initialise();
  await pg.start();
  project.provide('adminDatabaseUrl', `postgres://postgres:password@127.0.0.1:${PORT}/postgres`);
  return async () => {
    try {
      await pg.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

declare module 'vitest' {
  export interface ProvidedContext {
    adminDatabaseUrl: string;
  }
}
