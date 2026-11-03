/**
 * THE production strategy: "Optimal". This file is the ONE place that defines what the app plays
 * with – the value model, the live time budget, the label the UI shows and the simulated score
 * distribution the results tracker compares real games against.
 *
 * "Optimal" is a PRODUCT NAME. The engine maximises the EXPECTED final score with a learned value
 * estimate and a time-limited search; only the last 12 cards are solved exactly. It is not a claim
 * that the game is mathematically solved, and nothing in the UI may word it that way.
 *
 * There are no user-selectable modes, engines, models, depths or budgets any more. The older engines
 * (V1 heuristic / expectimax, the SAFE and HIGH-ROLL research models) remain available to development
 * tooling only: scripts/ and the Simulation Lab behind the developer toggle.
 *
 * Production is only changed here, after a candidate has beaten the incumbent on IDENTICAL unseen decks (see
 * sim-results/ and the README optimisation report). History: `optimal-3` (p4safe, no avoidable bust) was chosen after
 * the phase-6 final test; `optimal-4` (p4, below) replaced it on 2026-09-21 after a check on 2,000 fresh decks and a
 * predeclared 10,000-deck head-to-head on decks no phase had used.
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
  /** Simulated distribution the results tracker compares against (optimal-4: the 10,000-deck final, measured on decks no phase had used). */
  readonly sim: SimDistribution;
}

/*
 * SINCE 2026-09-26 (id optimal-6): the same engine, two changes, both measured on fresh paired decks –
 *  · never bust when a safe move exists, applied inside the search tree as well as at the root (optimal-5, phase 8);
 *  · the exact endgame solver takes over with 12 cards left instead of 10 (phase 9): +20.0 points/game on 1,000 decks
 *    (95 % CI +7.3 … +32.7), after +18.8 on a separate 300-deck screening. The other two "use all the cards" ideas
 *    (five-card sink shaping, choice-aware chain readiness) did not hold up – sim-results/cardflow-phase9/REPORT.md.
 *
 * WHAT "Optimal" WAS (2026-09-21 to 2026-09-25, id optimal-4). The phase-4 engine – learned value `streak-full-v2` + look-ahead
 * search + exact solver for the last 10 cards – maximising the expected final score under the corrected rules
 * (4th consecutive clear +1,000). No bust filter: when the search values a bust higher (for example emptying a
 * clogged lane late in the deck) it recommends it. The next decision is pre-searched in a Web Worker (instant
 * answers); if the search throws, the V1 fast heuristic answers and there the no-avoidable-bust guard stays on.
 *
 * Why this one ("the actual best one that wins the majority of the time"):
 *  · 2,000 fresh decks (VALIDATION 300,000–301,999), every candidate paired: it has a winning head-to-head record
 *    against all of them – vs the previous Optimal (no avoidable bust) 184 : 76, +53 points/game (95 % CI +32 … +74);
 *    vs the safety-first engine 1,020 : 779, +173 – sim-results/paired/pull-check-fresh-2k.json;
 *  · retraining the value model under the corrected rules did not help (−7, 401 : 402) – the model is unchanged;
 *  · predeclared final, 10,000 decks no phase had used (VALIDATION 310,000–319,999), against the only close rival
 *    (the same engine planning with the old +500 4th-clear bonus): 755 : 704 of the games that differed,
 *    +8.6 points/game (95 % CI +1.9 … +15.3) – sim-results/paired/final-h2h-fresh-10k.json.
 * The price of dropping the no-bust rule: 0.39 instead of 0.31 busts per game and ≈ 1.8 pp fewer Perfect runs.
 */
/*
 * SINCE 2026-09-27 (id optimal-6 AGAIN): the user set the engine back to the "never bust when a safe move exists" rule
 * after one evening of optimal-7. Same value model, same search, same 12-card exact endgame; the rule is on at every
 * ply (SAFE_STREAK). What it costs, from the two independent measurements: ≈ 25 points/game (phase 8, 1,000 decks,
 * CI −68 … +18) and ≈ 49 points/game (tournament final, 1,000 decks, CI +8 … +90) – for 78 % instead of 75 % Perfect
 * decks and 0.29 instead of 0.40 busts per game, none of them deliberate. optimal-7 stays available as benchmark engine
 * `p4open` and as the Coach's "Allow deliberate busts" challenger.
 *
 * FROM THE EVENING OF 2026-09-26 TO 2026-09-27 (id optimal-7): the "never bust when a safe move exists" rule of optimal-5/6 was switched OFF
 * again – the engine tournament (26 engines on 300 decks, then the top 3 on 1,000 fresh decks, VALIDATION
 * 470,000–470,999) found that configuration (benchmark `p4open`) the highest-scoring of all: 8,814 vs 8,765, paired
 * +48.9 (95 % CI +7.9 … +89.9), 198 : 150 on the decks that differed, 11 instead of 26 games under 6,000. The price:
 * Perfect decks 75.0 % instead of 78.1 % and ≈ 0.19 deliberate busts per game, almost all late (median card 42) with
 * both STAYs spent – a bust used as a third STAY. Chosen by the user after the report (sim-results/tournament/REPORT.md);
 * the pre-declared tournament rule alone would have kept optimal-6, because it required no avoidable busts.
 */
/*
 * SINCE 2026-09-28 (id optimal-8, phase 14): the user's requirement "no deliberate bust when a legal non-busting action
 * exists" applied on every path – root, every ply of the search tree, and a SAFE-ONLY exact endgame solver – plus a
 * 9,000-target objective in the exact endgame (E[final] + 1,500 × P(final ≥ 9,000), only in the last 12 cards).
 * Passed every predeclared gate on 1,000 untouched paired decks (VALIDATION 490,000–490,999) against the safety
 * control: 9,000+ 52.0 % vs 49.8 % (paired +2.2 pp, 95 % [+1.1, +3.4]), mean 8,835 vs 8,836, Perfect 78.1 % vs 78.2 %,
 * 0 avoidable busts, live p99 29.6 ms. Versus the frozen optimal-7 on the same decks: mean −12 (95 % [−56, +31]),
 * 9,000+ +3.1 pp [+1.1, +5.1], Perfect +4.5 pp [+2.9, +6.2] – sim-results/safe-streak-phase14/REPORT.md.
 */
export const OPTIMAL_ENGINE: OptimalEngine = {
  id: 'optimal-8',
  label: 'Optimal',
  modelName: 'streak-full-v2',
  timeBudgetMs: 28,
  description:
    'The highest ESTIMATED expected final score – a learned value estimate + look-ahead search, an exact solver for the last 12 cards, and the next decision pre-searched in the background. It never busts on purpose: a bust is only played when every legal move (including a Hold) busts. In the last 12 cards it also weighs the chance of finishing at 9,000 or more. "Optimal" is a product name, not a claim that the game is solved or that any deck can be played without a bust',
  /** This policy on the phase-14 final test (sim-results/safe-streak-phase14/final-1000.json, engine safectl@tbonus=1500). */
  sim: {
    set: 'VALIDATION 490,000–490,999 (1,000 fresh decks)',
    games: 1_000,
    mean: 8835,
    sd: 1315.6,
    median: 9000,
    p10: 7000,
    p25: 8050,
    p75: 9700,
    p90: 10500,
    atLeast8k: 0.766,
    atLeast9k: 0.52,
    atLeast10k: 0.187,
    perfectRate: 0.781,
  },
};

/** The production value model (one shared object: the engine caches its searcher per model). */
export function optimalModel(): ValueModelData {
  return PRODUCTION_MODEL;
}
