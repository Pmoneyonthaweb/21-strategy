/**
 * Postgres connection pool + the migration runner. Migrations are plain SQL files in ./migrations, applied in
 * name order, each inside its own transaction, recorded in app.schema_migrations. The same files are mirrored
 * under supabase/migrations for the Supabase CLI / dashboard.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';

export type Pool = pg.Pool;
export type Queryable = Pick<pg.Pool, 'query'> | Pick<pg.PoolClient, 'query'>;

export interface PoolOptions {
  readonly connectionString: string;
  readonly max?: number;
  /** 'require' (verify the certificate), 'no-verify', or 'disable' (local Postgres). Default: by host. */
  readonly ssl?: 'require' | 'no-verify' | 'disable';
}

function defaultSslMode(connectionString: string): 'require' | 'disable' {
  try {
    const host = new URL(connectionString).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' ? 'disable' : 'require';
  } catch {
    return 'require';
  }
}

export function createPool(options: PoolOptions): Pool {
  const mode = options.ssl ?? defaultSslMode(options.connectionString);
  const pool = new pg.Pool({
    connectionString: options.connectionString,
    max: options.max ?? 8,
    ssl: mode === 'disable' ? undefined : mode === 'no-verify' ? { rejectUnauthorized: false } : { rejectUnauthorized: true },
    // timestamps come back as Date objects; numerics as strings (converted explicitly where used)
  });
  pool.on('error', () => {
    /* an idle client dropped – the pool reconnects on the next query */
  });
  return pool;
}

export const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

export interface MigrationResult {
  readonly applied: readonly string[];
  readonly skipped: readonly string[];
}

/** Apply every migration file not yet recorded. Safe to run on every start (it takes an advisory lock). */
export async function migrate(pool: Pool, dir: string = MIGRATIONS_DIR): Promise<MigrationResult> {
  const files = readdirSync(dir)
    .filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f))
    .sort();
  const client = await pool.connect();
  const applied: string[] = [];
  const skipped: string[] = [];
  try {
    await client.query('select pg_advisory_lock(52520001)');
    await client.query('create schema if not exists app');
    await client.query('create table if not exists app.schema_migrations (name text primary key, applied_at timestamptz not null default now())');
    const done = new Set((await client.query<{ name: string }>('select name from app.schema_migrations')).rows.map((r) => r.name));
    for (const file of files) {
      if (done.has(file)) {
        skipped.push(file);
        continue;
      }
      const sql = readFileSync(path.join(dir, file), 'utf8');
      await client.query('begin');
      try {
        await client.query(sql);
        await client.query('insert into app.schema_migrations (name) values ($1)', [file]);
        await client.query('commit');
      } catch (error) {
        await client.query('rollback');
        throw new Error(`migration ${file} failed: ${error instanceof Error ? error.message : String(error)}`);
      }
      applied.push(file);
    }
  } finally {
    try {
      await client.query('select pg_advisory_unlock(52520001)');
    } catch {
      /* the connection may already be gone */
    }
    client.release();
  }
  return { applied, skipped };
}

/** Run `fn` inside a transaction (commit on return, rollback on throw). */
export async function withTransaction<T>(pool: Pool, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const out = await fn(client);
    await client.query('commit');
    return out;
  } catch (error) {
    try {
      await client.query('rollback');
    } catch {
      /* ignore */
    }
    throw error;
  } finally {
    client.release();
  }
}
