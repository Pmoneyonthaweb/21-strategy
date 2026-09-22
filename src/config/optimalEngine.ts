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
 * Production is only changed here, normally after a candidate has beaten the incumbent on IDENTICAL unseen decks
 * (see sim-results/ and the README optimisation report). History: `optimal-3` (p4safe, no avoidable bust) was
 * chosen after the phase-6 final test; `optimal-4` (p4, no bust filter) replaced it on 2026-09-21 after a check on
 * 2,000 fresh decks and a predeclared 10,000-deck head-to-head, because it scored higher on average. The SAME DAY,
 * `optimal-5` (below) reverted to `p4safe`: real play surfaced the cost of the unfiltered engine directly – with a
 * STAY, it chose to bust into an occupied lane while a fully EMPTY column sat open (an empty column can never bust,
 * so that bust was always avoidable). A person playing the app does not get to average across 10,000 decks; a bust
 * they can see was unforced breaks trust in the recommendation regardless of what it does to the long-run mean.
 * This is a deliberate exception to the "beaten on score" rule above, made on direct user report, not a benchmark.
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
  /** Simulated distribution the results tracker compares against (optimal-5: p4safe on the 2,000 fresh decks of 2026-09-21). */
  readonly sim: SimDistribution;
}

/*
 * WHAT "Optimal" IS (since 2026-09-21, id optimal-5). The phase-4 engine – learned value `streak-full-v2` + look-ahead
 * search + exact solver for the last 10 cards – maximising the expected final score under the corrected rules
 * (4th consecutive clear +1,000), with one hard rule: a move that busts immediately is never chosen while a
 * non-busting action (another lane, or a STAY) exists. The next decision is pre-searched in a Web Worker (instant
 * answers); if the search throws, the V1 fast heuristic answers under the same rule.
 *
 * Same-day history: `optimal-4` (below the guard, "no bust filter") shipped earlier on 2026-09-21 because it scored
 * +53 points/game higher on 2,000 fresh decks (95 % CI +32 … +74; sim-results/paired/pull-check-fresh-2k.json) and
 * won the predeclared 10,000-deck head-to-head against the previous phase-4 baseline (+8.6/game). It was reverted
 * the same day on direct user report: playing the app, the unfiltered engine chose a bust into an occupied lane
 * while a completely EMPTY column was open and every STAY was used. No single card can bust an empty column, so
 * that bust was always avoidable – the search was trading a visibly unforced bust for a small average gain
 * elsewhere in the game tree. That trade is not acceptable for what the person actually sees happen to their game,
 * so the no-avoidable-bust rule is back, unconditionally, on both the pre-search and the input-path search (not
 * only the emergency fallback). The measured cost, from the same 2,000-deck run: −53 points/game on average,
 * 0.31 vs 0.39 busts/game (fewer, since none are now avoidable), worst-10 % 6,032 vs 6,402 (worse floor).
 */
export const OPTIMAL_ENGINE: OptimalEngine = {
  id: 'optimal-5',
  label: 'Optimal',
  modelName: 'streak-full-v2',
  timeBudgetMs: 28,
  description:
    'The highest ESTIMATED expected final score, never risking a bust the board could avoid – a learned value estimate + look-ahead search, an exact solver for the last 10 cards, and the next decision pre-searched in the background. "Optimal" is a product name, not a claim that the game is solved or that every bust can be avoided',
  /** This policy (benchmark engine `p4safe`) on 2,000 fresh decks, corrected rules (sim-results/paired/pull-check-fresh-2k.json). */
  sim: {
    set: 'VALIDATION 300,000–301,999 (2,000 fresh decks)',
    games: 2_000,
    mean: 8740.8,
    sd: 1342.9,
    median: 8850,
    p10: 7050,
    p25: 8100,
    p75: 9550,
    p90: 10200,
    atLeast8k: 0.769,
    atLeast9k: 0.4725,
    atLeast10k: 0.1465,
    perfectRate: 0.768,
  },
};

/** The production value model (one shared object: the engine caches its searcher per model). */
export function optimalModel(): ValueModelData {
  return PRODUCTION_MODEL;
}
