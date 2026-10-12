/**
 * EQUIVALENCE CHECK of the server's per-card Blitz step function (lib/game.ts decideBlitz + applyBlitz) against the
 * benchmark's simulateBlitzGame (src/engine/blitzPlanning.ts), shipping arm {peek:'none', recovery:true}.
 *
 * Every game runs in its OWN fresh worker thread: the exact-endgame memo is process-wide per rules + objective
 * (endgameSolverFor), so "a fresh searcher" alone would still share it. For each deck and each trace setting:
 *   sim  = simulateBlitzGame(deck, createSearchV2(...BLITZ_SIM_SEARCH), ARM, trace?)
 *   step = the same deck through decideBlitz/applyDecision with traceAudit = trace
 * traced:   per-card card / move / recovered flags must be identical, and the result record;
 * untraced: the result record (simulateBlitzGame exposes no moves without a trace).
 * Plus a check against the audit's own smoke artifact: deck 0 of undo-smoke-25 was the first game of benchmark worker
 * 0 (fresh memo, trace on), so the step function must reproduce replays/smoke/undo/blitz-optimal-8-v1__none.jsonl line 0.
 *
 *   npx tsx product-audit/server/blitzEquivalence.ts [--indices 15,3] [--decks product-audit/decks/undo-smoke-25.json] [--out <json>]
 */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import type { BlitzTraceStep } from '../../src/engine/blitzPlanning';

interface Job {
  kind: 'sim' | 'step';
  ranks: number[];
  trace: boolean;
}
interface JobOut {
  kind: 'sim' | 'step';
  trace: boolean;
  steps: { card: number; move: number; recovered: boolean }[] | null;
  record: Record<string, number | boolean>;
  ms: number;
}

const RECORD_KEYS = ['score', 'cardsPlayed', 'busts', 'completed', 'perfect', 'noBust', 'wildClears', 'clears', 'longestStreak', 'recoveries', 'recoveriesConsidered', 'forcedBusts', 'avoidableBusts', 'timeSec', 'timeUp', 'ptsHands', 'ptsStreak', 'ptsTerminal'] as const;

async function runJob(job: Job): Promise<JobOut> {
  const t0 = performance.now();
  const { createEngine, BLITZ_SHIPPING_ARM } = await import('./lib/engines');
  const engine = createEngine('blitz');
  if (engine.mode !== 'undo') throw new Error('expected the Blitz engine');
  if (job.kind === 'sim') {
    const { simulateBlitzGame } = await import('../../src/engine/blitzPlanning');
    const trace: BlitzTraceStep[] | undefined = job.trace ? [] : undefined;
    const r = simulateBlitzGame(Uint8Array.from(job.ranks), engine.searcher, BLITZ_SHIPPING_ARM, trace);
    const record: Record<string, number | boolean> = {};
    for (const k of RECORD_KEYS) record[k] = r[k];
    return { kind: 'sim', trace: job.trace, steps: trace ? trace.map((s) => ({ card: s.card, move: s.move, recovered: s.recovered })) : null, record, ms: performance.now() - t0 };
  }
  const { playDeck } = await import('./lib/play');
  const p = playDeck(engine, job.ranks, { traceAudit: job.trace });
  const st = p.stats;
  const record: Record<string, number | boolean> = {
    score: st.score, cardsPlayed: st.cardsProcessed, busts: st.busts, completed: st.completed, perfect: st.perfect, noBust: st.noBust, wildClears: st.wildClears, clears: st.clears,
    longestStreak: st.longestStreak, recoveries: st.recoveries, recoveriesConsidered: st.recoveriesConsidered, forcedBusts: st.forcedBusts, avoidableBusts: st.avoidableBusts,
    timeSec: st.timeSec, timeUp: st.timeUp, ptsHands: st.ptsHands, ptsStreak: st.ptsStreak, ptsTerminal: st.ptsTerminal,
  };
  return { kind: 'step', trace: job.trace, steps: p.cards.map((c, i) => ({ card: c, move: p.moves[i]!, recovered: p.recovered[i]! })), record, ms: performance.now() - t0 };
}

if (!isMainThread) {
  runJob(workerData as Job).then((r) => parentPort!.postMessage(r));
} else {
  const { arg } = await import('./lib/util');
  const decksPath = arg('decks', 'product-audit/decks/undo-smoke-25.json')!;
  const indices = (arg('indices', '15,3') ?? '15,3').split(',').map(Number);
  const out = arg('out', 'product-audit/server/results/blitz-equivalence.json')!;
  const smokeReplay = arg('smoke-replay', 'product-audit/replays/smoke/undo/blitz-optimal-8-v1__none.jsonl')!;
  const file = JSON.parse(readFileSync(decksPath, 'utf8')) as { name: string; decks: { id: string; ranks: number[] }[] };
  const TSX_API = pathToFileURL(createRequire(import.meta.url).resolve('tsx/esm/api')).href;
  const BOOT = `import(${JSON.stringify(TSX_API)}).then(({ register }) => { register(); return import(${JSON.stringify(import.meta.url)}); })`;
  const inWorker = (job: Job) =>
    new Promise<JobOut>((res, rej) => {
      const w = new Worker(BOOT, { eval: true, workerData: job });
      w.once('message', res);
      w.once('error', rej);
    });

  const cmpSteps = (a: JobOut['steps'], b: JobOut['steps']) => {
    if (!a || !b) return { equal: null, firstDiff: null as number | null };
    const n = Math.max(a.length, b.length);
    for (let i = 0; i < n; i++) {
      const x = a[i];
      const y = b[i];
      if (!x || !y || x.card !== y.card || x.move !== y.move || x.recovered !== y.recovered) return { equal: false, firstDiff: i };
    }
    return { equal: true, firstDiff: null };
  };
  const cmpRecord = (a: JobOut['record'], b: JobOut['record']) => RECORD_KEYS.filter((k) => a[k] !== b[k]).map((k) => ({ field: k, sim: a[k], step: b[k] }));

  const checks: Record<string, unknown>[] = [];
  let allOk = true;
  for (const idx of indices) {
    const deck = file.decks[idx];
    if (!deck) throw new Error(`no deck ${idx} in ${decksPath}`);
    for (const trace of [true, false]) {
      // two fresh workers at a time (the machine may be busy)
      const [sim, step] = await Promise.all([inWorker({ kind: 'sim', ranks: deck.ranks, trace }), inWorker({ kind: 'step', ranks: deck.ranks, trace })]);
      const steps = cmpSteps(sim.steps, step.steps);
      const recordDiffs = cmpRecord(sim.record, step.record);
      const ok = (steps.equal ?? true) && recordDiffs.length === 0;
      allOk &&= ok;
      checks.push({ deck: deck.id, index: idx, trace, ok, stepsCompared: sim.steps?.length ?? null, stepsEqual: steps.equal, firstDiff: steps.firstDiff, recordDiffs, sim: sim.record, recoveriesInGame: sim.record.recoveries, recoveriesConsidered: sim.record.recoveriesConsidered, msSim: Math.round(sim.ms), msStep: Math.round(step.ms) });
      console.log(`${deck.id} trace=${trace}: ${ok ? 'EQUAL' : 'DIFFERENT'} (score ${sim.record.score} vs ${step.record.score}, recoveries ${sim.record.recoveries}/${sim.record.recoveriesConsidered} considered${steps.equal === null ? ', record only' : `, ${sim.steps!.length} steps`})`);
    }
  }
  // the audit's own artifact: smoke deck 0 = first game of benchmark worker 0 (fresh memo, trace on)
  let smoke: Record<string, unknown> | null = null;
  if (existsSync(smokeReplay)) {
    const line = JSON.parse(readFileSync(smokeReplay, 'utf8').split('\n')[0]!) as { deck: string; steps: { card: number; move: number; recovered: boolean }[] };
    const d0 = file.decks.find((d) => d.id === line.deck);
    if (d0) {
      const step = await inWorker({ kind: 'step', ranks: d0.ranks, trace: true });
      const c = cmpSteps(line.steps.map((s) => ({ card: s.card, move: s.move, recovered: s.recovered })), step.steps);
      smoke = { replay: smokeReplay, deck: line.deck, stepsEqual: c.equal, firstDiff: c.firstDiff, steps: line.steps.length, stepScore: step.record.score };
      allOk &&= c.equal === true;
      console.log(`smoke artifact ${line.deck}: ${c.equal ? 'EQUAL' : 'DIFFERENT'} to the benchmark replay (${line.steps.length} steps)`);
    }
  }
  const result = { generatedAt: new Date().toISOString(), what: 'server Blitz step function vs simulateBlitzGame, shipping arm {peek:none, recovery:true}, fresh worker per game', decks: decksPath, allEqual: allOk, checks, smokeArtifact: smoke };
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(out, JSON.stringify(result, null, 2));
  console.log(`blitz step equivalence: ${allOk ? 'ALL EQUAL' : 'DIFFERENCES FOUND'} · ${checks.length} comparisons${smoke ? ' + smoke artifact' : ''} → ${out}`);
}
