/**
 * PHASE 15 – COST of the rollout tie-break in simulation: seconds per game, tie-breaks per game and playouts per game for
 * a grid of `@rolltie=` settings, each engine run in THIS process on one thread over one deck range (so the timings are
 * comparable and not confounded by thread scheduling).
 *
 *   npx tsx scripts/p15RolltieCost.ts --settings optimal,16:40:400,16:40:2000,16:100:400,16:100:2000,32:40:400,32:40:2000,32:100:400,32:100:2000
 *       --set train --start 300000 --games 30 --out sim-results/opponent/p15-rolltie-cost.json [--base optimal]
 *
 * Shardable (one deck range per process: --start / --games, one --out per shard) and resumable (a setting already in the
 * output file for the same set / start / games is skipped). The output carries the command line, the deck range and the
 * counts of every row.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { deckSetByName } from '../src/training/seeds';
import { finalizeStats, RECORD_FIELDS, RECORD_SIZE, runSimulation } from '../src/engine/simulator';
import { engineSpec, REAL_RULES } from './engines';
import { arg, gitCommit } from './simulate';

interface Row {
  setting: string;
  engine: string;
  label: string;
  games: number;
  seconds: number;
  secondsPerGame: number;
  meanScore: number;
  perfectRate: number;
  avoidableBusts: number;
  decisions: number;
  decisionUsMean: number;
  countersPerGame: Record<string, number> | null;
  /** Tie-breaks per game, playouts per tie-break, cards played inside playouts per game (0 for the baseline). */
  triedPerGame: number;
  changedPerGame: number;
  playoutsPerTry: number;
  playoutCardsPerGame: number;
}
interface Output { commandLine: string; commit: string; set: string; seed: number; startIndex: number; games: number; deckRange: string; base: string; rows: Row[] }

const base = arg('base', 'optimal')!;
const settings = (arg('settings', 'optimal,16:40:400,16:100:400,32:40:400,32:100:400,16:40:2000,16:100:2000,32:40:2000,32:100:2000') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const set = deckSetByName(arg('set', 'train')!);
const startIndex = Number(arg('start', '300000'));
const games = Number(arg('games', '30'));
const out = arg('out');
const commandLine = process.argv.slice(1).join(' ');
const deckRange = `${set.name} ${startIndex}–${startIndex + games - 1}`;

let output: Output = { commandLine, commit: gitCommit(), set: set.name, seed: set.seed, startIndex, games, deckRange, base, rows: [] };
if (out && existsSync(out)) {
  const prev = JSON.parse(readFileSync(out, 'utf8')) as Output;
  if (prev.set === output.set && prev.startIndex === startIndex && prev.games === games && prev.base === base) output = { ...prev, commandLine: `${prev.commandLine} ;; ${commandLine}`, commit: output.commit };
  else console.log(`(${out} covers ${prev.deckRange} with base ${prev.base} – starting a new file)`);
}
console.log(`rollout tie-break cost · ${deckRange} · one thread, one process · base ${base}\n`);
console.log(`  ${'setting'.padEnd(14)} ${'s/game'.padStart(7)} ${'mean'.padStart(7)} ${'perfect'.padStart(8)} ${'tried/g'.padStart(8)} ${'chg/g'.padStart(6)} ${'play/try'.padStart(9)} ${'cards/g'.padStart(8)} ${'us/dec'.padStart(7)}`);
for (const r of output.rows) console.log(fmt(r) + '   (from file)');
for (const setting of settings) {
  if (output.rows.some((r) => r.setting === setting)) continue;
  const engine = setting === base || setting.includes('@') ? setting : `${base}@rolltie=${setting}`;
  const spec = engineSpec(engine);
  const t0 = performance.now();
  const acc = runSimulation({ games, seed: set.seed, startIndex, rules: REAL_RULES, keepRecords: true, ...spec });
  const seconds = (performance.now() - t0) / 1000;
  const stats = finalizeStats(acc);
  const c = acc.counters ?? null;
  const tried = c?.rollTried ?? 0;
  // total decision time of the run (µs), from the per-game records
  const usField = RECORD_FIELDS.indexOf('decisionUs');
  let decisionUs = 0;
  for (let g = 0; g < acc.games; g++) decisionUs += acc.records![g * RECORD_SIZE + usField]!;
  const row: Row = {
    setting,
    engine,
    label: spec.label,
    games,
    seconds,
    secondsPerGame: seconds / games,
    meanScore: stats.meanScore,
    perfectRate: stats.perfectRate,
    avoidableBusts: stats.avgAvoidableBusts,
    decisions: acc.decisions,
    decisionUsMean: acc.decisions > 0 ? decisionUs / acc.decisions : 0,
    countersPerGame: c ? Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v / games])) : null,
    triedPerGame: tried / games,
    changedPerGame: (c?.rollChanged ?? 0) / games,
    playoutsPerTry: tried > 0 ? (c?.rollPlayouts ?? 0) / tried : 0,
    playoutCardsPerGame: (c?.rollPlayoutCards ?? 0) / games,
  };
  output.rows.push(row);
  console.log(fmt(row));
  if (out) writeFileSync(out, JSON.stringify(output, null, 1));
}
if (out) console.log(`\nSaved → ${out}`);

function fmt(r: Row): string {
  return `  ${r.setting.padEnd(14)} ${r.secondsPerGame.toFixed(2).padStart(7)} ${r.meanScore.toFixed(0).padStart(7)} ${(r.perfectRate * 100).toFixed(1).padStart(7)}% ${r.triedPerGame.toFixed(2).padStart(8)} ${r.changedPerGame.toFixed(2).padStart(6)} ${r.playoutsPerTry.toFixed(1).padStart(9)} ${r.playoutCardsPerGame.toFixed(0).padStart(8)} ${r.decisionUsMean.toFixed(0).padStart(7)}`;
}
