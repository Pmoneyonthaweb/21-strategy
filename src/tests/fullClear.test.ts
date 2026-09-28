/**
 * Perfect-foresight card usage (src/engine/foresight.ts) against an INDEPENDENT exhaustive search.
 *
 * The reference below shares no code with the solver: lanes are plain card lists, hands are evaluated from the rule
 * text (Ace = 1 or 11, 21 or five cards without busting clears, over 21 busts and empties the lane), every legal move
 * is tried (any lane; STAY any non-empty lane then place anywhere), and a plain memoised recursion over lane summaries
 * (cards, hard total, Ace) returns the most cards that end in a scoring clear. Full-clear lines are also replayed through the production game engine.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { GameState, RankIndex } from '../types/game';
import { GAME_RULES, withRules } from '../config/gameRules';
import { createRng, deriveSeed, rankAt, shuffledDeckIndices } from '../engine/cards';
import { applyCard, createInitialState } from '../engine/gameEngine';
import { analyseDeck, fullClearPossible, maxCardsScored, minBustLoss, type MaxCardsOptions } from '../engine/foresight';
import { DECK_SETS } from '../training/seeds';

const LANES = GAME_RULES.columnCount;
const STAYS = GAME_RULES.maxHolds;
const FIVE = GAME_RULES.fiveCardCount;

// ---------------------------------------------------------------------------
// Independent reference
// ---------------------------------------------------------------------------

/** Rank index 0 = A (1), 1..8 = 2..9, 9 = ten-valued (10). */
const HARD = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/**
 * A lane as the reference sees it: [cards, hard total (Aces = 1), holds an Ace]. What a lane does next depends only on
 * the values of its cards, i.e. on this summary (7-7-7 is a 21, so it needs no flag when counting cards).
 */
type Lane = readonly [number, number, boolean];
const EMPTY: Lane = [0, 0, false];

function laneOutcome(lane: Lane): 'bust' | 'clear' | 'open' {
  const [count, hard, ace] = lane;
  if (hard > 21) return 'bust';
  const best = ace && hard + 10 <= 21 ? hard + 10 : hard;
  if (best === 21 || count >= FIVE) return 'clear';
  return 'open';
}

const add = (lane: Lane, card: number): Lane => [lane[0] + 1, lane[1] + HARD[card]!, lane[2] || card === 0];

/** Order-free numeric key of the four lanes (open lanes have ≤ 4 cards and hard total ≤ 21). */
function laneKey(lanes: readonly Lane[]): number {
  const k = lanes.map((l) => l[0] * 44 + l[1] * 2 + (l[2] ? 1 : 0)).sort((a, b) => a - b);
  return ((k[0]! * 220 + k[1]!) * 220 + k[2]!) * 220 + k[3]!;
}

/** Most cards that can end in a scoring clear; `stays` STAYs; the (maxBusts+1)-th bust ends the game. */
function refMaxCards(order: readonly number[], stays: number, maxBusts: number): number {
  const memo = new Map<number, number>();
  const go = (i: number, lanes: Lane[], s: number, b: number): number => {
    if (i === order.length) return 0;
    const key = ((i * 4 + s) * 4 + b) * 220 ** 4 + laneKey(lanes);
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    const card = order[i]!;
    let best = 0;
    const placeInto = (ls: Lane[], sLeft: number): void => {
      for (let t = 0; t < LANES; t++) {
        const lane = add(ls[t]!, card);
        const next = ls.slice();
        const o = laneOutcome(lane);
        if (o === 'bust') {
          if (b + 1 > maxBusts) continue; // game over: no further card is used (0 more cards)
          next[t] = EMPTY;
          best = Math.max(best, go(i + 1, next, sLeft, b + 1));
        } else if (o === 'clear') {
          next[t] = EMPTY;
          best = Math.max(best, lane[0] + go(i + 1, next, sLeft, b));
        } else {
          next[t] = lane;
          best = Math.max(best, go(i + 1, next, sLeft, b));
        }
      }
    };
    placeInto(lanes, s);
    if (s > 0) {
      for (let h = 0; h < LANES; h++) {
        if (lanes[h]![0] === 0) continue; // the game refuses a STAY on an empty lane
        const ls = lanes.slice();
        ls[h] = EMPTY;
        placeInto(ls, s - 1);
      }
    }
    memo.set(key, best);
    return best;
  };
  return go(0, Array.from({ length: LANES }, () => EMPTY), stays, 0);
}

/** Every card in a scoring clear, no STAY, no bust, all lanes empty at the end. */
function refFullClear(order: readonly number[]): boolean {
  const memo = new Map<number, boolean>();
  const go = (i: number, lanes: Lane[]): boolean => {
    if (i === order.length) return lanes.every((l) => l[0] === 0);
    const key = i * 220 ** 4 + laneKey(lanes);
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    let ok = false;
    for (let t = 0; t < LANES && !ok; t++) {
      const lane = add(lanes[t]!, order[i]!);
      const o = laneOutcome(lane);
      if (o === 'bust') continue;
      const next = lanes.slice();
      next[t] = o === 'clear' ? EMPTY : lane;
      ok = go(i + 1, next);
    }
    memo.set(key, ok);
    return ok;
  };
  return go(0, Array.from({ length: LANES }, () => EMPTY));
}

/** Replay a lane-per-card line through the production game engine; returns cards scored, busts, final state. */
function replay(order: readonly number[], line: readonly number[]): { scored: number; busts: number; state: GameState } {
  let state = createInitialState(GAME_RULES);
  let scored = 0;
  let busts = 0;
  for (let i = 0; i < order.length; i++) {
    const res = applyCard(state, rankAt(order[i]! as RankIndex), { type: 'PLAY', column: line[i]! });
    if (!res.ok) throw new Error(res.error.message);
    for (const ev of res.events) {
      if (ev.type === 'SCORE') scored += ev.cards.length;
      if (ev.type === 'BUST') busts++;
    }
    state = res.state;
  }
  return { scored, busts, state };
}

// ---------------------------------------------------------------------------
// Sequences
// ---------------------------------------------------------------------------

const R = (s: string): number[] => [...s].map((c) => 'A23456789T'.indexOf(c));

/** Short windows of real shuffled decks (8–13 cards). */
function deckWindows(count: number, seed: number): number[][] {
  const out: number[][] = [];
  for (let k = 0; k < count; k++) {
    const rng = createRng(deriveSeed(seed, k));
    const deck = shuffledDeckIndices(rng, GAME_RULES);
    const len = 8 + (k % 6);
    const start = Math.floor(rng() * (deck.length - len));
    out.push(Array.from(deck.slice(start, start + len)));
  }
  return out;
}

/** Fully clearable by construction: 2–4 random clearing hands (drawn from a shuffled deck, never busting) interleaved. */
function constructedClears(count: number, seed: number): number[][] {
  const out: number[][] = [];
  for (let k = 0; k < count; k++) {
    const rng = createRng(deriveSeed(seed, k));
    const deck = Array.from(shuffledDeckIndices(rng, GAME_RULES));
    const hands: number[][] = [];
    const nHands = 2 + (k % 3);
    let total = 0;
    while (hands.length < nHands && deck.length > 0) {
      const hand: number[] = [];
      for (let guard = 0; guard < 60 && deck.length > 0; guard++) {
        const idx = Math.floor(rng() * deck.length);
        const card = deck[idx]!;
        const o = laneOutcome(hand.reduce<Lane>(add, add(EMPTY, card)));
        if (o === 'bust') continue; // draw another card for this hand
        deck.splice(idx, 1);
        hand.push(card);
        if (o === 'clear') break;
      }
      if (hand.length === 0 || laneOutcome(hand.reduce<Lane>(add, EMPTY)) !== 'clear' || total + hand.length > 12) break;
      hands.push(hand);
      total += hand.length;
    }
    // Interleave the hands (each keeps its internal order; at most 4 hands, one lane each).
    const seq: number[] = [];
    const pos = hands.map(() => 0);
    while (seq.length < total) {
      const live = hands.map((_, i) => i).filter((i) => pos[i]! < hands[i]!.length);
      const i = live[Math.floor(rng() * live.length)]!;
      seq.push(hands[i]![pos[i]!++]!);
    }
    if (seq.length >= 8) out.push(seq);
  }
  return out;
}

/** Ten-heavy random sequences (lanes jam, so STAYs and busts matter). */
function tenHeavy(count: number, seed: number): number[][] {
  const out: number[][] = [];
  for (let k = 0; k < count; k++) {
    const rng = createRng(deriveSeed(seed, k));
    const len = 8 + (k % 6);
    const seq: number[] = [];
    for (let i = 0; i < len; i++) seq.push(rng() < 0.5 ? 9 : Math.floor(rng() * 9));
    out.push(seq);
  }
  return out;
}

const VARIANTS: readonly { name: string; opts: MaxCardsOptions; stays: number; maxBusts: number }[] = [
  { name: 'no STAY, no bust', opts: { allowStays: false, maxBusts: 0 }, stays: 0, maxBusts: 0 },
  { name: 'STAYs, no bust', opts: { allowStays: true, maxBusts: 0 }, stays: STAYS, maxBusts: 0 },
  { name: 'no STAY, busts', opts: { allowStays: false, maxBusts: GAME_RULES.maxLives - 1 }, stays: 0, maxBusts: GAME_RULES.maxLives - 1 },
  { name: 'real resources', opts: { allowStays: true, maxBusts: GAME_RULES.maxLives - 1 }, stays: STAYS, maxBusts: GAME_RULES.maxLives - 1 },
];

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('perfect-foresight solver vs independent exhaustive search', () => {
  it('the reference assumptions match the configured rules', () => {
    expect(GAME_RULES.bustClearsColumn).toBe(true);
    expect(minBustLoss(GAME_RULES)).toBe(3); // a lane needs 2+ cards (hard 12+) before any card can bust it
  });

  /** Checks one sequence against the reference; returns [fullClear, noStayNoBust, stays/noBust, noStay/busts, real]. */
  function check(seq: number[], plainToo: boolean): [boolean, number, number, number, number] {
    const fc = fullClearPossible(seq, GAME_RULES, true);
    const ref = refFullClear(seq);
    expect(fc.possible, `full clear ${seq.join(',')}`).toBe(ref);
    if (ref) {
      const rp = replay(seq, fc.line!);
      expect(rp.scored).toBe(seq.length);
      expect(rp.busts).toBe(0);
      expect(rp.state.columns.every((c) => c.length === 0)).toBe(true);
    }
    const got: number[] = [];
    for (const v of VARIANTS) {
      const want = refMaxCards(seq, v.stays, v.maxBusts);
      expect(maxCardsScored(seq, v.opts).maxCards, `${v.name} (pruned) ${seq.join(',')}`).toBe(want);
      if (plainToo) expect(maxCardsScored(seq, { ...v.opts, prune: false, allStays: true }).maxCards, `${v.name} (plain DP, every STAY) ${seq.join(',')}`).toBe(want);
      got.push(want);
    }
    // A full clear is exactly "every card scored with no STAY and no bust".
    expect(ref).toBe(got[0] === seq.length);
    // The per-deck bundle (with its shortcuts) gives the same answers.
    const a = analyseDeck(seq);
    expect([a.noStayNoBust.maxCards, a.noBust.maxCards, a.real.maxCards]).toEqual([got[0], got[1], got[3]]);
    return [ref, got[0]!, got[1]!, got[2]!, got[3]!];
  }

  it('agrees with the reference on 50 windows of real shuffled decks (8–13 cards)', () => {
    let short = 0;
    let fullClears = 0;
    deckWindows(50, 424242).forEach((seq, k) => {
      const [fc, , , , real] = check(seq, k % 2 === 0);
      if (fc) fullClears++;
      if (real < seq.length) short++;
    });
    expect(short).toBeGreaterThan(30); // most windows cannot use every card
    expect(fullClears).toBeGreaterThan(0);
  }, 120_000);

  it('agrees with the reference on 30 sequences built to be fully clearable (8–12 cards)', () => {
    const seqs = constructedClears(40, 515151);
    expect(seqs.length).toBeGreaterThanOrEqual(25);
    seqs.forEach((seq, k) => {
      const [fc, nsnb, nb, , real] = check(seq, k % 2 === 0);
      expect(fc).toBe(true);
      expect([nsnb, nb, real]).toEqual([seq.length, seq.length, seq.length]);
    });
  }, 120_000);

  it('agrees with the reference on 60 ten-heavy sequences where STAYs and busts matter (8–13 cards)', () => {
    let stayHelps = 0;
    let bustHelps = 0;
    tenHeavy(60, 606060).forEach((seq, k) => {
      const [, nsnb, nb, noStayBusts] = check(seq, k % 2 === 0);
      if (nb > nsnb) stayHelps++;
      if (noStayBusts > nsnb) bustHelps++;
    });
    // The sample must exercise the cases the variants distinguish.
    expect(stayHelps).toBeGreaterThan(0);
    expect(bustHelps).toBeGreaterThan(0);
  }, 120_000);

  it('hand-built sequences', () => {
    // T then A: soft 21, both cards scored.
    const ta = R('TA');
    const fc = fullClearPossible(ta, GAME_RULES, true);
    expect(fc.possible).toBe(true);
    expect(fc.line).toEqual([0, 0]);
    for (const v of VARIANTS) expect(maxCardsScored(ta, v.opts).maxCards).toBe(2);

    // T, A, T: the three cards make hard 21, but T+A is a soft 21 that clears at once, so they can never share a
    // lane; whatever you do one ten is left over.
    const tat = R('TAT');
    expect(fullClearPossible(tat).possible).toBe(false);
    expect(fullClearPossible(tat).diesAt).toBe(2);
    for (const v of VARIANTS) expect(maxCardsScored(tat, v.opts).maxCards).toBe(2);

    // 7-7-7 clears (600), five small cards clear (five-card hand), a sixth 2 cannot be placed usefully.
    expect(fullClearPossible(R('777')).possible).toBe(true);
    expect(fullClearPossible(R('22222')).possible).toBe(true);
    expect(fullClearPossible(R('222222')).possible).toBe(false);
    expect(maxCardsScored(R('222222'), VARIANTS[0]!.opts).maxCards).toBe(5);
    for (const s of ['TA', 'TAT', '777', '22222', '222222']) expect(fullClearPossible(R(s)).possible).toBe(refFullClear(R(s)));
  });

  it('STAY accounting: eight tens jam all four lanes at 20, then a 9 must go somewhere', () => {
    // No STAY: the 9 busts a lane. If that bust ends the game (no-bust variant) nothing has scored → 0.
    // One STAY (throwing away T,T) or one survived bust lets the A land on a 20: T,T,A = 3 cards.
    const seq = R('TTTTTTTT9A');
    expect(maxCardsScored(seq, { allowStays: false, maxBusts: 0 }).maxCards).toBe(0);
    expect(maxCardsScored(seq, { allowStays: true, maxBusts: 0 }).maxCards).toBe(3);
    expect(maxCardsScored(seq, { allowStays: false, maxBusts: 2 }).maxCards).toBe(3);
    expect(maxCardsScored(seq, { allowStays: true, maxBusts: 2 }).maxCards).toBe(3);
    for (const v of VARIANTS) expect(maxCardsScored(seq, v.opts).maxCards).toBe(refMaxCards(seq, v.stays, v.maxBusts));
  });

  it('bust accounting: the 3rd bust ends the game and the cards after it are never used', () => {
    // 15 tens then an A. Lanes hold at most 8 tens (2 each). A STAY throws away ≤ 2 tens, a bust exactly 3
    // (T,T + the busting T). 15 − 8 = 7 tens must go: with no STAY that is 3 busts → the game ends before the A (0);
    // with 2 STAYs and no bust allowed 4 < 7 → the forced bust ends it (0); 2 STAYs + 1 bust = 7 → the A scores
    // T,T,A (3 cards).
    const seq = R('TTTTTTTTTTTTTTTA');
    expect(maxCardsScored(seq, { allowStays: false, maxBusts: 0 }).maxCards).toBe(0);
    expect(maxCardsScored(seq, { allowStays: true, maxBusts: 0 }).maxCards).toBe(0);
    expect(maxCardsScored(seq, { allowStays: false, maxBusts: 2 }).maxCards).toBe(0);
    expect(maxCardsScored(seq, { allowStays: true, maxBusts: 2 }).maxCards).toBe(3);
    // With one more life (4th bust ends it) the A is reached even without a STAY.
    expect(maxCardsScored(seq, { allowStays: false, maxBusts: 3 }).maxCards).toBe(3);
    for (const v of VARIANTS) expect(maxCardsScored(seq, v.opts).maxCards).toBe(refMaxCards(seq, v.stays, v.maxBusts));
    const a = analyseDeck(seq);
    expect([a.fullClear.possible, a.noStayNoBust.maxCards, a.noBust.maxCards, a.real.maxCards]).toEqual([false, 0, 0, 3]);
  });

  it('full decks: variants are ordered, a full clear means 52, and full-clear lines replay through the game engine', () => {
    // TRAIN decks 900000+ (never used for reporting). Each variant is solved on its own (no bound passed between them).
    for (const idx of [900001, 900005, 900008]) {
      const deck = Array.from(shuffledDeckIndices(createRng(deriveSeed(DECK_SETS.TRAIN.seed, idx)), GAME_RULES));
      const fc = fullClearPossible(deck, GAME_RULES, true);
      const nsnb = maxCardsScored(deck, { allowStays: false, maxBusts: 0 }).maxCards;
      const nb = maxCardsScored(deck, { allowStays: true, maxBusts: 0 }).maxCards;
      const real = maxCardsScored(deck, { allowStays: true, maxBusts: 2 }).maxCards;
      expect(nsnb).toBeLessThanOrEqual(nb);
      expect(nb).toBeLessThanOrEqual(real);
      expect(real).toBeLessThanOrEqual(52);
      expect(fc.possible).toBe(nsnb === 52);
      if (fc.possible) {
        const rp = replay(deck, fc.line!);
        expect(rp.scored).toBe(52);
        expect(rp.busts).toBe(0);
        expect(rp.state.gameOver).toBe(true);
        expect(rp.state.columns.every((c) => c.length === 0)).toBe(true);
      }
      const a = analyseDeck(deck, GAME_RULES, { crossCheck: true });
      expect([a.noStayNoBust.maxCards, a.noBust.maxCards, a.real.maxCards]).toEqual([nsnb, nb, real]);
    }
  }, 120_000);
});

describe('perfect-foresight solver refuses rule sets it does not model', () => {
  // bustClearsColumn = false keeps a busted lane on the board as a dead lane (every later card busts it again). The
  // solver has no state for it: it used to decode the dead lane as an EMPTY lane and answered 3 for the sequence
  // below, where the true value is 0 (8 tens jam four lanes at 20, the 9th ten kills a lane, then the 5 and the 6
  // are the 2nd and 3rd busts wherever they go).
  const dead = withRules({ bustClearsColumn: false });
  const seq = R('TTTTTTTTT56T');
  const msg = /bustClearsColumn = true/;

  it('bustClearsColumn = false: every entry point throws instead of answering', () => {
    expect(() => maxCardsScored(seq, { allowStays: false, maxBusts: 2 }, dead)).toThrow(msg);
    expect(() => maxCardsScored(seq, { allowStays: true, maxBusts: 2, prune: false, allStays: true }, dead)).toThrow(msg);
    // no pass would run (lowerBound = upperBound; empty order): still refused
    expect(() => maxCardsScored(seq, { allowStays: true, maxBusts: 2, lowerBound: 5, upperBound: 5 }, dead)).toThrow(msg);
    expect(() => maxCardsScored([], { allowStays: true, maxBusts: 2 }, dead)).toThrow(msg);
    expect(() => fullClearPossible(seq, dead)).toThrow(msg);
    expect(() => analyseDeck(seq, dead)).toThrow(msg);
    // a bust into a dead lane loses 1 card, not 3, so the loss bound must not be offered either
    expect(() => minBustLoss(dead)).toThrow(msg);
  });

  it('other lane counts throw; GAME_RULES (and a copy of it) still solve', () => {
    expect(() => minBustLoss(withRules({ columnCount: 3 }))).toThrow(/4 lanes/);
    expect(() => maxCardsScored(seq, { allowStays: false, maxBusts: 2 }, withRules({ columnCount: 5 }))).toThrow(/4 lanes/);
    // Under GAME_RULES the 9th ten empties its lane, so 5-6-T can still make 21.
    expect(maxCardsScored(seq, { allowStays: false, maxBusts: 2 }).maxCards).toBe(3);
    expect(maxCardsScored(seq, { allowStays: false, maxBusts: 2 }, withRules({})).maxCards).toBe(3);
    expect(refMaxCards(seq, 0, 2)).toBe(3);
  });
});

describe('scripts/fullClear.ts provenance', () => {
  const ROOT = fileURLToPath(new URL('../..', import.meta.url));
  // node + tsx directly (as benchmark.test.ts does): spawning 'npx' without a shell is ENOENT on Windows
  const cli = (args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', 'scripts/fullClear.ts', '--set', 'train', '--start', '900007', ...args], { cwd: ROOT, encoding: 'utf8' });
  const blob = (path: string): string => {
    const buf = readFileSync(join(ROOT, path));
    return createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
  };
  interface Doc {
    provenance: { runs: { run: number; command: string; commit: string | null; sourcesDifferFromCommit: boolean | null; finished: boolean; decksAdded: number; changedSincePreviousRun: string[]; sources: Record<string, { blob: string; git: string; role: string }> }[] };
    rows: { index: number; run: number }[];
  }

  it('records every invocation with the source blobs, tags rows by run, and refuses to mix solver versions on --resume', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fullclear-prov-'));
    const out = join(dir, 'fc.json');
    try {
      const first = cli(['--games', '1', '--out', out]);
      expect(first.status, first.stderr).toBe(0);
      let doc = JSON.parse(readFileSync(out, 'utf8')) as Doc;
      expect(doc.provenance.runs).toHaveLength(1);
      const r0 = doc.provenance.runs[0]!;
      expect(r0.command).toContain('--games 1');
      expect(r0.finished).toBe(true);
      expect(r0.decksAdded).toBe(1);
      expect(typeof r0.sourcesDifferFromCommit).toBe('boolean');
      for (const p of ['src/engine/foresight.ts', 'scripts/fullClear.ts', 'src/engine/compactGame.ts', 'src/engine/cards.ts']) {
        expect(r0.sources[p]!.blob, p).toBe(blob(p));
        expect(['committed', 'modified', 'untracked']).toContain(r0.sources[p]!.git);
      }
      expect(doc.rows.map((r) => [r.index, r.run])).toEqual([[900007, 0]]);

      // Pretend the solver changed since run 0: a plain resume must refuse, and an explicit override is recorded.
      r0.sources['src/engine/foresight.ts']!.blob = '0'.repeat(40);
      writeFileSync(out, JSON.stringify(doc));
      const refused = cli(['--games', '2', '--out', out, '--resume']);
      expect(refused.status).not.toBe(0);
      expect(refused.stderr).toMatch(/solver\/dealing sources differ/);
      const resumed = cli(['--games', '2', '--out', out, '--resume', '--allow-source-change']);
      expect(resumed.status, resumed.stderr).toBe(0);
      doc = JSON.parse(readFileSync(out, 'utf8')) as Doc;
      expect(doc.provenance.runs.map((r) => r.run)).toEqual([0, 1]);
      expect(doc.provenance.runs[0]!.command).toContain('--games 1');
      expect(doc.provenance.runs[1]!.command).toContain('--allow-source-change');
      expect(doc.provenance.runs[1]!.changedSincePreviousRun).toContain('src/engine/foresight.ts');
      expect(doc.provenance.runs[1]!.decksAdded).toBe(1);
      expect(doc.rows.map((r) => [r.index, r.run])).toEqual([
        [900007, 0],
        [900008, 1],
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
