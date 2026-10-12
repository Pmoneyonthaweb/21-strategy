/**
 * 21 Blitz UNDO RELIABILITY (2026-10-12): the three defects of the engine audit (product-audit/report/02-undo-results.md
 * §5–§6, 04-regressions-stress.md §3.4) and their repairs.
 *
 *  1. Game Undo state (session): the written one-step model is enforced – a second consecutive Undo is refused until
 *     another placement; the restored position is exact; the observed next card never goes stale; the app's input
 *     correction stays a separate thing; the guard survives save / reload and old saves still load.
 *  2. Simulator accounting: a recovery's re-placement is tallied exactly once and its column is recorded in the trace
 *     (audit fixtures undo-final-0287 / -0985 under the original simulator configuration).
 *  3. Bounded live recovery: one shared deadline / node / state budget; exhaustion returns no offer and leaves the
 *     session and the searcher intact.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { CardMove, GameState, Rank, Recommendation } from '../types/game';
import { BLITZ_RULES } from '../config/blitzRules';
import { BLITZ_LIVE_SEARCH, BLITZ_RECOVERY_BUDGET, BLITZ_SIM_SEARCH, blitzEvaluator, undoReplaceCostPoints } from '../config/blitzEngine';
import { PRESETS } from '../config/presets';
import { createOptimalRecommender } from '../engine/optimalRecommender';
import { rankIndex } from '../engine/cards';
import { compactFromGame, encodeMove, getCompactRules, moveTarget } from '../engine/compactGame';
import { createSearchV2, createSharedBudget } from '../engine/strategyEngineV2';
import { emptyRecoveryTelemetry, planUndoRecoveryLive } from '../engine/strategyEngineV2Live';
import { loadValueModel } from '../engine/valueModel';
import { DEFAULT_BLITZ_SIM, planUndoRecovery, simulateBlitzGame, type BlitzSimConfig, type BlitzTraceStep } from '../engine/blitzPlanning';
import {
  acceptRecovery,
  correctLastCard,
  createSession,
  deserializeSession,
  enterCard,
  gameUndo,
  gameUndoTarget,
  serializeSession,
  setKnownNext,
  undo,
  undoSpent,
  type Recommender,
  type SessionState,
} from '../engine/session';
import { cards, must, play, stateWithColumns, syntheticState } from './testUtils';

const blitzRecommender: Recommender = createOptimalRecommender({ model: PRESETS.blitz.model, rules: BLITZ_RULES, search: PRESETS.blitz.liveSearch, timeBudgetMs: 15 });
const liveOptions = { model: PRESETS.blitz.model, rules: BLITZ_RULES, search: PRESETS.blitz.liveSearch } as const;

/** Two plain placements through the real engine (a 5 and an 8 never clear or bust on an empty board). */
function twoPlacements(): SessionState {
  let s = createSession(BLITZ_RULES);
  s = enterCard(s, '5', blitzRecommender, {}, BLITZ_RULES);
  s = enterCard(s, '8', blitzRecommender, {}, BLITZ_RULES);
  expect(s.lastError).toBeNull();
  expect(s.past.length).toBe(2);
  return s;
}

/** The audit's forced-bust board: lanes 20 / 20 / 19 / 12, the previous card (a 2) went to the 12-lane; a ten busts everywhere. */
const BEFORE_COLS = ['T,T', '9,9,2', 'T,9', '5,7'];
function forcedBustSession(): { before: GameState; session: SessionState } {
  const before = stateWithColumns(BEFORE_COLS, BLITZ_RULES);
  const g = must(before, '2', play(3), BLITZ_RULES);
  return { before, session: { ...createSession(BLITZ_RULES), game: g, past: [before] } };
}

// ---------------------------------------------------------------------------------------------------------------------
// 1. Game Undo state
// ---------------------------------------------------------------------------------------------------------------------
describe('game Undo: the one-step model (UNDO-3)', () => {
  it('refuses a second consecutive Undo until another placement is made, and leaves the session untouched when refusing', () => {
    const s = twoPlacements();
    expect(gameUndoTarget(s, BLITZ_RULES)).not.toBeNull();
    const u1 = gameUndo(s, BLITZ_RULES);
    expect(u1.lastError).toBeNull();
    expect(u1.game).toBe(s.past[1]);
    expect(undoSpent(u1)).toBe(true);
    expect(u1.undoSpentAt).toBe(1);
    // the second press: refused, nothing changes
    expect(gameUndoTarget(u1, BLITZ_RULES)).toBeNull();
    const u2 = gameUndo(u1, BLITZ_RULES);
    expect(u2.lastError?.code).toBe('INVALID_STATE');
    expect(u2.lastError?.message).toMatch(/UNDO ALREADY USED/);
    expect(u2.game).toBe(u1.game);
    expect(u2.past).toEqual(u1.past);
    expect(u2.knownNext ?? null).toBe(u1.knownNext ?? null);
    // another placement (the undone 8 re-entered) makes Undo available again
    const re = enterCard(u1, '8', blitzRecommender, {}, BLITZ_RULES);
    expect(re.lastError).toBeNull();
    expect(undoSpent(re)).toBe(false);
    expect(gameUndoTarget(re, BLITZ_RULES)).not.toBeNull();
    const u3 = gameUndo(re, BLITZ_RULES);
    expect(u3.lastError).toBeNull();
    expect(u3.game).toBe(u1.game);
    expect(gameUndo(u3, BLITZ_RULES).lastError?.message).toMatch(/UNDO ALREADY USED/);
  });

  it('restores the board, score, streak, lives and deck counts exactly', () => {
    // a 21 clears for 400 and starts a streak; the next card (a 4) is a plain placement that resets the streak
    let g = stateWithColumns(['T,5', '', '', ''], BLITZ_RULES);
    g = must(g, '6', play(0), BLITZ_RULES);
    expect(g.currentScore).toBe(400);
    expect(g.currentStreak).toBe(1);
    const before = g;
    const s0: SessionState = { ...createSession(BLITZ_RULES), game: g, past: [] };
    const s1 = enterCard(s0, '4', blitzRecommender, {}, BLITZ_RULES);
    expect(s1.lastError).toBeNull();
    expect(s1.game.currentStreak).toBe(0);
    expect(s1.game.remainingDeck[rankIndex('4')]).toBe(before.remainingDeck[rankIndex('4')]! - 1);
    const u = gameUndo(s1, BLITZ_RULES);
    expect(u.lastError).toBeNull();
    expect(u.game).toBe(before);
    expect(u.game.columns).toEqual(before.columns);
    expect(u.game.currentScore).toBe(400);
    expect(u.game.currentStreak).toBe(1);
    expect(u.game.livesRemaining).toBe(before.livesRemaining);
    expect(u.game.remainingDeck).toEqual(before.remainingDeck);
    expect(u.game.cardsProcessed).toBe(before.cardsProcessed);
    expect(u.past).toEqual([]);
  });

  it('keeps the observed next card only while it can still be the card after the undone one (UNDO-3k)', () => {
    // the audit scenario: 5, 8, "next is a 9", Undo → the 8 is in hand and the 9 still follows it
    let s = twoPlacements();
    s = setKnownNext(s, '9', BLITZ_RULES);
    const u = gameUndo(s, BLITZ_RULES);
    expect(u.knownNext).toBe('9');
    // the second press – which would have put the 5 in hand with the 8 (not the 9) next – is refused
    expect(gameUndo(u, BLITZ_RULES).lastError?.message).toMatch(/UNDO ALREADY USED/);
    // the next recommendation is conditioned on the 9 exactly once, for the re-entered 8
    let seen: Rank | null | undefined;
    const spy: Recommender = (state, card, ctx) => {
      seen = ctx?.knownNext;
      return blitzRecommender(state, card, ctx);
    };
    const re = enterCard(u, '8', spy, {}, BLITZ_RULES);
    expect(seen).toBe('9');
    expect(re.knownNext ?? null).toBeNull();
    // same rank as the undone card: kept while a second copy remains (2 copies on the board → 2 left after the undo, 1 after the one in hand)
    const two = stateWithColumns(['3,3', '', '', ''], BLITZ_RULES);
    let t = { ...createSession(BLITZ_RULES), game: must(two, '3', play(1), BLITZ_RULES), past: [two] } as SessionState;
    t = setKnownNext(t, '3', BLITZ_RULES);
    expect(t.lastError).toBeNull();
    expect(gameUndo(t, BLITZ_RULES).knownNext).toBe('3');
    // …and dropped when the restored deck cannot deliver it after the card in hand (defensive: a stale marker is never advised on)
    const three = stateWithColumns(['3,3,3', '', '', ''], BLITZ_RULES);
    const stale: SessionState = { ...createSession(BLITZ_RULES), game: must(three, '3', play(1), BLITZ_RULES), past: [three], knownNext: '3' };
    const dropped = gameUndo(stale, BLITZ_RULES);
    expect(dropped.lastError).toBeNull();
    expect(dropped.knownNext ?? null).toBeNull();
  });

  it("the app's input correction is separate: correcting a typo made after a game Undo lands back on a spent position", () => {
    const u = gameUndo(twoPlacements(), BLITZ_RULES);
    expect(undoSpent(u)).toBe(true);
    const typo = enterCard(u, 'A', blitzRecommender, {}, BLITZ_RULES); // the player meant the 8
    expect(undoSpent(typo)).toBe(false);
    const corrected = undo(typo); // Backspace: the A was never played in the real game
    expect(corrected.game).toBe(u.game);
    expect(undoSpent(corrected)).toBe(true);
    expect(gameUndo(corrected, BLITZ_RULES).lastError?.message).toMatch(/UNDO ALREADY USED/);
    // moving the last card to another column is a correction too: the depth, and so the guard, is unchanged
    const moved = correctLastCard(typo, play(3), {}, BLITZ_RULES);
    expect(moved.lastError).toBeNull();
    expect(undoSpent(moved)).toBe(false);
    expect(gameUndoTarget(moved, BLITZ_RULES)).not.toBeNull();
  });

  it('keeps the existing limits: no Undo after a clear, a bust or the end of the game, spent or not', () => {
    const u = gameUndo(twoPlacements(), BLITZ_RULES);
    // a clear after the spent Undo: not undoable because it cleared (the one-step guard is no longer what refuses it)
    let c = stateWithColumns(['T,5', '', '', ''], BLITZ_RULES);
    const cBefore = c;
    c = must(c, '6', play(0), BLITZ_RULES);
    const cleared: SessionState = { ...u, game: c, past: [cBefore], undoSpentAt: null };
    expect(gameUndoTarget(cleared, BLITZ_RULES)).toBeNull();
    expect(gameUndo(cleared, BLITZ_RULES).lastError?.message).toMatch(/CANNOT UNDO THAT/);
    let b = stateWithColumns(['T,9', '', '', ''], BLITZ_RULES);
    const bBefore = b;
    b = must(b, '5', play(0), BLITZ_RULES);
    expect(gameUndoTarget({ ...createSession(BLITZ_RULES), game: b, past: [bBefore] }, BLITZ_RULES)).toBeNull();
    const over: SessionState = { ...createSession(BLITZ_RULES), game: { ...b, gameOver: true, gameOverReason: 'OUT_OF_LIVES' }, past: [bBefore] };
    expect(gameUndoTarget(over, BLITZ_RULES)).toBeNull();
  });

  it('the guard survives save / reload; sessions saved before the guard existed load with Undo available', () => {
    const u = gameUndo(twoPlacements(), BLITZ_RULES);
    const ser = serializeSession(u);
    expect(ser.undoSpentAt).toBe(1);
    const back = deserializeSession(JSON.parse(JSON.stringify(ser)), BLITZ_RULES)!;
    expect(back).not.toBeNull();
    expect(undoSpent(back)).toBe(true);
    expect(gameUndo(back, BLITZ_RULES).lastError?.message).toMatch(/UNDO ALREADY USED/);
    // an old save: no marker at all → the latest plain placement is undoable, as before
    const { undoSpentAt: _dropped, ...old } = ser;
    void _dropped;
    const legacy = deserializeSession(JSON.parse(JSON.stringify(old)), BLITZ_RULES)!;
    expect(legacy).not.toBeNull();
    expect(legacy.undoSpentAt).toBeNull();
    expect(undoSpent(legacy)).toBe(false);
    expect(gameUndoTarget(legacy, BLITZ_RULES)).not.toBeNull();
    // damaged markers are ignored, never trusted
    for (const bad of [99, -1, 1.5, 'x', {}] as unknown[]) {
      const d = deserializeSession({ ...ser, undoSpentAt: bad }, BLITZ_RULES)!;
      expect(d).not.toBeNull();
      expect(d.undoSpentAt).toBeNull();
    }
    // a marker that is no longer the current depth is kept (an input correction may bring the player back to it)
    const deeper = enterCard(back, '8', blitzRecommender, {}, BLITZ_RULES);
    const again = deserializeSession(serializeSession(deeper), BLITZ_RULES)!;
    expect(again.undoSpentAt).toBe(1);
    expect(undoSpent(again)).toBe(false);
    expect(undoSpent(undo(again))).toBe(true);
  });

  it('an accepted undo recovery marks the position the recovery undid into as spent, and leaves the new placement undoable', () => {
    const { before, session } = forcedBustSession();
    const next = enterCard(session, 'T', blitzRecommender, { verify: true, recovery: () => play(2) }, BLITZ_RULES);
    expect(next.recoveryOffer).not.toBeNull();
    const applied = acceptRecovery(next, blitzRecommender, { verify: true }, BLITZ_RULES);
    expect(applied.lastError).toBeNull();
    expect(applied.undoSpentAt).toBe(0);
    expect(undoSpent(applied)).toBe(false);
    expect(gameUndoTarget(applied, BLITZ_RULES)).not.toBeNull(); // the ten on the emptied lane is a plain placement
    // two input corrections back to `before`: that is where the game's Undo landed – spent
    const backToBefore = undo(undo(applied));
    expect(backToBefore.game).toBe(before);
    expect(undoSpent(backToBefore)).toBe(true);
    expect(gameUndo(backToBefore, BLITZ_RULES).lastError?.message).toMatch(/UNDO ALREADY USED/);
    // a spent position never gets a recovery offer either (the client could not perform the Undo)
    const spent = gameUndo(twoPlacements(), BLITZ_RULES);
    let asked = 0;
    const g2 = enterCard({ ...spent, game: session.game, past: [before], undoSpentAt: 1 }, 'T', blitzRecommender, { recovery: () => (asked++, play(2)) }, BLITZ_RULES);
    expect(asked).toBe(0);
    expect(g2.recoveryOffer ?? null).toBeNull();
    expect(g2.game.bustsUsed).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 2. Simulator accounting
// ---------------------------------------------------------------------------------------------------------------------
describe('simulator accounting after a recovery (FIXES.md F5)', () => {
  /** The audit's shipping arm `none`: recovery on, no peeks (product-audit/scripts/blitzRun.ts). */
  const ARM_NONE: BlitzSimConfig = { ...DEFAULT_BLITZ_SIM, peek: 'none', recovery: true };
  const FIXTURES = [
    { id: 'undo-final-0287', score: 8400, displayed: 9147, ptsHands: 6800, clears: 15 },
    { id: 'undo-final-0985', score: 7750, displayed: 8497, ptsHands: 6400, clears: 16 },
  ];
  it(
    'undo-final-0287 / -0985: hand points and clears count the re-placement once; the verified scores are unchanged; the trace records the re-placement column',
    () => {
      const file = JSON.parse(readFileSync('product-audit/decks/undo-final-1000.json', 'utf8')) as { decks: { id: string; ranks: number[] }[] };
      const search = createSearchV2(loadValueModel(blitzEvaluator().model), getCompactRules(BLITZ_RULES), BLITZ_SIM_SEARCH);
      for (const f of FIXTURES) {
        const deck = file.decks.find((d) => d.id === f.id)!;
        const trace: BlitzTraceStep[] = [];
        const r = simulateBlitzGame(Uint8Array.from(deck.ranks), search, ARM_NONE, trace);
        expect({ id: f.id, score: r.score, displayed: Math.round(r.displayed), ptsHands: r.ptsHands, clears: r.clears }).toEqual(f);
        expect(r.recoveries).toBe(1);
        const recovered = trace.filter((st) => st.recovered);
        expect(recovered).toHaveLength(1);
        expect(recovered[0]!.replaceMove).toBeDefined();
        expect(moveTarget(recovered[0]!.replaceMove!)).toBeGreaterThanOrEqual(0);
        expect(moveTarget(recovered[0]!.replaceMove!)).toBeLessThan(4);
        // steps without a recovery carry no re-placement field (old traces look the same: the field is optional)
        for (const st of trace) if (!st.recovered) expect('replaceMove' in st).toBe(false);
      }
    },
    180_000,
  );
  it('a trace written before the field existed is still a valid trace (the column is simply unknown)', () => {
    const old: BlitzTraceStep = { card: 9, known: -1, provisional: -1, move: 2, undo: false, recovered: true };
    expect(old.replaceMove).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 3. Bounded live recovery
// ---------------------------------------------------------------------------------------------------------------------
describe('bounded live recovery planner', () => {
  const cost = undoReplaceCostPoints();
  function acceptValueFor(g: GameState, card: Rank): number {
    const rec = blitzRecommender(g, card);
    expect(rec.bustClass).toBe('locally_forced_bust');
    return rec.value;
  }

  it('the production budget is 50 ms / 8,000 nodes / 40,000 states and the planner still finds the recovery', () => {
    expect(BLITZ_RECOVERY_BUDGET).toEqual({ deadlineMs: 50, nodes: 8_000, states: 40_000 });
    const { before, session } = forcedBustSession();
    const t = emptyRecoveryTelemetry();
    const plan = planUndoRecoveryLive(before, '2', play(3), 'T', acceptValueFor(session.game, 'T'), cost, { ...liveOptions, telemetry: t });
    expect(plan?.replace).toEqual(play(2));
    expect(t.completed).toBe(true);
    expect(t.exhausted).toBeNull();
    expect(t.alternatives).toBeGreaterThan(0);
    expect(t.nodesUsed).toBeLessThanOrEqual(BLITZ_RECOVERY_BUDGET.nodes); // an integer cap on nodes used, no granularity slack
    expect(t.statesUsed).toBeLessThanOrEqual(BLITZ_RECOVERY_BUDGET.states);
    expect(t.offered).toBe(true);
  });

  it('deadline exhaustion: no offer, nothing computed, the base recommendation (the bust) is kept and the session goes on', () => {
    const { before, session } = forcedBustSession();
    const t = emptyRecoveryTelemetry();
    const plan = planUndoRecoveryLive(before, '2', play(3), 'T', acceptValueFor(session.game, 'T'), cost, { ...liveOptions, budget: { deadlineMs: -1, nodes: 8_000, states: 40_000 }, telemetry: t });
    expect(plan).toBeNull();
    expect(t.exhausted).toBe('deadline');
    expect(t.completed).toBe(false);
    expect(t.nodesUsed).toBe(0);
    expect(t.statesUsed).toBe(0);
    // through the session, exactly as the app wires it
    const planner = (prevState: GameState, prevCard: Rank, prevMove: CardMove, rec: Recommendation): CardMove | null =>
      planUndoRecoveryLive(prevState, prevCard, prevMove, rec.incomingCard, rec.value, cost, { ...liveOptions, budget: { deadlineMs: -1, nodes: 8_000, states: 40_000 } })?.replace ?? null;
    const next = enterCard(session, 'T', blitzRecommender, { verify: true, recovery: planner }, BLITZ_RULES);
    expect(next.lastError).toBeNull();
    expect(next.recoveryOffer ?? null).toBeNull();
    expect(next.game.bustsUsed).toBe(1);
    expect(next.lastRecommendation?.action).toBe('BUST_ACCEPTED');
    expect(next.past.length).toBe(2);
    const after = enterCard(next, '3', blitzRecommender, { verify: true, recovery: planner }, BLITZ_RULES);
    expect(after.lastError).toBeNull();
    expect(after.past.length).toBe(3);
    expect(acceptRecovery(next, blitzRecommender, {}, BLITZ_RULES).lastError?.message).toMatch(/NO UNDO RECOVERY/);
  });

  it('node-budget exhaustion (outside the exact-endgame window): no offer; a small budget is a hard cap on the nodes used', () => {
    const { before, session } = forcedBustSession();
    const accept = acceptValueFor(session.game, 'T');
    const none = emptyRecoveryTelemetry();
    expect(planUndoRecoveryLive(before, '2', play(3), 'T', accept, cost, { ...liveOptions, budget: { deadlineMs: 1_000, nodes: 0, states: 40_000 }, telemetry: none })).toBeNull();
    expect(none.exhausted).toBe('nodes');
    expect(none.completed).toBe(false);
    expect(none.statesUsed).toBe(0);
    for (const nodes of [1, 7, 64, 200, 1_000]) {
      const t = emptyRecoveryTelemetry();
      planUndoRecoveryLive(before, '2', play(3), 'T', accept, cost, { ...liveOptions, budget: { deadlineMs: 1_000, nodes, states: 40_000 }, telemetry: t });
      expect(t.nodesUsed).toBeLessThanOrEqual(nodes);
      if (!t.completed) expect(t.exhausted).toBe('nodes');
      // (this board has ONE alternative, so the root-confidence rule ends the search on its own after depth 1 – a
      // budget of exactly 1 is then used up without any cap having stopped anything; the cap tests use positions with
      // several alternatives, see "exact caps and honest telemetry")
    }
  });

  it('state-budget exhaustion (inside the exact-endgame window): the solve stops, the bounded search takes what is left, and with nothing left there is no offer', () => {
    // 9 cards in the deck before the previous card: the 2 (previous), the ten (current), two 8s, two 9s, a 5 and three tens
    const prev = syntheticState(BEFORE_COLS, { remaining: { A: 0, '2': 1, '3': 0, '4': 0, '5': 1, '6': 0, '7': 0, '8': 2, '9': 2, T: 4, W: 0 } }, BLITZ_RULES);
    expect(prev.remainingDeck.reduce((a, b) => a + b, 0)).toBe(10);
    const g = must(prev, '2', play(3), BLITZ_RULES);
    // 1. a state budget of 1 and no search nodes (before anything has warmed the shared memo for this position): the
    //    solve is interrupted and nothing else may run → no offer
    const starved = emptyRecoveryTelemetry();
    const none = planUndoRecoveryLive(prev, '2', play(3), 'T', 0, cost, { ...liveOptions, budget: { deadlineMs: 1_000, nodes: 0, states: 1 }, telemetry: starved });
    expect(none).toBeNull();
    expect(starved.exhausted).toBe('states');
    expect(starved.completed).toBe(false);
    expect(starved.statesUsed).toBe(1); // an exact cap: the second state is refused before it is expanded
    expect(starved.offered).toBe(false);
    const rec = blitzRecommender(g, 'T');
    expect(rec.bustClass).toBe('locally_forced_bust');
    // 2. the same state budget with search nodes: the solve still stops first, the bounded search answers
    const fallback = emptyRecoveryTelemetry();
    const plan = planUndoRecoveryLive(prev, '2', play(3), 'T', rec.value, cost, { ...liveOptions, budget: { deadlineMs: 1_000, nodes: 8_000, states: 1 }, telemetry: fallback });
    expect(fallback.exhausted).toBe('states');
    expect(fallback.completed).toBe(true);
    expect(fallback.nodesUsed).toBeGreaterThan(0);
    expect(plan?.replace).toEqual(play(2));
    // 3. the production budget: the exact solver answers (every state it expands is charged to the budget)
    const full = emptyRecoveryTelemetry();
    const exact = planUndoRecoveryLive(prev, '2', play(3), 'T', rec.value, cost, { ...liveOptions, telemetry: full });
    expect(exact?.replace).toEqual(play(2));
    expect(full.completed).toBe(true);
    expect(full.exhausted).toBeNull();
    expect(full.nodesUsed).toBe(0);
    expect(full.statesUsed).toBeLessThanOrEqual(BLITZ_RECOVERY_BUDGET.states);
  });

  it('one budget is shared by every alternative and nested search, and exhaustion leaves the searcher usable', () => {
    const cr = getCompactRules(BLITZ_RULES);
    const search = createSearchV2(loadValueModel(blitzEvaluator().model), cr, BLITZ_LIVE_SEARCH);
    const { before, session } = forcedBustSession();
    const prev = compactFromGame(before, '2', BLITZ_RULES);
    const accept = acceptValueFor(session.game, 'T');
    // a budget with nothing left reports the limit and yields no plan without computing anything
    const drained = createSharedBudget(performance.now() + 1_000, 0, 40_000);
    expect(planUndoRecovery(search, prev, rankIndex('2'), encodeMove(-1, 3), rankIndex('T'), accept, cost, drained)).toBeNull();
    expect(drained.exhausted).toBe('nodes');
    expect(drained.nodesUsed).toBe(0);
    expect(drained.completed).toBe(false);
    // a budget is debited by what a call used, and a later call on the same budget only gets the remainder
    const shared = createSharedBudget(performance.now() + 1_000, 40, 40_000);
    const first = planUndoRecovery(search, prev, rankIndex('2'), encodeMove(-1, 3), rankIndex('T'), accept, cost, shared);
    const used = shared.nodesUsed;
    expect(used).toBeGreaterThan(0);
    expect(used).toBeLessThanOrEqual(40);
    expect(shared.nodesLeft).toBe(40 - used);
    if (first) expect(moveTarget(first.replaceMove)).toBe(2);
    planUndoRecovery(search, prev, rankIndex('2'), encodeMove(-1, 3), rankIndex('T'), accept, cost, shared);
    expect(shared.nodesUsed).toBeLessThanOrEqual(40); // the second call only ever gets the remainder
    expect(shared.nodesUsed - used).toBeLessThanOrEqual(Math.max(0, 40 - used));
    // the searcher is intact: the unbounded simulation call and a fresh bounded call both find the recovery
    expect(moveTarget(planUndoRecovery(search, prev, rankIndex('2'), encodeMove(-1, 3), rankIndex('T'), accept, cost)!.replaceMove)).toBe(2);
    const fresh = createSharedBudget(performance.now() + 1_000, 8_000, 40_000);
    const plan = planUndoRecovery(search, prev, rankIndex('2'), encodeMove(-1, 3), rankIndex('T'), accept, cost, fresh);
    expect(plan).not.toBeNull();
    expect(moveTarget(plan!.replaceMove)).toBe(2);
    expect(fresh.completed).toBe(true);
    expect(fresh.nodesUsed).toBe(8_000 - fresh.nodesLeft);
    // the simulator's deterministic path never sees a budget (its node budgets are unchanged)
    expect(search.cfg.nodeBudget).toBe(BLITZ_LIVE_SEARCH.nodeBudget);
    expect(cards('T,T')).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 3b. The budget contract, exactly (follow-up of 2026-10-12): integer caps on nodes and states USED, one cooperative
//     deadline, and telemetry in which "values exist", "a limit stopped further work" and "an offer was made" coexist.
// ---------------------------------------------------------------------------------------------------------------------
describe('bounded recovery: exact caps and honest telemetry', () => {
  const cost = undoReplaceCostPoints();
  const cr = getCompactRules(BLITZ_RULES);
  /** The forced-bust board outside the endgame window (42 cards left): the search path. */
  function searchCase() {
    const { before, session } = forcedBustSession();
    const rec = blitzRecommender(session.game, 'T');
    return { before, accept: rec.value };
  }
  /** The 10-card position inside the window: the exact-solver path (a different deck from the earlier endgame test). */
  function solverCase() {
    const prev = syntheticState(BEFORE_COLS, { remaining: { A: 0, '2': 1, '3': 0, '4': 1, '5': 0, '6': 1, '7': 0, '8': 1, '9': 2, T: 4, W: 0 } }, BLITZ_RULES);
    expect(prev.remainingDeck.reduce((a, b) => a + b, 0)).toBe(10);
    return prev;
  }

  /** Committed stress-corpus positions (docs/blitz-undo-reliability/stress-corpus.json), identified by index. */
  type CorpusItem = { prevState: GameState; prevCard: Rank; prevMove: CardMove; card: Rank; acceptValue: number; cardsLeft: number; inEndgameWindow: boolean };
  const corpus = (JSON.parse(readFileSync('docs/blitz-undo-reliability/stress-corpus.json', 'utf8')) as { items: CorpusItem[] }).items;
  /** The position whose search needs more than the whole node budget (two alternatives, 40 cards left). */
  const HUNGRY = 52;
  /** A position where the node budget ends the deepening AND the values make an offer (three alternatives). */
  const OFFERING = 86;
  const call = (i: number, budget: { deadlineMs: number; nodes: number; states: number }) => {
    const it = corpus[i]!;
    const t = emptyRecoveryTelemetry();
    const plan = planUndoRecoveryLive(it.prevState, it.prevCard, it.prevMove, it.card, it.acceptValue, cost, { ...liveOptions, budget, telemetry: t });
    return { t, plan, it };
  };
  const LONG = 5_000; // a deadline that never binds: the node / state caps alone decide (deterministic)

  it('the node cap is an integer limit on nodes used: exactly 8,000 for 8,000, never one over for any budget', () => {
    expect(corpus[HUNGRY]!.cardsLeft).toBe(40);
    const full = call(HUNGRY, { deadlineMs: LONG, nodes: 8_000, states: 40_000 });
    expect(full.t.alternatives).toBe(2);
    expect(full.t.nodesUsed).toBe(8_000); // the budget is used to the last node – before this follow-up it read 8,032
    expect(full.t.exhausted).toBe('nodes');
    expect(full.t.completed).toBe(true);
    for (const nodes of [1, 2, 3, 5, 31, 32, 33, 100, 4_000]) {
      const { t } = call(HUNGRY, { deadlineMs: LONG, nodes, states: 40_000 });
      expect(t.nodesUsed).toBeLessThanOrEqual(nodes);
      expect(Number.isInteger(t.nodesUsed)).toBe(true);
      expect(t.exhausted).toBe('nodes'); // this search never finishes on its own inside 8,000 nodes, so every smaller budget stops it
      if (!t.completed) expect(t.nodesUsed).toBe(nodes); // depth 1 not reached: every node of the budget was spent
    }
  });

  it('the state cap is an integer limit on states expanded, small subtrees included', () => {
    const prev = solverCase();
    for (const states of [1, 2, 3, 7, 25, 100]) {
      const search = createSearchV2(loadValueModel(blitzEvaluator().model), cr, BLITZ_LIVE_SEARCH);
      const compact = compactFromGame(prev, '2', BLITZ_RULES);
      const budget = createSharedBudget(performance.now() + 5_000, 0, states);
      planUndoRecovery(search, compact, rankIndex('2'), encodeMove(-1, 3), rankIndex('T'), 0, cost, budget);
      expect(budget.statesUsed).toBeLessThanOrEqual(states);
      expect(budget.statesLeft).toBe(states - budget.statesUsed);
      // the shared memo is process-wide: a cold solve of this position needs far more than 100 states, so every one of
      // these budgets is used up exactly and the stop is reported as the state cap – unless the memo already holds it
      if (!budget.completed) {
        expect(budget.statesUsed).toBe(states);
        expect(budget.exhausted).toBe('states');
      }
    }
  });

  it('a limit reached after an earlier depth completed keeps the values, records the stop and can still make an offer', () => {
    // 100 nodes hold depth 1 of the hungry position but not its deepening: values from depth 1, stop = nodes
    const partial = call(HUNGRY, { deadlineMs: LONG, nodes: 100, states: 40_000 });
    expect(partial.t.completed).toBe(true);
    expect(partial.t.exhausted).toBe('nodes');
    expect(partial.t.nodesUsed).toBeLessThanOrEqual(100);
    // the same three facts from the engine-level budget object: the values are returned, not erased
    const search = createSearchV2(loadValueModel(blitzEvaluator().model), cr, BLITZ_LIVE_SEARCH);
    const it = corpus[HUNGRY]!;
    const compact = compactFromGame(it.prevState, it.prevCard, BLITZ_RULES);
    const buf = new Int32Array(64);
    const k = search.rootMoveList(compact, rankIndex(it.prevCard), buf);
    const prevCode = encodeMove(-1, it.prevMove.column);
    const alternatives = Array.from(buf.subarray(0, k)).filter((m) => m !== prevCode);
    const budget = createSharedBudget(performance.now() + LONG, 100, 40_000);
    const values = search.rootValuesBounded(compact, rankIndex(it.prevCard), alternatives, rankIndex(it.card), budget);
    expect(values).not.toBeNull();
    expect(values!.length).toBe(alternatives.length);
    expect(budget.completed).toBe(true);
    expect(budget.exhausted).toBe('nodes');
    expect(budget.nodesUsed).toBeLessThanOrEqual(100);
    // and all three conditions at once – values, a recorded stop, an offer – on the offering position with the real budget
    const offering = call(OFFERING, { deadlineMs: LONG, nodes: 8_000, states: 40_000 });
    expect(offering.t.alternatives).toBe(3);
    expect([offering.t.completed, offering.t.exhausted, offering.t.offered]).toEqual([true, 'nodes', true]);
    expect(offering.plan).not.toBeNull();
  });

  it('the stopping reason is the real one: deadline, nodes or states – never a guess', () => {
    const { before, accept } = searchCase();
    const prev = solverCase();
    const d = emptyRecoveryTelemetry();
    planUndoRecoveryLive(before, '2', play(3), 'T', accept, cost, { ...liveOptions, budget: { deadlineMs: -1, nodes: 8_000, states: 40_000 }, telemetry: d });
    expect([d.exhausted, d.completed, d.offered, d.nodesUsed, d.statesUsed]).toEqual(['deadline', false, false, 0, 0]);
    const n = emptyRecoveryTelemetry();
    planUndoRecoveryLive(before, '2', play(3), 'T', accept, cost, { ...liveOptions, budget: { deadlineMs: 5_000, nodes: 0, states: 40_000 }, telemetry: n });
    expect([n.exhausted, n.completed, n.nodesUsed]).toEqual(['nodes', false, 0]);
    // inside the window with no states at all: the solver is skipped and reported, the search is not even tried without nodes
    const s0 = emptyRecoveryTelemetry();
    planUndoRecoveryLive(prev, '2', play(3), 'T', 0, cost, { ...liveOptions, budget: { deadlineMs: 5_000, nodes: 0, states: 0 }, telemetry: s0 });
    expect([s0.exhausted, s0.completed, s0.statesUsed, s0.nodesUsed]).toEqual(['states', false, 0, 0]);
    // inside the window, states run out, the search has nodes: 'states' stays the first stop even though values follow
    const search = createSearchV2(loadValueModel(blitzEvaluator().model), cr, BLITZ_LIVE_SEARCH);
    const budget = createSharedBudget(performance.now() + 5_000, 8_000, 2);
    const values = search.rootValuesBounded(compactFromGame(prev, '2', BLITZ_RULES), rankIndex('2'), [encodeMove(-1, 2)], rankIndex('T'), budget);
    if (!budget.completed || budget.statesUsed === 2) {
      expect(budget.exhausted).toBe('states');
      expect(budget.statesUsed).toBe(2);
    }
    if (values) expect(budget.completed).toBe(true);
  });

  it('shared debiting: several calls on one budget never use more than the budget in total, nodes and states alike', () => {
    const { before, accept } = searchCase();
    const prev = solverCase();
    const search = createSearchV2(loadValueModel(blitzEvaluator().model), cr, BLITZ_LIVE_SEARCH);
    const outside = compactFromGame(before, '2', BLITZ_RULES);
    const inside = compactFromGame(prev, '2', BLITZ_RULES);
    const budget = createSharedBudget(performance.now() + 5_000, 50, 60);
    for (let i = 0; i < 4; i++) {
      planUndoRecovery(search, outside, rankIndex('2'), encodeMove(-1, 3), rankIndex('T'), accept, cost, budget);
      planUndoRecovery(search, inside, rankIndex('2'), encodeMove(-1, 3), rankIndex('T'), 0, cost, budget);
      expect(budget.nodesUsed).toBeLessThanOrEqual(50);
      expect(budget.statesUsed).toBeLessThanOrEqual(60);
      expect(budget.nodesLeft).toBe(50 - budget.nodesUsed);
      expect(budget.statesLeft).toBe(60 - budget.statesUsed);
    }
    // once a budget is empty, later calls on it compute nothing (counters frozen)
    const drained = createSharedBudget(performance.now() + 5_000, 0, 0);
    planUndoRecovery(search, inside, rankIndex('2'), encodeMove(-1, 3), rankIndex('T'), 0, cost, drained);
    expect([drained.nodesUsed, drained.statesUsed, drained.completed]).toEqual([0, 0, false]);
    expect(drained.exhausted).toBe('states');
  });

  it('after strict interruptions the searcher and the solver answer exactly like a fresh pair', () => {
    const { before, accept } = searchCase();
    const prev = solverCase();
    const used = createSearchV2(loadValueModel(blitzEvaluator().model), cr, BLITZ_LIVE_SEARCH);
    const outside = compactFromGame(before, '2', BLITZ_RULES);
    const inside = compactFromGame(prev, '2', BLITZ_RULES);
    // interrupt the search (node cap, mid-iteration) and the solver (state cap, deep inside a subtree) several times
    for (const [nodes, states] of [[5, 3], [33, 1], [2, 9]] as const) {
      planUndoRecovery(used, outside, rankIndex('2'), encodeMove(-1, 3), rankIndex('T'), accept, cost, createSharedBudget(performance.now() + 5_000, nodes, 40_000));
      planUndoRecovery(used, inside, rankIndex('2'), encodeMove(-1, 3), rankIndex('T'), 0, cost, createSharedBudget(performance.now() + 5_000, 0, states));
    }
    // unbounded answers afterwards equal those of a searcher that was never interrupted (same shared memo contents are
    // fine: exact values do not depend on memo state, and the search's table is cleared per decision)
    const fresh = createSearchV2(loadValueModel(blitzEvaluator().model), cr, BLITZ_LIVE_SEARCH);
    const alt = [encodeMove(-1, 2)];
    const a = used.rootValuesForSimulation(inside, rankIndex('2'), alt, rankIndex('T'))!;
    const b = fresh.rootValuesForSimulation(inside, rankIndex('2'), alt, rankIndex('T'))!;
    expect(Array.from(a)).toEqual(Array.from(b));
    const c = used.rootValuesForSimulation(outside, rankIndex('2'), alt, rankIndex('T'), 2_000)!;
    const d = fresh.rootValuesForSimulation(outside, rankIndex('2'), alt, rankIndex('T'), 2_000)!;
    expect(Array.from(c)).toEqual(Array.from(d));
    // and a full-budget bounded call still produces the recovery
    const t = emptyRecoveryTelemetry();
    expect(planUndoRecoveryLive(before, '2', play(3), 'T', accept, cost, { ...liveOptions, telemetry: t })?.replace).toEqual(play(2));
    expect(t.completed && t.offered).toBe(true);
  });

  it(
    'over the committed stress corpus every call respects the integer caps, and stops are recorded when a cap is reached',
    () => {
      // 1. the node / state caps alone (deadline never binds): deterministic, so the cap hits can be counted
      let capHits = 0;
      let completedAndStopped = 0;
      for (let i = 0; i < corpus.length; i++) {
        const { t, plan } = call(i, { deadlineMs: LONG, nodes: BLITZ_RECOVERY_BUDGET.nodes, states: BLITZ_RECOVERY_BUDGET.states });
        expect(t.nodesUsed).toBeLessThanOrEqual(BLITZ_RECOVERY_BUDGET.nodes);
        expect(t.statesUsed).toBeLessThanOrEqual(BLITZ_RECOVERY_BUDGET.states);
        expect(t.exhausted).not.toBe('deadline');
        if (t.nodesUsed === BLITZ_RECOVERY_BUDGET.nodes || t.statesUsed === BLITZ_RECOVERY_BUDGET.states) {
          capHits++;
          expect(t.exhausted).not.toBeNull();
        }
        if (t.completed && t.exhausted !== null) completedAndStopped++;
        expect(t.offered).toBe(plan !== null);
        if (t.offered) expect(t.completed).toBe(true);
        if (t.alternatives === 0) expect([t.completed, t.exhausted, t.nodesUsed, t.statesUsed]).toEqual([false, null, 0, 0]);
      }
      expect(capHits).toBeGreaterThan(0); // the corpus contains the position that uses the whole node budget
      expect(completedAndStopped).toBeGreaterThan(0); // …and its values are kept while the stop is recorded
      // 2. the production budget (50 ms deadline included): the caps still hold whatever the clock does
      for (let i = 0; i < corpus.length; i++) {
        const { t, plan } = call(i, BLITZ_RECOVERY_BUDGET);
        expect(t.nodesUsed).toBeLessThanOrEqual(BLITZ_RECOVERY_BUDGET.nodes);
        expect(t.statesUsed).toBeLessThanOrEqual(BLITZ_RECOVERY_BUDGET.states);
        expect(t.offered).toBe(plan !== null);
        if (!t.completed && t.alternatives > 0) expect(t.exhausted).not.toBeNull(); // no values → a limit must say why
      }
    },
    120_000,
  );
});
