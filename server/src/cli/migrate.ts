/** `npm run migrate:hosted` – apply pending SQL migrations to DATABASE_URL. */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPool, migrate } from '../db/pool';

const url = process.env['DATABASE_URL'];
if (!url) {
  process.stderr.write('DATABASE_URL is required\n');
  process.exit(2);
}
const here = path.dirname(fileURLToPath(import.meta.url));
const dir = existsSync(path.join(here, 'migrations')) ? path.join(here, 'migrations') : undefined;
const pool = createPool({ connectionString: url, ssl: (process.env['DATABASE_SSL'] as 'require' | 'no-verify' | 'disable' | undefined) ?? undefined });
migrate(pool, dir)
  .then(async (r) => {
    process.stdout.write(`applied: ${r.applied.join(', ') || 'none'}; already present: ${r.skipped.length}\n`);
    await pool.end();
  })
  .catch(async (e: unknown) => {
    process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
    await pool.end();
    process.exit(1);
  });
