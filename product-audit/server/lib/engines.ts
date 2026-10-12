/**
 * ENGINE REGISTRY for the server measurements. Builds each engine EXACTLY the way the audit benchmark does, so a
 * server decision equals the benchmark decision for the same position and the same cache contents:
 *
 *  bust (Triumph 21, GAME_RULES): scripts/pairedBenchmark.ts → runSimulation → makeChooser('value-search', policyCtx,
 *    …, spec.model, spec.search) → createSearchV2(loadValueModel(spec.model), policyCtx.cr, spec.search ??
 *    DEFAULT_SIM_SEARCH).chooseForSimulation(s, r), with ctx = makeEvalContext(spec.weights ?? STRATEGY_WEIGHTS,
 *    REAL_RULES) and policyCtx = spec.policyRules ? makeEvalContext(weights, spec.policyRules) : ctx. The construction
 *    below is that code path line for line (makeChooser itself returns a closure and hides the searcher, which the
 *    measurements need for telemetry).
 *  undo (21 Blitz, BLITZ_RULES): product-audit/scripts/blitzRun.ts → createSearchV2(loadValueModel(blitzEvaluator().model),
 *    getCompactRules(BLITZ_RULES), BLITZ_SIM_SEARCH) and the shipping arm {...DEFAULT_BLITZ_SIM, peek:'none', recovery:true}.
 *
 * Nothing here changes engine behaviour. The one instrumentation hook (instrumentPonder) wraps the shared endgame
 * solver's stateValue on the INSTANCE to time the simulated between-card "ponder" (OPTIMAL_SIM_SEARCH.endgame
 * .ponderExpanded = 2,000,000 states), which chooseForSimulation runs inline before it returns; arguments and return
 * value pass through unchanged.
 */
import { performance } from 'node:perf_hooks';
import { engineSpec, REAL_RULES, type EngineSpec } from '../../../scripts/engines';
import { STRATEGY_WEIGHTS } from '../../../src/config/strategyWeights';
import type { GameRules } from '../../../src/config/gameRules';
import { BLITZ_RULES } from '../../../src/config/blitzRules';
import { BLITZ_SIM_SEARCH, blitzEvaluator } from '../../../src/config/blitzEngine';
import { makeEvalContext } from '../../../src/engine/boardEvaluator';
import { getCompactRules, type CompactRules } from '../../../src/engine/compactGame';
import { createSearchV2, DEFAULT_SIM_SEARCH, type SearchConfig, type SearchV2 } from '../../../src/engine/strategyEngineV2';
import { loadValueModel } from '../../../src/engine/valueModel';
import { DEFAULT_BLITZ_SIM, type BlitzSimConfig } from '../../../src/engine/blitzPlanning';
import type { EndgameSolver } from '../../../src/engine/endgameSolver';

export type Mode = 'bust' | 'undo';
export type EngineName = 'optimal' | 'optimal@m=maze-lin-v1c' | 'optimal6' | 'blitz';
export const ENGINE_NAMES: readonly EngineName[] = ['optimal', 'optimal@m=maze-lin-v1c', 'optimal6', 'blitz'];

export interface EngineMeta {
  readonly name: EngineName;
  readonly mode: Mode;
  readonly tier: 'Latest' | 'Experimental' | 'Last Gen';
  readonly productId: string;
}
export const ENGINE_META: Record<EngineName, EngineMeta> = {
  optimal: { name: 'optimal', mode: 'bust', tier: 'Latest', productId: 'optimal-8' },
  'optimal@m=maze-lin-v1c': { name: 'optimal@m=maze-lin-v1c', mode: 'bust', tier: 'Experimental', productId: 'optimal-8-maze-v1c' },
  optimal6: { name: 'optimal6', mode: 'bust', tier: 'Last Gen', productId: "optimal-6 (HEAD's frozen copy, scripts/engines.ts 'optimal6')" },
  blitz: { name: 'blitz', mode: 'undo', tier: 'Latest', productId: 'blitz-optimal-8-v1' },
};
export function isEngineName(x: unknown): x is EngineName {
  return typeof x === 'string' && (ENGINE_NAMES as readonly string[]).includes(x);
}

/** The Blitz shipping arm: forced-bust Undo recovery on, no peeks (BENCHMARK_METHOD.md §3, arm `none`). */
export const BLITZ_SHIPPING_ARM: BlitzSimConfig = { ...DEFAULT_BLITZ_SIM, peek: 'none', recovery: true };

/** The rules every game of a mode is SCORED with. */
export function rulesFor(mode: Mode): GameRules {
  return mode === 'bust' ? REAL_RULES : BLITZ_RULES;
}
export function compactRulesFor(mode: Mode): CompactRules {
  return getCompactRules(rulesFor(mode));
}

export interface BuildTimings {
  /** engineSpec() (bust) – resolving the named configuration. */
  specMs: number;
  /** makeEvalContext / getCompactRules: column transition table + compact rules (cached per rules object after the first engine). */
  rulesMs: number;
  /** loadValueModel: model weights into the evaluator's layout. */
  modelLoadMs: number;
  /** createSearchV2: transposition table, move buffers and – for the first searcher of a solver key – the shared endgame memo. */
  searcherMs: number;
  totalMs: number;
}

interface EngineBase {
  readonly name: EngineName;
  readonly meta: EngineMeta;
  readonly searcher: SearchV2;
  /** Rules the game is scored / applied with. */
  readonly cr: CompactRules;
  readonly search: SearchConfig;
  readonly modelName: string;
  readonly modelVersion: string | number | null;
  readonly timings: BuildTimings;
}
export interface BustEngine extends EngineBase {
  readonly mode: 'bust';
  readonly spec: EngineSpec;
}
export interface BlitzEngine extends EngineBase {
  readonly mode: 'undo';
  readonly cfg: BlitzSimConfig;
}
export type Engine = BustEngine | BlitzEngine;

export function createEngine(name: EngineName): Engine {
  const t0 = performance.now();
  if (name === 'blitz') {
    const t1 = performance.now();
    const cr = getCompactRules(BLITZ_RULES);
    const t2 = performance.now();
    const ev = blitzEvaluator();
    const vm = loadValueModel(ev.model);
    const t3 = performance.now();
    const searcher = createSearchV2(vm, cr, BLITZ_SIM_SEARCH);
    const t4 = performance.now();
    return {
      mode: 'undo',
      name,
      meta: ENGINE_META[name],
      searcher,
      cr,
      search: BLITZ_SIM_SEARCH,
      cfg: BLITZ_SHIPPING_ARM,
      modelName: ev.model.name,
      modelVersion: (ev.model as { version?: string | number }).version ?? null,
      timings: { specMs: t1 - t0, rulesMs: t2 - t1, modelLoadMs: t3 - t2, searcherMs: t4 - t3, totalMs: t4 - t0 },
    };
  }
  const spec = engineSpec(name);
  const t1 = performance.now();
  if (spec.policy !== 'value-search' || !spec.model || spec.dynamic || (spec.mistakeRate ?? 0) > 0) throw new Error(`engine "${name}" is not a plain value-search engine`);
  // runSimulation: ctx = makeEvalContext(weights, rules) with rules = REAL_RULES (pairedBenchmark), policyCtx as below
  const weights = spec.weights ?? STRATEGY_WEIGHTS;
  const ctx = makeEvalContext(weights, REAL_RULES);
  const policyCtx = spec.policyRules ? makeEvalContext(weights, spec.policyRules) : ctx;
  const t2 = performance.now();
  // makeChooser('value-search'): createSearchV2(loadValueModel(model), ctx.cr, search ?? DEFAULT_SIM_SEARCH)
  const vm = loadValueModel(spec.model);
  const t3 = performance.now();
  const search = spec.search ?? DEFAULT_SIM_SEARCH;
  const searcher = createSearchV2(vm, policyCtx.cr, search);
  const t4 = performance.now();
  return {
    mode: 'bust',
    name,
    meta: ENGINE_META[name],
    spec,
    searcher,
    cr: ctx.cr,
    search,
    modelName: spec.model.name,
    modelVersion: (spec.model as { version?: string | number }).version ?? null,
    timings: { specMs: t1 - t0, rulesMs: t2 - t1, modelLoadMs: t3 - t2, searcherMs: t4 - t3, totalMs: t4 - t0 },
  };
}

/** The searcher's exact-endgame solver (process-wide per rules + objective, see endgameSolverFor) – read-only access for telemetry. */
export function endgameSolverOf(searcher: SearchV2): EndgameSolver | null {
  return (searcher as unknown as { endgameSolver: EndgameSolver | null }).endgameSolver;
}

/** Simulated between-card pondering (bust engines: chooseForSimulation → ponder → solver.stateValue), per thread. */
export const PONDER = { ms: 0, calls: 0 };
const WRAPPED = new WeakSet<object>();
export function instrumentPonder(searcher: SearchV2): void {
  const eg = endgameSolverOf(searcher);
  if (!eg || WRAPPED.has(eg)) return;
  const orig = eg.stateValue.bind(eg);
  eg.stateValue = (s, deadlineMs, maxExpanded) => {
    const t = performance.now();
    try {
      return orig(s, deadlineMs, maxExpanded);
    } finally {
      PONDER.ms += performance.now() - t;
      PONDER.calls++;
    }
  };
  WRAPPED.add(eg);
}

/** Exact-endgame window (cards remaining incl. the card being decided) of an engine; 0 = none. */
export function endgameWindow(e: Engine): number {
  return e.search.endgame?.maxCards ?? 0;
}

/** A JSON-safe description of the engine's search configuration (Infinity → "Infinity"). */
export function searchJson(e: Engine): unknown {
  return JSON.parse(JSON.stringify(e.search, (_k, v) => (v === Infinity ? 'Infinity' : v)));
}

