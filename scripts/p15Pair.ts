/**
 * PHASE 15 – pair a candidate's saved benchmark against a frozen baseline file (same deck set, same indices), without
 * re-running the baseline. Unlike pairSaved.ts the engine is a separate argument, so names with ':' (e.g.
 * `optimal@rolltie=16:40`) work.
 *
 *   npx tsx scripts/p15Pair.ts --base sim-results/opponent/base-screen-400.json --cand sim-results/opponent/p15-rolltie-screen-A.json
 *       [--baseEngine optimal] [--candEngine <name>] [--out sim-results/opponent/p15-rolltie-screen-A.pair.json]
 *
 * Prints and (with --out) saves: per-engine mean / perfect rate / avoidable busts / ≥ 9,000 / ≥ 10,000 / seconds, the
 * candidate's counters per game, and the paired difference (mean, SE, 95 % CI, wins / ties / losses, median).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { arg } from './simulate';

interface Saved {
  set: string;
  seed: number | null;
  startIndex: number;
  games: number;
  threads?: number;
  recordFields?: string[];
  engines: { name: string; label: string; seconds: number; scores: number[]; records?: number[]; counters?: Record<string, number>; stats: { meanScore: number; perfectRate: number; avgAvoidableBusts: number; avgUnavoidableBusts: number; composition: { streak: number } } }[];
}

function load(path: string, engine: string | undefined) {
  const file = JSON.parse(readFileSync(path, 'utf8')) as Saved;
  const e = engine ? file.engines.find((x) => x.name === engine) : file.engines.length === 1 ? file.engines[0] : undefined;
  if (!e) throw new Error(`engine ${engine ? `"${engine}"` : '(ambiguous – give --baseEngine/--candEngine)'} not in ${path} (${file.engines.map((x) => x.name).join(', ')})`);
  return { file, e };
}

const basePath = arg('base')!;
const candPath = arg('cand')!;
if (!basePath || !candPath) throw new Error('need --base <file> and --cand <file>');
const base = load(basePath, arg('baseEngine', 'optimal'));
const cand = load(candPath, arg('candEngine'));
if (base.file.set !== cand.file.set || base.file.seed !== cand.file.seed || base.file.startIndex !== cand.file.startIndex || base.file.games !== cand.file.games) {
  throw new Error(`the two files do not cover the same decks: ${base.file.set} ${base.file.seed} ${base.file.startIndex}+${base.file.games} vs ${cand.file.set} ${cand.file.seed} ${cand.file.startIndex}+${cand.file.games}`);
}
const n = base.e.scores.length;
if (cand.e.scores.length !== n) throw new Error(`score arrays differ in length: ${n} vs ${cand.e.scores.length}`);
const d: number[] = [];
for (let i = 0; i < n; i++) d.push(cand.e.scores[i]! - base.e.scores[i]!);
const mean = d.reduce((x, y) => x + y, 0) / n;
const sd = Math.sqrt(d.reduce((x, y) => x + (y - mean) ** 2, 0) / (n - 1));
const se = sd / Math.sqrt(n);
const wins = d.filter((x) => x > 0).length;
const losses = d.filter((x) => x < 0).length;
const ties = n - wins - losses;
const sorted = [...d].sort((x, y) => x - y);
const median = sorted[Math.floor(n / 2)]!;
const rate = (scores: number[], t: number) => scores.filter((x) => x >= t).length / scores.length;
const avg = (xs: number[]) => xs.reduce((x, y) => x + y, 0) / xs.length;
const sign = (x: number) => (x >= 0 ? `+${x.toFixed(1)}` : x.toFixed(1));
const pct = (x: number) => `${(x * 100).toFixed(1)} %`;
const perGame = (c: Record<string, number> | undefined) => (c ? Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v / n])) : undefined);

const row = (name: string, e: Saved['engines'][number]) => ({
  name,
  label: e.label,
  mean: avg(e.scores),
  perfectRate: e.stats.perfectRate,
  avoidableBusts: e.stats.avgAvoidableBusts,
  unavoidableBusts: e.stats.avgUnavoidableBusts,
  streakPoints: e.stats.composition.streak,
  ge9000: rate(e.scores, 9000),
  ge10000: rate(e.scores, 10000),
  seconds: e.seconds,
  secondsPerGame: e.seconds / n,
  countersPerGame: perGame(e.counters),
});
const summary = {
  generatedAt: new Date().toISOString(),
  commandLine: process.argv.slice(1).join(' '),
  set: base.file.set,
  seed: base.file.seed,
  startIndex: base.file.startIndex,
  games: n,
  deckRange: `${base.file.set} ${base.file.startIndex}–${base.file.startIndex + n - 1}`,
  base: { file: basePath, ...row(base.e.name, base.e), threads: base.file.threads },
  candidate: { file: candPath, ...row(cand.e.name, cand.e), threads: cand.file.threads },
  paired: { meanDiff: mean, stdError: se, ci95: [mean - 1.96 * se, mean + 1.96 * se], wins, ties, losses, winRate: wins / n, tieRate: ties / n, lossRate: losses / n, medianDiff: median, sdDiff: sd },
};
console.log(`${summary.deckRange} · ${n} decks`);
for (const [tag, r] of [['base', summary.base], ['cand', summary.candidate]] as const) {
  console.log(`  ${tag}  ${r.name.padEnd(36)} mean ${r.mean.toFixed(1)} · perfect ${pct(r.perfectRate)} · avoidable busts ${r.avoidableBusts.toFixed(3)} · unavoidable ${r.unavoidableBusts.toFixed(3)} · ≥9k ${pct(r.ge9000)} · ≥10k ${pct(r.ge10000)} · streak ${r.streakPoints.toFixed(0)} · ${r.seconds.toFixed(0)} s (${r.secondsPerGame.toFixed(2)} s/game, ${r.threads ?? '?'} threads)`);
  if (r.countersPerGame) console.log(`        counters/game: ${Object.entries(r.countersPerGame).map(([k, v]) => `${k} ${v.toFixed(3)}`).join(' · ')}`);
}
console.log(`  paired cand − base: mean ${sign(mean)} (SE ${se.toFixed(1)}, 95 % CI [${sign(mean - 1.96 * se)}, ${sign(mean + 1.96 * se)}]) · median ${sign(median)} · wins ${wins} / ties ${ties} / losses ${losses} · perfect ${sign((summary.candidate.perfectRate - summary.base.perfectRate) * 100)} pp`);
const out = arg('out');
if (out) {
  writeFileSync(out, JSON.stringify(summary, null, 1));
  console.log(`Saved → ${out}`);
}
