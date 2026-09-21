/**
 * Report of a paired benchmark file (scripts/pairedBenchmark.ts output with per-game records): every
 * score metric of the phase-5 brief, for each engine, and PAIRED differences with 95 % confidence
 * intervals against the first engine (mean, median of the differences, and every rate).
 *
 *   npx tsx scripts/finalReport.ts --from sim-results/optimal/final-test-100000-10k.json [--markdown]
 *
 * Score decomposition from the records (exact under HIGHEST_ONLY stacking – checked per game):
 *   base 21s = 400·n21 · special hands = 600·n777 + 800·n5 + 1000·n521 · streak = ptsStreak · Perfect = 1000·perfect
 */
import { readFileSync } from 'node:fs';
import { GAME_RULES } from '../src/config/gameRules';
import { arg } from './simulate';

interface Saved {
  set: string;
  startIndex: number;
  games: number;
  rulesVersion?: string;
  threads?: number;
  machine?: unknown;
  commit?: string;
  recordFields: string[];
  engines: { name: string; label: string; seconds: number; scores: number[]; records?: number[] }[];
}
const file = arg('from');
if (!file) throw new Error('--from <file> is required');
const j = JSON.parse(readFileSync(file, 'utf8')) as Saved;
const F = j.recordFields;
const R = F.length;
const col = (name: string) => {
  const i = F.indexOf(name);
  if (i < 0) throw new Error(`record field ${name} missing`);
  return i;
};
const md = process.argv.includes('--markdown');
const rules = GAME_RULES;
if (rules.stacking.mode !== 'HIGHEST_ONLY') throw new Error('the decomposition assumes HIGHEST_ONLY stacking');

interface PerGame {
  score: number; base21: number; special: number; streak: number; perfectPts: number; busts: number; stays: number; perfect: number; completed: number;
  cards: number; avoidable: number; unavoidable: number; chains2: number; chains3: number; chains4: number; decisionUs: number; maxDecisionUs: number; fallbacks: number; failed: number; longest: number;
}
function perGame(e: Saved['engines'][number]): PerGame[] {
  if (!e.records) throw new Error(`${e.name}: no per-game records in the file (re-run with the current pairedBenchmark.ts)`);
  const out: PerGame[] = [];
  for (let g = 0; g < e.scores.length; g++) {
    const o = g * R;
    const rec = (f: string) => e.records![o + col(f)]!;
    const pg: PerGame = {
      score: rec('score'),
      base21: rules.score21 * rec('n21'),
      special: rules.scoreThreeSevens * rec('n777') + rules.scoreFiveCard * rec('n5') + rules.scoreFiveCard21 * rec('n521'),
      streak: rec('ptsStreak'),
      perfectPts: rules.perfectDeckBonus * rec('perfect'),
      busts: rec('busts'),
      stays: rec('holds'),
      perfect: rec('perfect'),
      completed: rec('completed'),
      cards: rec('cards'),
      avoidable: F.includes('avoidableBusts') ? rec('avoidableBusts') : NaN,
      unavoidable: F.includes('unavoidableBusts') ? rec('unavoidableBusts') : NaN,
      chains2: rec('chains2'),
      chains3: rec('chains3'),
      chains4: rec('chains4plus'),
      decisionUs: F.includes('decisionUs') ? rec('decisionUs') : NaN,
      maxDecisionUs: F.includes('maxDecisionUs') ? rec('maxDecisionUs') : NaN,
      fallbacks: F.includes('fallbacks') ? rec('fallbacks') : NaN,
      failed: F.includes('failed') ? rec('failed') : 0,
      longest: rec('longestStreak'),
    };
    if (pg.failed) {
      out.push(pg);
      continue;
    }
    if (pg.base21 + pg.special + pg.streak + pg.perfectPts !== pg.score) throw new Error(`${e.name} game ${g}: decomposition does not add up`);
    out.push(pg);
  }
  return out;
}

const q = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))]!;
};
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
function pairedCI(d: number[]): [number, number, number] {
  const m = mean(d);
  const sd = Math.sqrt(d.reduce((a, x) => a + (x - m) ** 2, 0) / (d.length - 1));
  const se = sd / Math.sqrt(d.length);
  return [m, m - 1.96 * se, m + 1.96 * se];
}
/** Bootstrap CI of the MEDIAN of the paired differences (deterministic resampling). */
function medianCI(d: number[]): [number, number] {
  let s = 12345;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  const meds: number[] = [];
  for (let b = 0; b < 400; b++) {
    const x = Array.from(d, () => d[Math.floor(rnd() * d.length)]!);
    meds.push(q(x, 0.5));
  }
  return [q(meds, 0.025), q(meds, 0.975)];
}

const raw = j.engines.map((e) => ({ e, g: perGame(e) }));
const n0 = Math.min(...raw.map((x) => x.g.length));
const failedPairs = new Set<number>();
for (const x of raw) x.g.slice(0, n0).forEach((p, i) => p.failed && failedPairs.add(i));
// a pair counts only when BOTH policies completed the game without an engine failure
const engines = raw.map((x) => ({ e: x.e, g: x.g.slice(0, n0).filter((_, i) => !failedPairs.has(i)) }));
const n = n0 - failedPairs.size;
const f0 = (x: number) => Math.round(x).toLocaleString('en-US');
const pct = (x: number) => `${(100 * x).toFixed(1)} %`;
const sgn = (x: number, d = 1) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(d)}`;

type Metric = { label: string; value: (g: PerGame[]) => number; fmt: (x: number) => string; per?: (p: PerGame) => number; rateUnit?: 'pp' | 'pts'; dec?: number };
const rate = (pred: (p: PerGame) => boolean) => ({ value: (g: PerGame[]) => g.filter(pred).length / g.length, fmt: pct, per: (p: PerGame) => (pred(p) ? 1 : 0), rateUnit: 'pp' as const });
const avgOf = (fn: (p: PerGame) => number, d = 0) => ({ value: (g: PerGame[]) => mean(g.map(fn)), fmt: (x: number) => (d ? x.toFixed(d) : f0(x)), per: fn, rateUnit: 'pts' as const, dec: d ? d : 1 });
const sd = (xs: number[]) => {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
};
const worst10 = (g: PerGame[]) => {
  const s2 = g.map((p) => p.score).sort((a, b) => a - b);
  return mean(s2.slice(0, Math.max(1, Math.round(s2.length / 10))));
};
const METRICS: Metric[] = [
  { label: 'Mean final score', ...avgOf((p) => p.score) },
  { label: 'Median', value: (g) => q(g.map((p) => p.score), 0.5), fmt: f0 },
  { label: 'Standard deviation', value: (g) => sd(g.map((p) => p.score)), fmt: f0 },
  { label: 'Minimum / maximum', value: (g) => Math.min(...g.map((p) => p.score)) * 100000 + Math.max(...g.map((p) => p.score)), fmt: (x) => `${f0(Math.floor(x / 100000))} / ${f0(x % 100000)}` },
  { label: 'Average of the worst 10 %', value: worst10, fmt: f0 },
  { label: 'P5', value: (g) => q(g.map((p) => p.score), 0.05), fmt: f0 },
  { label: 'P10', value: (g) => q(g.map((p) => p.score), 0.1), fmt: f0 },
  { label: 'P90', value: (g) => q(g.map((p) => p.score), 0.9), fmt: f0 },
  { label: 'P95', value: (g) => q(g.map((p) => p.score), 0.95), fmt: f0 },
  { label: '≥ 9,000', ...rate((p) => p.score >= 9000) },
  { label: '≥ 10,000', ...rate((p) => p.score >= 10000) },
  { label: '≥ 11,000', ...rate((p) => p.score >= 11000) },
  { label: 'Perfect bonus earned', ...rate((p) => p.perfect === 1) },
  { label: 'Deck completed (no 3rd bust)', ...rate((p) => p.completed === 1) },
  { label: 'Games with a bust', ...rate((p) => p.busts > 0) },
  { label: 'Games with exactly 1 bust', ...rate((p) => p.busts === 1) },
  { label: 'Games with exactly 2 busts', ...rate((p) => p.busts === 2) },
  { label: 'Games ended early (3rd bust)', ...rate((p) => p.busts >= 3) },
  { label: 'Busts / game', ...avgOf((p) => p.busts, 3) },
  { label: 'AVOIDABLE immediate busts (total)', value: (g) => g.reduce((a, p) => a + p.avoidable, 0), fmt: (x) => (Number.isNaN(x) ? 'n/a' : String(x)) },
  { label: 'Locally unavoidable busts / game', ...avgOf((p) => p.unavoidable, 3) },
  { label: 'STAYs used / game', ...avgOf((p) => p.stays, 3) },
  { label: 'Cards processed / game', ...avgOf((p) => p.cards, 2) },
  { label: 'Points from plain 21s', ...avgOf((p) => p.base21) },
  { label: 'Points from special hands', ...avgOf((p) => p.special) },
  { label: 'Streak bonus points', ...avgOf((p) => p.streak) },
  { label: 'Perfect bonus points', ...avgOf((p) => p.perfectPts) },
  { label: 'Streaks reaching ≥ 2 clears / game (2-, 3- and 4-clear runs)', ...avgOf((p) => p.chains2 + p.chains3 + p.chains4, 3) },
  { label: '… reaching ≥ 3 clears / game (3- and 4-clear runs)', ...avgOf((p) => p.chains3 + p.chains4, 3) },
  { label: '… reaching 4 clears (CRAZY RUN) / game', ...avgOf((p) => p.chains4, 3) },
  { label: 'Games with at least one 4-clear run', ...rate((p) => p.longest >= 4) },
  { label: 'Decision time: mean per decision (ms)', value: (g) => g.reduce((a, p) => a + p.decisionUs, 0) / 1000 / Math.max(1, g.reduce((a, p) => a + p.cards, 0)), fmt: (x) => x.toFixed(2) },
  { label: 'Slowest decision of a game (incl. idle endgame pre-solve) – median over games (ms)', value: (g) => q(g.map((p) => p.maxDecisionUs / 1000), 0.5), fmt: (x) => x.toFixed(0) },
  { label: '… P95 over games (ms)', value: (g) => q(g.map((p) => p.maxDecisionUs / 1000), 0.95), fmt: (x) => x.toFixed(0) },
  { label: '… maximum (ms)', value: (g) => Math.max(...g.map((p) => p.maxDecisionUs / 1000)), fmt: (x) => x.toFixed(0) },
  { label: 'Search fallbacks (depth-1 not completed), total', value: (g) => g.reduce((a, p) => a + p.fallbacks, 0), fmt: (x) => (Number.isNaN(x) ? 'n/a' : String(x)) },
];

const ref = engines[0]!;
const header = ['metric', ...engines.map((x) => x.e.name), ...engines.slice(1).map((x) => `Δ ${x.e.name} vs ${ref.e.name} (95 % CI)`)];
const rows: string[][] = [];
for (const m of METRICS) {
  const row = [m.label, ...engines.map((x) => m.fmt(m.value(x.g.slice(0, n))))];
  for (const x of engines.slice(1)) {
    if (!m.per) {
      row.push('');
      continue;
    }
    const d = Array.from({ length: n }, (_, i) => m.per!(x.g[i]!) - m.per!(ref.g[i]!));
    const [mm, lo, hi] = pairedCI(d);
    row.push(m.rateUnit === 'pp' ? `${sgn(100 * mm)} pp (${sgn(100 * lo)} … ${sgn(100 * hi)})` : `${sgn(mm, m.dec ?? 1)} (${sgn(lo, m.dec ?? 1)} … ${sgn(hi, m.dec ?? 1)})`);
  }
  rows.push(row);
}
/** Paired bootstrap 95 % CI of the MEAN of per-deck differences (deterministic, 4,000 resamples of deck pairs). */
function bootMeanCI(d: number[]): [number, number] {
  let st = 987654321;
  const rnd = () => ((st = (Math.imul(st, 1664525) + 1013904223) >>> 0) / 4294967296);
  const ms: number[] = [];
  for (let b = 0; b < 4000; b++) {
    let sum = 0;
    for (let i = 0; i < d.length; i++) sum += d[Math.floor(rnd() * d.length)]!;
    ms.push(sum / d.length);
  }
  ms.sort((a, b2) => a - b2);
  return [ms[Math.floor(0.025 * ms.length)]!, ms[Math.floor(0.975 * ms.length)]!];
}
if (engines.length > 1) {
  const bootRow = ['Mean paired score difference (paired bootstrap 95 % CI)', ...engines.map(() => '')];
  const bootPerf = ['Perfect-rate change (paired bootstrap 95 % CI)', ...engines.map(() => '')];
  const bootBust = ['Busts/game change (paired bootstrap 95 % CI)', ...engines.map(() => '')];
  for (const x of engines.slice(1)) {
    const d = Array.from({ length: n }, (_, i) => x.g[i]!.score - ref.g[i]!.score);
    const [lo, hi] = bootMeanCI(d);
    bootRow.push(`${sgn(mean(d))} (${sgn(lo)} … ${sgn(hi)})`);
    const dp = Array.from({ length: n }, (_, i) => x.g[i]!.perfect - ref.g[i]!.perfect);
    const [plo, phi] = bootMeanCI(dp);
    bootPerf.push(`${sgn(100 * mean(dp))} pp (${sgn(100 * plo)} … ${sgn(100 * phi)})`);
    const db = Array.from({ length: n }, (_, i) => x.g[i]!.busts - ref.g[i]!.busts);
    const [blo, bhi] = bootMeanCI(db);
    bootBust.push(`${sgn(mean(db), 3)} (${sgn(blo, 3)} … ${sgn(bhi, 3)})`);
  }
  rows.push(bootRow, bootPerf, bootBust);
  const medRow = ['Median of paired differences (bootstrap 95 % CI)', ...engines.map(() => '')];
  const wtlRow = ['Wins / ties / losses vs the first engine', ...engines.map(() => '')];
  for (const x of engines.slice(1)) {
    const d = Array.from({ length: n }, (_, i) => x.g[i]!.score - ref.g[i]!.score);
    const [lo, hi] = medianCI(d);
    const w = d.filter((v) => v > 0).length / n;
    const l = d.filter((v) => v < 0).length / n;
    medRow.push(`${sgn(q(d, 0.5), 0)} (${sgn(lo, 0)} … ${sgn(hi, 0)})`);
    wtlRow.push(`${pct(w)} / ${pct(1 - w - l)} / ${pct(l)}`);
  }
  rows.push(medRow, wtlRow);
}
console.log(`\n${j.set} ${j.startIndex}…${j.startIndex + n0 - 1} · ${n.toLocaleString('en-US')} completed pairs of ${n0.toLocaleString('en-US')} (${failedPairs.size} excluded: an engine failed) · rules ${j.rulesVersion ?? '?'} · threads ${j.threads ?? '?'} · commit ${j.commit ?? '?'}`);
for (const x of engines) console.log(`  ${x.e.name}: ${x.e.label} · ${x.e.seconds.toFixed(0)} s`);
if (md) {
  console.log(`\n| ${header.join(' | ')} |\n|${header.map(() => '---').join('|')}|`);
  for (const r of rows) console.log(`| ${r.join(' | ')} |`);
} else {
  const w = header.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length)));
  console.log('\n' + header.map((h, i) => h.padEnd(w[i]!)).join('  '));
  for (const r of rows) console.log(r.map((c, i) => (c ?? '').padEnd(w[i]!)).join('  '));
}
