/**
 * LEADERBOARD over saved paired-benchmark files: every engine in every file, ranked by its PAIRED difference against
 * one reference engine (same deck set, same deck indices – checked). Lets batches run separately without re-running
 * the reference each time; an engine that appears in several files must have identical per-deck scores (the engines
 * are deterministic), which is checked and reported.
 *
 *   npx tsx scripts/leaderboard.ts --ref optimal --files a.json,b.json [--md out.md] [--json out.json]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { arg } from './simulate';

interface SavedStats {
  meanScore: number;
  medianScore: number;
  p10Score: number;
  p90Score: number;
  perfectRate: number;
  completionRate: number;
  avgBusts: number;
  avgAvoidableBusts?: number;
  avgCardsScored?: number;
  avgHoldsUsed: number;
  avg21s: number;
  avgFiveCards: number;
  avgFiveCard21s: number;
  composition: { streak: number };
}
interface SavedEngine {
  name: string;
  label: string;
  seconds: number;
  stats: SavedStats;
  scores: number[];
}
interface SavedFile {
  set: string;
  seed: number | null;
  startIndex: number;
  games: number;
  commit?: string;
  threads?: number;
  engines: SavedEngine[];
}

export interface LeaderRow {
  name: string;
  label: string;
  file: string;
  mean: number;
  median: number;
  p10: number;
  p90: number;
  atLeast9k: number;
  atLeast10k: number;
  perfect: number;
  completed: number;
  busts: number;
  avoidableBusts: number | null;
  cardsScored: number | null;
  stays: number;
  shortTwentyOnes: number;
  fiveCards: number;
  fiveCard21s: number;
  streakPts: number;
  secondsPerGame: number;
  diff: number;
  se: number;
  ci95: [number, number];
  wins: number;
  losses: number;
  ties: number;
}

const files = (arg('files') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const refName = arg('ref', 'optimal')!;
if (files.length === 0) throw new Error('--files a.json,b.json,… is required');

const loaded = files.map((path) => ({ path, file: JSON.parse(readFileSync(path, 'utf8')) as SavedFile }));
const first = loaded[0]!.file;
for (const { path, file } of loaded) {
  if (file.set !== first.set || file.seed !== first.seed || file.startIndex !== first.startIndex || file.games !== first.games) {
    throw new Error(`${path} covers different decks (${file.set} seed ${file.seed} ${file.startIndex}+${file.games}) than ${loaded[0]!.path}`);
  }
}

// Every engine once; repeated engines must be bit-identical.
const engines = new Map<string, { e: SavedEngine; path: string }>();
const repeats: string[] = [];
for (const { path, file } of loaded) {
  for (const e of file.engines) {
    const prev = engines.get(e.name);
    if (!prev) {
      engines.set(e.name, { e, path });
      continue;
    }
    const same = prev.e.scores.length === e.scores.length && prev.e.scores.every((x, i) => x === e.scores[i]);
    repeats.push(`${e.name}: ${prev.path} vs ${path} → ${same ? 'IDENTICAL per-deck scores' : 'DIFFERENT per-deck scores'}`);
    if (!same) throw new Error(`engine ${e.name} differs between ${prev.path} and ${path} – the runs are not reproducible, stop and investigate`);
  }
}
const ref = engines.get(refName);
if (!ref) throw new Error(`reference engine "${refName}" not found (${[...engines.keys()].join(', ')})`);
const n = ref.e.scores.length;

const rows: LeaderRow[] = [];
for (const [name, { e, path }] of engines) {
  const d = e.scores.map((x, i) => x - ref.e.scores[i]!);
  const mean = d.reduce((a, b) => a + b, 0) / n;
  const sd = n > 1 ? Math.sqrt(d.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;
  const se = sd / Math.sqrt(n);
  const sorted = [...e.scores].sort((a, b) => a - b);
  const rate = (t: number) => e.scores.filter((x) => x >= t).length / n;
  const s = e.stats;
  rows.push({
    name,
    label: e.label,
    file: path,
    mean: s.meanScore,
    median: s.medianScore,
    p10: sorted[Math.floor(0.1 * n)] ?? s.p10Score,
    p90: s.p90Score,
    atLeast9k: rate(9000),
    atLeast10k: rate(10000),
    perfect: s.perfectRate,
    completed: s.completionRate,
    busts: s.avgBusts,
    avoidableBusts: s.avgAvoidableBusts ?? null,
    cardsScored: s.avgCardsScored ?? null,
    stays: s.avgHoldsUsed,
    shortTwentyOnes: s.avg21s,
    fiveCards: s.avgFiveCards,
    fiveCard21s: s.avgFiveCard21s,
    streakPts: s.composition.streak,
    secondsPerGame: e.seconds / n,
    diff: mean,
    se,
    ci95: [mean - 1.96 * se, mean + 1.96 * se],
    wins: d.filter((x) => x > 0).length,
    losses: d.filter((x) => x < 0).length,
    ties: d.filter((x) => x === 0).length,
  });
}
rows.sort((a, b) => b.diff - a.diff || b.p10 - a.p10);

const f0 = (x: number) => Math.round(x).toLocaleString('en-US');
const sg = (x: number) => (x >= 0 ? `+${x.toFixed(1)}` : x.toFixed(1));
const pc = (x: number) => `${(x * 100).toFixed(1)} %`;
const lines: string[] = [];
lines.push(`Leaderboard · ${n} ${first.set} decks ${first.startIndex.toLocaleString('en-US')}–${(first.startIndex + n - 1).toLocaleString('en-US')} · paired against \`${refName}\``);
lines.push('');
lines.push('| # | engine | average | vs control (95 % CI) | won : lost | median | P10 | ≥ 9,000 | ≥ 10,000 | Perfect | busts | cards scored | s / game |');
lines.push('|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
rows.forEach((r, i) => {
  const vs = r.name === refName ? '—' : `${sg(r.diff)} (${sg(r.ci95[0])} … ${sg(r.ci95[1])})`;
  const wl = r.name === refName ? '—' : `${r.wins} : ${r.losses}`;
  lines.push(
    `| ${i + 1} | \`${r.name}\` | ${f0(r.mean)} | ${vs} | ${wl} | ${f0(r.median)} | ${f0(r.p10)} | ${pc(r.atLeast9k)} | ${pc(r.atLeast10k)} | ${pc(r.perfect)} | ${r.busts.toFixed(2)} | ${r.cardsScored === null ? '–' : r.cardsScored.toFixed(1)} | ${r.secondsPerGame.toFixed(2)} |`,
  );
});
if (repeats.length) {
  lines.push('');
  lines.push('Determinism check (engines present in more than one file):');
  for (const r of repeats) lines.push(`- ${r}`);
}
const text = lines.join('\n');
console.log(text);
const md = arg('md');
if (md) writeFileSync(md, `${text}\n`);
const json = arg('json');
if (json) writeFileSync(json, JSON.stringify({ set: first.set, seed: first.seed, startIndex: first.startIndex, games: n, reference: refName, files, repeats, rows }, null, 1));
