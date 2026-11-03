/**
 * PAIRED BENCHMARK: every engine plays EXACTLY the same shuffled decks, scored
 * with the real rules. Reports the full metric set per engine and the paired
 * difference of each engine against the first one (mean, SE, 95 % CI, win rate).
 *
 *   npx tsx scripts/pairedBenchmark.ts --engines old,new --set test --games 10000 --out sim-results/paired/final.json
 *   npx tsx scripts/pairedBenchmark.ts --engines A,B,C,C2,D,E,F --set validation --games 3000      (ablation)
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { availableParallelism, cpus, totalmem } from 'node:os';
import { finalizeStats, rateAtLeast, RECORD_FIELDS, RECORD_SIZE, type SimAccumulator, type SimStats } from '../src/engine/simulator';
import { deckSetByName } from '../src/training/seeds';
import { pairedComparison } from '../src/training/report';
import { arg, gitCommit, runParallel } from './simulate';
import { engineSpec, REAL_RULES } from './engines';
import { rulesVersion } from '../src/config/gameRules';

const names = (arg('engines', 'old,new') ?? 'old,new').split(',').map((s) => s.trim()).filter(Boolean);
const set = deckSetByName(arg('set', 'validation')!);
const games = Number(arg('games', '3000'));
const startIndex = Number(arg('start', '0'));
const threads = Number(arg('threads', String(Math.max(1, availableParallelism() - 1))));
const out = arg('out');
// --decks <file>: a pre-generated deck set (scripts/genSafeDecks.ts) instead of a seeded stream
const decksFile = arg('decks');
const deckFile = decksFile ? (JSON.parse(readFileSync(decksFile, 'utf8')) as { name: string; setHash: string; decks: { ranks: number[] }[] }) : null;
const explicitDecks = deckFile ? deckFile.decks.map((d) => d.ranks) : undefined;
const modelOverride = arg('model');
// --replays <dir>: write every game (dealt order + move per card) of every engine to <dir>/<engine>.jsonl
const replayDir = arg('replays');

const f0 = (x: number) => Math.round(x).toLocaleString('en-US');
const f2 = (x: number) => x.toFixed(2);
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const sign = (x: number) => (x >= 0 ? `+${x.toFixed(1)}` : x.toFixed(1));

if (deckFile) console.log(`deck file ${decksFile}: set "${deckFile.name}", ${deckFile.decks.length} decks, set hash ${deckFile.setHash}`);
console.log(`\nPaired benchmark · ${games.toLocaleString()} ${deckFile ? deckFile.name : set.name} decks (${startIndex}…${startIndex + games - 1}) · rules: streak ${REAL_RULES.streakFormula} ${JSON.stringify(REAL_RULES.streakBonusTable)} beyond=${REAL_RULES.streakBeyondTable}\n`);

const runs: { name: string; label: string; acc: SimAccumulator; stats: SimStats; seconds: number; model: string | null; search: unknown }[] = [];
for (const name of names) {
  const spec = engineSpec(name, modelOverride);
  const t0 = performance.now();
  const acc = await runParallel({ games, seed: set.seed, startIndex, rules: REAL_RULES, keepRecords: true, keepReplays: replayDir !== undefined, decks: explicitDecks, ...spec }, threads);
  const seconds = (performance.now() - t0) / 1000;
  const stats = finalizeStats(acc);
  runs.push({ name, label: spec.label, acc, stats, seconds, model: spec.model ? `${spec.model.name}@${spec.model.version}` : null, search: spec.search ?? null });
  console.log(`  ${spec.label.padEnd(52)} mean ${f0(stats.meanScore)} · median ${f0(stats.medianScore)} · streak pts ${f0(stats.composition.streak)} · perfect ${pct(stats.perfectRate)}   (${seconds.toFixed(0)}s)`);
  // phase 14: how often each root rule changed a decision, per game (summed over the worker threads)
  if (acc.counters) console.log(`    rule fires per game: ${Object.entries(acc.counters).map(([k, v]) => `${k} ${(v / acc.games).toFixed(3)}`).join(' · ')}`);
}

const rows: [string, (s: SimStats) => string][] = [
  ['Average score', (s) => `${f0(s.meanScore)} ±${f0(s.meanCi95)}`],
  ['Median score', (s) => f0(s.medianScore)],
  ['Std dev', (s) => f0(s.stdDevScore)],
  ['P1 / P5 (left tail)', (s) => `${f0(s.p1Score)} / ${f0(s.p5Score)}`],
  ['P10 / P25', (s) => `${f0(s.p10Score)} / ${f0(s.p25Score)}`],
  ['P75 / P90', (s) => `${f0(s.p75Score)} / ${f0(s.p90Score)}`],
  ['P95 / P99', (s) => `${f0(s.p95Score)} / ${f0(s.p99Score)}`],
  ['Highest / lowest', (s) => `${f0(s.maxScore)} / ${f0(s.minScore)}`],
  ['Perfect completion %', (s) => pct(s.perfectRate)],
  ['Deck completion %', (s) => pct(s.completionRate)],
  ['Bust rate (games with a bust)', (s) => pct(s.bustRate)],
  ['Busts / game', (s) => f2(s.avgBusts)],
  ['— avoidable / unavoidable', (s) => `${f2(s.avgAvoidableBusts)} / ${f2(s.avgUnavoidableBusts)}`],
  ['Cards scored / game', (s) => f2(s.avgCardsScored)],
  ['Cards stranded / held / busted', (s) => `${f2(s.avgCardsStranded)} / ${f2(s.avgCardsHeld)} / ${f2(s.avgCardsBusted)}`],
  ['Normal 21s / game', (s) => f2(s.avg21s)],
  ['Five-card hands / game', (s) => f2(s.avgFiveCards)],
  ['Five-card 21s / game', (s) => f2(s.avgFiveCard21s)],
  ['777s / game', (s) => f2(s.avgThreeSevens)],
  ['STREAK BONUS points / game', (s) => f0(s.composition.streak)],
  ['2-score chains / game', (s) => f2(s.avgChains2)],
  ['3-score chains / game', (s) => f2(s.avgChains3)],
  ['4-score chains / game', (s) => f2(s.avgChains4)],
  ['5+ score chains / game', (s) => f2(s.avgChains5plus)],
  ['Longest chain (avg)', (s) => f2(s.avgLongestStreak)],
  ['Scoring events / game', (s) => f2(s.avgScoringEvents)],
  ['Isolated scoring events %', (s) => pct(s.isolatedScoringShare)],
  ['Points per scoring event', (s) => f0(s.pointsPerScoringEvent)],
  ['Base hand points / game', (s) => f0(s.composition.normal21 + s.composition.threeSevens + s.composition.fiveCard + s.composition.fiveCard21)],
  ['Perfect bonus points / game', (s) => f0(s.composition.perfectDeck)],
  ['Streak bonus per 21', (s) => f0(s.streakBonusPerHand[0]!)],
  ['Streak bonus per 777', (s) => f0(s.streakBonusPerHand[1]!)],
  ['Streak bonus per five-card', (s) => f0(s.streakBonusPerHand[2]!)],
  ['Streak bonus per five-card 21', (s) => f0(s.streakBonusPerHand[3]!)],
  ['Scored ALONE: 21 / 777 / 5c / 5c21', (s) => s.isolatedShareByHand.map((x) => `${Math.round(x * 100)}`).join('/') + ' %'],
  ['STAY used / game', (s) => f2(s.avgHoldsUsed)],
  ['STAY: average card number', (s) => s.avgStayCardNumber.toFixed(1)],
  ['% ≥ 8,000', (s) => pct(rateAtLeast(s, 8000))],
  ['% ≥ 8,500', (s) => pct(rateAtLeast(s, 8500))],
  ['% ≥ 9,000', (s) => pct(rateAtLeast(s, 9000))],
  ['% ≥ 9,500', (s) => pct(rateAtLeast(s, 9500))],
  ['% ≥ 10,000', (s) => pct(rateAtLeast(s, 10000))],
  ['% ≥ 10,500', (s) => pct(rateAtLeast(s, 10500))],
  ['% ≥ 11,000', (s) => pct(rateAtLeast(s, 11000))],
];
console.log(`\n${''.padEnd(34)}${runs.map((r) => r.name.padStart(16)).join('')}`);
for (const [label, get] of rows) console.log(`${label.padEnd(34)}${runs.map((r) => get(r.stats).padStart(16)).join('')}`);

const ref = runs[0]!;
const paired: Record<string, ReturnType<typeof pairedComparison> & { medianDiff: number }> = {};
console.log(`\nPaired differences vs ${ref.name} (same decks):`);
for (const r of runs.slice(1)) {
  const p = pairedComparison(ref.acc, r.acc);
  const diffs: number[] = [];
  for (let i = 0; i < p.games; i++) diffs.push(r.acc.records![i * RECORD_SIZE]! - ref.acc.records![i * RECORD_SIZE]!);
  diffs.sort((a, b) => a - b);
  const medianDiff = diffs[Math.floor(diffs.length / 2)]!;
  paired[r.name] = { ...p, medianDiff };
  console.log(
    `  ${r.name.padEnd(12)} mean ${sign(p.meanDiff)} (SE ${p.stdError.toFixed(1)}, 95% CI [${sign(p.ci95[0])}, ${sign(p.ci95[1])}]) · median diff ${sign(medianDiff)} · wins ${pct(p.winRate)} ties ${pct(p.tieRate)} losses ${pct(p.lossRate)} · streak pts ${sign(r.stats.composition.streak - ref.stats.composition.streak)} · perfect ${sign((r.stats.perfectRate - ref.stats.perfectRate) * 100)} pp`,
  );
}

if (replayDir) {
  mkdirSync(replayDir, { recursive: true });
  for (const r of runs) {
    const rows = (r.acc.replays ?? []).map((g, i) =>
      JSON.stringify({ engine: r.name, set: deckFile ? deckFile.name : set.name, index: g.index, score: r.acc.records![i * RECORD_SIZE]!, cards: g.cards.join(','), moves: g.moves.join(',') }),
    );
    writeFileSync(`${replayDir}/${r.name.replace(/[^A-Za-z0-9=+.-]/g, '_')}.jsonl`, rows.join('\n') + '\n');
  }
  console.log(`Replays → ${replayDir}`);
}

if (out) {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(
    out,
    JSON.stringify({
      generatedAt: new Date().toISOString(),
      commit: gitCommit(),
      set: deckFile ? deckFile.name : set.name,
      seed: deckFile ? null : set.seed,
      deckFile: deckFile ? { path: decksFile, setHash: deckFile.setHash } : null,
      startIndex,
      games,
      rules: { streakFormula: REAL_RULES.streakFormula, streakBonusTable: REAL_RULES.streakBonusTable, streakBeyondTable: REAL_RULES.streakBeyondTable, stacking: REAL_RULES.stacking.mode },
      rulesVersion: rulesVersion(REAL_RULES),
      // provenance the phase-3/4 files lacked: results depend (slightly) on the thread partition, and on the machine for wall time
      threads,
      machine: { cpu: cpus()[0]?.model ?? 'unknown', cores: cpus().length, memoryGB: Math.round(totalmem() / 2 ** 30), node: process.version, platform: process.platform },
      recordFields: RECORD_FIELDS,
      engines: runs.map((r) => ({
        name: r.name,
        label: r.label,
        model: r.model,
        search: r.search,
        seconds: r.seconds,
        stats: r.stats,
        // phase 14: engine counters summed over the run (lane-rule fires), when the engine has any
        ...(r.acc.counters ? { counters: r.acc.counters } : {}),
        scores: Array.from({ length: r.acc.games }, (_, i) => r.acc.records![i * RECORD_SIZE]!),
        // full per-game records (RECORD_FIELDS) so base / special-hand / streak / Perfect contributions, busts and STAYs can be paired later
        records: Array.from(r.acc.records!.subarray(0, r.acc.games * RECORD_SIZE)),
      })),
      paired,
    }),
  );
  console.log(`\nSaved → ${out}`);
}
