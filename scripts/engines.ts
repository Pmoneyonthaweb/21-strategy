/**
 * Named engine configurations for paired benchmarks / ablations. Every engine is
 * scored with the REAL rules (GAME_RULES); what differs is what the policy
 * believes, which value model it searches over and how it searches.
 *
 *   classic-old  V1 hand-tuned evaluator + Expectimax d2, pre-discovery weights, believes streak = 0
 *   A / old      score-v2 (learned, streak-unaware) + legacy search, believes streak = 0   ← the OLD live engine
 *   B            same model, but the search pays real streak bonuses inside the tree ("streak state only")
 *   C            value model RETRAINED under the real rules, first-generation features only
 *   C2           + chain-readiness and flexibility features
 *   D            C2 + selective deepening (scoring extensions + tactical budget)
 *   E            D + strategic STAY (all Holds searched at the first reply)
 *   F / new      E + special-hand-in-chain features   ← the NEW engine
 */
import { GAME_RULES, withRules } from '../src/config/gameRules';
import { PRE_STREAK_WEIGHTS, STRATEGY_WEIGHTS } from '../src/config/strategyWeights';
import { makeChooser, type Chooser, type SimConfig } from '../src/engine/simulator';
import { makeEvalContext, type EvalContext } from '../src/engine/boardEvaluator';
import { createRng, deriveSeed, shuffledDeckIndices } from '../src/engine/cards';
import { DEFAULT_SIM_SEARCH, LEGACY_SEARCH, type SearchConfig } from '../src/engine/strategyEngineV2';
import { STRATEGY_MODELS } from '../src/strategies/index';

const NO_STREAK = withRules({ streakFormula: 'NONE' });

export const MODEL_NAMES = {
  base: 'streak-base-v1',
  chain: 'streak-chain-v1',
  full: 'streak-full-v2',
} as const;

const D_SEARCH: SearchConfig = { ...DEFAULT_SIM_SEARCH, innerHoldsMaxPly: 0 };
const E_SEARCH: SearchConfig = { ...DEFAULT_SIM_SEARCH };

export type EngineSpec = Pick<SimConfig, 'policy' | 'depth' | 'weights' | 'policyRules' | 'model' | 'search'> & { readonly label: string };

function model(name: string) {
  const m = STRATEGY_MODELS[name];
  if (!m) throw new Error(`Model "${name}" has not been trained yet (available: ${Object.keys(STRATEGY_MODELS).join(', ')})`);
  return m;
}

const SEARCH_OVERRIDES: Record<string, keyof SearchConfig> = {
  exact: 'endgameExactMaxCards',
  nodes: 'nodeBudget',
  ext: 'scoringExtensions',
  holdsPly: 'innerHoldsMaxPly',
  tactical: 'tacticalBudgetFactor',
};

/**
 * `name` may carry search overrides for sensitivity runs: "new@exact=12+nodes=16000"
 * (exact = endgame-exact threshold, nodes = node budget, ext = scoring extensions,
 * holdsPly = deepest ply at which every STAY is searched, tactical = tactical budget factor).
 */
export function engineSpec(name: string, modelOverride?: string): EngineSpec {
  const at = name.indexOf('@');
  if (at >= 0) {
    const base = engineSpec(name.slice(0, at), modelOverride);
    if (!base.search) throw new Error(`Engine "${name.slice(0, at)}" has no search configuration to override`);
    const search: Record<string, unknown> = { ...base.search };
    for (const kv of name.slice(at + 1).split('+')) {
      const [k, v] = kv.split('=');
      const field = SEARCH_OVERRIDES[k ?? ''];
      if (!field || v === undefined || Number.isNaN(Number(v))) throw new Error(`Bad search override "${kv}" (${Object.keys(SEARCH_OVERRIDES).join(', ')})`);
      search[field] = Number(v);
      if (k === 'exact') {
        // The full-depth endgame lives in the depth schedule (first entry = "solve to the end when ≤ N cards remain").
        const schedule = (base.search.depthSchedule as readonly (readonly [number, number])[]).filter(([, d]) => d < 60);
        search.depthSchedule = [[Number(v), 99], ...schedule];
      }
    }
    return { ...base, search: search as unknown as SearchConfig, label: `${base.label} [${name.slice(at + 1)}]` };
  }
  switch (name) {
    case 'classic-old':
      return { label: 'Classic OLD (V1 d2, streak-unaware)', policy: 'expectimax-live', depth: 2, weights: PRE_STREAK_WEIGHTS, policyRules: NO_STREAK };
    case 'classic-new':
      return { label: 'Classic NEW (V1 d2, streak-aware weights)', policy: 'expectimax-live', depth: 2, weights: STRATEGY_WEIGHTS };
    case 'fast-old':
      return { label: 'Fast OLD (V1 heuristic, streak-unaware)', policy: 'fast', weights: PRE_STREAK_WEIGHTS, policyRules: NO_STREAK };
    case 'fast-new':
      return { label: 'Fast NEW (V1 heuristic, streak-aware)', policy: 'fast', weights: STRATEGY_WEIGHTS };
    case 'A':
    case 'old':
      return { label: 'A · OLD engine (score-v2, streak-unaware)', policy: 'value-search', model: model('score-v2'), search: LEGACY_SEARCH, policyRules: NO_STREAK };
    case 'B':
      return { label: 'B · streak state only (score-v2 + streak in search)', policy: 'value-search', model: model('score-v2'), search: LEGACY_SEARCH };
    case 'C':
      return { label: 'C · retrained value, base features', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.base), search: LEGACY_SEARCH };
    case 'C2':
      return { label: 'C2 · + chain readiness', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.chain), search: LEGACY_SEARCH };
    case 'D':
      return { label: 'D · + adaptive depth', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.chain), search: D_SEARCH };
    case 'E':
      return { label: 'E · + strategic STAY', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.chain), search: E_SEARCH };
    case 'F':
    case 'new':
      return { label: 'F · NEW engine (+ special hands in chains)', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.full), search: E_SEARCH };
    case 'safe':
      return { label: 'SAFE (safe-c-v1, floor 7.5k ×2)', policy: 'value-search', model: model(modelOverride ?? 'safe-c-v1'), search: E_SEARCH };
    case 'highroll':
      return { label: 'HIGH-ROLL (highroll-d-v1, 9k/10k/11k)', policy: 'value-search', model: model(modelOverride ?? 'highroll-d-v1'), search: E_SEARCH };
    case 'G':
      return { label: 'G · F with policy-iteration-2 values (search rollouts)', policy: 'value-search', model: model(modelOverride ?? 'streak-pi2-v1'), search: E_SEARCH };
    default:
      throw new Error(`Unknown engine "${name}"`);
  }
}

export const REAL_RULES = GAME_RULES;

/** In-process chooser for an engine spec (the game itself is always scored with REAL_RULES). */
export function chooserFor(spec: EngineSpec): { choose: Chooser; ctx: EvalContext } {
  const weights = spec.weights ?? STRATEGY_WEIGHTS;
  const ctx = makeEvalContext(weights, REAL_RULES);
  const policyCtx = spec.policyRules ? makeEvalContext(weights, spec.policyRules) : ctx;
  return { choose: makeChooser(spec.policy, policyCtx, spec.depth ?? 2, Math.random, spec.model, spec.search), ctx };
}

/** Deck `index` of a paired deck set – identical to what the simulator deals for that index. */
export function deckOf(setSeed: number, index: number): Uint8Array {
  return shuffledDeckIndices(createRng(deriveSeed(setSeed, index)), REAL_RULES);
}
