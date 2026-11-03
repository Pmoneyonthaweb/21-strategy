/**
 * Presence: tabs and devices aggregate per account, lost connections go stale, customers see none of it.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Client, type Harness } from './harness';
import { totpCode } from '../src/auth/totp';
import { runCleanup } from '../src/cleanup';

let h: Harness;
let admin: Client;

beforeAll(async () => {
  h = await createHarness({ env: { PRESENCE_STALE_SECONDS: '90' } });
  const o = await h.createAccount({ username: 'boss', role: 'owner', planPreset: 'custom', engineIds: ['engine_a'], durationKind: 'custom', hours: 24 * 3650, activationMode: 'immediate' });
  admin = h.client();
  await admin.login('boss', o.password);
  const enroll = await admin.post('/api/admin/mfa/enroll', { password: o.password });
  const { factorId, secret } = enroll.body as { factorId: string; secret: string };
  await admin.post('/api/admin/mfa/verify', { password: o.password, factorId, code: totpCode(secret) });
});
afterAll(async () => {
  await h.close();
});
afterEach(() => h.ctx.limiter.clear());

async function presenceOf(username: string): Promise<{ status: string; tabs: number; sessions: number; lastSeenAt: string | null }> {
  const r = await admin.get('/api/admin/presence');
  const row = (r.body['rows'] as { username: string; status: string; tabs: number; sessions: number; lastSeenAt: string | null }[]).find((x) => x.username === username)!;
  return row;
}

describe('presence', () => {
  it('two tabs on one session and a second device all count as connected; closing one tab keeps the account connected', async () => {
    const c = await h.createAccount({ username: 'pat', planPreset: 'regular', activationMode: 'immediate' });
    expect((await presenceOf('pat')).status).toBe('logged_out');
    const phone = h.client();
    const laptop = h.client();
    await phone.login('pat', c.password);
    await laptop.login('pat', c.password);
    expect((await presenceOf('pat')).status).toBe('connection_lost'); // sessions, no heartbeat yet
    await laptop.post('/api/presence/heartbeat', { tabId: 'tab_l1', visible: false, view: 'history' });
    expect((await presenceOf('pat')).status).toBe('connected_background');
    await laptop.post('/api/presence/heartbeat', { tabId: 'tab_l2', visible: true, view: 'game' });
    await phone.post('/api/presence/heartbeat', { tabId: 'tab_p1', visible: true, view: 'game' });
    const p = await presenceOf('pat');
    expect(p.status).toBe('connected_visible');
    expect(p.tabs).toBe(3);
    expect(p.sessions).toBe(2);
    // one tab leaves (sendBeacon: text body, no custom header)
    const leave = await laptop.post('/api/presence/leave', JSON.stringify({ tabId: 'tab_l2' }), { 'content-type': 'text/plain', 'x-requested-with': '' });
    expect(leave.status).toBe(204);
    const p2 = await presenceOf('pat');
    expect(p2.status).toBe('connected_visible');
    expect(p2.tabs).toBe(2);
    // the phone logs out: still connected through the laptop's background tab
    await phone.post('/api/auth/logout');
    const p3 = await presenceOf('pat');
    expect(p3.status).toBe('connected_background');
    expect(p3.sessions).toBe(1);
    // the admin overview counts unique connected customers and filters by plan
    const overview = await admin.get('/api/admin/overview');
    expect(overview.body['connected']).toBe(1);
    expect((overview.body['connectedByPlan'] as Record<string, number>)['regular']).toBe(1);
    const filtered = await admin.get('/api/admin/presence?plan=premium');
    expect((filtered.body['rows'] as unknown[]).length).toBe(0);
  });

  it('a lost connection becomes stale after the threshold instead of staying online forever', async () => {
    const c = await h.createAccount({ username: 'quinn', planPreset: 'regular', activationMode: 'immediate' });
    const cl = h.client();
    await cl.login('quinn', c.password);
    await cl.post('/api/presence/heartbeat', { tabId: 'tab_q1', visible: true, view: 'game' });
    expect((await presenceOf('quinn')).status).toBe('connected_visible');
    await h.db.pool.query(`update app.presence set last_heartbeat_at = now() - interval '91 seconds' where tab_id = 'tab_q1'`);
    const p = await presenceOf('quinn');
    expect(p.status).toBe('connection_lost');
    expect(p.lastSeenAt).not.toBeNull();
    expect(p.tabs).toBe(0);
  });

  it('customers cannot read presence, login records or other customers’ data', async () => {
    const c = await h.createAccount({ username: 'rita', planPreset: 'regular', activationMode: 'immediate' });
    const cl = h.client();
    await cl.login('rita', c.password);
    for (const path of ['/api/admin/presence', '/api/admin/accounts', '/api/admin/audit', '/api/admin/overview', '/api/admin/config']) {
      const r = await cl.get(path);
      expect(r.status, path).toBe(403);
    }
    const other = (await h.repo.getAccountByUsername('quinn'))!;
    expect((await cl.get(`/api/admin/accounts/${other.id}`)).status).toBe(403);
    expect((await cl.get(`/api/admin/accounts/${other.id}`)).body).not.toHaveProperty('logins');
  });

  it('login records capture the server-observed address and device, and the retention job redacts old IPs', async () => {
    const c = await h.createAccount({ username: 'sam', planPreset: 'regular', activationMode: 'immediate' });
    const cl = h.client();
    const r = await cl.login('sam', c.password);
    expect(r.status).toBe(200);
    const acc = (await h.repo.getAccountByUsername('sam'))!;
    const detail = await admin.get(`/api/admin/accounts/${acc.id}`);
    const logins = detail.body['logins'] as { ip: string | null; device: string }[];
    expect(logins.length).toBe(1);
    expect(logins[0]!.ip).toBe('127.0.0.1');
    expect(logins[0]!.device).toContain('unknown browser');
    // a forged forwarded header from a non-proxy is not trusted beyond TRUST_PROXY hops; the body can never set it
    await h.db.pool.query(`update app.login_events set at = now() - interval '31 days' where account_id = $1`, [acc.id]);
    const result = await runCleanup(h.ctx);
    expect(result.ipsRedacted).toBeGreaterThanOrEqual(1);
    const after = await admin.get(`/api/admin/accounts/${acc.id}`);
    const l2 = (after.body['logins'] as { ip: string | null; ipRedactedAt: string | null }[])[0]!;
    expect(l2.ip).toBeNull();
    expect(l2.ipRedactedAt).not.toBeNull();
  });
});

describe('client address behind a trusted proxy (Cloudflare Tunnel)', () => {
  it('cf-connecting-ip and cf-ipcountry are honoured only with TRUST_PROXY ≥ 1; forged headers from a direct client are ignored', async () => {
    const trusted = await createHarness({ db: h.db, env: { TRUST_PROXY: '1', CLIENT_IP_HEADER: 'cf-connecting-ip', CLIENT_REGION_HEADER: 'cf-ipcountry' } });
    const direct = await createHarness({ db: h.db, env: { TRUST_PROXY: '0', CLIENT_IP_HEADER: 'cf-connecting-ip', CLIENT_REGION_HEADER: 'cf-ipcountry' } });
    try {
      // each server instance has its own credential store, so each gets its own account
      const c1 = await trusted.createAccount({ username: 'tunnelled', planPreset: 'regular', activationMode: 'immediate' });
      const c2 = await direct.createAccount({ username: 'directuser', planPreset: 'regular', activationMode: 'immediate' });
      const headers = { 'cf-connecting-ip': '203.0.113.7', 'cf-ipcountry': 'de', 'x-forwarded-for': '198.51.100.9' };
      expect((await trusted.client().post('/api/auth/login', { username: 'tunnelled', password: c1.password }, headers)).status).toBe(200);
      expect((await direct.client().post('/api/auth/login', { username: 'directuser', password: c2.password }, headers)).status).toBe(200);
      const a1 = (await trusted.repo.getAccountByUsername('tunnelled'))!;
      const a2 = (await direct.repo.getAccountByUsername('directuser'))!;
      const e1 = await trusted.repo.listLoginEvents(a1.id, 10);
      const e2 = await direct.repo.listLoginEvents(a2.id, 10);
      // trusted hop: Cloudflare headers win (region upper-cased); untrusted: the socket address, no region
      expect(e1.map((e) => [e.ip, e.region])).toEqual([['203.0.113.7', 'DE']]);
      expect(e2.map((e) => [e.ip, e.region])).toEqual([['127.0.0.1', null]]);
    } finally {
      await trusted.close();
      await direct.close();
    }
  });
});
