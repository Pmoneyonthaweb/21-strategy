/**
 * The production recommender: ALWAYS the Optimal engine (src/config/optimalEngine.ts), wrapped in a
 * fallback chain so that an engine exception can never drop the user's card:
 *
 *   (a) the V2 engine – learned value + search + exact endgame – using the background pre-search
 *       when one is available for exactly this state and card;
 *   (b) on ANY throw: the V1 fast heuristic (microseconds, no model, no search), `fellBack: true`.
 *
 * Both tiers are invisible parts of the same engine: there is nothing for the user to select.
 * The store creates ONE recommender (and with it one model object) for the lifetime of the app.
 */
import type { GameState, Rank, RecommendContext, Recommendation } from '../types/game';
import { OPTIMAL_ENGINE, optimalModel } from '../config/optimalEngine';
import type { Recommender } from './session';
import { recommendMove } from './strategyEngine';
import type { PrecomputedSearch } from './strategyEngineV2Live';
import { OPTIMAL_LIVE_SEARCH, type SearchConfig } from './strategyEngineV2';
import { GAME_RULES, type GameRules } from '../config/gameRules';
import type { ValueModelData } from './valueModel';

const now: () => number =
  typeof performance !== 'undefined' && typeof performance.now === 'function' ? () => performance.now() : () => Date.now();

/** Root values pre-searched in the background for exactly this (state, card) – or null. */
export type PrecomputedLookup = (state: GameState, card: Rank) => PrecomputedSearch | null;

/*
 * ── PONDER HOOK ─────────────────────────────────────────────────────────────────────────────────
 * The game store plugs the background ponder client in here (hooks/ponderClient.ts). Its results are
 * keyed on the complete position + card + model + rules + search configuration (engine/ponderCore.ts);
 * the engine additionally re-checks the move list and the values. No lookup / null = search now.
 */
let precomputedLookup: PrecomputedLookup | null = null;

export function setPrecomputedLookup(lookup: PrecomputedLookup | null): void {
  precomputedLookup = lookup;
}

/** The pre-searched result for this decision, if any. Never throws: a broken ponder client means "search now". */
export function precomputedFor(state: GameState, card: Rank): PrecomputedSearch | null {
  if (!precomputedLookup) return null;
  try {
    return precomputedLookup(state, card) ?? null;
  } catch {
    return null;
  }
}

/**
 * THE SAFETY RULE, applied to EVERY answer that leaves the recommender (phase 14): never an immediate bust while a
 * non-busting play or STAY-then-play exists. The main engine already removes such moves at the root, inside its
 * search tree and inside the exact endgame solver, so for tier (a) this is a last net that should never fire (when it
 * does, `bustClass` records 'safety_override' so the defect is visible in the replay). The V1 fallback has no search
 * behind its choice and relies on it. When every legal action busts the answer is kept and marked
 * 'locally_forced_bust'. `alternatives` are sorted best first, so the best non-busting move replaces a busting choice.
 */
export function enforceNoAvoidableBust(rec: Recommendation): Recommendation {
  if (!rec.outcome.busts) return rec.bustClass ? { ...rec, bustClass: null } : rec;
  const alt = rec.alternatives.find((a) => !a.outcome.busts);
  if (!alt) return { ...rec, bustClass: 'locally_forced_bust' }; // every legal action busts here: locally unavoidable
  const hold = alt.move.type === 'HOLD_AND_PLAY';
  return {
    ...rec,
    action: hold ? 'HOLD_AND_PLAY' : 'PLAY',
    move: alt.move,
    columnIndex: alt.move.column,
    holdColumnIndex: hold && alt.move.type === 'HOLD_AND_PLAY' ? alt.move.holdColumn : null,
    value: alt.value,
    outcome: alt.outcome,
    reasons: [`Safety rule: ${alt.label} avoids an avoidable bust`, ...rec.reasons.filter((r) => !/^Bust /.test(r))],
    bustClass: 'safety_override',
  };
}

export interface OptimalRecommenderDeps {
  /** Value model of tier (a) (default: the production model). */
  readonly model?: ValueModelData;
  /** The game preset's rules / live search / time budget / label (default: the Triumph production engine). */
  readonly rules?: GameRules;
  readonly search?: SearchConfig;
  readonly timeBudgetMs?: number;
  readonly engineLabel?: string;
  /** Tier (a) (tests inject a throwing one). */
  readonly primary?: (state: GameState, card: Rank, precomputed: PrecomputedSearch | null, context?: RecommendContext) => Recommendation;
  /** Tier (b). */
  readonly fallback?: Recommender;
  /** Pre-search source (default: the module-level ponder hook above). */
  readonly precomputed?: PrecomputedLookup;
  /** Called once per card whose tier (a) threw. */
  readonly onEngineError?: (error: unknown) => void;
}

export function createOptimalRecommender(deps: OptimalRecommenderDeps = {}): Recommender {
  const model = deps.model ?? optimalModel();
  const engineLabel = deps.engineLabel ?? `${OPTIMAL_ENGINE.label} · ${model.name}`;
  const rules = deps.rules ?? GAME_RULES;
  const search = deps.search ?? OPTIMAL_LIVE_SEARCH;
  const timeBudgetMs = deps.timeBudgetMs ?? OPTIMAL_ENGINE.timeBudgetMs;
  const lookup = deps.precomputed ?? precomputedFor;
  const primary =
    deps.primary ??
    ((state: GameState, card: Rank, precomputed: PrecomputedSearch | null, context?: RecommendContext): Recommendation =>
      recommendMove(state, card, { engine: 'v2', model, rules, timeBudgetMs, engineLabel, precomputed, search, knownNext: context?.knownNext ?? null }));
  const fallback = deps.fallback ?? ((state: GameState, card: Rank): Recommendation => recommendMove(state, card, { engine: 'fast', rules }));

  return (state, card, context) => {
    const t0 = now();
    try {
      let precomputed: PrecomputedSearch | null = null;
      // a pre-search never knows the next card: with one observed, the decision is searched now (conditioned on it)
      if (!context?.knownNext) {
        try {
          precomputed = lookup(state, card);
        } catch {
          /* a broken pre-search source must not cost the search itself */
        }
      }
      return enforceNoAvoidableBust(primary(state, card, precomputed, context));
    } catch (error) {
      try {
        deps.onEngineError?.(error);
      } catch {
        /* reporting must never cost the card either */
      }
      const rec = enforceNoAvoidableBust(fallback(state, card));
      return { ...rec, fellBack: true, decisionMs: now() - t0 };
    }
  };
}
