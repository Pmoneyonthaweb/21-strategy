import { handTotal, PRACTICE_RULES, RANKS, total, type Counts, type Rank, type Rules } from './core';

type SplitHand = { cards: Rank[]; multiplier: number; done: boolean; pending: boolean };

/** Exact two-hand split EV for a single round with one latent dealer hole.
 * Returns net chips per initial unit stake, so the extra split stake is included.
 * Requires a verified no-peek profile, no prior unknown discards, and enough
 * available bankroll for all considered doubles. Match utility is not included.
 */
export function splitPairEV(pair: Rank, upcard: Rank, unseen: Counts, options: {
  rules?: Rules; maxStates?: number;
} = {}): number {
  const rules = options.rules ?? PRACTICE_RULES;
  const maxStates = options.maxStates ?? 200_000;
  const n = { ...unseen };
  const cache = new Map<string, number>();
  let work = 0;
  function budget() { if (++work > maxStates) throw Error('Exact split state budget exceeded'); }
  function draw(f: (rank: Rank) => number): number {
    const size = total(n);
    if (!size) throw Error('Shoe exhausted in split solve');
    let value = 0;
    for (const r of RANKS) if (n[r]) {
      const p = n[r] / size;
      n[r]--;
      value += p * f(r);
      n[r]++;
    }
    return value;
  }
  function visible(f: (rank: Rank) => number): number {
    const size = total(n);
    if (size < 2) throw Error('No physical card remains after dealer hole');
    // With one unconditioned hidden hole, the next visible card is uniform
    // across the unseen multiset. After it is observed the remaining pool
    // continues to contain the unknown dealer hole.
    return draw(f);
  }
  function dealer(cards: Rank[], hands: readonly SplitHand[]): number {
    budget();
    const { total: d, soft } = handTotal(cards);
    if (d > 21 || d >= 17 && (d > 17 || !soft || rules.dealerStandsSoft17)) {
      return hands.reduce((v, h) => {
        const p = handTotal(h.cards).total;
        return v + (p > 21 ? -h.multiplier : d > 21 || p > d ? h.multiplier : p < d ? -h.multiplier : 0);
      }, 0);
    }
    return draw(r => dealer([...cards, r], hands));
  }
  function finish(hands: readonly SplitHand[]): number {
    budget();
    return draw(hole => {
      const cards = [upcard, hole];
      if (handTotal(cards).total === 21) return -hands.reduce((v, h) => v + h.multiplier, 0);
      if (hands.every(h => handTotal(h.cards).total > 21)) return -hands.reduce((v, h) => v + h.multiplier, 0);
      return dealer(cards, hands);
    });
  }
  function solve(hands: [SplitHand, SplitHand], index: number): number {
    budget();
    if (index >= 2) return finish(hands);
    const key = `${RANKS.map(r => n[r]).join(',')}|${index}|${hands.map(h => `${h.cards.join('.')}:${h.multiplier}:${+h.done}:${+h.pending}`).join('|')}`;
    const memo = cache.get(key); if (memo !== undefined) return memo;
    const h = hands[index];
    if (h.done) return solve(hands, index + 1);
    const next = (replacement: SplitHand, nextIndex = index) => solve(hands.map((x, i) => i === index ? replacement : x) as [SplitHand, SplitHand], nextIndex);
    let result: number;
    if (h.pending) {
      result = visible(rank => {
        const cards = [...h.cards, rank];
        const done = handTotal(cards).total > 21 || rules.splitAcesOneCard && pair === 'A';
        return next({ ...h, cards, pending: false, done }, done ? index + 1 : index);
      });
    } else {
      const stand = next({ ...h, done: true }, index + 1);
      const hit = visible(rank => {
        const cards = [...h.cards, rank];
        const done = handTotal(cards).total > 21;
        return next({ ...h, cards, done }, done ? index + 1 : index);
      });
      result = Math.max(stand, hit);
      if (rules.doubleAfterSplit && h.cards.length === 2) {
        const doubled = visible(rank => next({ ...h, cards: [...h.cards, rank], multiplier: 2, done: true }, index + 1));
        result = Math.max(result, doubled);
      }
    }
    cache.set(key, result); return result;
  }
  if (total(n) < 3) throw Error('Insufficient unseen cards for two split draws and dealer hole');
  return solve([
    { cards: [pair], multiplier: 1, done: false, pending: true },
    { cards: [pair], multiplier: 1, done: false, pending: true },
  ], 0);
}
