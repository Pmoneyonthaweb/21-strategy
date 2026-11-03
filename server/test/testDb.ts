/** A fresh, migrated database per test file on the shared embedded cluster. */
import { inject } from 'vitest';
import pg from 'pg';
import { createPool, migrate, type Pool } from '../src/db/pool';

let counter = 0;

export interface TestDb {
  readonly pool: Pool;
  readonly url: string;
  close(): Promise<void>;
}

export async function createTestDb(): Promise<TestDb> {
  const adminUrl = inject('adminDatabaseUrl');
  const name = `t${Date.now().toString(36)}${(counter++).toString(36)}${process.pid.toString(36)}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`create database ${name}`);
  await admin.end();
  const url = adminUrl.replace(/\/[^/?]+(\?|$)/, `/${name}$1`);
  const pool = createPool({ connectionString: url, ssl: 'disable', max: 6 });
  await migrate(pool);
  return {
    pool,
    url,
    close: async () => {
      await pool.end();
    },
  };
}
