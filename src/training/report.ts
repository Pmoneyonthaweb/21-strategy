/**
 * Text formatting of simulation statistics and paired comparisons (CLI + reports).
 */
import type { SimAccumulator, SimStats } from '../engine/simulator';
import { RECORD_SIZE } from '../engine/simulator';

const f0 = (x: number) => Math.round(x).toLocaleString('en-US');
const f1 = (x: number) => x.toFixed(1);
const pct = (x: number) => `${(x * 100).toFixed(2)}%`;

export function formatStats(s: SimStats): string[] {
  const c = s.composition;
  return [
    `Games                 ${f0(s.games)}`,
    `Average score         ${f1(s.meanScore)}  (±${f1(s.meanCi95)} 95% CI, sd ${f1(s.stdDevScore)})`,
    `Median score          ${f0(s.medianScore)}`,
    `P10 / P25 / P75 / P90 ${f0(s.p10Score)} / ${f0(s.p25Score)} / ${f0(s.p75Score)} / ${f0(s.p90Score)}`,
    `P95 / P99             ${f0(s.p95Score)} / ${f0(s.p99Score)}`,
    `Highest / lowest      ${f0(s.maxScore)} / ${f0(s.minScore)}`,
    `Score ≥ 7k/8k/9k      ${s.atLeast
      .slice(0, 3)
      .map((t) => pct(t.rate))
      .join(' / ')}`,
    `Score ≥ 10k/11k/12k   ${s.atLeast
      .slice(3)
      .map((t) => pct(t.rate))
      .join(' / ')}`,
    `Perfect runs          ${pct(s.perfectRate)}`,
    `Deck completed        ${pct(s.completionRate)}   (avg deck processed ${pct(s.avgDeckProcessed)})`,
    `Games with a bust     ${pct(s.bustRate)}   (busts/game ${s.avgBusts.toFixed(3)})`,
    `Holds/game            ${s.avgHoldsUsed.toFixed(3)}`,
    `21s / 5-card / 5c-21 / 777 per game   ${s.avg21s.toFixed(2)} / ${s.avgFiveCards.toFixed(2)} / ${s.avgFiveCard21s.toFixed(2)} / ${s.avgThreeSevens.toFixed(2)}`,
    `Avg longest streak    ${s.avgLongestStreak.toFixed(2)}`,
    `Composition /game     21: ${f0(c.normal21)}  777: ${f0(c.threeSevens)}  5-card: ${f0(c.fiveCard)}  5c-21: ${f0(c.fiveCard21)}  streak: ${f0(c.streak)}  perfect: ${f0(c.perfectDeck)}`,
    `Speed                 ${f0(s.gamesPerSecond)} games/s`,
  ];
}

export interface PairedComparison {
  readonly games: number;
  readonly meanDiff: number;
  readonly stdError: number;
  readonly ci95: readonly [number, number];
  /** Fraction of decks where B scored strictly higher / equal / lower than A. */
  readonly winRate: number;
  readonly tieRate: number;
  readonly lossRate: number;
}

/**
 * Paired comparison of two runs on IDENTICAL decks (same set, same indices).
 * Uses the per-game records, so both accumulators must have been run with keepRecords.
 */
export function pairedComparison(a: SimAccumulator, b: SimAccumulator): PairedComparison {
  if (!a.records || !b.records || a.games !== b.games) throw new Error('Paired comparison needs records for the same number of games');
  const n = a.games;
  let sum = 0;
  let sumSq = 0;
  let wins = 0;
  let ties = 0;
  for (let i = 0; i < n; i++) {
    const d = b.records[i * RECORD_SIZE]! - a.records[i * RECORD_SIZE]!;
    sum += d;
    sumSq += d * d;
    if (d > 0) wins++;
    else if (d === 0) ties++;
  }
  const mean = sum / n;
  const variance = Math.max(0, sumSq / n - mean * mean);
  const se = Math.sqrt(variance / n);
  return {
    games: n,
    meanDiff: mean,
    stdError: se,
    ci95: [mean - 1.96 * se, mean + 1.96 * se],
    winRate: wins / n,
    tieRate: ties / n,
    lossRate: (n - wins - ties) / n,
  };
}

export function formatPaired(name: string, p: PairedComparison): string {
  const sign = (x: number) => (x >= 0 ? `+${f1(x)}` : f1(x));
  return `${name}: ${sign(p.meanDiff)} points/game (SE ${f1(p.stdError)}, 95% CI [${sign(p.ci95[0])}, ${sign(p.ci95[1])}]) · wins ${pct(p.winRate)} ties ${pct(p.tieRate)} losses ${pct(p.lossRate)} on ${f0(p.games)} paired decks`;
}
