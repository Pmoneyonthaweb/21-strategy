/**
 * LIVE SUPABASE VERIFICATION – exercises the REAL credential provider (admin create user, password sign-in, public
 * sign-up rejection, owner TOTP enrolment + verification, password reset, suspension, engine permissions) through the
 * real server, with controlled test accounts that are deleted again at the end.
 *
 *   node --env-file=.env --import tsx scripts/hosted/verifySupabase.ts            # against the configured project
 *   node --import tsx scripts/hosted/verifySupabase.ts --memory                   # self-check of the script (no Supabase)
 *
 * Needs SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, DATABASE_URL, SESSION_SECRET and, for the
 * throw-away accounts' private identities, either INTERNAL_IDENTITY_DOMAIN (a domain you control) or
 * VERIFY_IDENTITY_EMAIL (an address you control; plus-addressed variants are used and deleted again). Exactly the
 * production policy: no identity is ever derived from the hosting hostname. It never prints secrets. Test
 * usernames start with `zzverify`; nothing else is touched. Exit code 0 = every check passed; the report lists each
 * check with PASS / FAIL / SKIP and the reason.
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
import { researchRecord } from '../../server/test/fixtures';

const memoryMode = process.argv.includes('--memory');
const stamp = Date.now().toString(36);
const U = (s: string) => `zzverify${s}${stamp}`.slice(0, 32);
const verifyEmail = process.env['VERIFY_IDENTITY_EMAIL']?.trim().toLowerCase() || null;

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
    const loaded = loadConfig({ ...env, NODE_ENV: 'test', ENGINE_WORKERS: '0', ADMIN_MFA_REQUIRED: 'true', COOKIE_SECURE: 'false', DEV_INMEMORY: '' });
    // identity policy exactly as in production: a configured domain or nothing (never derived from the hostname)
    config = { ...loaded, identityDomain: env['INTERNAL_IDENTITY_DOMAIN']?.trim() || null };
    if (!config.identityDomain && !verifyEmail) throw new Error('no INTERNAL_IDENTITY_DOMAIN and no VERIFY_IDENTITY_EMAIL: set VERIFY_IDENTITY_EMAIL=<an e-mail address you control> in .env so the throw-away accounts get private identities (plus-addressed, deleted afterwards)');
    auth = new SupabaseAuthProvider({ url: config.SUPABASE_URL!, anonKey: config.SUPABASE_ANON_KEY!, serviceRoleKey: config.SUPABASE_SERVICE_ROLE_KEY! });
    databaseUrl = config.DATABASE_URL!;
  }
  /** Private identity for a throw-away account: generated under the configured domain, else a plus-addressed variant of VERIFY_IDENTITY_EMAIL. */
  const ident = (tag: string): string | null => {
    if (config.identityDomain) return null;
    const [local, domain] = verifyEmail!.split('@');
    return `${local}+${U(tag)}@${domain}`;
  };
  const signupDomain = config.identityDomain ?? verifyEmail!.split('@')[1]!;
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
      const c = await createCustomer(ctx, { username: U('cust'), identityEmail: ident('cust'), planPreset: 'regular', durationKind: 'daily', activationMode: 'first_login' }, null);
      customer = c;
      created.push(c.account.id);
      record('admin account creation (auth user + account row)', true, config.identityDomain ? `generated identity under ${config.identityDomain}` : 'identity = owner-supplied e-mail (no identity domain configured)');
      const privateIdentity = !c.account.identity_email.includes(c.account.username) && (config.identityDomain ? c.account.identity_email.endsWith(`@${config.identityDomain}`) : c.account.identity_email === ident('cust'));
      record('username → private identity mapping (server-side only, not derived from the hostname)', privateIdentity, 'identity stored server-side only');
    } catch (e) {
      record('admin account creation (auth user + account row)', false, `${e instanceof Error ? e.message : String(e)} – if this says the e-mail is invalid, use an address/domain you control (VERIFY_IDENTITY_EMAIL / INTERNAL_IDENTITY_DOMAIN)`);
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
        const prem = await createCustomer(ctx, { username: U('prem'), identityEmail: ident('prem'), planPreset: 'premium', durationKind: 'daily', activationMode: 'immediate' }, null);
        created.push(prem.account.id);
        const pc = client();
        await pc.post('/api/auth/login', { username: prem.account.username, password: prem.password });
        const pa = await pc.post('/api/engine/recommend', req('engine_a'));
        const pb = await pc.post('/api/engine/recommend', req('engine_b'));
        record('Premium: engine B answers, A refused', pb.status === 200 && pa.status === 403, `${pa.status}/${pb.status}`);
        const exp = await createCustomer(ctx, { username: U('exp'), identityEmail: ident('exp'), planPreset: 'experimental', durationKind: 'daily', activationMode: 'immediate' }, null);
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
      const r = await anon.auth.signUp({ email: `${U('signup')}@${signupDomain}`, password: 'Public-signup-should-fail-1' });
      // ONLY the provider's own `signup_disabled` error proves that sign-ups are off. An invalid e-mail, a rate limit,
      // a CAPTCHA failure, a network error or any other refusal says nothing about the setting and is reported as such.
      const code = r.error?.code ?? null;
      if (code === 'signup_disabled') record('public sign-up rejected at the provider (signups disabled)', true, 'error code signup_disabled');
      else if (!r.error && r.data.user) {
        record('public sign-up rejected at the provider (signups disabled)', false, 'sign-up ACCEPTED – turn off "Allow new users to sign up" in Supabase → Authentication → Settings');
        await auth.deleteUser(r.data.user.id).catch(() => undefined);
      } else record('public sign-up rejected at the provider (signups disabled)', false, `inconclusive: ${code ?? 'no code'} – ${r.error?.message ?? 'no user and no error'} (this is not proof that sign-ups are disabled; fix the cause and rerun)`);
      // anonymous sign-in: only the provider's own `anonymous_provider_disabled` proves it is off
      const an = await anon.auth.signInAnonymously();
      const anCode = an.error?.code ?? null;
      if (anCode === 'anonymous_provider_disabled') record('anonymous sign-in rejected at the provider (anonymous provider disabled)', true, 'error code anonymous_provider_disabled');
      else if (!an.error && an.data.user) {
        record('anonymous sign-in rejected at the provider (anonymous provider disabled)', false, 'anonymous sign-in ACCEPTED – turn off "Allow anonymous sign-ins" in Supabase → Authentication → Settings');
        await auth.deleteUser(an.data.user.id).catch(() => undefined);
      } else record('anonymous sign-in rejected at the provider (anonymous provider disabled)', false, `inconclusive: ${anCode ?? 'no code'} – ${an.error?.message ?? 'no user and no error'}`);
    }

    // 7. owner MFA: enrol, verify with a computed TOTP code, then login requires the code
    try {
      const owner = await createCustomer(ctx, { username: U('own'), identityEmail: ident('own'), role: 'owner', planPreset: 'custom', engineIds: ['engine_a'], durationKind: 'custom', hours: 24, activationMode: 'immediate' }, null);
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
        const meOwner = await oc.get('/api/me');
        record('private dashboard bookmark is returned only to the owner session', meOwner.status === 200 && meOwner.json['adminPath'] === config.adminPath, `adminPath ${meOwner.json['adminPath'] ? 'present' : 'missing'}`);

        // 8. the pilot workflow over the admin API, as the MFA-verified owner: create a tester with engines + hours,
        //    first-login activation exactly once, engine visibility, history isolation + persistence, renewal
        //    idempotency, engine change, rename, expiration, disabling.
        if (open.status === 200) {
          const tUser = U('tst');
          const mk = await oc.post('/api/admin/accounts', { username: tUser, identityEmail: ident('tst'), engineIds: ['engine_b'], hours: 2 });
          const tAcc = mk.json['account'] as { id: string } | undefined;
          const tPw = mk.json['password'] as string | undefined;
          record('owner creates a tester over the API (username, engines, hours; password returned once)', mk.status === 201 && !!tAcc && !!tPw, `status ${mk.status}${mk.status !== 201 ? ` ${JSON.stringify(mk.json)}` : ''}`);
          if (tAcc && tPw) {
            created.push(tAcc.id);
            const state = createInitialState(GAME_RULES);
            const dto = { columns: state.columns, remainingDeck: state.remainingDeck, cardsProcessed: 0, currentScore: 0, currentStreak: 0, livesRemaining: 3, bustsUsed: 0, holdsRemaining: 2, holdsUsed: 0, gameOver: false, perfectRunStillPossible: true };
            const req = (engine: string) => ({ engine, requestId: `r_${Math.random().toString(36).slice(2, 10)}`, gameId: 'g_verify000002', revision: 1, card: '7', state: dto });
            const expiresOf = (j: Record<string, unknown>) => ((j['me'] ?? j) as { access?: { expiresAt?: string | null } })?.access?.expiresAt ?? null;
            const t1 = client();
            const t2 = client();
            const [l1, l2] = await Promise.all([t1.post('/api/auth/login', { username: tUser, password: tPw }), t2.post('/api/auth/login', { username: tUser, password: tPw })]);
            const e1 = expiresOf(l1.json);
            const e2 = expiresOf(l2.json);
            record('first-login activation happens exactly once under two simultaneous logins', l1.status === 200 && l2.status === 200 && !!e1 && e1 === e2, `expires ${e1}`);
            const again = await client().post('/api/auth/login', { username: tUser, password: tPw });
            record('a later login does not reset the clock', again.status === 200 && expiresOf(again.json) === e1, '');
            const tme = await t1.get('/api/me');
            const listed = ((tme.json['engines'] as { id: string }[] | undefined) ?? []).map((e) => e.id);
            const rb = await t1.post('/api/engine/recommend', req('engine_b'));
            const ra = await t1.post('/api/engine/recommend', req('engine_a'));
            record('only the assigned engine is listed and callable (B answers, A refused)', listed.join(',') === 'engine_b' && rb.status === 200 && ra.status === 403 && ra.json['code'] === 'ENGINE_FORBIDDEN', `listed ${listed.join(',') || 'none'}; ${rb.status}/${ra.status}`);

            // history: saved by the tester, invisible to another account, back after logout/login
            const other = await createCustomer(ctx, { username: U('oth'), identityEmail: ident('oth'), planPreset: 'regular', durationKind: 'daily', activationMode: 'immediate' }, null);
            created.push(other.account.id);
            const ocl = client();
            await ocl.post('/api/auth/login', { username: other.account.username, password: other.password });
            const gameId = 'game_verify_000001';
            const saved = await t1.put(`/api/games/${gameId}`, { revision: 1, record: researchRecord(gameId, 11) });
            const foreign = await ocl.get(`/api/games/${gameId}`);
            const foreignList = await ocl.get('/api/games');
            const foreignHas = JSON.stringify(foreignList.json).includes(gameId);
            record('history isolation: another account cannot read the record (404) nor list it', saved.status === 200 && foreign.status === 404 && !foreignHas, `${saved.status}/${foreign.status}`);
            await t1.post('/api/auth/logout');
            const t3 = client();
            await t3.post('/api/auth/login', { username: tUser, password: tPw });
            const back = await t3.get(`/api/games/${gameId}`);
            const backGame = back.json['game'] as { gameId?: string; revision?: number } | null | undefined;
            record('history survives logout and login (same record, same revision)', back.status === 200 && backGame?.gameId === gameId && backGame.revision === 1, `status ${back.status}, revision ${backGame?.revision ?? 'none'}`);

            // renewal: idempotent, extends from the later of expiry and now
            const key = `verify_${stamp}_renew1`;
            const r1 = await oc.post(`/api/admin/accounts/${tAcc.id}/renew`, { idempotencyKey: key, durationKind: 'custom', hours: 1 });
            const r2 = await oc.post(`/api/admin/accounts/${tAcc.id}/renew`, { idempotencyKey: key, durationKind: 'custom', hours: 1 });
            const ex1 = (r1.json['account'] as { expiresAt?: string } | undefined)?.expiresAt ?? null;
            const ex2 = (r2.json['account'] as { expiresAt?: string } | undefined)?.expiresAt ?? null;
            const delta = ex1 && e1 ? (Date.parse(ex1) - Date.parse(e1)) / 3_600_000 : NaN;
            record('adding hours extends the expiry; the same renewal retried adds nothing', r1.status === 200 && r1.json['applied'] === true && r2.json['applied'] === false && ex1 === ex2 && Math.abs(delta - 1) < 0.01, `+${delta.toFixed(3)} h`);

            // engine change takes effect on the next request
            const pe = await oc.put(`/api/admin/accounts/${tAcc.id}/engines`, { engineIds: ['engine_a'] });
            const tme2 = await t3.get('/api/me');
            const listed2 = ((tme2.json['engines'] as { id: string }[] | undefined) ?? []).map((e) => e.id);
            const rb2 = await t3.post('/api/engine/recommend', req('engine_b'));
            record('engine permission change: new list on /api/me, old engine refused', pe.status === 200 && listed2.join(',') === 'engine_a' && rb2.status === 403, `listed ${listed2.join(',')}; B ${rb2.status}`);

            // rename
            const renamed = U('ren');
            const rn = await oc.patch(`/api/admin/accounts/${tAcc.id}`, { username: renamed });
            const oldName = await client().post('/api/auth/login', { username: tUser, password: tPw });
            const newName = await client().post('/api/auth/login', { username: renamed, password: tPw });
            record('username change: old name refused, new name signs in', rn.status === 200 && oldName.status === 401 && newName.status === 200, `${rn.status}/${oldName.status}/${newName.status}`);

            // expiration in the past: engine stops, history stays readable
            const ex = await oc.post(`/api/admin/accounts/${tAcc.id}/expiration`, { idempotencyKey: `verify_${stamp}_exp1`, expiresAt: new Date(Date.now() - 60_000).toISOString() });
            const expired = await t3.post('/api/engine/recommend', req('engine_a'));
            const readable = await t3.get('/api/games');
            record('expiration: engine refused with ACCESS_EXPIRED, history still readable', ex.status === 200 && expired.status === 403 && expired.json['code'] === 'ACCESS_EXPIRED' && readable.status === 200, `${ex.status}/${expired.status}/${readable.status}`);

            // disable: sessions end, a new login gets no engine
            const dis = await oc.patch(`/api/admin/accounts/${tAcc.id}`, { enabled: false });
            const gone = await t3.get('/api/me');
            const d2 = client();
            await d2.post('/api/auth/login', { username: renamed, password: tPw });
            const disEngine = await d2.post('/api/engine/recommend', req('engine_a'));
            record('disabling: open sessions end, engine refused with ACCESS_DISABLED', dis.status === 200 && gone.status === 401 && disEngine.status === 403 && disEngine.json['code'] === 'ACCESS_DISABLED', `${dis.status}/${gone.status}/${disEngine.status}`);
          }
        }
      }
    } catch (e) {
      record('owner MFA flow / pilot workflow', false, e instanceof Error ? e.message : String(e));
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
  process.stdout.write(`\nLive Supabase verification (${memoryMode ? 'MEMORY self-check' : config.SUPABASE_URL}) – identities: ${config.identityDomain ? `generated under ${config.identityDomain}` : 'owner-supplied e-mails (plus-addressed from VERIFY_IDENTITY_EMAIL)'}\n`);
  for (const c of checks) process.stdout.write(`  ${c.status.padEnd(4)} ${c.name}${c.detail ? ` – ${c.detail}` : ''}\n`);
  process.stdout.write(`\nPASS ${passed}  FAIL ${failed}  SKIP ${skipped}  (of ${checks.length} checks; exit code ${failed > 0 ? 1 : 0})\n`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e: unknown) => {
  process.stderr.write(`${e instanceof Error ? e.stack ?? e.message : String(e)}\n`);
  process.exit(1);
});
