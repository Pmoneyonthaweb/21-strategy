/**
 * Durable, account-specific history: revisions, isolation, restarts, imports, sanitisation.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Client, type Harness } from './harness';
import { researchRecord } from './fixtures';
import { sanitiseRecord } from '../../shared/sanitise';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h.close();
});

describe('sanitisation', () => {
  it('strips every engine internal from a research record and keeps the replay', () => {
    const raw = researchRecord('game_san_0001', 11);
    const out = sanitiseRecord(raw, { engineNames: { engine_a: 'Regular' }, maxBytes: 600_000 });
    expect(out).not.toBeNull();
    const text = JSON.stringify(out!.record);
    expect(text).not.toMatch(/streak-full|SECRET REASON|alternatives":\[|8123\.4|search-nodes|OPTIMAL_|ttHitRate":0\.5/);
    expect(out!.record.environment.modelName).toBeNull();
    expect(out!.record.environment.searchConfig).toBeNull();
    expect(out!.record.environment.engineLabel).toBe('Regular');
    expect(out!.record.moves.length).toBe(raw.moves.length);
    expect(out!.record.decisions.every((d) => d === null || (d.value === null && d.alternatives === null && d.reasons === null && d.nodes === null))).toBe(true);
    expect(out!.record.summary.finalScore).toBe(raw.summary.finalScore);
    expect(sanitiseRecord({ nonsense: true }, { engineNames: {}, maxBytes: 1000 })).toBeNull();
  });
});

describe('history API', () => {
  let alice: Client;
  let bob: Client;

  beforeAll(async () => {
    const a = await h.createAccount({ username: 'alice', planPreset: 'regular', activationMode: 'immediate' });
    const b = await h.createAccount({ username: 'bob', planPreset: 'regular', activationMode: 'immediate' });
    alice = h.client();
    bob = h.client();
    await alice.login('alice', a.password);
    await bob.login('bob', b.password);
  });

  it('saves, lists, restores the active game, and refuses older revisions and retries of the same revision', async () => {
    const rec = researchRecord('game_rev_00001', 21);
    const r1 = await alice.put('/api/games/game_rev_00001', { revision: 3, record: rec });
    expect(r1.status).toBe(200);
    expect(r1.body['ok']).toBe(true);
    const stale = await alice.put('/api/games/game_rev_00001', { revision: 2, record: { ...rec, summary: { ...rec.summary, finalScore: 1 } } });
    expect(stale.status).toBe(409);
    expect(stale.body['storedRevision']).toBe(3);
    const same = await alice.put('/api/games/game_rev_00001', { revision: 3, record: rec });
    expect(same.status).toBe(409);
    const newer = await alice.put('/api/games/game_rev_00001', { revision: 4, record: rec });
    expect(newer.status).toBe(200);
    const list = await alice.get('/api/games');
    const games = list.body['games'] as { gameId: string; revision: number; finalScore: number }[];
    expect(games.find((g) => g.gameId === 'game_rev_00001')!.revision).toBe(4);
    expect(games[0]!.finalScore).toBe(rec.summary.finalScore);
    const active = await alice.get('/api/games/active?kind=triumph');
    expect((active.body['game'] as { gameId: string }).gameId).toBe('game_rev_00001');
    const mismatch = await alice.put('/api/games/game_rev_00002', { revision: 1, record: rec });
    expect(mismatch.status).toBe(400);
  });

  it('a customer cannot read, overwrite or delete another customer’s records', async () => {
    expect((await bob.get('/api/games/game_rev_00001')).status).toBe(404);
    const list = await bob.get('/api/games');
    expect((list.body['games'] as unknown[]).length).toBe(0);
    const overwrite = await bob.put('/api/games/game_rev_00001', { revision: 99, record: researchRecord('game_rev_00001', 5) });
    expect(overwrite.status).toBe(200); // bob's OWN row with that id – alice's is untouched
    const alices = await alice.get('/api/games/game_rev_00001');
    expect((alices.body['game'] as { revision: number }).revision).toBe(4);
    expect((await bob.del('/api/games/game_rev_00001')).body['ok']).toBe(true);
    expect((await alice.get('/api/games/game_rev_00001')).status).toBe(200);
    expect((await h.client().get('/api/games')).status).toBe(401);
  });

  it('history survives a backend restart on the same database', async () => {
    const h2 = await createHarness({ db: h.db });
    try {
      const cl = h2.client();
      await cl.login('alice', (await h.repo.getAccountByUsername('alice')) ? '' : '');
      // sessions are in the database too: the original cookie still works on the new process
      cl.cookie = alice.cookie;
      const list = await cl.get('/api/games');
      expect(list.status).toBe(200);
      expect((list.body['games'] as { gameId: string }[]).some((g) => g.gameId === 'game_rev_00001')).toBe(true);
    } finally {
      await h2.close();
    }
  });

  it('imports assign ownership from the session and ignore any owner in the file; export returns everything', async () => {
    const rec = researchRecord('game_imp_00001', 31);
    const r = await bob.post('/api/games/import', { records: [{ ...rec, accountId: 'someone-else', owner: 'alice' }, { junk: true }] });
    expect(r.status).toBe(200);
    expect(r.body['imported']).toBe(1);
    expect(r.body['rejected']).toEqual(['unreadable']);
    const own = await bob.get('/api/games/game_imp_00001');
    expect(own.status).toBe(200);
    expect((own.body['game'] as { source: string }).source).toBe('imported');
    expect((await alice.get('/api/games/game_imp_00001')).status).toBe(404);
    const again = await bob.post('/api/games/import', { records: [rec] });
    expect(again.body['skipped']).toBe(1);
    const exp = await bob.get('/api/games/export');
    expect(exp.status).toBe(200);
    expect((exp.body['records'] as unknown[]).length).toBe(1);
    expect(JSON.stringify(exp.body)).not.toMatch(/SECRET REASON|streak-full/);
  });

  it('after expiry records stay readable and exportable but not writable; after a renewal they are intact and writable again', async () => {
    await h.db.pool.query(`update app.accounts set remaining_ms=0, expires_at = now() - interval '1 minute' where username = 'alice'`);
    expect((await alice.get('/api/games')).status).toBe(200);
    expect((await alice.get('/api/games/export')).status).toBe(200);
    const save = await alice.put('/api/games/game_rev_00001', { revision: 5, record: researchRecord('game_rev_00001', 21) });
    expect(save.status).toBe(403);
    expect(save.body['code']).toBe('ACCESS_EXPIRED');
    expect((await alice.del('/api/games/game_rev_00001')).status).toBe(403);
    await h.db.pool.query(`update app.accounts set remaining_ms=86400000, usage_updated_at=now(), expires_at = now() + interval '1 day' where username = 'alice'`);
    const list = await alice.get('/api/games');
    expect((list.body['games'] as { gameId: string; revision: number }[]).find((g) => g.gameId === 'game_rev_00001')!.revision).toBe(4);
    expect((await alice.put('/api/games/game_rev_00001', { revision: 5, record: researchRecord('game_rev_00001', 21) })).status).toBe(200);
  });

  it('refuses oversized records', async () => {
    const rec = researchRecord('game_big_00001', 41);
    const big = { ...rec, provenance: 'x'.repeat(700_000) };
    const r = await alice.put('/api/games/game_big_00001', { revision: 1, record: big });
    expect([400, 413]).toContain(r.status);
  });
});

