/** Provisional Blackjack Arena match benchmark. Run: npx tsx scripts/blackjackBench.ts 1000
 * Assumptions: one deck, 3000 chips, stop before a new hand at <=12 undealt,
 * no timer, S17, 3:2 natural, no dealer peek. The stop rule is NOT verified.
 */
import { apply, handTotal, newMatch, PRACTICE_RULES, RANKS, type Rank, type State } from '../src/blackjack/core';
import { writeFileSync } from 'node:fs';
import { recommendBet, type BetPolicy } from '../src/blackjack/betPolicy';

type Policy = BetPolicy;
function shoe(seed: number): Rank[] {
  const cards = RANKS.flatMap(r => Array.from({ length: 4 }, () => r));
  let x = seed >>> 0;
  const next = () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return x >>> 0; };
  for (let i = cards.length - 1; i > 0; i--) {
    const j = next() % (i + 1);
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}
function act(s: State): 'HIT' | 'STAND' | 'DOUBLE' | 'SPLIT' {
  const r = s.round!, h = r.hands[r.active], dealer = r.dealer[0];
  const { total, soft } = handTotal(h.cards);
  if (h.cards.length === 2 && h.cards[0] === h.cards[1] && r.hands.length < 2 && s.available >= h.stake && ['A', '8'].includes(h.cards[0])) return 'SPLIT';
  if (h.cards.length === 2 && s.available >= h.stake && (!h.split || PRACTICE_RULES.doubleAfterSplit) && !soft && (total === 11 || total === 10 && !['10', 'J', 'Q', 'K', 'A'].includes(dealer))) return 'DOUBLE';
  if (soft) return total >= 19 || total === 18 && ['2', '3', '4', '5', '6', '7', '8'].includes(dealer) ? 'STAND' : 'HIT';
  if (total >= 17 || total >= 12 && ['2', '3', '4', '5', '6'].includes(dealer)) return 'STAND';
  return 'HIT';
}
function play(deck: Rank[], policy: Policy): number {
  let s = newMatch(); let cursor = 0;
  const take = (): Rank => {
    if (cursor >= deck.length) throw Error('Provisional stop rule exhausted deck');
    return deck[cursor++];
  };
  for (let rounds = 0; rounds < 30 && s.physicalUndealt > 12 && s.available >= 200; rounds++) {
    const first = take(), up = take(), second = take(), hole = take();
    s = apply(s, { type: 'OPEN', player: first, dealer: up });
    const stake = recommendBet(policy, first, up, s.available, s.bankroll);
    if (!stake) throw Error('Insufficient funds after round start');
    s = apply(s, { type: 'BET', amount: stake });
    s = apply(s, { type: 'SECOND', rank: second });
    while (s.round?.phase === 'play') {
      const h = s.round.hands[s.round.active];
      if (h.needsCard) s = apply(s, { type: 'DRAW', rank: take() });
      else s = apply(s, { type: 'ACTION', action: act(s) });
    }
    if (s.round?.phase !== 'dealer') throw Error('Invalid player phase');
    const allBust = s.round.hands.every(h => h.status === 'bust');
    s = apply(s, { type: 'HOLE', rank: allBust ? null : hole });
    if (!allBust) {
      while (true) {
        const { total, soft } = handTotal(s.round!.dealer);
        if (total > 17 || total === 17 && (!soft || PRACTICE_RULES.dealerStandsSoft17)) break;
        s = apply(s, { type: 'DEALER_DRAW', rank: take() });
      }
    }
    s = apply(s, { type: 'SETTLE' });
    if (s.physicalUndealt !== 52 - cursor) throw Error('Environment and reducer disagree on physical cards');
  }
  return s.bankroll - 100 * Math.max(s.physicalUndealt - 20, 0);
}
function report(scores: number[]) {
  const ordered = [...scores].sort((a, b) => a - b);
  return { n: scores.length, mean: Math.round(scores.reduce((a, b) => a + b, 0) / scores.length), median: ordered[Math.floor(ordered.length / 2)], at4000: scores.filter(x => x >= 4000).length / scores.length, at5000: scores.filter(x => x >= 5000).length / scores.length, below3000: scores.filter(x => x < 3000).length / scores.length, p10: ordered[Math.floor(ordered.length * .1)] };
}
function paired(a: number[], b: number[], threshold: number) {
  const diffs = a.map((v, i) => Number(v >= threshold) - Number(b[i] >= threshold));
  const delta = diffs.reduce((x, y) => x + y, 0) / diffs.length;
  const variance = diffs.reduce((x, y) => x + (y - delta) ** 2, 0) / (diffs.length - 1);
  const halfWidth = 1.96 * Math.sqrt(variance / diffs.length);
  return { delta, approximate95CI: [delta - halfWidth, delta + halfWidth] };
}
export function run(n: number, seedStart = 1_234_567, rawPath?: string) {
  if (!Number.isSafeInteger(n) || n < 1 || n > 100_000) throw Error('Expected 1..100000 matches');
  if (!Number.isSafeInteger(seedStart) || seedStart < 1) throw Error('Invalid seed start');
  const result: Record<Policy, number[]> = { fixed200: [], fixed500: [], 'first-card': [], target4000: [], target5000: [], balanced: [] };
  for (let i = 0; i < n; i++) {
    const deck = shoe(i + seedStart);
    for (const policy of Object.keys(result) as Policy[]) result[policy].push(play(deck, policy));
  }
  if (rawPath) writeFileSync(rawPath, Array.from({ length: n }, (_, i) => JSON.stringify({ seed: seedStart + i, ...Object.fromEntries((Object.keys(result) as Policy[]).map(p => [p, result[p][i]])) })).join('\n') + '\n');
  return { policies: Object.fromEntries((Object.keys(result) as Policy[]).map(p => [p, report(result[p])])), pairedVsFixed500: { target4000_at4000: paired(result.target4000, result.fixed500, 4000), target5000_at5000: paired(result.target5000, result.fixed500, 5000) }, balancedVsFirstCard: { at4000: paired(result.balanced, result['first-card'], 4000), at5000: paired(result.balanced, result['first-card'], 5000) } };
}
if (process.argv[1]?.endsWith('blackjackBench.ts')) {
  const n = Number(process.argv[2] ?? 1000), seedStart = Number(process.argv[3] ?? 1234567);
  console.log(JSON.stringify({ scenario: 'provisional-stop12-no-timer-no-peek', seedStart, results: run(n, seedStart, process.argv[4]) }, null, 2));
}
