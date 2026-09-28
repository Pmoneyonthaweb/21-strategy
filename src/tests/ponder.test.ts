/**
 * BACKGROUND PONDERING: keys identify the exact decision, the worker's steps produce what the live
 * engine would accept, stale results can never be applied (undo, correction, manual STAY, new game,
 * older requests), and a broken or absent worker changes nothing but speed.
 */
import { describe, expect, it } from 'vitest';
import type { GameState, Rank } from '../types/game';
import { GAME_RULES, withRules } from '../config/gameRules';
import { optimalModel } from '../config/optimalEngine';
import { createRng, rankAt, rankIndex, shuffledDeck } from '../engine/cards';
import { compactFromGame, enumerateMoves, getCompactRules, moveHold, moveTarget } from '../engine/compactGame';
import { PonderCache, ponderKey, ponderSignature, ponderStateKey, ponderSteps, toPonderState, fromPonderState, wantsPonder } from '../engine/ponderCore';
import { correctLastCard, createSession, enterCard, holdColumn, newGame, undo, type SessionState } from '../engine/session';
import { recommendMove } from '../engine/strategyEngine';
import { createSearchV2, OPTIMAL_ENDGAME_CARDS, OPTIMAL_LIVE_SEARCH, OPTIMAL_PONDER_SEARCH, OPTIMAL_SIM_SEARCH, OPTIMAL_WORKER_SEARCH, type SearchConfig } from '../engine/strategyEngineV2';
import type { PrecomputedSearch } from '../engine/strategyEngineV2Live';
import { loadValueModel } from '../engine/valueModel';
import { createOptimalRecommender } from '../engine/optimalRecommender';
import { PonderClient, type PonderWorkerLike } from '../hooks/ponderClient';
import type { PonderRequest, PonderResponse } from '../workers/ponderProtocol';
import { STRATEGY_MODELS } from '../strategies/index';
import { applyCard } from '../engine/gameEngine';
import { syntheticState } from './testUtils';

const cr = getCompactRules(GAME_RULES);
const model = optimalModel();
/** Small budget so the tests stay fast; the code path is the production one. */
const TEST_PONDER: SearchConfig = { ...OPTIMAL_PONDER_SEARCH, nodeBudget: 1500 };
const fast = (state: GameState, card: Rank) => recommendMove(state, card, { engine: 'fast' });

/** A session after `k` cards of a fixed deck, played by the fast heuristic. */
function sessionAfter(k: number): { session: SessionState; next: Rank[] } {
  const order: Rank[] = [];
  const deck = [...GAME_RULES.deckComposition];
  // deterministic interleaving of the ranks (no shuffling needed for these tests)
  let r = 0;
  while (order.length < 52) {
    if (deck[r]! > 0) {
      deck[r]!--;
      order.push(rankAt(r));
    }
    r = (r + 7) % 10;
  }
  let session = createSession();
  for (let i = 0; i < k; i++) session = enterCard(session, order[i]!, fast);
  return { session, next: order.slice(k) };
}

/**
 * A session after `k` cards of a SHUFFLED deck (seeded), played by the fast heuristic: real mixed late positions (the
 * interleaved deck above ends in twelve tens). The first seed whose game is still running is used.
 */
function shuffledSessionAfter(k: number): { session: SessionState; next: Rank[] } {
  for (let seed = 1; seed < 50; seed++) {
    const order = shuffledDeck(createRng(seed));
    let session = createSession();
    for (let i = 0; i < k; i++) session = enterCard(session, order[i]!, fast);
    if (!session.game.gameOver && session.game.remainingDeck.filter((c) => c > 0).length >= 3) return { session, next: order.slice(k) };
  }
  throw new Error('no running game found');
}

class FakeWorker implements PonderWorkerLike {
  sent: PonderRequest[] = [];
  terminated = false;
  onmessage: ((e: MessageEvent<PonderResponse>) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  onmessageerror: ((e: unknown) => void) | null = null;
  postMessage(msg: PonderRequest): void {
    this.sent.push(msg);
  }
  terminate(): void {
    this.terminated = true;
  }
  reply(msg: PonderResponse): void {
    this.onmessage?.({ data: msg } as MessageEvent<PonderResponse>);
  }
  lastPonder(): Extract<PonderRequest, { type: 'ponder' }> {
    const m = [...this.sent].reverse().find((x) => x.type === 'ponder');
    if (!m || m.type !== 'ponder') throw new Error('no ponder request');
    return m;
  }
}

/** What the worker would compute for (state, card), with the test budget. */
function computeFor(game: GameState, card: Rank): PrecomputedSearch {
  const searcher = createSearchV2(loadValueModel(model), cr, TEST_PONDER);
  const s = compactFromGame(game, null, GAME_RULES);
  for (const step of ponderSteps(searcher, s)) if (step.rank === rankIndex(card)) return step.precomputed;
  throw new Error('no step for that card');
}

describe('ponder keys', () => {
  it('every position field, the card, the model, the rules and the search configuration change the key', () => {
    const { session } = sessionAfter(14);
    const sig = ponderSignature(model, GAME_RULES, OPTIMAL_PONDER_SEARCH);
    const s = compactFromGame(session.game, null, GAME_RULES);
    const base = ponderStateKey(sig, s);
    const variants = [
      () => (s.cols[0] = s.cols[0] === 0 ? 81 : 0),
      () => ((s.cols[1] = s.cols[0]!), (s.cols[0] = 0)),
      () => (s.deck[3] = s.deck[3]! + 1),
      () => (s.n = s.n + 1),
      () => (s.holds = s.holds - 1),
      () => (s.holdsUsed = s.holdsUsed + 1),
      () => (s.busts = s.busts + 1),
      () => (s.streak = s.streak + 1),
      () => (s.score = s.score + 250),
    ];
    const seen = new Set([base]);
    for (const change of variants) {
      const saved = toPonderState(s);
      change();
      const k = ponderStateKey(sig, s);
      expect(seen.has(k)).toBe(false);
      seen.add(k);
      fromPonderState(saved, s);
      expect(ponderStateKey(sig, s)).toBe(base);
    }
    expect(ponderKey(base, 3)).not.toBe(ponderKey(base, 4));
    const other = STRATEGY_MODELS['streak-chain-v1']!;
    expect(ponderSignature(other, GAME_RULES, OPTIMAL_PONDER_SEARCH)).not.toBe(sig);
    expect(ponderSignature(model, withRules({ streakBeyondTable: 'ZERO' }), OPTIMAL_PONDER_SEARCH)).not.toBe(sig);
    expect(ponderSignature(model, GAME_RULES, { ...OPTIMAL_PONDER_SEARCH, nodeBudget: 1 })).not.toBe(sig);
    expect(ponderSignature(model, withRules({}), OPTIMAL_PONDER_SEARCH)).toBe(sig);
    // phase 15: the exact solver's research reductions are part of the signature (JSON of the whole configuration, the
    // endgame included), so a reduced worker's results can never answer for production's; production does not carry the key
    const workerSig = ponderSignature(model, GAME_RULES, OPTIMAL_WORKER_SEARCH);
    expect(workerSig).not.toContain('reductions');
    const reduced = ponderSignature(model, GAME_RULES, { ...OPTIMAL_WORKER_SEARCH, endgame: { ...OPTIMAL_WORKER_SEARCH.endgame!, reductions: true } });
    expect(reduced).not.toBe(workerSig);
    expect(reduced).toContain('"reductions":true');
  });

  it('the worker takes every position with a decision still to come – the exact-endgame window included (phase 13)', () => {
    const s = compactFromGame(sessionAfter(14).session.game, null, GAME_RULES);
    expect(wantsPonder(s)).toBe(true);
    s.n = OPTIMAL_ENDGAME_CARDS;
    expect(wantsPonder(s)).toBe(true);
    s.n = 2;
    expect(wantsPonder(s)).toBe(true);
    s.n = 1;
    expect(wantsPonder(s)).toBe(false);
  });

  it('the worker configuration is the benchmarked pre-search plus the 12-card exact endgame, and the client signs with it', () => {
    expect(OPTIMAL_WORKER_SEARCH).toEqual({ ...OPTIMAL_PONDER_SEARCH, endgame: { maxCards: OPTIMAL_ENDGAME_CARDS, maxExpanded: OPTIMAL_WORKER_SEARCH.endgame!.maxExpanded } });
    expect(OPTIMAL_WORKER_SEARCH.endgame!.maxCards).toBe(OPTIMAL_SIM_SEARCH.endgame!.maxCards);
    expect(OPTIMAL_WORKER_SEARCH.endgame!.maxExpanded).toBeGreaterThanOrEqual(OPTIMAL_SIM_SEARCH.endgame!.ponderExpanded!);
    // the client's key must be the worker's: a result computed under another configuration can never match
    const w = new FakeWorker();
    const client = new PonderClient(() => w);
    const { session, next } = sessionAfter(15);
    client.request(session.game);
    const req = w.lastPonder();
    const pre = computeFor(session.game, next[0]!);
    w.reply({ type: 'result', id: req.id, rank: rankIndex(next[0]!), precomputed: pre });
    expect(client.lookup(session.game, next[0]!)).toEqual(pre);
  });
});

describe('PonderCache', () => {
  const pc = (depth: number, nodes: number): PrecomputedSearch => ({ moves: [0], values: [depth], depth, nodes, timeMs: 1 });
  it('is bounded and keeps the deeper result for a key', () => {
    const c = new PonderCache(3);
    c.set('a', pc(2, 100));
    c.set('a', pc(1, 5000));
    expect(c.get('a')!.depth).toBe(2);
    c.set('a', pc(3, 10));
    expect(c.get('a')!.depth).toBe(3);
    // an exact result beats any search result, however deep, and is never replaced by one
    c.set('a', { ...pc(1, 1), exact: true });
    expect(c.get('a')!.exact).toBe(true);
    c.set('a', pc(9, 1_000_000));
    expect(c.get('a')!.exact).toBe(true);
    expect(c.get('a')!.depth).toBe(1);
    c.set('b', pc(1, 1));
    c.set('c', pc(1, 1));
    c.set('d', pc(1, 1));
    expect(c.size).toBe(3);
    expect(c.get('a')).toBeNull();
    c.clear();
    expect(c.size).toBe(0);
  });
});

describe('ponderSteps', () => {
  it('yields, per rank, the engine\'s own move list and the values a fresh identical search computes', () => {
    const { session } = sessionAfter(16);
    const s = compactFromGame(session.game, null, GAME_RULES);
    const searcher = createSearchV2(loadValueModel(model), cr, TEST_PONDER);
    const steps = [...ponderSteps(searcher, s)];
    expect(steps.length).toBeGreaterThan(3);
    // most copies first
    for (let i = 1; i < steps.length; i++) expect(s.deck[steps[i - 1]!.rank]!).toBeGreaterThanOrEqual(s.deck[steps[i]!.rank]!);
    const buf = new Int32Array(64);
    for (const st of steps) {
      const after = compactFromGame(session.game, rankAt(st.rank), GAME_RULES);
      const k = enumerateMoves(after, st.rank, 3, cr, buf);
      expect(st.precomputed.moves).toEqual(Array.from(buf.subarray(0, k)));
      expect(Array.from(st.precomputed.values).every((v) => Number.isFinite(v) && v > session.game.currentScore - 1)).toBe(true);
      expect(st.precomputed.depth).toBeGreaterThanOrEqual(1);
    }
    // the first rank is searched with a cold table: identical to a fresh searcher with the same configuration
    const first = steps[0]!;
    const fresh = createSearchV2(loadValueModel(model), cr, TEST_PONDER);
    const root = compactFromGame(session.game, rankAt(first.rank), GAME_RULES);
    const res = fresh.search(root, first.rank, Int32Array.from(first.precomputed.moves), Infinity, TEST_PONDER.nodeBudget);
    expect(Array.from(res.values)).toEqual(first.precomputed.values);
    // the state object is not modified
    expect(ponderStateKey('x', s)).toBe(ponderStateKey('x', compactFromGame(session.game, null, GAME_RULES)));
  });
});

describe('ponderSteps inside the exact-endgame window (phase 13)', () => {
  it('yields the pre-search of every rank first, then the exact solver\'s values flagged exact; the live path takes those as the EXACT endgame without solving on the input path', () => {
    // 6 cards left: a cold exact solve is instant, so the test is deterministic and fast
    const { session, next } = shuffledSessionAfter(46);
    const s = compactFromGame(session.game, null, GAME_RULES);
    expect(s.n).toBe(6);
    const worker = createSearchV2(loadValueModel(model), cr, OPTIMAL_WORKER_SEARCH);
    const all = [...ponderSteps(worker, s)];
    const plain = all.filter((st) => !st.precomputed.exact);
    const steps = all.filter((st) => st.precomputed.exact);
    // every rank with a choice: one pre-search step first, then one exact step
    expect(plain.length).toBeGreaterThan(0);
    expect(steps.map((st) => st.rank)).toEqual(plain.map((st) => st.rank));
    expect(all.indexOf(steps[0]!)).toBeGreaterThanOrEqual(plain.length);
    const fresh = createSearchV2(loadValueModel(model), cr, OPTIMAL_SIM_SEARCH);
    for (const st of steps) {
      expect(st.precomputed.exact).toBe(true);
      expect(st.precomputed.depth).toBe(s.n);
      const after = compactFromGame(session.game, rankAt(st.rank), GAME_RULES);
      const exact = fresh.solveEndgame(after, st.rank, Int32Array.from(st.precomputed.moves), Infinity);
      expect(exact).not.toBeNull();
      expect(Array.from(st.precomputed.values)).toEqual(Array.from(exact!));
    }
    // the live path: an exact pre-search is the exact endgame (source "endgame", exact), with the worker's telemetry
    const card = next[0]!;
    const step = steps.find((x) => x.rank === rankIndex(card));
    if (step) {
      const rec = recommendMove(session.game, card, { engine: 'v2', model, precomputed: step.precomputed, search: OPTIMAL_LIVE_SEARCH, timeBudgetMs: 0 });
      expect(rec.search?.source).toBe('endgame');
      expect(rec.search?.exact).toBe(true);
      expect(rec.search?.nodes).toBe(step.precomputed.nodes);
      let best = 0;
      for (let i = 1; i < step.precomputed.values.length; i++) if (step.precomputed.values[i]! > step.precomputed.values[best]!) best = i;
      expect(rec.value).toBeCloseTo(step.precomputed.values[best]!, 6);
    }
    // outside the window nothing is flagged exact and the values are the plain pre-search's
    const early = compactFromGame(sessionAfter(16).session.game, null, GAME_RULES);
    for (const st of ponderSteps(worker, early)) expect(st.precomputed.exact).toBeUndefined();
  });

  it('with the budget spent, the remaining ranks fall back to the ordinary pre-search (nothing is flagged exact)', () => {
    const { session } = shuffledSessionAfter(40); // 12 cards left: inside the window, several ranks still to come
    const s = compactFromGame(session.game, null, GAME_RULES);
    expect(s.n).toBe(OPTIMAL_ENDGAME_CARDS);
    // a 5-state budget cannot solve 11 cards (the solver checks its budget from 4 cards up); the pre-search keeps its budget
    const tiny = createSearchV2(loadValueModel(model), cr, { ...OPTIMAL_WORKER_SEARCH, endgame: { maxCards: OPTIMAL_ENDGAME_CARDS, maxExpanded: 5 } });
    const steps = [...ponderSteps(tiny, s)];
    expect(steps.length).toBeGreaterThan(1);
    expect(steps.every((st) => st.precomputed.exact === undefined && st.precomputed.depth >= 1)).toBe(true);
    // the pre-search of every rank came out regardless of the solver's failure
    expect(new Set(steps.map((st) => st.rank)).size).toBe(steps.length);
    // the solver was tried once (the likeliest rank), the position's budget was then spent, and no rank was solved
    expect(tiny.endgameStats.decisions).toBe(1);
    expect(tiny.endgameStats.solved).toBe(0);
  });
});

describe('the shipped pre-search takes the benchmarked decisions of the promoted engine', () => {
  it('for every rank, the move the live path picks from the pre-search is the move the benchmark engine `optimal` plays', () => {
    // the benchmark engine = the worker configuration with the simulation's endgame budgets (identical outside the window)
    const bench = createSearchV2(loadValueModel(model), cr, OPTIMAL_SIM_SEARCH);
    const worker = createSearchV2(loadValueModel(model), cr, OPTIMAL_WORKER_SEARCH);
    let compared = 0;
    for (const k of [12, 20, 28]) {
      const { session } = sessionAfter(k);
      if (session.game.gameOver) continue;
      const s = compactFromGame(session.game, null, GAME_RULES);
      for (const step of ponderSteps(worker, s)) {
        const after = compactFromGame(session.game, rankAt(step.rank), GAME_RULES);
        const expected = bench.chooseForSimulation(after, step.rank);
        // the live path picks with the same tie-break the benchmark uses
        const picked = step.precomputed.moves[worker.pickBest(after, step.rank, step.precomputed.moves, step.precomputed.values)];
        expect(picked).toBe(expected);
        compared++;
      }
    }
    expect(compared).toBeGreaterThan(10);
  });

  it('the benchmark engine `optimal` is exactly `p4` with the 12-card exact endgame and the phase-14 safety policy everywhere; `optimal7` / `p4open` are the frozen open configuration, `optimal6` the historical one', async () => {
    const { engineSpec } = await import('../../scripts/engines');
    const { SAFE_STREAK, OPEN_STREAK, SAFE_EVERYWHERE, OPTIMAL_ENDGAME_CARDS } = await import('../engine/strategyEngineV2');
    const norm = (x: object) => JSON.stringify(Object.fromEntries(Object.entries(x).sort()));
    const p4 = engineSpec('p4').search!;
    expect(OPTIMAL_ENDGAME_CARDS).toBe(12);
    const eg = { ...p4.endgame!, maxCards: OPTIMAL_ENDGAME_CARDS };
    expect(norm(engineSpec('optimal').search!)).toBe(norm({ ...p4, ...SAFE_EVERYWHERE, endgameTarget: { score: 9000, bonus: 1500 }, endgame: eg }));
    expect(norm(engineSpec('safectl@tbonus=1500').search!)).toBe(norm(engineSpec('optimal').search!));
    expect(norm(engineSpec('safectl').search!)).toBe(norm({ ...p4, ...SAFE_EVERYWHERE, endgame: eg }));
    expect(norm(engineSpec('optimal7').search!)).toBe(norm({ ...p4, ...OPEN_STREAK, endgame: eg }));
    expect(norm(engineSpec('p4open').search!)).toBe(norm(engineSpec('optimal7').search!));
    expect(norm(engineSpec('optimal6').search!)).toBe(norm({ ...p4, ...SAFE_STREAK, endgameSafeOnly: false, endgame: eg }));
    expect(engineSpec('optimal').policyRules).toBeUndefined();
    expect(engineSpec('p4').policyRules).toBeUndefined();
    expect(engineSpec('optimal').model!.name).toBe(model.name);
  });

});

describe('the live engine and a pre-search', () => {
  it('uses a matching pre-search (source "ponder", its best move) and ignores a mismatching one', () => {
    const { session, next } = sessionAfter(15);
    const card = next[0]!;
    const pre = computeFor(session.game, card);
    const rec = recommendMove(session.game, card, { engine: 'v2', model, precomputed: pre, search: OPTIMAL_LIVE_SEARCH });
    expect(rec.search?.source).toBe('ponder');
    let best = 0;
    for (let i = 1; i < pre.values.length; i++) if (pre.values[i]! > pre.values[best]!) best = i;
    const m = pre.moves[best]!;
    expect(rec.move.column).toBe(moveTarget(m));
    expect(rec.move.type === 'HOLD_AND_PLAY' ? rec.move.holdColumn : -1).toBe(moveHold(m));
    // wrong length / different move codes / NaN: not used
    for (const bad of [
      { ...pre, moves: Array.from(pre.moves).slice(1), values: Array.from(pre.values).slice(1) },
      { ...pre, moves: Array.from(pre.moves, (x) => x + 1) },
      { ...pre, values: Array.from(pre.values, () => NaN) },
      { ...pre, depth: 0 },
    ]) {
      const r2 = recommendMove(session.game, card, { engine: 'v2', model, precomputed: bad, search: OPTIMAL_LIVE_SEARCH });
      expect(r2.search?.source).not.toBe('ponder');
    }
  });
});

describe('PonderClient', () => {
  function started(k = 15) {
    const w = new FakeWorker();
    const client = new PonderClient(() => w);
    const { session, next } = sessionAfter(k);
    client.request(session.game);
    return { w, client, session, next };
  }

  it('posts the position, stores results of the current request and answers lookups for exactly that decision', () => {
    const { w, client, session, next } = started();
    const req = w.lastPonder();
    expect(fromPonderState(req.state).n).toBe(52 - 15);
    const card = next[0]!;
    const pre = computeFor(session.game, card);
    expect(client.lookup(session.game, card)).toBeNull(); // nothing arrived yet
    w.reply({ type: 'result', id: req.id, rank: rankIndex(card), precomputed: pre });
    expect(client.lookup(session.game, card)).toEqual(pre);
    const other = (['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'] as const).find((c) => c !== card && session.game.remainingDeck[rankIndex(c)]! > 0)!;
    expect(client.lookup(session.game, other)).toBeNull();
    // the production recommender takes it through the hook
    const rec = createOptimalRecommender({ precomputed: (g, c) => client.lookup(g, c) })(session.game, card);
    expect(rec.search?.source).toBe('ponder');
    expect(client.stats().hits).toBeGreaterThanOrEqual(2);
  });

  it('drops results of an older request', () => {
    const { w, client, session, next } = started();
    const oldId = w.lastPonder().id;
    const card = next[0]!;
    const s1 = enterCard(session, card, fast);
    client.request(s1.game);
    expect(w.lastPonder().id).toBeGreaterThan(oldId);
    // a result of the older request arrives late: dropped, even for a rank the new position also has
    w.reply({ type: 'result', id: oldId, rank: rankIndex(next[1]!), precomputed: computeFor(session.game, card) });
    expect(client.lookup(s1.game, next[1]!)).toBeNull();
    expect(client.stats().results).toBe(0);
  });

  it('a result that IS cached for the current position never applies after undo, correction, manual STAY or a new game', () => {
    const { w, client, session, next } = started(10); // after card 11 a STAY is still available on this deck
    const s1 = enterCard(session, next[0]!, fast);
    client.request(s1.game);
    const id = w.lastPonder().id;
    // cache a result for EVERY rank of the current position (s1)
    const searcher = createSearchV2(loadValueModel(model), cr, TEST_PONDER);
    for (const step of ponderSteps(searcher, compactFromGame(s1.game, null, GAME_RULES))) w.reply({ type: 'result', id, rank: step.rank, precomputed: step.precomputed });
    const ranks = (['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'] as const).filter((c) => (s1.game.remainingDeck[rankIndex(c)] ?? 0) > 0);
    // sanity: the cache really answers for s1 itself (otherwise the checks below would be vacuous)
    const answered = ranks.filter((c) => client.lookup(s1.game, c) !== null);
    expect(answered.length).toBeGreaterThan(3);

    const changed: { what: string; game: GameState }[] = [{ what: 'undo', game: undo(s1).game }];
    const lastMove = s1.game.actionHistory[s1.game.actionHistory.length - 1]!;
    const played = lastMove.kind === 'CARD' ? lastMove.actualMove.column : -1;
    const correction = [0, 1, 2, 3].filter((c) => c !== played).map((c) => correctLastCard(s1, { type: 'PLAY', column: c })).find((x) => !x.lastError);
    if (correction) changed.push({ what: 'correction', game: correction.game });
    expect(s1.game.holdsRemaining).toBeGreaterThan(0);
    const stay = [0, 1, 2, 3].filter((c) => s1.game.columns[c]!.length > 0).map((c) => holdColumn(s1, c)).find((x) => !x.lastError);
    if (stay) changed.push({ what: 'manual STAY', game: stay.game });
    changed.push({ what: 'new game', game: newGame(s1).game });
    expect(changed.map((c) => c.what)).toEqual(['undo', 'correction', 'manual STAY', 'new game']);
    for (const { game } of changed) {
      for (const c of answered) if ((game.remainingDeck[rankIndex(c)] ?? 0) > 0) expect(client.lookup(game, c)).toBeNull();
    }
    // …while the cache still answers for s1 (nothing was cleared: the KEY is what protects the other positions)
    expect(client.lookup(s1.game, answered[0]!)).not.toBeNull();
  });

  it('an "error" message, a worker error event or a throwing factory switch pondering off; play is unaffected', () => {
    const a = started();
    a.w.reply({ type: 'error', message: 'boom' });
    expect(a.w.terminated).toBe(true);
    expect(a.client.stats().available).toBe(false);
    a.client.request(a.session.game);
    expect(a.client.lookup(a.session.game, a.next[0]!)).toBeNull();

    const b = started();
    b.w.onerror?.(new Error('script failed to load'));
    expect(b.client.stats().available).toBe(false);

    const c = new PonderClient(() => {
      throw new Error('no workers here');
    });
    const { session, next } = sessionAfter(15);
    expect(() => c.request(session.game)).not.toThrow();
    expect(c.lookup(session.game, next[0]!)).toBeNull();
    const rec = createOptimalRecommender({ precomputed: (g, card) => c.lookup(g, card) })(session.game, next[0]!);
    expect(rec.search?.source).toBe('search');
  });

  it('works in an environment without Worker (Node): no throw, no results', () => {
    const client = new PonderClient();
    const { session, next } = sessionAfter(15);
    expect(() => client.request(session.game)).not.toThrow();
    expect(client.lookup(session.game, next[0]!)).toBeNull();
  });

  it('asks the worker inside the exact-endgame range too (phase 13), but not after the game', () => {
    const w = new FakeWorker();
    const client = new PonderClient(() => w);
    const { session } = sessionAfter(43);
    expect(session.game.remainingDeck.reduce((a, b) => a + b, 0)).toBe(9);
    client.request(session.game);
    expect(w.sent.some((m) => m.type === 'ponder')).toBe(true);
    expect(fromPonderState(w.lastPonder().state).n).toBe(9);
    // game over on the 3rd bust with most of the deck left
    const over = applyCard(syntheticState(['T,T', 'T,9', 'T,8', 'T,7'], { holds: 0, busts: 2 }), '5', { type: 'PLAY', column: 0 }, {}, GAME_RULES);
    if (!over.ok) throw new Error(over.error.message);
    expect(over.state.gameOver).toBe(true);
    expect(over.state.remainingDeck.reduce((a, b) => a + b, 0)).toBeGreaterThan(10);
    const before = w.sent.length;
    client.request(over.state);
    expect(w.sent.slice(before).some((m) => m.type === 'ponder')).toBe(false);
  });
});
