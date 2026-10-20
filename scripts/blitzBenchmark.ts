/**
 * 21 BLITZ PAIRED BENCHMARK: the Blitz preset of Optimal 8 plays IDENTICAL seeded Blitz decks under several planning
 * arms and the arms are compared pairwise (same decks → paired differences with 95 % intervals).
 *
 *   npx tsx scripts/blitzBenchmark.ts --arms base,none,always,selective --start 600000 --games 400 --out sim-results/blitz/dev-400.json
 *   npx tsx scripts/blitzBenchmark.ts --arms none,always,selective --start 610000 --games 1000 --out sim-results/blitz/final-1000.json --replays sim-results/blitz/replays
 *
 * Arms:
 *   base      – no peeking, no undo recovery (the plain Optimal-8 decision procedure under the Blitz rules)
 *   none      – no peeking; when every placement busts, undoing the previous card is evaluated
 *   always    – peek at the next card whenever a reversible provisional placement exists (+ recovery)
 *   selective – peek when the value of information beats the expected time cost of changing the move (+ recovery)
 *
 * Decks: the VALIDATION seed stream (training/seeds.ts) shuffled with the Blitz deck composition; deck i is
 * deriveSeed(VALIDATION.seed, i). Dev decks 600,000–600,399; final (held-out) decks 610,000–610,999 – never tune on them.
 * Every number is conditional on the ASSUMED time model (config/blitzEngine.ts) and the PROVISIONAL rule fields
 * (config/blitzRules.ts BLITZ_CALIBRATION_CHECKLIST); the report says so.
 */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { BLITZ_RULES, blitzRulesVersion } from '../src/config/blitzRules';
import { BLITZ_ENGINE, BLITZ_SIM_SEARCH, BLITZ_TIME_MODEL, blitzEvaluator } from '../src/config/blitzEngine';
import { createRng, deriveSeed, shuffledDeckIndices } from '../src/engine/cards';
import { getCompactRules } from '../src/engine/compactGame';
import { createSearchV2 } from '../src/engine/strategyEngineV2';
import { loadValueModel } from '../src/engine/valueModel';
import { BLITZ_RECORD_FIELDS, blitzRecord, DEFAULT_BLITZ_SIM, simulateBlitzGame, type BlitzSimConfig, type BlitzTraceStep } from '../src/engine/blitzPlanning';
import { DECK_SETS } from '../src/training/seeds';
import { STRATEGY_MODELS } from '../src/strategies/index';

type ArmName = 'base' | 'none' | 'always' | 'selective';
const ARMS: Record<ArmName, { label: string; cfg: BlitzSimConfig }> = {
  base: { label: 'base · Optimal 8 under Blitz rules, no peek, no undo recovery', cfg: { ...DEFAULT_BLITZ_SIM, peek: 'none', recovery: false } },
  none: { label: 'none · no peek, undo recovery of forced busts', cfg: { ...DEFAULT_BLITZ_SIM, peek: 'none', recovery: true } },
  always: { label: 'always · peek whenever a reversible placement exists', cfg: { ...DEFAULT_BLITZ_SIM, peek: 'always', recovery: true } },
  selective: { label: 'selective · peek when VOI > expected time cost', cfg: { ...DEFAULT_BLITZ_SIM, peek: 'selective', recovery: true } },
};

interface Job {
  kind: 'blitz';
  arm: ArmName;
  start: number;
  games: number;
  replays: boolean;
  model?: string;
}
interface JobResult {
  records: number[][];
  traces: { index: number; cards: number[]; steps: BlitzTraceStep[] }[];
  decisions: number;
}

export function arg(name: string, def?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}

function dealDeck(index: number): Uint8Array {
  const cr = getCompactRules(BLITZ_RULES);
  const out = new Uint8Array(cr.deckSize);
  shuffledDeckIndices(createRng(deriveSeed(DECK_SETS.VALIDATION.seed, index)), BLITZ_RULES, out);
  return out;
}

/** --model <name>: evaluate leaves with this registered model instead of the preset's evaluator (model comparisons). */
function evaluatorModel(name: string | undefined) {
  if (!name) return blitzEvaluator().model;
  const m = STRATEGY_MODELS[name];
  if (!m) throw new Error(`Unknown model "${name}" (available: ${Object.keys(STRATEGY_MODELS).join(', ')})`);
  return m;
}

function runJob(job: Job): JobResult {
  const cr = getCompactRules(BLITZ_RULES);
  const search = createSearchV2(loadValueModel(evaluatorModel(job.model)), cr, BLITZ_SIM_SEARCH);
  const cfg = ARMS[job.arm].cfg;
  const records: number[][] = [];
  const traces: JobResult['traces'] = [];
  let decisions = 0;
  for (let g = 0; g < job.games; g++) {
    const index = job.start + g;
    const deck = dealDeck(index);
    const trace: BlitzTraceStep[] | undefined = job.replays ? [] : undefined;
    try {
      const r = simulateBlitzGame(deck, search, cfg, trace);
      records.push(blitzRecord(r));
      decisions += r.cardsPlayed;
      if (trace) traces.push({ index, cards: Array.from(deck.subarray(0, r.cardsPlayed)), steps: trace });
    } catch (e) {
      console.error(`[blitz] arm ${job.arm} deck ${index} failed:`, e instanceof Error ? e.message : e);
      const failed = blitzRecord({
        score: 0, timeAward: 0, displayed: 0, ptsHands: 0, ptsStreak: 0, ptsTerminal: 0, timeSec: 0, timeUp: false, cardsPlayed: 0, busts: 0, completed: false,
        perfect: false, noBust: false, wildClears: 0, clears: 0, longestStreak: 0, peeks: 0, peekChanges: 0, recoveries: 0, recoveriesConsidered: 0, forcedBusts: 0,
        avoidableBusts: 0, undos: 0, decisionUs: 0, maxDecisionUs: 0, failed: true,
      });
      records.push(failed);
    }
  }
  return { records, traces, decisions };
}

const TSX_API = pathToFileURL(createRequire(import.meta.url).resolve('tsx/esm/api')).href;
const WORKER_BOOT = `import(${JSON.stringify(TSX_API)}).then(({ register }) => { register(); return import(${JSON.stringify(import.meta.url)}); })`;

async function runArm(arm: ArmName, start: number, games: number, threads: number, replays: boolean, model?: string): Promise<JobResult> {
  const per = Math.ceil(games / threads);
  const jobs: Promise<JobResult>[] = [];
  for (let t = 0; t < threads; t++) {
    const s = start + t * per;
    const g = Math.min(per, games - t * per);
    if (g <= 0) break;
    const job: Job = { kind: 'blitz', arm, start: s, games: g, replays, model };
    jobs.push(
      new Promise((resolve, reject) => {
        const w = new Worker(WORKER_BOOT, { eval: true, workerData: job });
        w.once('message', (r: JobResult) => resolve(r));
        w.once('error', reject);
      }),
    );
  }
  const parts = await Promise.all(jobs);
  return { records: parts.flatMap((p) => p.records), traces: parts.flatMap((p) => p.traces), decisions: parts.reduce((a, p) => a + p.decisions, 0) };
}

// ---- statistics -----------------------------------------------------------------------------------------------------

const F = Object.fromEntries(BLITZ_RECORD_FIELDS.map((f, i) => [f, i])) as Record<(typeof BLITZ_RECORD_FIELDS)[number], number>;
const col = (recs: number[][], f: keyof typeof F) => recs.map((r) => r[F[f]]!);
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const quantile = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))] ?? 0;
};
const sd = (xs: number[]) => {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / Math.max(1, xs.length - 1));
};
const rate = (xs: number[]) => mean(xs);
const f0 = (x: number) => Math.round(x).toLocaleString('en-US');
const f1 = (x: number) => x.toFixed(1);
const f2 = (x: number) => x.toFixed(2);
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const sign = (x: number) => (x >= 0 ? `+${x.toFixed(1)}` : x.toFixed(1));

function summarize(recs: number[][]) {
  const d = col(recs, 'displayed');
  const us = col(recs, 'decisionUs');
  const cards = col(recs, 'cardsPlayed');
  const perDecision = recs.map((r) => (r[F.cardsPlayed]! > 0 ? r[F.decisionUs]! / r[F.cardsPlayed]! : 0));
  return {
    games: recs.length,
    mean: mean(d),
    sd: sd(d),
    se: sd(d) / Math.sqrt(Math.max(1, recs.length)),
    median: quantile(d, 0.5),
    p5: quantile(d, 0.05),
    p10: quantile(d, 0.1),
    p25: quantile(d, 0.25),
    p75: quantile(d, 0.75),
    p90: quantile(d, 0.9),
    p95: quantile(d, 0.95),
    min: Math.min(...d),
    max: Math.max(...d),
    meanBoard: mean(col(recs, 'score')),
    meanHands: mean(col(recs, 'ptsHands')),
    meanStreak: mean(col(recs, 'ptsStreak')),
    meanTerminal: mean(col(recs, 'ptsTerminal')),
    meanTime: mean(col(recs, 'timeAward')),
    meanSeconds: mean(col(recs, 'timeSec')),
    noBustRate: rate(col(recs, 'noBust')),
    perfectRate: rate(col(recs, 'perfect')),
    completionRate: rate(col(recs, 'completed')),
    timeUpRate: rate(col(recs, 'timeUp')),
    bustsPerGame: mean(col(recs, 'busts')),
    forcedBustsPerGame: mean(col(recs, 'forcedBusts')),
    avoidableBustsPerGame: mean(col(recs, 'avoidableBusts')),
    wildClearsPerGame: mean(col(recs, 'wildClears')),
    clearsPerGame: mean(col(recs, 'clears')),
    longestStreak: mean(col(recs, 'longestStreak')),
    peeksPerGame: mean(col(recs, 'peeks')),
    peekChangesPerGame: mean(col(recs, 'peekChanges')),
    recoveriesPerGame: mean(col(recs, 'recoveries')),
    recoveriesConsideredPerGame: mean(col(recs, 'recoveriesConsidered')),
    undosPerGame: mean(col(recs, 'undos')),
    cardsPlayed: mean(cards),
    decisionUsMean: mean(perDecision),
    decisionUsP99: quantile(col(recs, 'maxDecisionUs'), 0.99),
    gameUsMean: mean(us),
    failed: col(recs, 'failed').reduce((a, b) => a + b, 0),
  };
}

function paired(a: number[][], b: number[][], f: keyof typeof F = 'displayed') {
  const diffs = a.map((r, i) => b[i]![F[f]]! - r[F[f]]!);
  const m = mean(diffs);
  const se = sd(diffs) / Math.sqrt(Math.max(1, diffs.length));
  const wins = diffs.filter((x) => x > 0).length;
  const losses = diffs.filter((x) => x < 0).length;
  return { meanDiff: m, se, ci95: [m - 1.96 * se, m + 1.96 * se] as [number, number], medianDiff: quantile(diffs, 0.5), winRate: wins / diffs.length, lossRate: losses / diffs.length, tieRate: 1 - (wins + losses) / diffs.length };
}

function gitCommit(): string {
  try {
    const head = execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim();
    const dirty = execSync('git status --porcelain --untracked-files=no', { encoding: 'utf8' }).trim().length > 0;
    return dirty ? `${head}+dirty` : head;
  } catch {
    return 'unknown';
  }
}

// ---- entry points ---------------------------------------------------------------------------------------------------

if (!isMainThread && parentPort && (workerData as { kind?: string })?.kind === 'blitz') {
  parentPort.postMessage(runJob(workerData as Job));
} else if (isMainThread && process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arms = (arg('arms', 'base,none,always,selective') ?? '').split(',').map((s) => s.trim()).filter((s): s is ArmName => s in ARMS);
  if (arms.length === 0) throw new Error('--arms needs at least one of base, none, always, selective');
  const start = Number(arg('start', '600000'));
  const games = Number(arg('games', '400'));
  const threads = Number(arg('threads', String(Math.max(1, availableParallelism() - 1))));
  const out = arg('out');
  const replayDir = arg('replays');
  const modelName = arg('model');
  const ev = modelName ? { model: evaluatorModel(modelName), status: 'override' as const, note: `--model ${modelName} (${evaluatorModel(modelName).provenance.rolloutPolicy})` } : blitzEvaluator();
  console.log(`\n21 Blitz paired benchmark · ${games.toLocaleString()} VALIDATION-stream decks (${start}…${start + games - 1}) · rules ${blitzRulesVersion()} · evaluator ${ev.status}: ${ev.note}`);
  console.log(`time model (ASSUMED): ${BLITZ_TIME_MODEL.secondsPerCard}s/card, undo ${BLITZ_TIME_MODEL.secondsPerUndo}s, re-place ${BLITZ_TIME_MODEL.secondsPerReplace}s, ${BLITZ_TIME_MODEL.limitSec}s at ${BLITZ_TIME_MODEL.pointsPerSecond} pts/s · engine ${BLITZ_ENGINE.id} · threads ${threads}\n`);
  const runs: { arm: ArmName; label: string; result: JobResult; seconds: number; stats: ReturnType<typeof summarize> }[] = [];
  for (const arm of arms) {
    const t0 = performance.now();
    const result = await runArm(arm, start, games, threads, replayDir !== undefined, modelName);
    const seconds = (performance.now() - t0) / 1000;
    const stats = summarize(result.records);
    runs.push({ arm, label: ARMS[arm].label, result, seconds, stats });
    console.log(`  ${ARMS[arm].label.padEnd(62)} displayed mean ${f0(stats.mean)} ±${f0(1.96 * stats.se)} · median ${f0(stats.median)} · no-bust ${pct(stats.noBustRate)} · perfect ${pct(stats.perfectRate)} · peeks ${f2(stats.peeksPerGame)}   (${seconds.toFixed(0)}s)`);
  }
  const rows: [string, (s: ReturnType<typeof summarize>) => string][] = [
    ['Displayed score: mean ± 95% CI', (s) => `${f0(s.mean)} ±${f0(1.96 * s.se)}`],
    ['Median', (s) => f0(s.median)],
    ['Std dev', (s) => f0(s.sd)],
    ['P5 / P10 / P25', (s) => `${f0(s.p5)} / ${f0(s.p10)} / ${f0(s.p25)}`],
    ['P75 / P90 / P95', (s) => `${f0(s.p75)} / ${f0(s.p90)} / ${f0(s.p95)}`],
    ['Min / max', (s) => `${f0(s.min)} / ${f0(s.max)}`],
    ['— board points (hands + streak + terminal)', (s) => f0(s.meanBoard)],
    ['— hand points', (s) => f0(s.meanHands)],
    ['— consecutive-clear bonus points', (s) => f0(s.meanStreak)],
    ['— terminal awards (no-bust / perfect)', (s) => f0(s.meanTerminal)],
    ['— time award', (s) => f0(s.meanTime)],
    ['Seconds used (model)', (s) => f1(s.meanSeconds)],
    ['No-bust games', (s) => pct(s.noBustRate)],
    ['Perfect (empty board) games', (s) => pct(s.perfectRate)],
    ['Deck completion', (s) => pct(s.completionRate)],
    ['Time-up endings', (s) => pct(s.timeUpRate)],
    ['Busts / game (forced / avoidable)', (s) => `${f2(s.bustsPerGame)} (${f2(s.forcedBustsPerGame)} / ${f2(s.avoidableBustsPerGame)})`],
    ['Clears / game (wild clears)', (s) => `${f2(s.clearsPerGame)} (${f2(s.wildClearsPerGame)})`],
    ['Longest run (avg)', (s) => f2(s.longestStreak)],
    ['Peeks / game (changed the move)', (s) => `${f2(s.peeksPerGame)} (${f2(s.peekChangesPerGame)})`],
    ['Undo recoveries / game (considered)', (s) => `${f2(s.recoveriesPerGame)} (${f2(s.recoveriesConsideredPerGame)})`],
    ['Undos / game', (s) => f2(s.undosPerGame)],
    ['Decision µs: mean / p99 of per-game max', (s) => `${f0(s.decisionUsMean)} / ${f0(s.decisionUsP99)}`],
    ['Failed games', (s) => String(s.failed)],
  ];
  console.log(`\n${''.padEnd(44)}${runs.map((r) => r.arm.padStart(26)).join('')}`);
  for (const [label, get] of rows) console.log(`${label.padEnd(44)}${runs.map((r) => get(r.stats).padStart(26)).join('')}`);
  const ref = runs[0]!;
  const pairedOut: Record<string, unknown> = {};
  if (runs.length > 1) {
    console.log(`\nPaired differences vs ${ref.arm} (same decks), displayed score:`);
    for (const r of runs.slice(1)) {
      const p = paired(ref.result.records, r.result.records);
      const board = paired(ref.result.records, r.result.records, 'score');
      const time = paired(ref.result.records, r.result.records, 'timeAward');
      pairedOut[r.arm] = { displayed: p, board, time };
      console.log(`  ${r.arm.padEnd(10)} mean ${sign(p.meanDiff)} (SE ${f1(p.se)}, 95% CI [${sign(p.ci95[0])}, ${sign(p.ci95[1])}]) · median ${sign(p.medianDiff)} · wins ${pct(p.winRate)} ties ${pct(p.tieRate)} losses ${pct(p.lossRate)} · board ${sign(board.meanDiff)} · time ${sign(time.meanDiff)}`);
    }
  }
  console.log('\nConditional on: the ASSUMED time model above and the PROVISIONAL rule fields (BLITZ_CALIBRATION_CHECKLIST); evaluator status: ' + ev.status + '.');
  if (replayDir) {
    mkdirSync(replayDir, { recursive: true });
    for (const r of runs) {
      const rows = r.result.traces.map((t) => JSON.stringify(t));
      writeFileSync(`${replayDir}/${r.arm}.jsonl`, rows.join('\n') + '\n');
    }
    console.log(`replays: ${replayDir}/<arm>.jsonl (one game per line: deck index, dealt cards, per-card known / provisional / move / undo / recovered)`);
  }
  if (out) {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(
      out,
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          commit: gitCommit(),
          rulesVersion: blitzRulesVersion(),
          engine: BLITZ_ENGINE.id,
          evaluator: { name: ev.model.name, version: ev.model.version, status: ev.status, note: ev.note },
          timeModel: BLITZ_TIME_MODEL,
          search: BLITZ_SIM_SEARCH,
          set: 'VALIDATION stream, Blitz composition',
          startIndex: start,
          games,
          recordFields: BLITZ_RECORD_FIELDS,
          arms: runs.map((r) => ({ arm: r.arm, label: r.label, seconds: r.seconds, stats: r.stats, records: r.result.records })),
          paired: pairedOut,
          caveats: ['time model ASSUMED (config/blitzEngine.ts)', 'rule fields PROVISIONAL per BLITZ_CALIBRATION_CHECKLIST', `evaluator ${ev.status}`],
        },
        null,
        1,
      ),
    );
    console.log(`written: ${out}`);
  }
}
