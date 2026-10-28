import { handTotal, RANKS, total, type Counts, type Rank, type Rules, PRACTICE_RULES } from './core';

/** Exact, no-peek, single-hand chip EV with one latent dealer hole card.
 *  This research solver deliberately does not value splits or prior unknown discards.
 *  It must not be used as an unrestricted blackjack recommender.
 */
export function singleHandEV(player: readonly Rank[], upcard: Rank, unseen: Counts, options: {
  canDouble?: boolean; dealerNoBlackjack?: boolean; rules?: Rules; maxStates?: number;
} = {}): Partial<Record<'STAND' | 'HIT' | 'DOUBLE', number>> {
  const rules = options.rules ?? PRACTICE_RULES;
  const maxStates = options.maxStates ?? 300_000;
  const counts = { ...unseen };
  const cache = new Map<string, number>();
  let visited = 0;
  const budget = (): void => { if (++visited > maxStates) throw Error('Exact EV state budget exceeded; no approximate result returned'); };
  const draw = (n: Counts, f: (rank: Rank, probability: number) => number): number => {
    const size = total(n);
    if (!size) throw Error('No possible card to draw');
    let result = 0;
    for (const rank of RANKS) if (n[rank]) {
      const p = n[rank] / size;
      n[rank]--;
      result += p * f(rank, p);
      n[rank]++;
    }
    return result;
  };
  const forbidden = options.dealerNoBlackjack ? (upcard === 'A' ? (r: Rank) => ['10', 'J', 'Q', 'K'].includes(r) : ['10', 'J', 'Q', 'K'].includes(upcard) ? (r: Rank) => r === 'A' : (_r: Rank) => false) : (_r: Rank) => false;
  /** Posterior on hole card given an observed negative peek. */
  const holes = (n: Counts, f: (rank: Rank) => number): number => {
    const size = RANKS.reduce((a, r) => a + (forbidden(r) ? 0 : n[r]), 0);
    if (!size) throw Error('Negative peek is impossible for this inventory');
    let result = 0;
    for (const rank of RANKS) if (!forbidden(rank) && n[rank]) {
      const p = n[rank] / size;
      n[rank]--;
      result += p * f(rank);
      n[rank]++;
    }
    return result;
  };
  /** A visible draw is sampled from the physical shoe conditional on the hole constraint. */
  const visibleDraw = (n: Counts, f: (rank: Rank) => number): number => {
    const size = total(n);
    if (size < 2) throw Error('No physical card remains after dealer hole');
    const legalHoleCount = RANKS.reduce((a, r) => a + (forbidden(r) ? 0 : n[r]), 0);
    if (!legalHoleCount) throw Error('Negative peek is impossible for this inventory');
    let result = 0;
    for (const rank of RANKS) if (n[rank]) {
      const holeProbability = forbidden(rank) ? 0 : n[rank] / legalHoleCount;
      const p = (n[rank] - holeProbability) / (size - 1);
      if (p <= 0) continue;
      n[rank]--;
      result += p * f(rank);
      n[rank]++;
    }
    return result;
  };
  const key = (n: Counts, cards: readonly Rank[]) => `${RANKS.map(r => n[r]).join(',')}|${cards.join(',')}`;
  const dealer = (n: Counts, cards: Rank[], playerTotal: number): number => {
    budget();
    const { total: d, soft } = handTotal(cards);
    if (d > 21) return 1;
    if (d >= 17 && (d > 17 || !soft || rules.dealerStandsSoft17)) return Math.sign(playerTotal - d);
    if (!total(n)) throw Error('Shoe exhausted during dealer draw; configure exhaustion rule');
    return draw(n, rank => dealer(n, [...cards, rank], playerTotal));
  };
  const stand = (n: Counts, cards: readonly Rank[]): number => {
    budget();
    const p = handTotal(cards).total;
    if (p > 21) return -1;
    const natural = cards.length === 2 && p === 21;
    return holes(n, hole => {
      const first = [upcard, hole];
      const dealerNatural = handTotal(first).total === 21;
      if (dealerNatural) return natural ? 0 : -1;
      if (natural) return rules.naturalNetPayout;
      return dealer(n, first, p);
    });
  };
  const best = (n: Counts, cards: readonly Rank[]): number => {
    if (handTotal(cards).total > 21) return -1;
    if (!total(n) || total(n) === 1) return stand(n, cards);
    const k = key(n, cards);
    const old = cache.get(k);
    if (old !== undefined) return old;
    budget();
    const value = Math.max(stand(n, cards), visibleDraw(n, rank => best(n, [...cards, rank])));
    cache.set(k, value);
    return value;
  };
  if (total(counts) < 2) throw Error('Dealer hole and at least one potential draw required');
  const value: Partial<Record<'STAND' | 'HIT' | 'DOUBLE', number>> = { STAND: stand(counts, player) };
  if (handTotal(player).total < 21 && total(counts) > 2) {
    value.HIT = visibleDraw(counts, rank => best(counts, [...player, rank]));
    if (options.canDouble && player.length === 2) value.DOUBLE = 2 * visibleDraw(counts, rank => stand(counts, [...player, rank]));
  }
  return value;
}
