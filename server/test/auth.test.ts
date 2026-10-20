/**
 * Accounts, login, sessions – through the real HTTP surface.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { totpCode } from '../src/auth/totp';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
});
afterEach(() => h.ctx.limiter.clear());
afterAll(async () => {
  await h.close();
});

async function owner(): Promise<{ username: string; password: string; id: string }> {
  return h.createAccount({ username: 'owner1', role: 'owner', planPreset: 'custom', engineIds: ['engine_a', 'engine_b'], durationKind: 'custom', hours: 24 * 3650, activationMode: 'immediate' });
}

describe('login and sessions', () => {
  it('a customer created by the admin service can log in; unknown users and wrong passwords get the same generic answer', async () => {
    const c = await h.createAccount({ username: 'alice', planPreset: 'regular' });
    const bad1 = await h.client().login('alice', 'wrong-password');
    const bad2 = await h.client().login('nobody', 'wrong-password');
    expect(bad1.status).toBe(401);
    expect(bad2.status).toBe(401);
    expect(bad1.body).toEqual(bad2.body);
    const cl = h.client();
    const ok = await cl.login('alice', c.password);
    expect(ok.status).toBe(200);
    expect(ok.body['ok']).toBe(true);
    const me = (ok.body['me'] as { account: { username: string; role: string }; access: { status: string }; engines: { id: string; name: string }[] });
    expect(me.account.username).toBe('alice');
    expect(me.account.role).toBe('customer');
    expect(me.access.status).toBe('active');
    expect(me.engines.map((e) => e.id)).toEqual(['engine_a']);
    expect(me.engines[0]!.name).toBe('Regular');
    // the cookie is HttpOnly + SameSite and the response never mentions the internal identity
    const setCookie = ok.headers.getSetCookie()[0]!;
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    expect(JSON.stringify(ok.body)).not.toMatch(/@|identity|52private\.invalid/);
    const me2 = await cl.get('/api/me');
    expect(me2.status).toBe(200);
    expect(me2.body).not.toHaveProperty('adminPath');
    expect(ok.body['me']).not.toHaveProperty('adminPath');
    expect(JSON.stringify((await h.client().get('/api/site')).body)).not.toContain(h.ctx.config.adminPath);
    expect(JSON.stringify(me2.body)).not.toMatch(/@|identity_email/);
  });

  it('there is no public registration: no signup route, and the admin create route needs an owner session', async () => {
    const anon = h.client();
    expect((await anon.post('/api/auth/register', { username: 'x', password: 'y' })).status).toBe(404);
    expect((await anon.post('/api/auth/signup', { username: 'x', password: 'y' })).status).toBe(404);
    const createAnon = await anon.post('/api/admin/accounts', { username: 'mallory', planPreset: 'premium', durationKind: 'daily', activationMode: 'immediate' });
    expect(createAnon.status).toBe(401);
    const cust = await h.createAccount({ username: 'bob', planPreset: 'regular' });
    const asCustomer = h.client();
    await asCustomer.login('bob', cust.password);
    const createCustomer = await asCustomer.post('/api/admin/accounts', { username: 'mallory', planPreset: 'premium', durationKind: 'daily', activationMode: 'immediate' });
    expect(createCustomer.status).toBe(403);
    expect(await h.repo.getAccountByUsername('mallory')).toBeNull();
  });

  it('first-login activation happens exactly once even for simultaneous logins', async () => {
    const c = await h.createAccount({ username: 'carol', planPreset: 'regular', durationKind: 'daily', activationMode: 'first_login' });
    const before = await h.repo.getAccountByUsername('carol');
    expect(before!.activated_at).toBeNull();
    expect(Number(before!.pending_hours)).toBe(24);
    const clients = Array.from({ length: 6 }, () => h.client());
    const results = await Promise.all(clients.map((cl) => cl.login('carol', c.password)));
    expect(results.every((r) => r.status === 200)).toBe(true);
    const after = await h.repo.getAccountByUsername('carol');
    expect(after!.activated_at).not.toBeNull();
    const ms = after!.expires_at!.getTime() - after!.activated_at!.getTime();
    expect(ms).toBe(24 * 3_600_000);
    const activations = await h.db.pool.query(`select count(*)::int as n from app.renewals where account_id = $1 and kind = 'activation'`, [after!.id]);
    expect(activations.rows[0].n).toBe(1);
    // a later login does not reset the clock
    await new Promise((r) => setTimeout(r, 20));
    await h.client().login('carol', c.password);
    const again = await h.repo.getAccountByUsername('carol');
    expect(again!.activated_at!.getTime()).toBe(after!.activated_at!.getTime());
    expect(again!.expires_at!.getTime()).toBe(after!.expires_at!.getTime());
  });

  it('weekly is exactly 168 hours and immediate activation starts at creation', async () => {
    await h.createAccount({ username: 'dave', planPreset: 'premium', durationKind: 'weekly', activationMode: 'immediate' });
    const a = await h.repo.getAccountByUsername('dave');
    expect(a!.activated_at).not.toBeNull();
    expect(a!.expires_at!.getTime() - a!.activated_at!.getTime()).toBe(168 * 3_600_000);
  });

  it('a revoked session and a disabled account are refused on the next request', async () => {
    const c = await h.createAccount({ username: 'erin', planPreset: 'regular', activationMode: 'immediate' });
    const cl = h.client();
    await cl.login('erin', c.password);
    expect((await cl.get('/api/me')).status).toBe(200);
    const sessions = await h.repo.listLiveSessions((await h.repo.getAccountByUsername('erin'))!.id);
    await h.repo.revokeSession(sessions[0]!.id, 'test');
    const afterRevoke = await cl.get('/api/me');
    expect(afterRevoke.status).toBe(401);
    expect(afterRevoke.body['code']).toBe('SESSION_REVOKED');
    // disabled: login works but nothing else does
    const cl2 = h.client();
    await cl2.login('erin', c.password);
    await h.repo.updateAccount((await h.repo.getAccountByUsername('erin'))!.id, { enabled: false });
    const hb = await cl2.post('/api/presence/heartbeat', { tabId: 'tab_1', visible: true, view: 'game' });
    expect(hb.status).toBe(200);
    expect((hb.body['access'] as { status: string }).status).toBe('disabled');
    const games = await cl2.get('/api/games');
    expect(games.status).toBe(403);
    expect(games.body['code']).toBe('ACCESS_DISABLED');
  });

  it('logout revokes the session server-side', async () => {
    const c = await h.createAccount({ username: 'frank', planPreset: 'regular', activationMode: 'immediate' });
    const cl = h.client();
    await cl.login('frank', c.password);
    const cookie = cl.cookie!;
    expect((await cl.post('/api/auth/logout')).status).toBe(200);
    const replay = h.client();
    replay.cookie = cookie;
    expect((await replay.get('/api/me')).status).toBe(401);
  });

  it('enforces the per-account device limit by revoking the oldest session', async () => {
    const c = await h.createAccount({ username: 'grace', planPreset: 'regular', activationMode: 'immediate', maxSessions: 2 });
    const a = h.client();
    const b = h.client();
    const d = h.client();
    await a.login('grace', c.password);
    await b.login('grace', c.password);
    await d.login('grace', c.password);
    expect((await a.get('/api/me')).status).toBe(401);
    expect((await b.get('/api/me')).status).toBe(200);
    expect((await d.get('/api/me')).status).toBe(200);
  });

  it('state-changing requests without the CSRF header or from another origin are refused', async () => {
    const c = await h.createAccount({ username: 'heidi', planPreset: 'regular', activationMode: 'immediate' });
    const cl = h.client();
    await cl.login('heidi', c.password);
    const noHeader = await cl.post('/api/presence/heartbeat', { tabId: 'tab_1', visible: true, view: 'game' }, { 'x-requested-with': 'nope' });
    expect(noHeader.status).toBe(403);
    expect(noHeader.body['code']).toBe('CSRF');
    const crossSite = await cl.post('/api/presence/heartbeat', { tabId: 'tab_1', visible: true, view: 'game' }, { origin: 'https://evil.example' });
    expect(crossSite.status).toBe(403);
    const fetchSite = await cl.post('/api/presence/heartbeat', { tabId: 'tab_1', visible: true, view: 'game' }, { 'sec-fetch-site': 'cross-site' });
    expect(fetchSite.status).toBe(403);
  });

  it('login is rate limited per username without permanently blocking', async () => {
    await h.createAccount({ username: 'ivan', planPreset: 'regular', activationMode: 'immediate' });
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await h.client().login('ivan', 'wrong')).status;
    expect(last).toBe(429);
    h.ctx.limiter.reset('login:user:ivan');
    expect((await h.client().login('ivan', 'wrong')).status).toBe(401);
  });
});

describe('owner MFA', () => {
  it('an owner without a factor is asked to enrol; with a factor, login needs the code and the dashboard works', async () => {
    const o = await owner();
    const cl = h.client();
    const first = await cl.login(o.username, o.password);
    expect(first.status).toBe(200);
    // Needed before MFA enrolment so the private bookmark can show the security setup panel.
    expect(first.body['me']).toHaveProperty('adminPath', h.ctx.config.adminPath);
    expect((first.body['me'] as { mfa: { required: boolean; enrolled: boolean } }).mfa).toEqual({ required: true, enrolled: false, verified: false });
    const blocked = await cl.get('/api/admin/overview');
    expect(blocked.status).toBe(403);
    expect(blocked.body['code']).toBe('MFA_REQUIRED');
    const enroll = await cl.post('/api/admin/mfa/enroll', { password: o.password });
    expect(enroll.status).toBe(200);
    const { factorId, secret } = enroll.body as { factorId: string; secret: string };
    const wrong = await cl.post('/api/admin/mfa/verify', { password: o.password, factorId, code: '000000' });
    expect(wrong.status).toBe(401);
    const right = await cl.post('/api/admin/mfa/verify', { password: o.password, factorId, code: totpCode(secret) });
    expect(right.status).toBe(200);
    expect((await cl.get('/api/admin/overview')).status).toBe(200);
    // a new login now requires the code
    const cl2 = h.client();
    const step1 = await cl2.login(o.username, o.password);
    expect(step1.status).toBe(200);
    expect(step1.body).toEqual({ ok: false, mfaRequired: true });
    const badCode = await cl2.login(o.username, o.password, '123456');
    expect(badCode.status).toBe(401);
    const step2 = await cl2.login(o.username, o.password, totpCode(secret));
    expect(step2.status).toBe(200);
    expect((await cl2.get('/api/admin/overview')).status).toBe(200);
    // a customer never reaches admin routes, MFA or not
    const cust = await h.createAccount({ username: 'judy', planPreset: 'regular', activationMode: 'immediate' });
    const cc = h.client();
    await cc.login('judy', cust.password);
    expect((await cc.get('/api/admin/overview')).status).toBe(403);
    expect((await cc.get('/api/admin/accounts')).status).toBe(403);
    expect((await cc.get('/api/admin/presence')).status).toBe(403);
  });
});
