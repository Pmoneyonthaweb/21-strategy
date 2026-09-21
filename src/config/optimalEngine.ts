/**
 * THE production strategy: "Optimal". This file is the ONE place that defines what the app plays
 * with – the value model, the live time budget, the label the UI shows and the simulated score
 * distribution the results tracker compares real games against.
 *
 * "Optimal" is a PRODUCT NAME. The engine maximises the EXPECTED final score with a learned value
 * estimate and a time-limited search; only the last 10 cards are solved exactly. It is not a claim
 * that the game is mathematically solved, and nothing in the UI may word it that way.
 *
 * There are no user-selectable modes, engines, models, depths or budgets any more. The older engines
 * (V1 heuristic / expectimax, the SAFE and HIGH-ROLL research models) remain available to development
 * tooling only: scripts/ and the Simulation Lab behind the developer toggle.
 *
 * Production is only changed here. The rule has been: after a candidate has beaten the incumbent on IDENTICAL
 * unseen decks with statistical significance (see sim-results/ and the README optimisation report). Exception:
 * `optimal-3` (p4safe) was chosen by the user AFTER the phase-6 final test, among the two tested policies with zero
 * avoidable busts – not significant against `sf` on the mean (+79, CI −5 … +164); a fresh deck set would confirm it.
 */
import type { ValueModelData } from '../engine/valueModel';
// ── SINGLE SWITCH POINT ─────────────────────────────────────────────────────────────────────────
// To ship another model: change this import AND `modelName` below (a unit test checks they agree).
// The model module is imported directly – not through src/strategies/index.ts – so the app bundle
// carries exactly one model instead of every research model in the registry.
import { MODEL as PRODUCTION_MODEL } from '../strategies/generated/streak-full-v2';

export interface SimDistribution {
  readonly set: string;
  readonly games: number;
  readonly mean: number;
  readonly sd: number;
  readonly median: number;
  readonly p10: number;
  readonly p25: number;
  readonly p75: number;
  readonly p90: number;
  readonly atLeast8k: number;
  readonly atLeast9k: number;
  readonly atLeast10k: number;
  readonly perfectRate: number;
}

export interface OptimalEngine {
  /** Stable tag stored with recorded real games (results tracker). Bump it when the engine's expected distribution changes. */
  readonly id: string;
  readonly label: string;
  readonly modelName: string;
  /** Live search time budget (ms). */
  readonly timeBudgetMs: number;
  readonly description: string;
  /** Simulated distribution the results tracker compares against (for optimal-3: the phase-6 final decks, which were also used for the post-hoc choice). */
  readonly sim: SimDistribution;
}

/*
 * WHAT "Optimal" IS (end of phase 6). The best-scoring policy that never makes an avoidable bust: the phase-4 engine
 * (learned value `streak-full-v2` + search + exact solver for the last 10 cards) maximising the expected final score
 * under the corrected rewards, with one hard rule – a move that busts immediately is never chosen while another lane
 * or a STAY avoids it (also on the fallback path). Near-ties keep the STAY / the more flexible board. The next decision
 * is pre-searched in a Web Worker (instant answers); if the search throws, the V1 fast heuristic answers under the
 * same rule. Busts the cards force (no STAY left, no lane takes the card) can still happen.
 *
 * Chosen by the user after the phase-6 final test on 1,000 fresh paired decks (sim-results/safe1000/REPORT.md,
 * section 10). Of the two policies with zero avoidable busts it scored best: mean 8,724 vs 8,645 for the
 * safety-first `sf` (+79, 95 % CI −5 … +164), won 474 decks to 407, ≥ 9,000 in 47.1 % vs 41.8 %, better bottom
 * decile – with slightly more (forced) busts: 0.295 vs 0.245 per game, Perfect 77.8 % vs 81.0 %.
 *
 * Scored with the corrected rules: 4th consecutive clear +1,000 (observed in the recorded 11,000 game).
 */
export const OPTIMAL_ENGINE: OptimalEngine = {
  id: 'optimal-3',
  label: 'Optimal',
  modelName: 'streak-full-v2',
  timeBudgetMs: 28,
  description:
    'Never an avoidable bust, then the highest ESTIMATED expected final score – a learned value estimate + look-ahead search, an exact solver for the last 10 cards, and the next decision pre-searched in the background. Busts the cards force can still happen. "Optimal" is a product name, not a claim that the game is solved',
  /** This policy on the phase-6 final test (sim-results/safe1000/final-1000.json, engine `p4safe`), corrected rules. */
  sim: {
    set: 'SAFE1000-FINAL (1,000 fresh decks)',
    games: 1_000,
    mean: 8724,
    sd: 1310.6,
    median: 8850,
    p10: 7000,
    p25: 8050,
    p75: 9550,
    p90: 10200,
    atLeast8k: 0.76,
    atLeast9k: 0.471,
    atLeast10k: 0.152,
    perfectRate: 0.778,
  },
};

/** The production value model (one shared object: the engine caches its searcher per model). */
export function optimalModel(): ValueModelData {
  return PRODUCTION_MODEL;
}
