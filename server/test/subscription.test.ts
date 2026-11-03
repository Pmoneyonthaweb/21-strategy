/**
 * Renewals and adjustments: idempotent, additive on the later of now / expiry, never un-suspending.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Client, type Harness } from './harness';
import { totpCode } from '../src/auth/totp';
import { renewedExpiry } from '../src/access/entitlement';

let h: Harness;
let admin: Client;
let ownerPassword: string;

beforeAll(async () => {
  h = await createHarness();
  const o = await h.createAccount({ username: 'boss', role: 'owner', planPreset: 'custom', engineIds: ['engine_a'], durationKind: 'custom', hours: 24 * 3650, activationMode: 'immediate' });
  ownerPassword = o.password;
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

describe('renewal rules (pure)', () => {
  it('adds to the later of the current expiry and now', () => {
    const now = new Date('2026-10-10T12:00:00Z');
    expect(renewedExpiry(new Date('2026-10-12T00:00:00Z'), now, 24).toISOString()).toBe('2026-10-13T00:00:00.000Z');
    expect(renewedExpiry(new Date('2026-10-01T00:00:00Z'), now, 24).toISOString()).toBe('2026-10-11T12:00:00.000Z');
    expect(renewedExpiry(null, now, 168).toISOString()).toBe('2026-10-17T12:00:00.000Z');
  });
});

describe('admin renewals', () => {
  it('a retried renewal with the same idempotency key does not add time twice', async () => {
    const created = await admin.post('/api/admin/accounts', { username: 'renewme', planPreset: 'regular', durationKind: 'daily', activationMode: 'immediate' });
    expect(created.status).toBe(201);
    expect(typeof created.body['password']).toBe('string');
    const id = (created.body['account'] as { id: string }).id;
    const before = (await h.repo.getAccount(id))!.expires_at!;
    const key = 'renew_key_0001';
    const first = await admin.post(`/api/admin/accounts/${id}/renew`, { idempotencyKey: key, durationKind: 'weekly' });
    expect(first.status).toBe(200);
    expect(first.body['applied']).toBe(true);
    const afterFirst = (await h.repo.getAccount(id))!.expires_at!;
    expect(afterFirst.getTime() - before.getTime()).toBe(168 * 3_600_000);
    const retry = await admin.post(`/api/admin/accounts/${id}/renew`, { idempotencyKey: key, durationKind: 'weekly' });
    expect(retry.status).toBe(200);
    expect(retry.body['applied']).toBe(false);
    expect((await h.repo.getAccount(id))!.expires_at!.getTime()).toBe(afterFirst.getTime());
    const again = await admin.post(`/api/admin/accounts/${id}/renew`, { idempotencyKey: 'renew_key_0002', durationKind: 'daily' });
    expect(again.body['applied']).toBe(true);
    expect((await h.repo.getAccount(id))!.expires_at!.getTime()).toBe(afterFirst.getTime() + 24 * 3_600_000);
  });

  it('renewing an expired account starts from now; renewing a suspended account does not un-suspend it', async () => {
    const created = await admin.post('/api/admin/accounts', { username: 'lapsed', planPreset: 'regular', durationKind: 'daily', activationMode: 'immediate' });
    const id = (created.body['account'] as { id: string }).id;
    await h.db.pool.query(`update app.accounts set remaining_ms=0, expires_at = now() - interval '10 days' where id = $1`, [id]);
    const r = await admin.post(`/api/admin/accounts/${id}/renew`, { idempotencyKey: 'renew_key_0003', durationKind: 'daily' });
    const acc = (await h.repo.getAccount(id))!;
    const now = await h.repo.now();
    expect(Math.abs(acc.expires_at!.getTime() - (now.getTime() + 24 * 3_600_000))).toBeLessThan(5_000);
    expect((r.body['account'] as { access: string }).access).toBe('active');
    await admin.patch(`/api/admin/accounts/${id}`, { enabled: false, disabledReason: 'chargeback' });
    const r2 = await admin.post(`/api/admin/accounts/${id}/renew`, { idempotencyKey: 'renew_key_0004', durationKind: 'weekly' });
    expect((r2.body['account'] as { access: string; enabled: boolean }).enabled).toBe(false);
    expect((r2.body['account'] as { access: string }).access).toBe('disabled');
  });

  it('renewing a not-yet-activated account adds to its pending hours; activate-now starts the clock', async () => {
    const created = await admin.post('/api/admin/accounts', { username: 'waiting', planPreset: 'regular', durationKind: 'daily', activationMode: 'first_login' });
    const id = (created.body['account'] as { id: string }).id;
    await admin.post(`/api/admin/accounts/${id}/renew`, { idempotencyKey: 'renew_key_0005', durationKind: 'weekly' });
    const acc = (await h.repo.getAccount(id))!;
    expect(acc.activated_at).toBeNull();
    expect(Number(acc.pending_hours)).toBe(192);
    const act = await admin.post(`/api/admin/accounts/${id}/activate-now`, { idempotencyKey: 'activate_key_0001' });
    expect(act.status).toBe(200);
    const after = (await h.repo.getAccount(id))!;
    expect(after.activated_at).not.toBeNull();
    expect(Math.abs(after.expires_at!.getTime() - after.activated_at!.getTime() - 192 * 3_600_000)).toBeLessThan(5_000);
    const twice = await admin.post(`/api/admin/accounts/${id}/activate-now`, { idempotencyKey: 'activate_key_0002' });
    expect(twice.status).toBe(409);
  });

  it('set expiration, engines per account, preset edits do not touch existing accounts, audit log', async () => {
    const created = await admin.post('/api/admin/accounts', { username: 'tuned', planPreset: 'regular', durationKind: 'daily', activationMode: 'immediate' });
    const id = (created.body['account'] as { id: string }).id;
    const when = new Date(Date.now() + 36 * 3_600_000).toISOString();
    const r = await admin.post(`/api/admin/accounts/${id}/expiration`, { idempotencyKey: 'exp_key_0001', expiresAt: when });
    expect(r.status).toBe(200);
    expect((await h.repo.getAccount(id))!.expires_at!.toISOString()).toBe(new Date(when).toISOString());

    const eng = await admin.put(`/api/admin/accounts/${id}/engines`, { engineIds: ['engine_a', 'engine_b'] });
    expect(eng.status).toBe(200);
    expect(await h.repo.getEngines(id)).toEqual(['engine_a', 'engine_b']);
    const badEng = await admin.put(`/api/admin/accounts/${id}/engines`, { engineIds: ['engine_x'] });
    expect(badEng.status).toBe(400);

    // editing the Regular preset must not change 'tuned'
    const presetEdit = await admin.put('/api/admin/presets/regular', { engineIds: ['engine_a', 'engine_blitz'] });
    expect(presetEdit.status).toBe(200);
    expect(await h.repo.getEngines(id)).toEqual(['engine_a', 'engine_b']);
    const apply = await admin.post(`/api/admin/accounts/${id}/apply-preset`, { planPreset: 'regular' });
    expect(apply.status).toBe(200);
    expect(await h.repo.getEngines(id)).toEqual(['engine_a', 'engine_blitz']);
    await admin.put('/api/admin/presets/regular', { engineIds: ['engine_a'] });

    const audit = await admin.get(`/api/admin/audit?target=${id}`);
    const actions = (audit.body['entries'] as { action: string }[]).map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(['account.create', 'account.set_expiration', 'account.engines', 'account.apply_preset']));
  });

  it('password reset returns a new password once and signs the customer out everywhere', async () => {
    const created = await admin.post('/api/admin/accounts', { username: 'resetme', planPreset: 'regular', durationKind: 'daily', activationMode: 'immediate' });
    const id = (created.body['account'] as { id: string }).id;
    const oldPassword = created.body['password'] as string;
    const cl = h.client();
    expect((await cl.login('resetme', oldPassword)).status).toBe(200);
    const reset = await admin.post(`/api/admin/accounts/${id}/password`, {});
    expect(reset.status).toBe(200);
    const newPassword = reset.body['password'] as string;
    expect(newPassword).not.toBe(oldPassword);
    expect((await cl.get('/api/me')).status).toBe(401);
    expect((await h.client().login('resetme', oldPassword)).status).toBe(401);
    expect((await h.client().login('resetme', newPassword)).status).toBe(200);
    // the detail view never contains a password
    const detail = await admin.get(`/api/admin/accounts/${id}`);
    expect(JSON.stringify(detail.body)).not.toContain(newPassword);
    expect(JSON.stringify(detail.body)).not.toMatch(/identity_email|@/);
    const weak = await admin.post(`/api/admin/accounts/${id}/password`, { password: 'short' });
    expect(weak.status).toBe(400);
  });

  it('site configuration: Instagram contact and engine names', async () => {
    const r = await admin.put('/api/admin/config', { instagram: { handle: '@fiftytwo', url: 'https://instagram.com/fiftytwo' }, engine_names: { engine_b: 'Premium+' } });
    expect(r.status).toBe(200);
    const cl = h.client();
    const created = await admin.post('/api/admin/accounts', { username: 'cfgsee', planPreset: 'premium', durationKind: 'daily', activationMode: 'immediate' });
    const me = await cl.login('cfgsee', created.body['password'] as string);
    const m = me.body['me'] as { site: { instagram: { handle: string } }; engines: { name: string }[] };
    expect(m.site.instagram.handle).toBe('@fiftytwo');
    expect(m.engines[0]!.name).toBe('Premium+');
    await admin.put('/api/admin/config', { engine_names: { engine_b: 'Premium' } });
    expect(ownerPassword.length).toBeGreaterThan(10);
  });
});

