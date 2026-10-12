/**
 * 21 Blitz LIVE UNDO-RECOVERY LATENCY: times the bounded recovery planner over the fixed stress corpus
 * (scripts/blitzRecoveryCorpus.ts) with COLD and WARM caches and reports p50 / p95 / max, the budget-exhaustion counts
 * and the hardware. Written to a dated, host-named file so measurements from different machines sit side by side and
 * nothing historical is overwritten.
 *
 *   npx tsx scripts/blitzRecoveryLatency.ts [--corpus docs/blitz-undo-reliability/stress-corpus.json] [--calls 100]
 *       [--out docs/blitz-undo-reliability/latency-<hostname>-<date>.json]
 *
 * COLD = a brand-new searcher with a PRIVATE, empty exact-endgame memo for every call (nothing from any earlier call:
 *        no transposition table, no solver memo, no JIT-warmed path for that searcher object).
 * WARM = the live wrapper (planUndoRecoveryLive) with the process-wide cached searcher and shared solver memo, after
 *        one un-timed pass over the corpus – what the app sees once a game is under way.
 * Both run the production budget (BLITZ_RECOVERY_BUDGET) and the live search configuration of the Blitz preset.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { cpus, hostname, platform, release, totalmem, arch } from 'node:os';
import { execSync } from 'node:child_process';
import type { CardMove, GameState, Rank } from '../src/types/game';
import { BLITZ_RULES } from '../src/config/blitzRules';
import { BLITZ_LIVE_SEARCH, BLITZ_RECOVERY_BUDGET, undoReplaceCostPoints } from '../src/config/blitzEngine';
import { PRESETS } from '../src/config/presets';
import { rankIndex } from '../src/engine/cards';
import { compactFromGame, encodeMove, getCompactRules } from '../src/engine/compactGame';
import { EndgameSolver } from '../src/engine/endgameSolver';
import { planUndoRecovery } from '../src/engine/blitzPlanning';
import { createSharedBudget, SearchV2 } from '../src/engine/strategyEngineV2';
import { emptyRecoveryTelemetry, planUndoRecoveryLive, type RecoveryTelemetry } from '../src/engine/strategyEngineV2Live';
import { loadValueModel } from '../src/engine/valueModel';

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i >= 0 ? process.argv[i + 1]! : d;
};
const corpusPath = arg('corpus', 'docs/blitz-undo-reliability/stress-corpus.json');
const calls = Number(arg('calls', '100'));
const date = new Date().toISOString().slice(0, 10);
const host = hostname().toLowerCase().replace(/[^a-z0-9]+/g, '-');
/** A new dated file per run: an existing measurement is never overwritten (…-2.json, …-3.json, …). */
function freshPath(base: string): string {
  if (!existsSync(base)) return base;
  for (let i = 2; ; i++) {
    const p = base.replace(/\.json$/, `-${i}.json`);
    if (!existsSync(p)) return p;
  }
}
const outPath = arg('out', freshPath(`docs/blitz-undo-reliability/latency-${host}-${date}.json`));

interface Item {
  deckId: string;
  step: number;
  cardsLeft: number;
  inEndgameWindow: boolean;
  prevState: GameState;
  prevCard: Rank;
  prevMove: CardMove;
  card: Rank;
  acceptValue: number;
}
const corpus = JSON.parse(readFileSync(corpusPath, 'utf8')) as { commit: string; count: number; items: Item[] };
const items = corpus.items.slice(0, calls);
if (items.length < calls) console.warn(`corpus holds ${items.length} positions, fewer than the ${calls} requested`);

const rules = BLITZ_RULES;
const cr = getCompactRules(rules);
const cfg = BLITZ_LIVE_SEARCH;
const model = PRESETS.blitz.model;
const vm = loadValueModel(model);
const cost = undoReplaceCostPoints();
const now = () => performance.now();

interface Sample {
  ms: number;
  nodesUsed: number;
  statesUsed: number;
  exhausted: RecoveryTelemetry['exhausted'];
  completed: boolean;
  offered: boolean;
  inEndgameWindow: boolean;
  /** Alternatives the previous card could be re-placed with (0 = the planner answers at once, nothing to evaluate). */
  alternatives: number;
}

/** Alternatives of the previous card besides the move it was played with (the live wrapper's `alternatives`). */
function alternativesOf(search: SearchV2, prev: ReturnType<typeof compactFromGame>, prevCard: Rank): number {
  const buf = new Int32Array(64);
  return Math.max(0, search.rootMoveList(prev, rankIndex(prevCard), buf) - 1);
}

/** A searcher of the live configuration whose exact solver has its OWN empty memo (the shared one is never touched). */
function coldSearcher(): SearchV2 {
  const solver = EndgameSolver.supports(cr)
    ? new EndgameSolver(cr, { memoSizeLog2: 20, bustPenalty: cfg.bustPenalty ?? 0, safeOnly: cfg.endgameSafeOnly ?? cfg.innerSafeMoves === true, target: cfg.endgameTarget?.score, targetBonus: cfg.endgameTarget?.bonus })
    : undefined;
  return new SearchV2(vm, cr, cfg, solver);
}

function coldCall(it: Item): Sample {
  const search = coldSearcher();
  const prev = compactFromGame(it.prevState, it.prevCard, rules);
  const prevCode = it.prevMove.type === 'HOLD_AND_PLAY' ? encodeMove(it.prevMove.holdColumn, it.prevMove.column) : encodeMove(-1, it.prevMove.column);
  const t0 = now();
  const budget = createSharedBudget(t0 + BLITZ_RECOVERY_BUDGET.deadlineMs, BLITZ_RECOVERY_BUDGET.nodes, BLITZ_RECOVERY_BUDGET.states);
  const plan = planUndoRecovery(search, prev, rankIndex(it.prevCard), prevCode, rankIndex(it.card), it.acceptValue, cost, budget);
  const ms = now() - t0;
  return { ms, nodesUsed: budget.nodesUsed, statesUsed: budget.statesUsed, exhausted: budget.exhausted, completed: budget.completed, offered: plan !== null, inEndgameWindow: it.inEndgameWindow, alternatives: alternativesOf(search, prev, it.prevCard) };
}

function warmCall(it: Item): Sample {
  const t = emptyRecoveryTelemetry();
  const plan = planUndoRecoveryLive(it.prevState, it.prevCard, it.prevMove, it.card, it.acceptValue, cost, { model, rules, search: cfg, telemetry: t });
  return { ms: t.ms, nodesUsed: t.nodesUsed, statesUsed: t.statesUsed, exhausted: t.exhausted, completed: t.completed, offered: plan !== null, inEndgameWindow: it.inEndgameWindow, alternatives: t.alternatives };
}

function pct(sorted: number[], p: number): number {
  if (sorted.length === 0) return NaN;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i]!;
}
function summarise(samples: Sample[]) {
  const r = (x: number) => Math.round(x * 100) / 100;
  const stats = (xs: Sample[]) => {
    const ms = xs.map((s) => s.ms).sort((a, b) => a - b);
    return { calls: xs.length, p50Ms: r(pct(ms, 50)), p95Ms: r(pct(ms, 95)), maxMs: r(ms[ms.length - 1] ?? NaN), meanMs: r(ms.reduce((a, b) => a + b, 0) / Math.max(1, ms.length)) };
  };
  const evaluated = samples.filter((s) => s.alternatives > 0);
  return {
    ...stats(samples),
    /** The positions where the previous card had somewhere else to go – the calls that actually search / solve. */
    evaluated: stats(evaluated),
    /** The previous card had no alternative lane: answered at once, nothing computed. */
    noAlternative: samples.length - evaluated.length,
    /** The FIRST limit that stopped further work (a completed depth may still have supplied values). */
    exhausted: {
      deadline: samples.filter((s) => s.exhausted === 'deadline').length,
      nodes: samples.filter((s) => s.exhausted === 'nodes').length,
      states: samples.filter((s) => s.exhausted === 'states').length,
      any: samples.filter((s) => s.exhausted !== null).length,
      /** A limit stopped the whole evaluation before any values existed: no offer possible. */
      noValues: evaluated.filter((s) => !s.completed).length,
    },
    /** A value vector existed (evaluated positions only). */
    completedValues: evaluated.filter((s) => s.completed).length,
    /** Values existed AND a limit stopped deeper work (the two coexist). */
    completedAndStopped: evaluated.filter((s) => s.completed && s.exhausted !== null).length,
    offers: samples.filter((s) => s.offered).length,
    offersWithStop: samples.filter((s) => s.offered && s.exhausted !== null).length,
    inEndgameWindow: samples.filter((s) => s.inEndgameWindow).length,
    maxNodesUsed: Math.max(0, ...samples.map((s) => s.nodesUsed)),
    maxStatesUsed: Math.max(0, ...samples.map((s) => s.statesUsed)),
    over80Ms: samples.filter((s) => s.ms > 80).length,
    over150Ms: samples.filter((s) => s.ms > 150).length,
  };
}

// ---- cold ---------------------------------------------------------------------------------------------------------
const cold: Sample[] = items.map(coldCall);
// ---- warm: one un-timed pass, then the timed pass -------------------------------------------------------------------
for (const it of items) warmCall(it);
const warm: Sample[] = items.map(warmCall);

const commit = (() => {
  try {
    return execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim() + (execSync('git status --porcelain --untracked-files=no', { encoding: 'utf8' }).trim() ? '+dirty' : '');
  } catch {
    return 'unknown';
  }
})();
const hardware = { hostname: hostname(), cpu: cpus()[0]?.model.trim() ?? 'unknown', cores: cpus().length, memoryGiB: Math.round(totalmem() / 2 ** 30), platform: `${platform()} ${release()} ${arch()}`, node: process.version };
const result = {
  purpose: 'Latency of the bounded 21 Blitz live undo-recovery planner over the fixed stress corpus (cold and warm caches)',
  generated: new Date().toISOString(),
  commit,
  corpus: { file: corpusPath, commit: corpus.commit, positions: items.length },
  budget: BLITZ_RECOVERY_BUDGET,
  acceptance: { note: 'Predeclared for an idle Apple M1: p95 ≤ 80 ms and max ≤ 150 ms. Other hardware is reported as such, never as M1 verification.', p95Ms: 80, maxMs: 150 },
  hardware,
  cold: summarise(cold),
  warm: summarise(warm),
  samples: { cold: cold.map((s) => ({ ...s, ms: Math.round(s.ms * 100) / 100 })), warm: warm.map((s) => ({ ...s, ms: Math.round(s.ms * 100) / 100 })) },
};
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(result, null, 2) + '\n');
const row = (name: string, s: ReturnType<typeof summarise>) =>
  `| ${name} | ${s.calls} | ${s.p50Ms} | ${s.p95Ms} | ${s.maxMs} | ${s.evaluated.calls} | ${s.evaluated.p50Ms} | ${s.evaluated.p95Ms} | ${s.evaluated.maxMs} | ${s.exhausted.deadline} / ${s.exhausted.nodes} / ${s.exhausted.states} | ${s.completedValues} | ${s.completedAndStopped} | ${s.exhausted.noValues} | ${s.offers} (${s.offersWithStop}) | ${s.maxNodesUsed} | ${s.maxStatesUsed} |`;
console.log(`${hardware.cpu} · ${hardware.cores} threads · ${hardware.memoryGiB} GiB · ${hardware.platform} · Node ${hardware.node} · ${commit}`);
console.log('| cache | calls | p50 ms | p95 ms | max ms | evaluated | p50 ms | p95 ms | max ms | first stop deadline / nodes / states | values | values+stop | no values | offers (with a stop) | max nodes | max states |');
console.log('|---|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|---:|---:|---:|---:|---:|');
console.log(row('cold', result.cold));
console.log(row('warm', result.warm));
console.log(`acceptance (M1 only): p95 ≤ 80 ms ${result.cold.p95Ms <= 80 && result.warm.p95Ms <= 80 ? 'met' : 'NOT met'}, max ≤ 150 ms ${result.cold.maxMs <= 150 && result.warm.maxMs <= 150 ? 'met' : 'NOT met'} on THIS machine (${hardware.cpu}) → ${outPath}`);
