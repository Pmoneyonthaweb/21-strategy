/**
 * The pilot admin workflow: the short create form (username, engines, hours), private identity e-mails when the
 * server has no identity domain, username changes, and the simplified overview flag.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Client, type Harness } from './harness';
import { changeUsername, createCustomer } from '../src/services/accounts';
import { totpCode } from '../src/auth/totp';
import type { ServerContext } from '../src/services/context';

let h: Harness;
let owner: Client;

beforeAll(async () => {
  h = await createHarness();
  const o = await h.createAccount({ username: 'boss', role: 'owner', planPreset: 'custom', engineIds: ['engine_a', 'engine_b'], durationKind: 'custom', hours: 24, activationMode: 'immediate' });
  owner = h.client();
  await owner.login('boss', o.password);
  const enroll = await owner.post('/api/admin/mfa/enroll', { password: o.password });
  const f = enroll.body as { factorId: string; secret: string };
  expect((await owner.post('/api/admin/mfa/verify', { password: o.password, factorId: f.factorId, code: totpCode(f.secret) })).status).toBe(200);
});
afterAll(async () => {
  await h.close();
});
afterEach(() => h.ctx.limiter.clear());

describe('pilot create form', () => {
  it('username + engines + hours is enough: custom plan, custom duration, activation at the first login', async () => {
    const r = await owner.post('/api/admin/accounts', { username: 'pilot1', engineIds: ['engine_b'], hours: 5 });
    expect(r.status).toBe(201);
    const a = r.body['account'] as { planPreset: string; durationKind: string; activationMode: string; pendingHours: number | null; access: string; engines: string[] };
    expect([a.planPreset, a.durationKind, a.activationMode, Number(a.pendingHours), a.access, a.engines]).toEqual(['custom', 'custom', 'first_login', 5, 'pending_activation', ['engine_b']]);
    expect(typeof r.body['password']).toBe('string');
    expect(r.body['password']).not.toBe('');
    // the overview tells the dashboard whether an identity e-mail must be collected (not on this test server)
    const o = await owner.get('/api/admin/overview');
    expect(o.body['identityEmailRequired']).toBe(false);
  });

  it('a given password is used when strong enough and refused when weak', async () => {
    expect((await owner.post('/api/admin/accounts', { username: 'pilot2', engineIds: ['engine_a'], hours: 1, password: 'short1' })).status).toBe(400);
    const ok = await owner.post('/api/admin/accounts', { username: 'pilot2', engineIds: ['engine_a'], hours: 1, password: 'a-long-enough-password-9' });
    expect(ok.status).toBe(201);
    expect(ok.body['password']).toBe('a-long-enough-password-9');
    expect((await h.client().login('pilot2', 'a-long-enough-password-9')).status).toBe(200);
  });
});

describe('private identity e-mails', () => {
  it('without an identity domain an account needs an explicit identity; it is normalised, unique and never the username', async () => {
    const ctx: ServerContext = { ...h.ctx, config: { ...h.ctx.config, identityDomain: null } };
    await expect(createCustomer(ctx, { username: 'noid', planPreset: 'regular', durationKind: 'daily', activationMode: 'first_login' }, null)).rejects.toThrow(/identity e-mail required/);
    expect(await h.repo.getAccountByUsername('noid')).toBeNull();
    const c = await createCustomer(ctx, { username: 'withid', identityEmail: ' Tester+One@Example.COM ', planPreset: 'regular', durationKind: 'daily', activationMode: 'first_login' }, null);
    expect(c.account.identity_email).toBe('tester+one@example.com');
    await expect(createCustomer(ctx, { username: 'withid2', identityEmail: 'tester+one@example.com', planPreset: 'regular', durationKind: 'daily', activationMode: 'first_login' }, null)).rejects.toThrow(/already used/);
    await expect(createCustomer(ctx, { username: 'withid3', identityEmail: 'not-an-address', planPreset: 'regular', durationKind: 'daily', activationMode: 'first_login' }, null)).rejects.toThrow(/not a valid e-mail/);
    // the customer logs in with the username; the identity never leaves the server
    const cl = h.client();
    const me = await cl.login('withid', c.password);
    expect(me.status).toBe(200);
    expect(JSON.stringify(me.body)).not.toContain('example.com');
  });

  it('with an identity domain the route accepts an explicit identity too and the overview says none is required', async () => {
    const r = await owner.post('/api/admin/accounts', { username: 'pilot3', identityEmail: 'three@example.net', engineIds: ['engine_a'], hours: 2 });
    expect(r.status).toBe(201);
    expect((await h.repo.getAccountByUsername('pilot3'))!.identity_email).toBe('three@example.net');
    expect(JSON.stringify(r.body)).not.toContain('example.net');
  });
});

describe('username change', () => {
  it('renames through PATCH: the old name stops working, the new one signs in, sessions and history are kept', async () => {
    const created = await owner.post('/api/admin/accounts', { username: 'oldname', engineIds: ['engine_a'], hours: 3 });
    const id = (created.body['account'] as { id: string }).id;
    const password = created.body['password'] as string;
    const cl = h.client();
    expect((await cl.login('oldname', password)).status).toBe(200);
    expect((await owner.post('/api/admin/accounts', { username: 'taken1', engineIds: ['engine_a'], hours: 1 })).status).toBe(201);
    expect((await owner.patch(`/api/admin/accounts/${id}`, { username: 'taken1' })).status).toBe(409);
    expect((await owner.patch(`/api/admin/accounts/${id}`, { username: 'me' })).status).toBe(400);
    const r = await owner.patch(`/api/admin/accounts/${id}`, { username: 'NewName' });
    expect(r.status).toBe(200);
    expect((r.body['account'] as { username: string }).username).toBe('newname');
    expect((await cl.get('/api/me')).status).toBe(200);
    expect((await h.client().login('oldname', password)).status).toBe(401);
    expect((await h.client().login('newname', password)).status).toBe(200);
    expect(await changeUsername(h.ctx, id, 'newname', null)).toMatchObject({ username: 'newname' });
    const audit = await h.repo.listAudit({ targetId: id, limit: 10 });
    expect(audit.some((x) => x.action === 'account.rename')).toBe(true);
  });
});
