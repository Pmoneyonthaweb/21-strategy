/** Paired research for the new game's streak semantics. Old models are explicitly marked transplants. */
import { writeFileSync } from 'node:fs';
import { PERSISTENT_STREAK_RULES } from '../src/config/persistentStreakRules';
import { rulesVersion } from '../src/config/gameRules';
import { OPTIMAL_SIM_SEARCH } from '../src/engine/strategyEngineV2';
import { finalizeStats, type SimAccumulator, RECORD_SIZE } from '../src/engine/simulator';
import { MODEL as MAZE_MODEL } from '../src/strategies/generated/maze-lin-v1c';
import { MODEL as OPTIMAL_MODEL } from '../src/strategies/generated/streak-full-v2';
import { MODEL as NEW_MODEL } from '../src/strategies/generated/persistent-streak-v2';
import { pairedComparison } from '../src/training/report';
import { arg, runParallel } from './simulate';

const games = Number(arg('games', '30'));
const startIndex = Number(arg('start', '0'));
const seed = Number(arg('seed', '7234511'));
const threads = Number(arg('threads', '3'));
const names = (arg('engines', 'fast,new-v2,new-v2-deep') ?? '').split(',');
const rules = PERSISTENT_STREAK_RULES;
const transplant = (model: typeof MAZE_MODEL) => ({ ...model, rulesVersion: undefined });

function variant(name: string) {
  const base = { games, startIndex, seed, rules, policyRules: rules, keepRecords: true };
  if (name === 'fast') return { ...base, policy: 'fast' as const };
  const model = name.startsWith('new-v2') ? NEW_MODEL : transplant(name.startsWith('optimal-') ? OPTIMAL_MODEL : MAZE_MODEL);
  const search = { ...OPTIMAL_SIM_SEARCH, endgameTarget: undefined };
  if (name === 'new-v2') return { ...base, policy: 'value-search' as const, model, search };
  if (name === 'new-v2-deep') return { ...base, policy: 'value-search' as const, model, search: { ...search, nodeBudget: 24000, endgame: { maxCards: 12, maxExpanded: 120000, ponderExpanded: 2000000 } } };
  if (name === 'maze-deep') return { ...base, policy: 'value-search' as const, model, search: { ...search, nodeBudget: 24000, endgame: { maxCards: 12, maxExpanded: 120000, ponderExpanded: 2000000 } } };
  if (name === 'maze-open') return { ...base, policy: 'value-search' as const, model, search: { ...search, safetyFilter: false, innerSafeMoves: false, endgameSafeOnly: false } };
  if (name === 'maze-transplant' || name === 'optimal-transplant') return { ...base, policy: 'value-search' as const, model, search };
  throw new Error(`Unknown variant ${name}`);
}

const results: { name: string; acc: SimAccumulator; stats: ReturnType<typeof finalizeStats> }[] = [];
for (const name of names) {
  const t0 = performance.now();
  const acc = await runParallel(variant(name), threads);
  const stats = finalizeStats(acc);
  results.push({ name, acc, stats });
  console.log(`${name}: mean ${stats.meanScore.toFixed(1)} ±${stats.meanCi95.toFixed(1)}, median ${stats.medianScore}, >=25k ${((acc.records ? Array.from({length:games},(_,i)=>acc.records![i*RECORD_SIZE]!) : []).filter(x=>x>=25000).length/games*100).toFixed(1)}%, perfect ${(stats.perfectRate*100).toFixed(1)}%, scoring events ${stats.avgScoringEvents.toFixed(2)}, streak points ${stats.composition.streak.toFixed(0)} (${((performance.now()-t0)/1000).toFixed(1)} s)`);
}
const comparisons = Object.fromEntries(results.slice(1).map(r=>[r.name,pairedComparison(results[0]!.acc,r.acc)]));
for (const [name,p] of Object.entries(comparisons)) console.log(`${name} vs ${results[0]!.name}: ${p.meanDiff.toFixed(1)}, 95% CI [${p.ci95.map(x=>x.toFixed(1)).join(', ')}]`);
const out = arg('out');
if (out) writeFileSync(out, JSON.stringify({ rulesVersion: rulesVersion(rules), rules, seed, startIndex, games, threads, warning: 'transplant models were trained on the original streak rule; exploratory only', engines: results.map(r=>({name:r.name,stats:r.stats,scores:Array.from({length:games},(_,i)=>r.acc.records![i*RECORD_SIZE]!)})), comparisons }));
