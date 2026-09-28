/**
 * Paired comparison of two engines from SAVED pairedBenchmark files (same deck set, same indices), with the engine
 * names given as their own arguments – scripts/pairSaved.ts's "file:name" form breaks on engine names that contain ':'
 * (e.g. "optimal@rerank=1:300").
 *
 *   npx tsx scripts/pairFiles.ts --a sim-results/opponent/base-screen-400.json --aName optimal \
 *                                --b sim-results/opponent/p15-rerank-screen.json --bName optimal@rerank=1 [--json out.json]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { arg } from './simulate';

interface Saved { set: string; seed: number; startIndex: number; games: number; engines: { name: string; label: string; scores: number[]; stats: { perfectRate: number; avgAvoidableBusts: number; avgUnavoidableBusts: number; meanScore: number; composition: { streak: number } }; seconds: number }[] }
function load(path: string, name: string) {
  const file = JSON.parse(readFileSync(path, 'utf8')) as Saved;
  const e = file.engines.find((x) => x.name === name);
  if (!e) throw new Error(`engine "${name}" not in ${path} (${file.engines.map((x) => x.name).join(', ')})`);
  return { file, e };
}
const a = load(arg('a')!, arg('aName', 'optimal')!);
const b = load(arg('b')!, arg('bName')!);
if (a.file.set !== b.file.set || a.file.seed !== b.file.seed || a.file.startIndex !== b.file.startIndex) throw new Error('the two files do not cover the same decks');
const n = Math.min(a.e.scores.length, b.e.scores.length);
const d: number[] = [];
for (let i = 0; i < n; i++) d.push(b.e.scores[i]! - a.e.scores[i]!);
const mean = d.reduce((x, y) => x + y, 0) / n;
const sd = Math.sqrt(d.reduce((x, y) => x + (y - mean) ** 2, 0) / (n - 1));
const se = sd / Math.sqrt(n);
const wins = d.filter((x) => x > 0).length;
const losses = d.filter((x) => x < 0).length;
const avg = (xs: number[]) => xs.reduce((x, y) => x + y, 0) / xs.length;
const ge = (xs: number[], t: number) => xs.filter((x) => x >= t).length / xs.length;
const out = {
  decks: n, set: a.file.set, startIndex: a.file.startIndex, a: { file: arg('a'), name: a.e.name, mean: avg(a.e.scores.slice(0, n)), perfect: a.e.stats.perfectRate, avoidableBusts: a.e.stats.avgAvoidableBusts, unavoidableBusts: a.e.stats.avgUnavoidableBusts, streakPts: a.e.stats.composition.streak, seconds: a.e.seconds, ge9k: ge(a.e.scores, 9000), ge10k: ge(a.e.scores, 10000) },
  b: { file: arg('b'), name: b.e.name, mean: avg(b.e.scores.slice(0, n)), perfect: b.e.stats.perfectRate, avoidableBusts: b.e.stats.avgAvoidableBusts, unavoidableBusts: b.e.stats.avgUnavoidableBusts, streakPts: b.e.stats.composition.streak, seconds: b.e.seconds, ge9k: ge(b.e.scores, 9000), ge10k: ge(b.e.scores, 10000) },
  meanDiff: mean, se, ci95: [mean - 1.96 * se, mean + 1.96 * se], wins, ties: n - wins - losses, losses,
};
console.log(`\nA = ${a.e.name} [${arg('a')}]\nB = ${b.e.name} [${arg('b')}]\n${n} ${a.file.set} decks (${a.file.startIndex}…${a.file.startIndex + n - 1})`);
console.log(`  mean  A ${out.a.mean.toFixed(1)} · B ${out.b.mean.toFixed(1)} · B − A = ${mean >= 0 ? '+' : ''}${mean.toFixed(1)} · SE ${se.toFixed(1)} · 95 % CI [${out.ci95[0]!.toFixed(1)}, ${out.ci95[1]!.toFixed(1)}] · B wins ${wins} / ties ${n - wins - losses} / loses ${losses}`);
console.log(`  perfect  A ${(100 * out.a.perfect).toFixed(1)} % · B ${(100 * out.b.perfect).toFixed(1)} %   avoidable busts A ${out.a.avoidableBusts.toFixed(2)} · B ${out.b.avoidableBusts.toFixed(2)}   streak pts A ${out.a.streakPts.toFixed(0)} · B ${out.b.streakPts.toFixed(0)}   ≥ 9k A ${(100 * out.a.ge9k).toFixed(1)} % · B ${(100 * out.b.ge9k).toFixed(1)} %   ≥ 10k A ${(100 * out.a.ge10k).toFixed(1)} % · B ${(100 * out.b.ge10k).toFixed(1)} %   seconds A ${out.a.seconds.toFixed(0)} · B ${out.b.seconds.toFixed(0)}`);
const j = arg('json');
if (j) writeFileSync(j, JSON.stringify(out, null, 1));
