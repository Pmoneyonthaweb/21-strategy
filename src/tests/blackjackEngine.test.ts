/**
 * BLACKJACK ARENA – the engine against the reference values of the brief (per-hand expected NET return per unit
 * stake, even-money wins, uniform remaining shuffle, enough bankroll, no aces left) and against an independent
 * brute-force enumeration of every physical ordering of a small shoe.
 *
 * The references are NOT hard-coded into the engine anywhere; they are only asserted here.
 */
import { describe, expect, it } from 'vitest';
import { ARENA_RULES, type BlackjackRules } from '../blackjack/rules';
import { evaluateBet, evaluateDecision, Evaluator, type ActionValue, type Action } from '../blackjack/engine';
import { GROUP_VALUE } from '../blackjack/cards';
import { totalOf } from '../blackjack/hand';

const R: BlackjackRules = ARENA_RULES;
const BUDGET = 50_000_000;

/** groups: [A, 2, 3, 4, 5, 6, 7, 8, 9, T] */
function g(spec: Partial<Record<'A' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | 'T', number>>): number[] {
  const order = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'] as const;
  return order.map((k) => spec[k] ?? 0);
}

function ev(actions: readonly ActionValue[], a: Action): number {
  const x = actions.find((v) => v.action === a);
  if (!x) throw new Error(`${a} not legal`);
  return x.ev;
}

describe('blackjack engine – reference values from the recorded match', () => {
  it('round 5: 2+8 vs 7, pool 2×2 3×4 4×2 6×2 7 8×2 9 T×9 (23 incl. hole)', () => {
    const groups = g({ '2': 2, '3': 4, '4': 2, '6': 2, '7': 1, '8': 2, '9': 1, T: 9 });
    expect(groups.reduce((a, b) => a + b)).toBe(23);
    const r = evaluateDecision({ rules: R, groups, reserved: 1, dealerUp: 6, peekApplied: false, nodeBudget: BUDGET, hand: { hard: 10, hasAce: false, ncards: 2, split: false }, pairGroup: null, queue: [], finished: [], extraUnits: 3 });
    expect(ev(r.actions, 'HIT')).toBeCloseTo(0.18844955, 7);
    expect(ev(r.actions, 'DOUBLE')).toBeCloseTo(0.27460053, 7);
    expect(r.best).toBe('DOUBLE');
    expect(r.budgetHit).toBe(false);
  });

  it('round 6: 4+6 vs 3, pool 2×2 3×3 4 6 7 8×2 9 T×7 (18)', () => {
    const groups = g({ '2': 2, '3': 3, '4': 1, '6': 1, '7': 1, '8': 2, '9': 1, T: 7 });
    expect(groups.reduce((a, b) => a + b)).toBe(18);
    const r = evaluateDecision({ rules: R, groups, reserved: 1, dealerUp: 2, peekApplied: false, nodeBudget: BUDGET, hand: { hard: 10, hasAce: false, ncards: 2, split: false }, pairGroup: null, queue: [], finished: [], extraUnits: 3 });
    expect(ev(r.actions, 'HIT')).toBeCloseTo(0.3222107, 7);
    expect(ev(r.actions, 'DOUBLE')).toBeCloseTo(0.6444214, 7);
    expect(r.best).toBe('DOUBLE');
  });

  it('round 7: 8+8 vs 7, pool 3 4 T×7 (9 incl. hole)', () => {
    const groups = g({ '3': 1, '4': 1, T: 7 });
    const r = evaluateDecision({ rules: R, groups, reserved: 1, dealerUp: 6, peekApplied: false, nodeBudget: BUDGET, hand: { hard: 16, hasAce: false, ncards: 2, split: false }, pairGroup: 7, queue: [], finished: [], extraUnits: 3 });
    expect(ev(r.actions, 'STAND')).toBeCloseTo(-17 / 18, 10);
    expect(ev(r.actions, 'HIT')).toBeCloseTo(-43 / 72, 10);
    expect(ev(r.actions, 'DOUBLE')).toBeCloseTo(-43 / 36, 10);
    expect(ev(r.actions, 'SPLIT')).toBeCloseTo(17 / 18, 10);
    expect(r.best).toBe('SPLIT');
    expect(r.actions.find((a) => a.action === 'SPLIT')?.quality).toBe('exact');
  });

  it('round 7 before the second card: first 8 vs 7, pool 3 4 8 T×7 (10 incl. hidden second card and hole)', () => {
    const groups = g({ '3': 1, '4': 1, '8': 1, T: 7 });
    const r = evaluateBet({ rules: R, groups, unseen: [0, 0, 1, 1, 0, 0, 0, 1, 0, 7, 0, 0, 0], reserved: 2, dealerUp: 6, firstGroup: 7, firstRank: 7, bankroll: 5400, nodeBudget: BUDGET });
    expect(r.unitEv).toBeCloseTo(0.56527778, 7);
    expect(r.best).toBe(500);
    // positive expectation → the maximum stake dominates under the linear single-hand objective
    const s500 = r.stakes.find((s) => s.stake === 500)!;
    expect(s500.ev).toBeCloseTo(500 * 0.56527778, 3);
  });

  it('a negative-expectation hand prefers the minimum stake, and an unaffordable stake is illegal', () => {
    // first card 6 vs dealer T on a fresh deck minus those two cards
    const groups = g({ A: 4, '2': 4, '3': 4, '4': 4, '5': 4, '6': 3, '7': 4, '8': 4, '9': 4, T: 15 });
    const unseen = [4, 4, 4, 4, 4, 3, 4, 4, 4, 3, 4, 4, 4];
    const r = evaluateBet({ rules: R, groups, unseen, reserved: 2, dealerUp: 9, firstGroup: 5, firstRank: 5, bankroll: 400, nodeBudget: BUDGET });
    expect(r.unitEv).toBeLessThan(0);
    expect(r.best).toBe(200);
    expect(r.stakes.find((s) => s.stake === 500)?.legal).toBe(false);
    expect(r.stakes.find((s) => s.stake === 350)?.legal).toBe(true);
    // 200 on 400 leaves exactly one extra unit (one double or one split)
    expect(r.stakes.find((s) => s.stake === 200)?.extraUnits).toBe(1);
  });
});

/**
 * Independent check of the split value: every distinct ordering of the nine unknown cards (3, 4, T×7 → 9!/7! = 72),
 * the hole card being the first of them, played with the engine's own information-state policy (the policy only ever
 * sees the pool counts, never the ordering). The average over the 72 orderings must reproduce +17/18.
 */
describe('blackjack engine – brute force over physical orderings', () => {
  function distinctOrderings(cards: number[]): number[][] {
    const out: number[][] = [];
    const counts = new Map<number, number>();
    for (const c of cards) counts.set(c, (counts.get(c) ?? 0) + 1);
    const cur: number[] = [];
    const rec = () => {
      if (cur.length === cards.length) {
        out.push(cur.slice());
        return;
      }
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

  /** Dealer plays S17 from `hard/hasAce` drawing from `deck` (physical order) starting at `pos`. Returns outcome index. */
  function dealerPlay(hard: number, hasAce: boolean, deck: number[], pos: number): number {
    for (;;) {
      const { total, soft } = totalOf(hard, hasAce);
      if (total > 21) return 22;
      if (total >= 17 && !(R.dealerHitsSoft17 && soft && total === 17)) return total;
      if (pos >= deck.length) return total;
      const c = deck[pos++]!;
      hard += GROUP_VALUE[c]!;
      hasAce ||= c === 0;
    }
  }

  it('split 8,8 vs 7 with pool 3 4 T×7 averages +17/18 over all 72 orderings', () => {
    const pool = [2, 3, 9, 9, 9, 9, 9, 9, 9]; // groups: 3, 4, seven tens
    const orderings = distinctOrderings(pool);
    expect(orderings.length).toBe(72);
    let sum = 0;
    for (const deck of orderings) {
      // deck[0] is the dealer's hole card (dealt before the player acts); draws come from deck[1..]
      const counts = [0, 0, 1, 1, 0, 0, 0, 0, 0, 7];
      let pos = 1;
      const draw = (): number => {
        const c = deck[pos++]!;
        counts[c]!--;
        return c;
      };
      const hands: { total: number; mult: number }[] = [];
      const queue: number[] = [7]; // the second split hand's first card (an 8)
      let extra = 2; // the split already took one of three extra units
      for (let h = 0; h < 2; h++) {
        const first = 7;
        const second = draw();
        let hard = GROUP_VALUE[first]! + GROUP_VALUE[second]!;
        let hasAce = second === 0;
        let ncards = 2;
        let mult = 1;
        queue.shift();
        for (;;) {
          const { total } = totalOf(hard, hasAce);
          if (total > 21) {
            hands.push({ total: 0, mult });
            break;
          }
          const d = evaluateDecision({ rules: R, groups: counts, reserved: 1, dealerUp: 6, peekApplied: false, nodeBudget: BUDGET, hand: { hard, hasAce, ncards, split: true }, pairGroup: null, queue, finished: hands, extraUnits: extra });
          if (d.best === 'STAND') {
            hands.push({ total, mult });
            break;
          }
          if (d.best === 'DOUBLE') {
            const c = draw();
            hard += GROUP_VALUE[c]!;
            hasAce ||= c === 0;
            mult = 2;
            extra--;
            const t = totalOf(hard, hasAce).total;
            hands.push({ total: t > 21 ? 0 : t, mult });
            break;
          }
          const c = draw();
          hard += GROUP_VALUE[c]!;
          hasAce ||= c === 0;
          ncards++;
        }
      }
      const hole = deck[0]!;
      const d = hands.every((x) => x.total === 0) ? 22 : dealerPlay(7 + GROUP_VALUE[hole]!, hole === 0, deck, pos);
      let net = 0;
      for (const x of hands) {
        if (x.total === 0) net -= x.mult;
        else if (d === 22) net += x.mult;
        else net += Math.sign(x.total - d) * x.mult;
      }
      sum += net;
    }
    expect(sum / orderings.length).toBeCloseTo(17 / 18, 10);
  });
});

describe('blackjack engine – dealer peek conditioning', () => {
  it('with the check applied the hole card can never complete a natural, without it the natural appears', () => {
    const groups = g({ A: 3, '2': 4, '3': 4, '4': 4, '5': 4, '6': 4, '7': 4, '8': 4, '9': 4, T: 15 });
    const peeked = new Evaluator(R, groups, 1, 0, true, BUDGET).dealerDist();
    const open = new Evaluator(R, groups, 1, 0, false, BUDGET).dealerDist();
    expect(peeked[23]).toBe(0);
    expect(open[23]).toBeCloseTo(15 / 50, 12);
    expect(Array.from(peeked).reduce((a, b) => a + b)).toBeCloseTo(1, 12);
    expect(Array.from(open).reduce((a, b) => a + b)).toBeCloseTo(1, 12);
  });

  it('a conditioned hole card shifts the player draw distribution exactly (two-card pool)', () => {
    // pool {T, 5}, dealer shows A and had no natural → the hole is the 5, the next draw is certainly the T
    const groups = g({ '5': 1, T: 1 });
    const r = evaluateDecision({ rules: R, groups, reserved: 1, dealerUp: 0, peekApplied: true, nodeBudget: BUDGET, hand: { hard: 11, hasAce: false, ncards: 2, split: false }, pairGroup: null, queue: [], finished: [], extraUnits: 3 });
    // hitting 11 draws the T → 21; dealer A+5 = 16 then no cards left → stands on 16 (exhausted shoe) → player wins
    expect(ev(r.actions, 'HIT')).toBeCloseTo(1, 12);
    // standing on 11 vs the dealer's A+5 = 16 with nothing left to draw: dealer stands on 16, player loses
    expect(ev(r.actions, 'STAND')).toBeCloseTo(-1, 12);
  });
});

describe('blackjack engine – information state only', () => {
  it('the same public state always yields the same values regardless of how it was reached', () => {
    const groups = g({ A: 2, '2': 3, '3': 2, '4': 4, '5': 1, '6': 3, '7': 2, '8': 3, '9': 2, T: 11 });
    const a = evaluateDecision({ rules: R, groups, reserved: 2, dealerUp: 9, peekApplied: true, nodeBudget: BUDGET, hand: { hard: 16, hasAce: false, ncards: 3, split: false }, pairGroup: null, queue: [], finished: [], extraUnits: 3 });
    const b = evaluateDecision({ rules: R, groups: [...groups], reserved: 2, dealerUp: 9, peekApplied: true, nodeBudget: BUDGET, hand: { hard: 16, hasAce: false, ncards: 3, split: false }, pairGroup: null, queue: [], finished: [], extraUnits: 3 });
    expect(a.actions).toEqual(b.actions);
  });
});
