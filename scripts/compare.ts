/**
 * Paired comparison of saved simulation runs (same deck set + indices).
 *
 *   npx tsx scripts/compare.ts sim-results/validation/a.json sim-results/validation/b.json [c.json …]
 *
 * The first file is the reference; every other file is compared against it
 * deck by deck (mean difference, standard error, 95% CI, win/tie/loss rates).
 */
import { readFileSync } from 'node:fs';

interface Saved {
  config: { policy: string; model?: string | null; depth?: number; set: string; seed: number; startIndex: number; games: number; nodeBudget?: number | null };
  stats: { meanScore: number; medianScore: number; perfectRate: number; atLeast: { threshold: number; rate: number }[] };
  scores?: number[];
}

const files = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (files.length < 2) {
  console.error('need at least two result files');
  process.exit(1);
}
const runs = files.map((f) => ({ file: f, data: JSON.parse(readFileSync(f, 'utf8')) as Saved }));
const ref = runs[0]!;
const label = (r: { data: Saved }) =>
  `${r.data.config.policy}${r.data.config.model ? `(${r.data.config.model})` : ''}${r.data.config.policy.startsWith('expectimax') ? ` d${r.data.config.depth}` : ''}${r.data.config.nodeBudget ? ` n${r.data.config.nodeBudget}` : ''}`;
const f1 = (x: number) => x.toFixed(1);
const sign = (x: number) => (x >= 0 ? `+${f1(x)}` : f1(x));
const rate = (st: Saved['stats'], threshold: number) => st.atLeast.find((t) => t.threshold === threshold)?.rate ?? 0;

console.log(`Reference: ${label(ref)} · ${ref.data.config.set} seed ${ref.data.config.seed} decks ${ref.data.config.startIndex}…${ref.data.config.startIndex + ref.data.config.games - 1}`);
console.log(`  mean ${f1(ref.data.stats.meanScore)} · median ${ref.data.stats.medianScore} · perfect ${(100 * ref.data.stats.perfectRate).toFixed(1)}% · ≥8k ${(100 * rate(ref.data.stats, 8000)).toFixed(2)}% · ≥9k ${(100 * rate(ref.data.stats, 9000)).toFixed(2)}%`);
for (const r of runs.slice(1)) {
  const a = ref.data.scores;
  const b = r.data.scores;
  if (!a || !b) throw new Error('runs must be saved with --out (per-game scores)');
  const c = r.data.config;
  const rc = ref.data.config;
  if (c.set !== rc.set || c.seed !== rc.seed || c.startIndex !== rc.startIndex || a.length !== b.length) {
    throw new Error(`${r.file} was not run on the same decks as the reference`);
  }
  const n = a.length;
  let sum = 0;
  let sumSq = 0;
  let wins = 0;
  let ties = 0;
  for (let i = 0; i < n; i++) {
    const d = b[i]! - a[i]!;
    sum += d;
    sumSq += d * d;
    if (d > 0) wins++;
    else if (d === 0) ties++;
  }
  const mean = sum / n;
  const se = Math.sqrt(Math.max(0, sumSq / n - mean * mean) / n);
  console.log(`\n${label(r)}:`);
  console.log(`  mean ${f1(r.data.stats.meanScore)} · median ${r.data.stats.medianScore} · perfect ${(100 * r.data.stats.perfectRate).toFixed(1)}% · ≥8k ${(100 * rate(r.data.stats, 8000)).toFixed(2)}% · ≥9k ${(100 * rate(r.data.stats, 9000)).toFixed(2)}%`);
  console.log(`  vs reference: ${sign(mean)} points/game  (SE ${f1(se)}, 95% CI [${sign(mean - 1.96 * se)}, ${sign(mean + 1.96 * se)}])  wins ${((100 * wins) / n).toFixed(1)}%  ties ${((100 * ties) / n).toFixed(1)}%  losses ${((100 * (n - wins - ties)) / n).toFixed(1)}%  ·  ${mean - 1.96 * se > 0 ? 'SIGNIFICANTLY BETTER' : mean + 1.96 * se < 0 ? 'SIGNIFICANTLY WORSE' : 'not significant'}`);
}
