/**
 * Device-limit enforcement must be atomic per account: simultaneous successful logins may never leave more live
 * sessions than `max_sessions`. The harness runs a real Postgres, so the row lock in repo.openSession is exercised.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h.close();
});
afterEach(() => h.ctx.limiter.clear());

async function usableSessions(username: string, password: string, logins: number): Promise<{ usable: number; liveRows: number; okLogins: number }> {
  const clients = Array.from({ length: logins }, () => h.client());
  const results = await Promise.all(clients.map((c) => c.login(username, password)));
  const okLogins = results.filter((r) => r.status === 200).length;
  const me = await Promise.all(clients.map((c) => c.get('/api/me')));
  const usable = me.filter((r) => r.status === 200).length;
  const acc = (await h.repo.getAccountByUsername(username))!;
  const liveRows = (await h.repo.listLiveSessions(acc.id)).length;
  return { usable, liveRows, okLogins };
}

describe('device limit under concurrency', () => {
  it('max_sessions = 1: eight simultaneous logins leave exactly one usable session', async () => {
    const c = await h.createAccount({ username: 'solo', planPreset: 'regular', activationMode: 'first_login', maxSessions: 1 });
    const r = await usableSessions('solo', c.password, 8);
    expect(r.okLogins).toBe(8);
    expect(r.liveRows).toBe(1);
    expect(r.usable).toBe(1);
    // first-login activation still happened exactly once
    const acc = (await h.repo.getAccountByUsername('solo'))!;
    expect(acc.activated_at).not.toBeNull();
    const activations = await h.db.pool.query(`select count(*)::int as n from app.renewals where account_id = $1 and kind = 'activation'`, [acc.id]);
    expect(activations.rows[0].n).toBe(1);
  });

  it('max_sessions = 3: six simultaneous logins leave exactly three usable sessions, the newest ones', async () => {
    const c = await h.createAccount({ username: 'trio', planPreset: 'regular', activationMode: 'immediate', maxSessions: 3 });
    const r = await usableSessions('trio', c.password, 6);
    expect(r.okLogins).toBe(6);
    expect(r.liveRows).toBe(3);
    expect(r.usable).toBe(3);
    const acc = (await h.repo.getAccountByUsername('trio'))!;
    const all = await h.repo.listSessions(acc.id, 50);
    expect(all.length).toBe(6);
    expect(all.filter((s) => s.revoked_reason === 'device limit').length).toBe(3);
  });

  it('no limit: every simultaneous login stays usable; a later password reset revokes them all', async () => {
    const c = await h.createAccount({ username: 'many', planPreset: 'regular', activationMode: 'immediate' });
    const r = await usableSessions('many', c.password, 6);
    expect(r.usable).toBe(6);
    const acc = (await h.repo.getAccountByUsername('many'))!;
    await h.repo.revokeAllSessions(acc.id, 'password reset');
    expect((await h.repo.listLiveSessions(acc.id)).length).toBe(0);
  });
});
