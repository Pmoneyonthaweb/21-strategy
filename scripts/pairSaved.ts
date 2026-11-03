/**
 * Paired comparison of two engines from SAVED benchmark files (same deck set, same indices) – used to
 * pair a new engine with a frozen baseline without re-running the baseline (it is reproducible bit for bit).
 *
 *   npx tsx scripts/pairSaved.ts --a sim-results/paired/final-test-10k.json:new --b sim-results/paired/p4-final-test.json:p4
 */
import { readFileSync } from 'node:fs';
import { arg } from './simulate';

interface Saved {
  set: string;
  seed: number;
  startIndex: number;
  games: number;
  engines: { name: string; label: string; scores: number[] }[];
}
function load(specArg: string): { file: Saved; scores: number[]; label: string } {
  const at = specArg.lastIndexOf(':');
  const path = specArg.slice(0, at);
  const name = specArg.slice(at + 1);
  const file = JSON.parse(readFileSync(path, 'utf8')) as Saved;
  const e = file.engines.find((x) => x.name === name);
  if (!e) throw new Error(`engine "${name}" not in ${path} (${file.engines.map((x) => x.name).join(', ')})`);
  return { file, scores: e.scores, label: `${e.label} [${path}]` };
}
const a = load(arg('a')!);
const b = load(arg('b')!);
if (a.file.set !== b.file.set || a.file.seed !== b.file.seed || a.file.startIndex !== b.file.startIndex) throw new Error('the two files do not cover the same decks');
const n = Math.min(a.scores.length, b.scores.length);
const d: number[] = [];
for (let i = 0; i < n; i++) d.push(b.scores[i]! - a.scores[i]!);
const mean = d.reduce((x, y) => x + y, 0) / n;
const sd = Math.sqrt(d.reduce((x, y) => x + (y - mean) ** 2, 0) / (n - 1));
const se = sd / Math.sqrt(n);
const wins = d.filter((x) => x > 0).length;
const losses = d.filter((x) => x < 0).length;
const sorted = [...d].sort((x, y) => x - y);
const q = (p: number) => sorted[Math.min(n - 1, Math.floor(p * n))]!;
const avg = (xs: number[]) => xs.reduce((x, y) => x + y, 0) / xs.length;
const ma = avg(a.scores.slice(0, n));
const mb = avg(b.scores.slice(0, n));
const quant = (xs: number[], p: number) => [...xs].sort((x, y) => x - y)[Math.min(xs.length - 1, Math.floor(p * xs.length))]!;
const ge = (xs: number[], t: number) => (100 * xs.filter((x) => x >= t).length) / xs.length;
console.log(`\nA = ${a.label}\nB = ${b.label}\n${n.toLocaleString('en-US')} ${a.file.set} decks (${a.file.startIndex}…${a.file.startIndex + n - 1})\n`);
console.log(`  mean  A ${ma.toFixed(1)} · B ${mb.toFixed(1)} · B − A = ${mean >= 0 ? '+' : ''}${mean.toFixed(1)} (${((100 * mean) / ma).toFixed(2)} %) · SE ${se.toFixed(1)} · 95 % CI [${(mean - 1.96 * se).toFixed(1)}, ${(mean + 1.96 * se).toFixed(1)}]`);
console.log(`  B wins ${((100 * wins) / n).toFixed(1)} % · ties ${((100 * (n - wins - losses)) / n).toFixed(1)} % · B loses ${((100 * losses) / n).toFixed(1)} %`);
console.log(`  difference quantiles: P1 ${q(0.01)} · P5 ${q(0.05)} · P25 ${q(0.25)} · median ${q(0.5)} · P75 ${q(0.75)} · P95 ${q(0.95)} · P99 ${q(0.99)}`);
console.log('\n  score distribution            A          B');
for (const [label, p] of [['P1', 0.01], ['P5', 0.05], ['P10', 0.1], ['P25', 0.25], ['median', 0.5], ['P75', 0.75], ['P90', 0.9], ['P95', 0.95], ['P99', 0.99]] as const) {
  console.log(`    ${label.padEnd(8)} ${String(quant(a.scores.slice(0, n), p)).padStart(12)} ${String(quant(b.scores.slice(0, n), p)).padStart(10)}`);
}
for (const t of [8000, 8500, 9000, 9500, 10000, 10500, 11000]) console.log(`    ≥ ${t.toLocaleString('en-US').padEnd(7)} ${ge(a.scores.slice(0, n), t).toFixed(1).padStart(10)} % ${ge(b.scores.slice(0, n), t).toFixed(1).padStart(8)} %`);
