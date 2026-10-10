/**
 * Engine permissions, expiry enforcement, withheld results, and equivalence with the in-process engine.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { GameStateDto, RecommendResponse } from '../../shared/api';
import { createHarness, type Client, type Harness } from './harness';
import { compute } from '../src/engine/compute';
import { EnginePool } from '../src/engine/pool';
import { createOptimalRecommender } from '../../src/engine/optimalRecommender';
import { OPTIMAL_LIVE_SEARCH } from '../../src/engine/strategyEngineV2';
import { optimalModel } from '../../src/config/optimalEngine';
import { GAME_RULES } from '../../src/config/gameRules';
import { applyCard, createInitialState } from '../../src/engine/gameEngine';
import { createRng, shuffledDeck } from '../../src/engine/cards';
import type { GameState, Rank } from '../../src/types/game';

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h.close();
});
afterEach(() => h.ctx.limiter.clear());

export function dto(g: GameState): GameStateDto {
  return {
    columns: g.columns,
    remainingDeck: g.remainingDeck,
    cardsProcessed: g.cardsProcessed,
    currentScore: g.currentScore,
    currentStreak: g.currentStreak,
    livesRemaining: g.livesRemaining,
    bustsUsed: g.bustsUsed,
    holdsRemaining: g.holdsRemaining,
    holdsUsed: g.holdsUsed,
    gameOver: g.gameOver,
    perfectRunStillPossible: g.perfectRunStillPossible,
  };
}

function request(engine: string, state: GameState, card: Rank, extra: Record<string, unknown> = {}) {
  return { engine, requestId: `req_${Math.random().toString(36).slice(2, 10)}`, gameId: 'game_test_0001', revision: 1, card, state: dto(state), ...extra };
}

describe('engine access', () => {
  it('Regular can use A only; B and C are refused through direct API calls; unknown ids are refused', async () => {
    const c = await h.createAccount({ username: 'reg', planPreset: 'regular', activationMode: 'immediate' });
    const cl = h.client();
    await cl.login('reg', c.password);
    const state = createInitialState(GAME_RULES);
    const okA = await cl.post('/api/engine/recommend', request('engine_a', state, '7'));
    expect(okA.status).toBe(200);
    const body = okA.body as unknown as RecommendResponse;
    expect(body.action).toBe('PLAY');
    expect(body.column).toBeGreaterThanOrEqual(0);
    expect(Object.keys(body).sort()).toEqual(['action', 'busts', 'column', 'holdColumn', 'recovery', 'requestId', 'revision', 'serverNow']);
    for (const forbidden of ['engine_b', 'engine_c', 'engine_blitz', '../../etc', 'optimal-8', 'maze-lin-v1c']) {
      const r = await cl.post('/api/engine/recommend', request(forbidden, state, '7'));
      expect(r.status, forbidden).toBe(403);
      expect(r.body['code']).toBe('ENGINE_FORBIDDEN');
    }
  });

  it('Custom permissions: an explicit engine set works and only that set', async () => {
    const c = await h.createAccount({ username: 'cust', planPreset: 'custom', engineIds: ['engine_b', 'engine_blitz'], activationMode: 'immediate' });
    const cl = h.client();
    const me = await cl.login('cust', c.password);
    expect((me.body['me'] as { engines: { id: string }[] }).engines.map((e) => e.id)).toEqual(['engine_b', 'engine_blitz']);
    const state = createInitialState(GAME_RULES);
    expect((await cl.post('/api/engine/recommend', request('engine_b', state, '7'))).status).toBe(200);
    expect((await cl.post('/api/engine/recommend', request('engine_a', state, '7'))).status).toBe(403);
  });

  it('engine C is unavailable: it cannot be assigned, and the Experimental preset is refused as-is', async () => {
    await expect(h.createAccount({ username: 'exp', planPreset: 'experimental', activationMode: 'immediate' })).rejects.toThrow(/engine_c is not available/);
    await expect(h.createAccount({ username: 'exp2', planPreset: 'custom', engineIds: ['engine_c'], activationMode: 'immediate' })).rejects.toThrow(/engine_c is not available/);
    expect(await h.repo.getAccountByUsername('exp')).toBeNull();
  });

  it('expiration is enforced server-side for an already-open session, whatever the device clock says', async () => {
    const c = await h.createAccount({ username: 'exp3', planPreset: 'regular', activationMode: 'immediate' });
    const cl = h.client();
    await cl.login('exp3', c.password);
    const state = createInitialState(GAME_RULES);
    expect((await cl.post('/api/engine/recommend', request('engine_a', state, '7'))).status).toBe(200);
    await h.db.pool.query(`update app.accounts set expires_at = now() - interval '1 second' where username = 'exp3'`);
    const r = await cl.post('/api/engine/recommend', request('engine_a', state, '7'));
    expect(r.status).toBe(403);
    expect(r.body['code']).toBe('ACCESS_EXPIRED');
    const hb = await cl.post('/api/presence/heartbeat', { tabId: 'tab_1', visible: true, view: 'game' });
    expect((hb.body['access'] as { status: string }).status).toBe('expired');
    const me = await cl.get('/api/me');
    expect((me.body['access'] as { status: string }).status).toBe('expired');
  });

  it('a result computed while access expired (or the session was revoked) is withheld', async () => {
    // a pool whose computation waits until the test releases it
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow = new EnginePool({ workers: 0 });
    const inline = new EnginePool({ workers: 0 });
    slow.run = async (job, key) => {
      await gate;
      return inline.run(job, key);
    };
    const h2 = await createHarness({ engines: slow, db: h.db });
    try {
      const c = await h2.createAccount({ username: 'slowpoke', planPreset: 'regular', activationMode: 'immediate' });
      const cl = h2.client();
      await cl.login('slowpoke', c.password);
      const state = createInitialState(GAME_RULES);
      const pending = cl.post('/api/engine/recommend', request('engine_a', state, '7'));
      await new Promise((r) => setTimeout(r, 50));
      await h2.db.pool.query(`update app.accounts set expires_at = now() - interval '1 second' where username = 'slowpoke'`);
      release();
      const r = await pending;
      expect(r.status).toBe(403);
      expect(r.body['code']).toBe('ACCESS_EXPIRED');

      // same with a revoked session
      await h2.db.pool.query(`update app.accounts set expires_at = now() + interval '1 hour' where username = 'slowpoke'`);
      let release2: () => void = () => undefined;
      const gate2 = new Promise<void>((resolve) => (release2 = resolve));
      slow.run = async (job, key) => {
        await gate2;
        return inline.run(job, key);
      };
      const pending2 = cl.post('/api/engine/recommend', request('engine_a', state, '7'));
      await new Promise((r) => setTimeout(r, 50));
      const acc = await h2.repo.getAccountByUsername('slowpoke');
      await h2.repo.revokeAllSessions(acc!.id, 'test');
      release2();
      const r2 = await pending2;
      expect(r2.status).toBe(401);
    } finally {
      await h2.close();
      await inline.close();
    }
  });

  it('refuses impossible positions', async () => {
    const c = await h.createAccount({ username: 'bad', planPreset: 'regular', activationMode: 'immediate' });
    const cl = h.client();
    await cl.login('bad', c.password);
    const state = createInitialState(GAME_RULES);
    const r = await cl.post('/api/engine/recommend', request('engine_a', { ...state, remainingDeck: [9, 4, 4, 4, 4, 4, 4, 4, 4, 16] }, '7'));
    expect(r.status).toBe(400);
    const r2 = await cl.post('/api/engine/recommend', request('engine_a', { ...state, remainingDeck: [0, 4, 4, 4, 4, 4, 4, 4, 4, 16], cardsProcessed: 4 }, 'A'));
    expect(r2.status).toBe(400);
  });
});

describe('equivalence with the in-process engine', () => {
  it('the server path recommends exactly what createOptimalRecommender recommends on the same positions (engine A, the app’s live configuration, equal budgets)', async () => {
    // A generous equal budget on both sides: the deadline then never cuts a depth, so the deepening ends on the schedule
    // and both paths are deterministic. Production uses ENGINE_TIME_BUDGET_MS / ENGINE_ENDGAME_BUDGET_MS.
    const reference = createOptimalRecommender({ model: optimalModel(), rules: GAME_RULES, search: OPTIMAL_LIVE_SEARCH, timeBudgetMs: 1500, precomputed: () => null });
    let agreements = 0;
    let decisions = 0;
    for (let g = 0; g < 3; g++) {
      const deck = shuffledDeck(createRng(777_000 + g), GAME_RULES);
      let state = createInitialState(GAME_RULES);
      for (const card of deck) {
        if (state.gameOver) break;
        const ref = reference(state, card);
        const srv = compute({ engine: 'engine_a', state: dto(state), card, knownNext: null, recovery: null, timeBudgetMs: 1500, endgameBudgetMs: 1500 });
        decisions++;
        const refHold = ref.move.type === 'HOLD_AND_PLAY' ? ref.move.holdColumn : null;
        if (srv.action === (ref.move.type === 'HOLD_AND_PLAY' ? 'HOLD_AND_PLAY' : 'PLAY') && srv.column === ref.move.column && srv.holdColumn === refHold) agreements++;
        const applied = applyCard(state, card, ref.move, {}, GAME_RULES);
        if (!applied.ok) throw new Error(applied.error.message);
        state = applied.state;
      }
    }
    expect(decisions).toBeGreaterThan(100);
    expect(agreements).toBe(decisions);
  });
});

export type { Client };
