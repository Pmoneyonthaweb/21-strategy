/**
 * 21 Blitz P2: the peek / undo planner and its information boundary.
 */
import { describe, expect, it } from 'vitest';
import { BLITZ_RULES } from '../config/blitzRules';
import { BLITZ_SIM_SEARCH, BLITZ_TIME_MODEL, blitzEvaluator, undoReplaceCostPoints } from '../config/blitzEngine';
import { createRng, shuffledDeckIndices } from '../engine/cards';
import { columnToCode } from '../engine/columnTable';
import { createCompactState, encodeMove, getCompactRules, moveTarget } from '../engine/compactGame';
import { createSearchV2, type SearchV2 } from '../engine/strategyEngineV2';
import { loadValueModel } from '../engine/valueModel';
import { DEFAULT_BLITZ_SIM, planUndoRecovery, placementReversible, simulateBlitzGame, type BlitzSimConfig, type BlitzTraceStep } from '../engine/blitzPlanning';
import { cards } from './testUtils';

const cr = getCompactRules(BLITZ_RULES);
// a smaller node budget keeps the whole-game tests fast; the decision procedure is unchanged
const FAST = { ...BLITZ_SIM_SEARCH, nodeBudget: 1500, endgame: { ...BLITZ_SIM_SEARCH.endgame!, maxExpanded: 20_000, ponderExpanded: 0 } };
let shared: SearchV2 | null = null;
const searcher = () => (shared ??= createSearchV2(loadValueModel(blitzEvaluator().model), cr, FAST));

function deck(seed: number): Uint8Array {
  const out = new Uint8Array(cr.deckSize);
  shuffledDeckIndices(createRng(seed), BLITZ_RULES, out);
  return out;
}

describe('undo eligibility', () => {
  it('a plain non-scoring, non-busting placement is reversible; clears, busts, wilds and the last card are not', () => {
    const cols = Int32Array.from([columnToCode(cards('T,5')), columnToCode(cards('9,9')), 0, 0]);
    expect(placementReversible(cr, cols, 1, 2, 30, 0)).toBe(true); // a 2 on an empty lane
    expect(placementReversible(cr, cols, 5, 0, 30, 0)).toBe(false); // a 6 completes 21 – a clear
    expect(placementReversible(cr, cols, 8, 1, 30, 0)).toBe(false); // a 9 on 18 busts
    expect(placementReversible(cr, cols, 10, 2, 30, 0)).toBe(false); // the wild always clears
    expect(placementReversible(cr, cols, 1, 2, 0, 0)).toBe(false); // the last card ends the game
  });
});

describe('undo recovery when every placement busts', () => {
  it('finds the re-placement of the previous card that avoids the forced bust, net of the time cost', () => {
    const search = searcher();
    // previous position: lanes 20 / 20 / 19 and an EMPTY lane; the previous card (a 2) went to the empty lane (→ 2);
    // now a 10 arrives: 20+10, 20+10, 19+10, 2+10 = 12 … wait, 2 + 10 = 12 does not bust. Make the lane hold 12 instead.
    const prev = createCompactState(4);
    prev.cols.set([columnToCode(cards('T,T')), columnToCode(cards('9,9,2')), columnToCode(cards('T,9')), columnToCode(cards('5,7'))]);
    prev.deck.set([4, 4, 4, 4, 4, 4, 4, 4, 4, 14, 2]);
    // cards already out: T,T,9,9,2,T,9,5,7 and the previous card (a 2, decided here) and the current ten
    for (const r of [9, 9, 8, 8, 1, 9, 8, 4, 6]) prev.deck[r]!--;
    prev.deck[1]!--; // the previous card: a 2
    prev.n = 52 - 10;
    const prevMove = encodeMove(-1, 3); // the 2 went to the 12-lane → 14
    const cur = createCompactState(4);
    cur.cols.set(prev.cols);
    cur.deck.set(prev.deck);
    cur.n = prev.n;
    const placed = cur.cols[3]!;
    cur.cols[3] = cr.table.next[placed * 11 + 1]!; // 14
    // the current card is a ten: 20+10, 20+10, 19+10, 14+10 all bust
    cur.deck[9]!--;
    cur.n--;
    const buf = new Int32Array(64);
    const k = search.rootMoveList(cur, 9, buf);
    const moves = Array.from(buf.subarray(0, k));
    const accept = search.rootValuesForSimulation(cur, 9, moves)!;
    const acceptValue = Math.max(...Array.from(accept));
    const plan = planUndoRecovery(search, prev, 1, prevMove, 9, acceptValue, undoReplaceCostPoints(BLITZ_TIME_MODEL));
    expect(plan).not.toBeNull();
    // the 2 cannot go anywhere else without busting lanes 0/1 (22) – except lane 2 (19 + 2 = 21, a clear) – so the
    // recovery re-places the 2 on the 19-lane: a 21 for 400 AND the ten then lands on the emptied lane
    expect(moveTarget(plan!.replaceMove)).toBe(2);
    expect(plan!.gain).toBeGreaterThan(300);
    expect(plan!.costPoints).toBe(13);
  });
  it('returns null when the previous card has no better home', () => {
    const search = searcher();
    const prev = createCompactState(4);
    // every alternative lane for the previous 9 busts (two lanes at 20, one at 19)
    prev.cols.set([columnToCode(cards('T,T')), columnToCode(cards('T,T')), columnToCode(cards('T,9')), 0]);
    prev.deck.set([4, 4, 4, 4, 4, 4, 4, 4, 4, 14, 2]);
    for (const r of [9, 9, 9, 9, 9, 8]) prev.deck[r]!--;
    prev.deck[8]!--; // the previous 9, played on the empty lane
    prev.n = 52 - 7;
    const plan = planUndoRecovery(search, prev, 8, encodeMove(-1, 3), 9, 5000, 13);
    expect(plan).toBeNull();
  });
});

describe('simulateBlitzGame', () => {
  it('plays whole decks under every peek policy with consistent accounting', () => {
    const search = searcher();
    for (const peek of ['none', 'always', 'selective'] as const) {
      const cfg: BlitzSimConfig = { ...DEFAULT_BLITZ_SIM, peek };
      for (let g = 0; g < 3; g++) {
        const r = simulateBlitzGame(deck(100 + g), search, cfg);
        expect(r.failed).toBe(false);
        expect(r.displayed).toBe(r.score + r.timeAward);
        expect(r.score).toBe(r.ptsHands + r.ptsStreak + r.ptsTerminal);
        expect(r.avoidableBusts).toBe(0); // Optimal 8 never busts on purpose
        expect(r.timeSec).toBeGreaterThan(0);
        if (peek === 'none') expect(r.peeks).toBe(0);
        if (r.completed) expect(r.timeAward).toBe(Math.floor((180 - r.timeSec) * 10));
        if (r.noBust) expect(r.ptsTerminal).toBeGreaterThanOrEqual(100);
        if (r.perfect) expect(r.ptsTerminal).toBeGreaterThanOrEqual(1000);
      }
    }
  });
  it('INFORMATION BOUNDARY: without a peek the decisions never depend on the undealt cards; a peek reads one card ahead only', () => {
    const search = searcher();
    const a = deck(777);
    const rng = createRng(4);
    const traces = (order: Uint8Array, peek: 'none' | 'always'): BlitzTraceStep[] => {
      const tr: BlitzTraceStep[] = [];
      simulateBlitzGame(order, search, { ...DEFAULT_BLITZ_SIM, peek }, tr);
      return tr;
    };
    for (let trial = 0; trial < 3; trial++) {
      const cut = 10 + Math.floor(rng() * 20);
      // b: the same first `cut` cards, the rest shuffled
      const b = Uint8Array.from(a);
      for (let i = b.length - 1; i > cut; i--) {
        const j = cut + 1 + Math.floor(rng() * (i - cut));
        const tmp = b[i]!;
        b[i] = b[j]!;
        b[j] = tmp;
      }
      const ta = traces(a, 'none');
      const tb = traces(b, 'none');
      const upto = Math.min(cut + 1, ta.length, tb.length);
      for (let i = 0; i < upto; i++) expect(tb[i]!.move).toBe(ta[i]!.move);
      const pa = traces(a, 'always');
      const pb = traces(b, 'always');
      const uptoPeek = Math.min(cut, pa.length, pb.length); // the decision at `cut` may have peeked at cut + 1
      for (let i = 0; i < uptoPeek; i++) {
        expect(pb[i]!.move).toBe(pa[i]!.move);
        expect(pb[i]!.known).toBe(pa[i]!.known);
      }
    }
  });
  it('a peek is charged only when it changes the provisional placement; no peek without a reversible placement', () => {
    const search = searcher();
    const tr: BlitzTraceStep[] = [];
    const r = simulateBlitzGame(deck(2024), search, { ...DEFAULT_BLITZ_SIM, peek: 'always' }, tr);
    const peeked = tr.filter((t) => t.known >= 0);
    expect(peeked.length).toBe(r.peeks);
    expect(peeked.every((t) => t.provisional >= 0)).toBe(true);
    expect(peeked.filter((t) => t.undo).length).toBe(r.peekChanges);
    expect(r.undos).toBe(r.peekChanges + r.recoveries);
    const expectedTime = r.cardsPlayed * 2 + r.undos * 1.3;
    expect(Math.abs(r.timeSec - expectedTime)).toBeLessThan(1e-9);
  });
});
