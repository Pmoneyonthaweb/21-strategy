/**
 * BLACKJACK ARENA – independent cross-checks of the engine.
 *
 *  1. A Monte Carlo simulator that shares NO code with the engine (physical shuffle of the unseen pool, hole card as
 *     a physical card, rejection sampling for the dealer's check) reproduces the engine's stand / double values and
 *     dealer outcome distribution on FULL-deck positions within statistical error.
 *  2. A brute force over every physical ordering of a small pool reproduces the engine's BET value (hidden second
 *     card + hole card + draws + split) exactly, including the reference +0.56527778.
 *  3. The engine's fresh-deck decisions agree with single-deck basic strategy on unambiguous hands.
 */
import { describe, expect, it } from 'vitest';
import { ARENA_RULES, type BlackjackRules } from '../blackjack/rules';
import { evaluateBet, evaluateDecision, Evaluator, type Action } from '../blackjack/engine';
import { fullShoe, groupCounts, GROUP_VALUE } from '../blackjack/cards';
import { createRng } from '../engine/cards';

const R: BlackjackRules = ARENA_RULES;
const BUDGET = 1e9;

// -- an independent simulator (values by group 0..9, A = 0, T = 9) --------------------------------------------------

function total(cards: readonly number[]): { total: number; soft: boolean } {
  let hard = 0;
  let ace = false;
  for (const c of cards) {
    hard += GROUP_VALUE[c]!;
    if (c === 0) ace = true;
  }
  const soft = ace && hard + 10 <= 21;
  return { total: soft ? hard + 10 : hard, soft };
}

function shuffled(groups: readonly number[], rng: () => number): number[] {
  const deck: number[] = [];
  for (let g = 0; g < 10; g++) for (let k = 0; k < groups[g]!; k++) deck.push(g);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [deck[i], deck[j]] = [deck[j]!, deck[i]!];
  }
  return deck;
}

/** Dealer plays out from `up` + `hole`, drawing from `shoe` at `pos`. Returns 22 for bust, 23 for a natural, else the total. */
function dealerPlay(up: number, hole: number, shoe: number[], pos: number, rules: BlackjackRules): number {
  const cards = [up, hole];
  if (total(cards).total === 21) return 23;
  for (;;) {
    const t = total(cards);
    if (t.total > 21) return 22;
    if (t.total >= 17 && !(rules.dealerHitsSoft17 && t.soft && t.total === 17)) return t.total;
    if (pos >= shoe.length) return t.total;
    cards.push(shoe[pos++]!);
  }
}

function pay(playerTotal: number, d: number): number {
  if (playerTotal > 21) return -1;
  if (d === 23) return -1;
  if (d === 22) return 1;
  return Math.sign(playerTotal - d);
}

/**
 * One sample: the pool is shuffled; its first card is the hole card, the next `reserved − 1` are dead (never
 * revealed), the rest is the shoe. With `peek`, samples where the hole card completes a natural are rejected.
 */
function sample(groups: readonly number[], reserved: number, up: number, peek: boolean, rng: () => number): { hole: number; shoe: number[] } | null {
  const deck = shuffled(groups, rng);
  const hole = deck[0]!;
  if (peek && total([up, hole]).total === 21) return null;
  return { hole, shoe: deck.slice(reserved) };
}

function mcStand(groups: readonly number[], reserved: number, up: number, peek: boolean, hand: number[], n: number, seed: number): { mean: number; se: number } {
  const rng = createRng(seed);
  const t = total(hand).total;
  let s = 0;
  let s2 = 0;
  let k = 0;
  while (k < n) {
    const x = sample(groups, reserved, up, peek, rng);
    if (!x) continue;
    const v = pay(t, dealerPlay(up, x.hole, x.shoe, 0, R));
    s += v;
    s2 += v * v;
    k++;
  }
  const mean = s / n;
  return { mean, se: Math.sqrt(Math.max(s2 / n - mean * mean, 0) / n) };
}

function mcDouble(groups: readonly number[], reserved: number, up: number, peek: boolean, hand: number[], n: number, seed: number): { mean: number; se: number } {
  const rng = createRng(seed);
  let s = 0;
  let s2 = 0;
  let k = 0;
  while (k < n) {
    const x = sample(groups, reserved, up, peek, rng);
    if (!x) continue;
    const t = total([...hand, x.shoe[0]!]).total;
    const v = 2 * pay(t, dealerPlay(up, x.hole, x.shoe, 1, R));
    s += v;
    s2 += v * v;
    k++;
  }
  const mean = s / n;
  return { mean, se: Math.sqrt(Math.max(s2 / n - mean * mean, 0) / n) };
}

function mcDealer(groups: readonly number[], reserved: number, up: number, peek: boolean, n: number, seed: number): number[] {
  const rng = createRng(seed);
  const out = new Array<number>(24).fill(0);
  let k = 0;
  while (k < n) {
    const x = sample(groups, reserved, up, peek, rng);
    if (!x) continue;
    out[dealerPlay(up, x.hole, x.shoe, 0, R)]!++;
    k++;
  }
  return out.map((c) => c / n);
}

function engineDecision(groups: number[], reserved: number, up: number, peek: boolean, hand: number[], pair: number | null = null) {
  const t = total(hand);
  void t;
  let hard = 0;
  for (const c of hand) hard += GROUP_VALUE[c]!;
  return evaluateDecision({ rules: R, groups, reserved, dealerUp: up, peekApplied: peek, nodeBudget: BUDGET, hand: { hard, hasAce: hand.includes(0), ncards: hand.length, split: false }, pairGroup: pair, queue: [], finished: [], extraUnits: 3 });
}

function freshMinus(...groupsRemoved: number[]): number[] {
  const g = groupCounts(fullShoe(1));
  for (const r of groupsRemoved) g[r]!--;
  return g;
}

const N = 200_000;

describe('independent Monte Carlo vs engine (full deck)', () => {
  it('stand 16 (T+6) vs 10, dealer did not check: stand value and dealer distribution', () => {
    const groups = freshMinus(9, 5, 9);
    const eng = engineDecision(groups, 1, 9, false, [9, 5]);
    const mc = mcStand(groups, 1, 9, false, [9, 5], N, 11);
    const stand = eng.actions.find((a) => a.action === 'STAND')!.ev;
    expect(Math.abs(stand - mc.mean)).toBeLessThan(4 * mc.se + 1e-9);
    const dist = Array.from(new Evaluator(R, groups, 1, 9, false, BUDGET).dealerDist());
    const emp = mcDealer(groups, 1, 9, false, N, 12);
    for (let d = 17; d <= 23; d++) expect(Math.abs(dist[d]! - emp[d]!)).toBeLessThan(0.006);
    expect(dist[23]).toBeGreaterThan(0.07); // a natural is possible without the check
  });

  it('with the dealer check (up A, no natural): stand 18 (T+8) and double 11 (6+5) match rejection-sampled Monte Carlo', () => {
    const g1 = freshMinus(0, 9, 7);
    const eng1 = engineDecision(g1, 1, 0, true, [9, 7]);
    const mc1 = mcStand(g1, 1, 0, true, [9, 7], N, 21);
    expect(Math.abs(eng1.actions.find((a) => a.action === 'STAND')!.ev - mc1.mean)).toBeLessThan(4 * mc1.se + 1e-9);
    const g2 = freshMinus(0, 5, 4);
    const eng2 = engineDecision(g2, 1, 0, true, [5, 4]);
    const mc2 = mcDouble(g2, 1, 0, true, [5, 4], N, 22);
    expect(Math.abs(eng2.actions.find((a) => a.action === 'DOUBLE')!.ev - mc2.mean)).toBeLessThan(4 * mc2.se + 1e-9);
    const dist = Array.from(new Evaluator(R, g1, 1, 0, true, BUDGET).dealerDist());
    expect(dist[23]).toBe(0);
    const emp = mcDealer(g1, 1, 0, true, N, 23);
    for (let d = 17; d <= 22; d++) expect(Math.abs(dist[d]! - emp[d]!)).toBeLessThan(0.006);
  });

  it('a never-revealed card from an earlier hand (reserved = 2) is handled like any other unknown', () => {
    const groups = freshMinus(6, 8, 2, 4); // dealer 7, player 9+3, plus one dead unknown
    const eng = engineDecision(groups, 2, 6, false, [8, 2]);
    const mc = mcDouble(groups, 2, 6, false, [8, 2], N, 31);
    expect(Math.abs(eng.actions.find((a) => a.action === 'DOUBLE')!.ev - mc.mean)).toBeLessThan(4 * mc.se + 1e-9);
  });

  it('the peek adjustment of the player draw distribution: P(next = r) = (g_r − P(hole = r)) / (n − 1)', () => {
    // up A after the check: the hole cannot be a ten. Empirical first-draw frequencies vs the closed form.
    const groups = freshMinus(0, 7, 5); // dealer A, player 8+6
    const n = groups.reduce((a, b) => a + b, 0);
    const allowed = n - groups[9]!;
    const rng = createRng(41);
    const counts = new Array<number>(10).fill(0);
    let k = 0;
    while (k < N) {
      const x = sample(groups, 1, 0, true, rng);
      if (!x) continue;
      counts[x.shoe[0]!]!++;
      k++;
    }
    for (let r = 0; r < 10; r++) {
      const ph = r === 9 ? 0 : groups[r]! / allowed;
      const expected = (groups[r]! - ph) / (n - 1);
      expect(Math.abs(counts[r]! / N - expected)).toBeLessThan(0.005);
    }
  });
});

// -- brute force over physical orderings: the bet value ---------------------------------------------------------------

function orderings(cards: number[]): number[][] {
  const out: number[][] = [];
  const counts = new Map<number, number>();
  for (const c of cards) counts.set(c, (counts.get(c) ?? 0) + 1);
  const cur: number[] = [];
  const rec = () => {
    if (cur.length === cards.length) return void out.push(cur.slice());
    for (const [c, k] of counts) {
      if (k === 0) continue;
      counts.set(c, k - 1);
      cur.push(c);
      rec();
      cur.pop();
      counts.set(c, k);
    }
  };
  rec();
  return out;
}

/**
 * Plays one physical ordering with the engine's information-state policy: deck[0] is the player's hidden second
 * card, deck[1] the hole card, draws follow in order. Returns net chips per unit stake (naturals pay the rule's bonus).
 */
function playOrdering(deck: number[], first: number, up: number, pool: readonly number[], rules: BlackjackRules): number {
  const counts = pool.slice();
  let pos = 0;
  const draw = (): number => {
    const c = deck[pos++]!;
    counts[c]!--;
    return c;
  };
  const second = draw();
  const hole = deck[pos++]!; // dealt, stays in `counts` (unknown) until the end
  const peek = rules.dealerPeek === 'peek' && (up === 0 || up === 9);
  const dealerNatural = total([up, hole]).total === 21;
  const playerNatural = total([first, second]).total === 21;
  if (peek && dealerNatural) return playerNatural ? 0 : -1;
  if (playerNatural) return dealerNatural ? 0 : rules.naturalPayout;
  // hands: [cards, mult]; split handled by a queue of first cards
  const hands: { cards: number[]; mult: number }[] = [];
  const queue: number[] = [];
  let extra = 3;
  let cur: number[] = [first, second];
  let split = false;
  for (;;) {
    for (;;) {
      const t = total(cur);
      if (t.total > 21) {
        hands.push({ cards: cur, mult: 1 });
        break;
      }
      if (split && cur[0] === 0 && rules.splitAcesOneCard && cur.length === 2) {
        hands.push({ cards: cur, mult: 1 });
        break;
      }
      let hard = 0;
      for (const c of cur) hard += GROUP_VALUE[c]!;
      const pair = !split && cur.length === 2 && cur[0] === cur[1] && extra >= 1 ? cur[0]! : null;
      const d = evaluateDecision({
        rules,
        groups: counts,
        reserved: 1,
        dealerUp: up,
        peekApplied: peek,
        nodeBudget: BUDGET,
        hand: { hard, hasAce: cur.includes(0), ncards: cur.length, split },
        pairGroup: pair,
        queue,
        finished: hands.map((h) => ({ total: total(h.cards).total > 21 ? 0 : total(h.cards).total, mult: h.mult })),
        extraUnits: extra,
      });
      const a: Action = d.best;
      if (a === 'STAND') {
        hands.push({ cards: cur, mult: 1 });
        break;
      }
      if (a === 'DOUBLE') {
        cur = [...cur, draw()];
        extra--;
        hands.push({ cards: cur, mult: 2 });
        break;
      }
      if (a === 'SPLIT') {
        split = true;
        extra--;
        queue.push(cur[1]!);
        cur = [cur[0]!, draw()];
        continue;
      }
      cur = [...cur, draw()];
    }
    const next = queue.shift();
    if (next === undefined) break;
    cur = [next, draw()];
  }
  const anyStanding = hands.some((h) => total(h.cards).total <= 21);
  const d = anyStanding ? dealerPlay(up, hole, deck, pos, rules) : 22;
  let net = 0;
  for (const h of hands) net += pay(total(h.cards).total, d) * h.mult;
  return net;
}

describe('brute force over every physical ordering vs the engine bet value', () => {
  it('round 7 before the second card (first 8 vs 7, pool 3 4 8 T×7 – 720 orderings) reproduces +0.56527778', () => {
    const pool = [0, 0, 1, 1, 0, 0, 0, 1, 0, 7];
    const cards = pool.flatMap((c, g) => Array<number>(c).fill(g));
    const all = orderings(cards);
    expect(all.length).toBe(720);
    let sum = 0;
    for (const o of all) sum += playOrdering(o, 7, 6, pool, R);
    const brute = sum / all.length;
    expect(brute).toBeCloseTo(0.56527778, 7);
    const eng = evaluateBet({ rules: R, groups: pool, unseen: [0, 0, 1, 1, 0, 0, 0, 1, 0, 7, 0, 0, 0], reserved: 2, dealerUp: 6, firstGroup: 7, firstRank: 7, bankroll: 5400, nodeBudget: BUDGET });
    expect(eng.unitEv).toBeCloseTo(brute, 10);
  });

  it('11 unknown cards with a possible natural and dealer check (first A vs T, pool 2 3 4 8 T×7): engine = brute force', () => {
    // dealer shows a ten: the check conditions on the hole not being an ace; a natural is possible for the player
    const pool = [0, 1, 1, 1, 0, 0, 0, 1, 0, 7];
    const cards = pool.flatMap((c, g) => Array<number>(c).fill(g));
    const all = orderings(cards);
    expect(all.length).toBe(7920);
    let sum = 0;
    for (const o of all) sum += playOrdering(o, 0, 9, pool, R);
    const brute = sum / all.length;
    const eng = evaluateBet({ rules: R, groups: pool, unseen: [0, 1, 1, 1, 0, 0, 0, 1, 0, 7, 0, 0, 0], reserved: 2, dealerUp: 9, firstGroup: 0, firstRank: 0, bankroll: 5000, nodeBudget: BUDGET });
    expect(eng.unitEv).toBeCloseTo(brute, 10);
  });
});

// -- basic strategy sanity -----------------------------------------------------------------------------------------

describe('fresh-deck decisions agree with single-deck basic strategy on unambiguous hands', () => {
  const cases: { hand: number[]; up: number; pair?: number; want: Action; peek?: boolean }[] = [
    // against an Ace or a ten the dealer has already checked for a natural when the player decides (peek: true)
    { hand: [9, 5], up: 9, want: 'HIT', peek: true }, // 16 vs 10
    { hand: [7, 3], up: 3, want: 'STAND' }, // 8+4 = 12 vs 4
    { hand: [9, 1], up: 3, want: 'HIT' }, // T+2 vs 4: the classic single-deck exception (a ten is gone)
    { hand: [5, 4], up: 9, want: 'DOUBLE', peek: true }, // 11 vs 10
    { hand: [7, 7], up: 9, pair: 7, want: 'SPLIT', peek: true }, // 8,8 vs 10
    { hand: [0, 0], up: 9, pair: 0, want: 'SPLIT', peek: true }, // A,A vs 10
    { hand: [9, 9], up: 5, pair: 9, want: 'STAND' }, // 10,10 vs 6
    { hand: [4, 4], up: 5, pair: 4, want: 'DOUBLE' }, // 5,5 vs 6
    { hand: [9, 6], up: 0, want: 'STAND', peek: true }, // 17 vs A
    { hand: [3, 4], up: 1, want: 'DOUBLE' }, // 9 vs 2 (single deck doubles)
    { hand: [0, 6], up: 8, want: 'HIT' }, // A,7 vs 9
    { hand: [9, 1], up: 1, want: 'HIT' }, // 12 vs 2
    { hand: [0, 5], up: 4, want: 'DOUBLE' }, // A,6 vs 5
  ];
  for (const c of cases) {
    it(`${c.hand.map((g) => (g === 0 ? 'A' : g === 9 ? 'T' : g + 1)).join(',')} vs ${c.up === 0 ? 'A' : c.up === 9 ? 'T' : c.up + 1} → ${c.want}`, () => {
      const groups = freshMinus(c.up, ...c.hand);
      const d = engineDecision(groups, 1, c.up, c.peek ?? false, c.hand, c.pair ?? null);
      expect(d.best).toBe(c.want);
    });
  }
});
