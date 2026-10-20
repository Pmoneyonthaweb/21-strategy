/**
 * OWNER BOOTSTRAP – the only way an owner account comes into existence. Runs with the server's environment
 * (DATABASE_URL + Supabase keys) on the operator's machine or in a Render shell:
 *
 *   npm run bootstrap:owner -- --username <name> [--password <pw>] [--allow-additional]
 *
 * Creates the Supabase Auth user and the owner row, grants every available engine, prints the password ONCE.
 * Refuses to create a second owner unless --allow-additional is given. Never run from the web.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config';
import { createLogger } from '../log';
import { createPool, migrate } from '../db/pool';
import { Repo } from '../db/repo';
import { SupabaseAuthProvider } from '../auth/provider';
import { RateLimiter } from '../auth/rateLimit';
import { EnginePool } from '../engine/pool';
import { engineRegistry } from '../engine/registry';
import { createCustomer } from '../services/accounts';
import type { ServerContext } from '../services/context';

function arg(name: string): string | null {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? null) : null;
}

async function main(): Promise<void> {
  const config = loadConfig();
  const adminUrl = new URL(config.adminPath, config.APP_ORIGIN ?? `http://localhost:${config.PORT}`).href;
  // Recover the bookmark locally without creating an account or connecting to the database.
  if (process.argv.includes('--show-admin-url')) {
    process.stdout.write(`${adminUrl}\n`);
    return;
  }
  const username = arg('username');
  const identityEmail = arg('identity-email');
  if (!username) {
    process.stderr.write('usage: bootstrapOwner --username <name> [--identity-email <private e-mail>] [--password <pw>] [--allow-additional] | --show-admin-url\n');
    process.exit(2);
  }
  if (config.inMemory) throw new Error('bootstrap needs the real Supabase/Postgres environment (DEV_INMEMORY is set)');
  if (!identityEmail && !config.identityDomain) {
    throw new Error('this server has no INTERNAL_IDENTITY_DOMAIN, so the owner account needs a private sign-in identity: pass --identity-email <an e-mail address you control>. No mail is sent to it; you still log in with the username.');
  }
  const log = createLogger('warn');
  const here = path.dirname(fileURLToPath(import.meta.url));
  const pool = createPool({ connectionString: config.DATABASE_URL!, ssl: (process.env['DATABASE_SSL'] as 'require' | 'no-verify' | 'disable' | undefined) ?? undefined });
  await migrate(pool, existsSync(path.join(here, 'migrations')) ? path.join(here, 'migrations') : undefined);
  const repo = new Repo(pool);
  const ctx: ServerContext = {
    config,
    repo,
    auth: new SupabaseAuthProvider({ url: config.SUPABASE_URL!, anonKey: config.SUPABASE_ANON_KEY!, serviceRoleKey: config.SUPABASE_SERVICE_ROLE_KEY! }),
    engines: new EnginePool({ workers: 0 }),
    limiter: new RateLimiter(),
    log,
  };
  const owners = await repo.countOwners();
  if (owners > 0 && !process.argv.includes('--allow-additional')) throw new Error(`an owner already exists (${owners}); pass --allow-additional to create another`);
  const engines = Object.values(engineRegistry())
    .filter((e) => e.available)
    .map((e) => e.id);
  const created = await createCustomer(
    ctx,
    { username, password: arg('password'), identityEmail, role: 'owner', planPreset: 'custom', engineIds: engines, durationKind: 'custom', hours: 24 * 365 * 20, activationMode: 'immediate', note: 'owner (bootstrap)' },
    null,
  );
  process.stdout.write(`\nOwner created.\n  username: ${created.account.username}\n  password: ${created.password}\n  engines:  ${engines.join(', ')}\n  dashboard: ${adminUrl}\n\nStore the password now – it is not shown again. Bookmark the dashboard URL, sign in there and enrol two-factor authentication.\n\n`);
  await pool.end();
}

main().catch((e: unknown) => {
  const msg = e instanceof Error ? e.message : String(e);
  process.stderr.write(`${msg}\n`);
  if (/invalid/i.test(msg) && /email|address/i.test(msg)) {
    process.stderr.write(
      `\nSupabase Auth refused the sign-in identity. With --identity-email, use a real address you control. With an\n` +
        `INTERNAL_IDENTITY_DOMAIN, it must be a domain you control (reserved TLDs such as .invalid, .example, .test\n` +
        `and .localhost are rejected). No account was created.\n`,
    );
  }
  process.exit(1);
});
