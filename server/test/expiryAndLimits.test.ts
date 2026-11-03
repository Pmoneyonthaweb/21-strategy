/**
 * Round 3 findings: expired access is read-only for history; game bodies up to the configured limit are accepted
 * (the general 64 KB parser must not run first); imports are bounded; diagnostics are owner-only.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Client, type Harness } from './harness';
import { totpCode } from '../src/auth/totp';
import { GAME_RULES } from '../../src/config/gameRules';
import { applyCard, createInitialState } from '../../src/engine/gameEngine';
import { createRng, shuffledDeck } from '../../src/engine/cards';
import { buildHostedRecord } from '../../src/hosted/hostedHistory';
import { journalEntry } from '../../src/hosted/hostedJournal';
import type { JournalEntry, ReplayRecord } from '../../src/replay/schema';
import { bodyLimits, IMPORT_MAX_RECORDS } from '../src/app';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h.close();
});
afterEach(() => h.ctx.limiter.clear());

/** A whole-deck game record with a long journal: comfortably above 64 KB, below the configured limit. */
function bigRecord(gameId: string, seed: number, journalEntries: number): ReplayRecord {
  const deck = shuffledDeck(createRng(seed), GAME_RULES);
  let state = createInitialState(GAME_RULES);
  for (const card of deck) {
    if (state.gameOver) break;
    const col = state.columns.reduce((best, c, i, all) => (c.length < all[best]!.length ? i : best), 0);
    const r = applyCard(state, card, { type: 'PLAY', column: col }, { timestamp: Date.now() }, GAME_RULES);
    if (!r.ok) break;
    state = r.state;
  }
  const journal: JournalEntry[] = [];
  for (let i = 0; i < journalEntries; i++) journal.push(journalEntry(i + 1, { type: i % 2 ? 'UNDO' : 'CARD', at: Date.now(), moveIndex: i % 50, card: '7', move: { type: 'PLAY', column: 1 }, note: 'x'.repeat(150) }));
  return buildHostedRecord({ gameId, revision: 1, game: state, decisions: [], journal, source: 'real', outcome: state.gameOver ? 'DECK_COMPLETE' : 'IN_PROGRESS', startedAt: Date.now() - 5000, endedAt: null, savedAt: Date.now(), corrections: 0, rules: GAME_RULES, kind: 'triumph', engine: { id: 'engine_a', name: 'Regular', game: 'triumph' } });
}

describe('expired access: history is read-only, everything else stops', () => {
  let cl: Client;
  beforeAll(async () => {
    const c = await h.createAccount({ username: 'lapsed', planPreset: 'regular', activationMode: 'immediate' });
    cl = h.client();
    await cl.login('lapsed', c.password);
    const rec = bigRecord('game_exp_000001', 51, 10);
    expect((await cl.put('/api/games/game_exp_000001', { revision: 1, record: rec })).status).toBe(200);
    await h.db.pool.query(`update app.accounts set remaining_ms=0, expires_at = now() - interval '1 minute' where username = 'lapsed'`);
  });

  it('reads and export still work', async () => {
    expect((await cl.get('/api/games')).status).toBe(200);
    expect((await cl.get('/api/games/game_exp_000001')).status).toBe(200);
    expect((await cl.get('/api/games/active?kind=triumph')).status).toBe(200);
    const exp = await cl.get('/api/games/export');
    expect(exp.status).toBe(200);
    expect((exp.body['records'] as unknown[]).length).toBe(1);
  });

  it('save, delete, import and recommendations are refused with ACCESS_EXPIRED; the record survives', async () => {
    const put = await cl.put('/api/games/game_exp_000001', { revision: 2, record: bigRecord('game_exp_000001', 51, 10) });
    expect(put.status).toBe(403);
    expect(put.body['code']).toBe('ACCESS_EXPIRED');
    const del = await cl.del('/api/games/game_exp_000001');
    expect(del.status).toBe(403);
    const imp = await cl.post('/api/games/import', { records: [bigRecord('game_exp_000002', 52, 2)] });
    expect(imp.status).toBe(403);
    const state = createInitialState(GAME_RULES);
    const rec = await cl.post('/api/engine/recommend', { engine: 'engine_a', requestId: 'r_exp_0001', gameId: 'game_exp_000001', revision: 1, card: '7', state: { columns: state.columns, remainingDeck: state.remainingDeck, cardsProcessed: 0, currentScore: 0, currentStreak: 0, livesRemaining: 3, bustsUsed: 0, holdsRemaining: 2, holdsUsed: 0, gameOver: false, perfectRunStillPossible: true } });
    expect(rec.status).toBe(403);
    expect(rec.body['code']).toBe('ACCESS_EXPIRED');
    const hb = await cl.post('/api/presence/heartbeat', { tabId: 'tab_exp1', visible: true, view: 'expired' });
    expect(hb.status).toBe(200);
    expect((hb.body['access'] as { status: string }).status).toBe('expired');
    const stored = await h.repo.getGame((await h.repo.getAccountByUsername('lapsed'))!.id, 'game_exp_000001');
    expect(stored?.revision).toBe(1);
  });

  it('after a renewal the same session saves again and the history is intact', async () => {
    await h.db.pool.query(`update app.accounts set remaining_ms=3600000, usage_updated_at=now(), expires_at = now() + interval '1 day' where username = 'lapsed'`);
    const put = await cl.put('/api/games/game_exp_000001', { revision: 2, record: bigRecord('game_exp_000001', 51, 10) });
    expect(put.status).toBe(200);
    expect((await cl.get('/api/games')).body['games']).toHaveLength(1);
  });
});

describe('request limits', () => {
  it('a valid game record well above 64 KB is saved, listed and restored; one above the configured limit is refused', async () => {
    const c = await h.createAccount({ username: 'bigsaver', planPreset: 'regular', activationMode: 'immediate' });
    const cl = h.client();
    await cl.login('bigsaver', c.password);
    const rec = bigRecord('game_big_000001', 61, 400);
    const bytes = Buffer.byteLength(JSON.stringify(rec));
    expect(bytes).toBeGreaterThan(65_536);
    expect(bytes).toBeLessThan(bodyLimits(h.ctx.config.MAX_GAME_RECORD_BYTES).game);
    const put = await cl.put('/api/games/game_big_000001', { revision: 1, record: rec });
    expect(put.status).toBe(200);
    const listed = await cl.get('/api/games');
    expect((listed.body['games'] as { gameId: string }[]).map((g) => g.gameId)).toContain('game_big_000001');
    const stored = await cl.get('/api/games/game_big_000001');
    expect(stored.status).toBe(200);
    expect((stored.body['game'] as { record: { journal: unknown[]; moves: unknown[] } }).record.journal.length).toBe(400);
    expect((stored.body['game'] as { record: { moves: unknown[] } }).record.moves.length).toBe(rec.moves.length);
    // oversized: beyond MAX_GAME_RECORD_BYTES → refused (413 by the parser or 400 by the sanitiser), nothing stored
    const huge = bigRecord('game_big_000002', 62, 2000);
    const big = { ...huge, journal: huge.journal.map((j) => ({ ...j, note: 'y'.repeat(400) })) };
    const r = await cl.put('/api/games/game_big_000002', { revision: 1, record: big });
    expect([400, 413]).toContain(r.status);
    expect((await cl.get('/api/games/game_big_000002')).status).toBe(404);
  });

  it('non-game routes keep the small limit; imports are bounded by count and size', async () => {
    const c = await h.createAccount({ username: 'importer', planPreset: 'regular', activationMode: 'immediate' });
    const cl = h.client();
    await cl.login('importer', c.password);
    const fat = await cl.post('/api/presence/heartbeat', { tabId: 'tab_1', visible: true, view: 'game', padding: 'z'.repeat(70_000) });
    expect(fat.status).toBe(413);
    const tooMany = await cl.post('/api/games/import', { records: Array.from({ length: IMPORT_MAX_RECORDS + 1 }, (_, i) => bigRecord(`game_imp_${String(i).padStart(6, '0')}`, 100 + i, 1)) });
    expect([400, 413]).toContain(tooMany.status);
    const batch = await cl.post('/api/games/import', { records: Array.from({ length: 20 }, (_, i) => bigRecord(`game_imp_${String(i).padStart(6, '0')}`, 100 + i, 1)) });
    expect(batch.status).toBe(200);
    expect(batch.body['imported']).toBe(20);
  });
});

describe('diagnostics are private', () => {
  it('/healthz and /readyz carry nothing but a status; /api/admin/diagnostics needs an owner at AAL2', async () => {
    const health = await fetch(`${h.baseUrl}/healthz`).then((r) => r.json());
    const ready = await fetch(`${h.baseUrl}/readyz`).then((r) => r.json());
    expect(health).toEqual({ ok: true });
    expect(ready).toEqual({ ok: true });
    expect((await h.client().get('/api/admin/diagnostics')).status).toBe(401);
    const c = await h.createAccount({ username: 'nosy', planPreset: 'regular', activationMode: 'immediate' });
    const cl = h.client();
    await cl.login('nosy', c.password);
    expect((await cl.get('/api/admin/diagnostics')).status).toBe(403);
    const o = await h.createAccount({ username: 'diagowner', role: 'owner', planPreset: 'custom', engineIds: ['engine_a'], durationKind: 'custom', hours: 24, activationMode: 'immediate' });
    const oc = h.client();
    await oc.login('diagowner', o.password);
    expect((await oc.get('/api/admin/diagnostics')).body['code']).toBe('MFA_REQUIRED');
    const enroll = await oc.post('/api/admin/mfa/enroll', { password: o.password });
    const { factorId, secret } = enroll.body as { factorId: string; secret: string };
    await oc.post('/api/admin/mfa/verify', { password: o.password, factorId, code: totpCode(secret) });
    const d = await oc.get('/api/admin/diagnostics');
    expect(d.status).toBe(200);
    expect(d.body).toHaveProperty('memoryMb');
    expect(d.body).toHaveProperty('budgets');
    expect((d.body['engines'] as { inline: boolean }).inline).toBe(true);
  });
});

