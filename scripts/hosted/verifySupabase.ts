/**
 * LIVE SUPABASE VERIFICATION – exercises the REAL credential provider (admin create user, password sign-in, public
 * sign-up rejection, owner TOTP enrolment + verification, password reset, suspension, engine permissions) through the
 * real server, with controlled test accounts that are deleted again at the end.
 *
 *   node --env-file=.env --import tsx scripts/hosted/verifySupabase.ts            # against the configured project
 *   node --import tsx scripts/hosted/verifySupabase.ts --memory                   # self-check of the script (no Supabase)
 *
 * Needs SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, DATABASE_URL, SESSION_SECRET, APP_ORIGIN (or
 * INTERNAL_IDENTITY_DOMAIN). It never prints secrets. Test usernames start with `zzverify`; nothing else is touched.
 * Exit code 0 = every check passed; the report lists each check with PASS / FAIL / SKIP and the reason.
 */
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createClient } from '@supabase/supabase-js';
import { createApp } from '../../server/src/app';
import { loadConfig, type ServerConfig } from '../../server/src/config';
import { createLogger } from '../../server/src/log';
import { createPool, migrate } from '../../server/src/db/pool';
import { Repo } from '../../server/src/db/repo';
import { SupabaseAuthProvider, type AuthProvider } from '../../server/src/auth/provider';
import { RateLimiter } from '../../server/src/auth/rateLimit';
import { EnginePool } from '../../server/src/engine/pool';
import { CSRF_HEADER, CSRF_VALUE } from '../../server/src/auth/csrf';
import { totpCode } from '../../server/src/auth/totp';
import { createCustomer } from '../../server/src/services/accounts';
import type { ServerContext } from '../../server/src/services/context';
import { startDevStack } from '../../server/src/devStack';
import { GAME_RULES } from '../../src/config/gameRules';
import { createInitialState } from '../../src/engine/gameEngine';

const memoryMode = process.argv.includes('--memory');
const stamp = Date.now().toString(36);
const U = (s: string) => `zzverify${s}${stamp}`.slice(0, 32);

interface Check {
  name: string;
  status: 'PASS' | 'FAIL' | 'SKIP';
  detail: string;
}
const checks: Check[] = [];
function record(name: string, ok: boolean, detail = ''): void {
  checks.push({ name, status: ok ? 'PASS' : 'FAIL', detail });
}
function skip(name: string, detail: string): void {
  checks.push({ name, status: 'SKIP', detail });
}

async function main(): Promise<void> {
  let config: ServerConfig;
  let auth: AuthProvider;
  let databaseUrl: string;
  let stopDev: (() => Promise<void>) | null = null;
  const log = createLogger('error');
  if (memoryMode) {
    config = loadConfig({ NODE_ENV: 'development', DEV_INMEMORY: '1', ENGINE_WORKERS: '0', APP_ORIGIN: 'http://localhost:3999', COOKIE_SECURE: 'false', ADMIN_MFA_REQUIRED: 'true' });
    const dev = await startDevStack(log, 54397);
    auth = dev.auth;
    databaseUrl = dev.databaseUrl;
    stopDev = dev.stop;
  } else {
    // The verifier runs ITS OWN throw-away server on a loopback address over plain HTTP, pointed at the REAL Supabase
    // project. That local server is not the production deployment, so it runs as NODE_ENV=test with an insecure cookie
    // for the loopback (a Secure cookie would never be sent over http://127.0.0.1) and MFA required – production's
    // guards (config.ts) are untouched and still refuse these settings when NODE_ENV=production. The production values
    // (SUPABASE_*, DATABASE_URL, APP_ORIGIN → identity domain) come from the environment as documented.
    const { NODE_ENV: _ignored, ...env } = process.env;
    void _ignored;
    config = loadConfig({ ...env, NODE_ENV: 'test', ENGINE_WORKERS: '0', ADMIN_MFA_REQUIRED: 'true', COOKIE_SECURE: 'false', DEV_INMEMORY: '' });
    auth = new SupabaseAuthProvider({ url: config.SUPABASE_URL!, anonKey: config.SUPABASE_ANON_KEY!, serviceRoleKey: config.SUPABASE_SERVICE_ROLE_KEY! });
    databaseUrl = config.DATABASE_URL!;
  }
  const pool = createPool({ connectionString: databaseUrl, ssl: memoryMode ? 'disable' : ((process.env['DATABASE_SSL'] as 'require' | 'no-verify' | 'disable' | undefined) ?? undefined) });
  await migrate(pool);
  const repo = new Repo(pool);
  const engines = new EnginePool({ workers: 0 });
  const ctx: ServerContext = { config, repo, auth, engines, limiter: new RateLimiter(), log };
  const app = createApp(ctx);
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const created: string[] = [];

  const client = () => {
    const jar = new Map<string, string>();
    const call = async (method: string, path: string, body?: unknown) => {
      const headers: Record<string, string> = { [CSRF_HEADER]: CSRF_VALUE, origin: config.APP_ORIGIN ?? base, 'content-type': 'application/json' };
      if (jar.size) headers['cookie'] = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
      const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      for (const sc of res.headers.getSetCookie()) {
        const [pair, ...attrs] = sc.split(';');
        const [k, v] = pair!.split('=');
        if (attrs.some((a) => /max-age=0/i.test(a))) jar.delete(k!);
        else jar.set(k!, v ?? '');
      }
      const text = await res.text();
      let json: Record<string, unknown> = {};
      try {
        json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
      } catch {
        json = {};
      }
      return { status: res.status, json };
    };
    return { get: (p: string) => call('GET', p), post: (p: string, b?: unknown) => call('POST', p, b ?? {}), put: (p: string, b?: unknown) => call('PUT', p, b ?? {}), patch: (p: string, b?: unknown) => call('PATCH', p, b ?? {}) };
  };

  try {
    // 1. admin account creation through the real provider (createUser with the configured identity domain)
    let customer: { account: { id: string; username: string; identity_email: string }; password: string } | null = null;
    try {
      const c = await createCustomer(ctx, { username: U('cust'), planPreset: 'regular', durationKind: 'daily', activationMode: 'first_login' }, null);
      customer = c;
      created.push(c.account.id);
      record('admin account creation (auth user + account row)', true, `identity domain ${config.identityDomain}`);
      record('username → internal identity mapping is private and under the configured domain', c.account.identity_email.endsWith(`@${config.identityDomain}`) && !c.account.identity_email.includes(c.account.username), 'identity stored server-side only');
    } catch (e) {
      record('admin account creation (auth user + account row)', false, `${e instanceof Error ? e.message : String(e)} – if this says the e-mail is invalid, set INTERNAL_IDENTITY_DOMAIN to a subdomain of a domain you control`);
    }

    if (customer) {
      // 2. correct / incorrect password, generic error
      const cl = client();
      const good = await cl.post('/api/auth/login', { username: customer.account.username, password: customer.password });
      record('correct password signs in', good.status === 200 && good.json['ok'] === true, `status ${good.status}`);
      const me = good.status === 200 ? ((good.json['me'] as { access: { status: string; expiresAt: string | null } }) ?? null) : null;
      record('first login activated the daily subscription', me?.access.status === 'active' && !!me.access.expiresAt, me ? `expires ${me.access.expiresAt}` : 'no session');
      const bad = await client().post('/api/auth/login', { username: customer.account.username, password: `${customer.password}x` });
      const unknown = await client().post('/api/auth/login', { username: U('nobody'), password: 'whatever-password-1234' });
      record('wrong password refused with the same generic answer as an unknown user', bad.status === 401 && unknown.status === 401 && JSON.stringify(bad.json) === JSON.stringify(unknown.json), `${bad.status}/${unknown.status}`);

      // 3. permissions: Regular may use A only
      const state = createInitialState(GAME_RULES);
      const dto = { columns: state.columns, remainingDeck: state.remainingDeck, cardsProcessed: 0, currentScore: 0, currentStreak: 0, livesRemaining: 3, bustsUsed: 0, holdsRemaining: 2, holdsUsed: 0, gameOver: false, perfectRunStillPossible: true };
      const req = (engine: string) => ({ engine, requestId: `r_${Math.random().toString(36).slice(2, 10)}`, gameId: 'g_verify000001', revision: 1, card: '7', state: dto });
      const a = await cl.post('/api/engine/recommend', req('engine_a'));
      const b = await cl.post('/api/engine/recommend', req('engine_b'));
      const c = await cl.post('/api/engine/recommend', req('engine_c'));
      record('Regular: engine A answers, B and C refused', a.status === 200 && b.status === 403 && c.status === 403, `${a.status}/${b.status}/${c.status}`);

      // 4. Premium + Experimental accounts
      try {
        const prem = await createCustomer(ctx, { username: U('prem'), planPreset: 'premium', durationKind: 'daily', activationMode: 'immediate' }, null);
        created.push(prem.account.id);
        const pc = client();
        await pc.post('/api/auth/login', { username: prem.account.username, password: prem.password });
        const pa = await pc.post('/api/engine/recommend', req('engine_a'));
        const pb = await pc.post('/api/engine/recommend', req('engine_b'));
        record('Premium: engine B answers, A refused', pb.status === 200 && pa.status === 403, `${pa.status}/${pb.status}`);
        const exp = await createCustomer(ctx, { username: U('exp'), planPreset: 'experimental', durationKind: 'daily', activationMode: 'immediate' }, null);
        created.push(exp.account.id);
        const ec = client();
        await ec.post('/api/auth/login', { username: exp.account.username, password: exp.password });
        const ea = await ec.post('/api/engine/recommend', req('engine_a'));
        const eb = await ec.post('/api/engine/recommend', req('engine_b'));
        const ecc = await ec.post('/api/engine/recommend', req('engine_c'));
        record('Experimental: engines C and B answer, A refused', ecc.status === 200 && eb.status === 200 && ea.status === 403, `${ea.status}/${eb.status}/${ecc.status}`);
      } catch (e) {
        record('Premium / Experimental accounts', false, e instanceof Error ? e.message : String(e));
      }

      // 5. password reset revokes sessions; suspension blocks use
      const { resetPassword } = await import('../../server/src/services/accounts');
      const newPassword = await resetPassword(ctx, customer.account.id, null, null);
      const afterReset = await cl.get('/api/me');
      const oldLogin = await client().post('/api/auth/login', { username: customer.account.username, password: customer.password });
      const newLogin = await client().post('/api/auth/login', { username: customer.account.username, password: newPassword });
      record('password reset: old sessions revoked, old password refused, new password works', afterReset.status === 401 && oldLogin.status === 401 && newLogin.status === 200, `${afterReset.status}/${oldLogin.status}/${newLogin.status}`);
      await repo.updateAccount(customer.account.id, { enabled: false, disabledReason: 'verification' });
      await repo.revokeAllSessions(customer.account.id, 'account suspended');
      const sc = client();
      const susp = await sc.post('/api/auth/login', { username: customer.account.username, password: newPassword });
      const suspEngine = await sc.post('/api/engine/recommend', req('engine_a'));
      record('suspended account: engine refused with ACCESS_DISABLED', susp.status === 200 && suspEngine.status === 403 && suspEngine.json['code'] === 'ACCESS_DISABLED', `${susp.status}/${suspEngine.status}`);
    }

    // 6. public sign-up must be rejected by the provider itself
    if (memoryMode) skip('public sign-up rejected at the provider', 'memory provider has no sign-up');
    else {
      const anon = createClient(config.SUPABASE_URL!, config.SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
      const r = await anon.auth.signUp({ email: `${U('signup')}@${config.identityDomain}`, password: 'Public-signup-should-fail-1' });
      // ONLY the provider's own `signup_disabled` error proves that sign-ups are off. An invalid e-mail, a rate limit,
      // a CAPTCHA failure, a network error or any other refusal says nothing about the setting and is reported as such.
      const code = r.error?.code ?? null;
      if (code === 'signup_disabled') record('public sign-up rejected at the provider (signups disabled)', true, 'error code signup_disabled');
      else if (!r.error && r.data.user) {
        record('public sign-up rejected at the provider (signups disabled)', false, 'sign-up ACCEPTED – turn off "Allow new users to sign up" in Supabase → Authentication → Settings');
        await auth.deleteUser(r.data.user.id).catch(() => undefined);
      } else record('public sign-up rejected at the provider (signups disabled)', false, `inconclusive: ${code ?? 'no code'} – ${r.error?.message ?? 'no user and no error'} (this is not proof that sign-ups are disabled; fix the cause and rerun)`);
    }

    // 7. owner MFA: enrol, verify with a computed TOTP code, then login requires the code
    try {
      const owner = await createCustomer(ctx, { username: U('own'), role: 'owner', planPreset: 'custom', engineIds: ['engine_a'], durationKind: 'custom', hours: 24, activationMode: 'immediate' }, null);
      created.push(owner.account.id);
      const oc = client();
      const first = await oc.post('/api/auth/login', { username: owner.account.username, password: owner.password });
      const locked = await oc.get('/api/admin/overview');
      record('owner without a factor: logged in, dashboard locked (MFA_REQUIRED)', first.status === 200 && locked.status === 403 && locked.json['code'] === 'MFA_REQUIRED', `${first.status}/${locked.status}`);
      const enroll = await oc.post('/api/admin/mfa/enroll', { password: owner.password });
      const f = enroll.json as { factorId?: string; secret?: string };
      record('owner MFA enrolment returns a TOTP secret', enroll.status === 200 && !!f.secret && !!f.factorId, `status ${enroll.status}`);
      if (f.secret && f.factorId) {
        const wrong = await oc.post('/api/admin/mfa/verify', { password: owner.password, factorId: f.factorId, code: '000000' });
        const right = await oc.post('/api/admin/mfa/verify', { password: owner.password, factorId: f.factorId, code: totpCode(f.secret) });
        const open = await oc.get('/api/admin/overview');
        record('wrong code refused, computed code accepted, dashboard opens', wrong.status === 401 && right.status === 200 && open.status === 200, `${wrong.status}/${right.status}/${open.status}`);
        const step1 = await client().post('/api/auth/login', { username: owner.account.username, password: owner.password });
        const badCode = await client().post('/api/auth/login', { username: owner.account.username, password: owner.password, code: '123456' });
        const step2 = await client().post('/api/auth/login', { username: owner.account.username, password: owner.password, code: totpCode(f.secret) });
        record('owner login requires a valid code', step1.json['mfaRequired'] === true && badCode.status === 401 && step2.status === 200, `${step1.status}/${badCode.status}/${step2.status}`);
      }
    } catch (e) {
      record('owner MFA flow', false, e instanceof Error ? e.message : String(e));
    }
  } finally {
    for (const id of created) {
      await repo.deleteAccount(id).catch(() => undefined);
      await auth.deleteUser(id).catch(() => undefined);
    }
    await new Promise<void>((r) => server.close(() => r()));
    await engines.close();
    await pool.end();
    if (stopDev) await stopDev();
  }

  const passed = checks.filter((c) => c.status === 'PASS').length;
  const failed = checks.filter((c) => c.status === 'FAIL').length;
  const skipped = checks.filter((c) => c.status === 'SKIP').length;
  process.stdout.write(`\nLive Supabase verification (${memoryMode ? 'MEMORY self-check' : config.SUPABASE_URL}) – identity domain ${config.identityDomain}\n`);
  for (const c of checks) process.stdout.write(`  ${c.status.padEnd(4)} ${c.name}${c.detail ? ` – ${c.detail}` : ''}\n`);
  process.stdout.write(`\nPASS ${passed}  FAIL ${failed}  SKIP ${skipped}  (of ${checks.length} checks; exit code ${failed > 0 ? 1 : 0})\n`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e: unknown) => {
  process.stderr.write(`${e instanceof Error ? e.stack ?? e.message : String(e)}\n`);
  process.exit(1);
});
