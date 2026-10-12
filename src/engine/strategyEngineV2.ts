/**
 * V2 search: expectimax over a LEARNED value function.
 *
 *   root move → chance (every remaining rank, exact probability) → best reply
 *   → … → leaf = V(state) (learned) or the exact terminal utility.
 *
 * Compared with the V1 search:
 *  - leaves are the learned V (expected future utility), so lives, Holds,
 *    board flexibility and premium hands are valued by data, not by hand;
 *  - ADAPTIVE DEPTH: the maximum depth grows as the deck shrinks, and when
 *    ≤ `endgameExactMaxCards` remain the search runs to the end of the deck,
 *    which is EXACT under the game rules (the endgame solver);
 *  - a fixed-size transposition table keyed on the canonical (sorted) board,
 *    exact deck, Holds, busts, streak (+ banked score for non-linear
 *    profiles) with hit-rate / node telemetry;
 *  - iterative deepening under a time deadline (live) or a node budget
 *    (simulation, deterministic); the deepest fully completed depth wins.
 */
import type { StrategyProfile } from '../config/strategyProfiles';
import { rulesVersion } from '../config/gameRules';
import { F_BUST, RANK_STRIDE } from './columnTable';
import { compactApply, copyCompact, createCompactState, enumerateMoves, moveHold, moveTarget, STEP, type CompactRules, type CompactState } from './compactGame';
import { TranspositionTable } from './transpositionTable';
import { LEAF, modelFuture, modelFutureAndHazard, stateValue, type ValueModel } from './valueModel';
import { CHAIN_POLICY, computeChainStats } from './chainReadiness';
import { EndgameSolver, endgameSolverFor, type NextCardPlan } from './endgameSolver';
import { coverage, exactStreakValue } from './streakPlanner';
import { applyLaneRules, parseLaneRules, type LaneRuleSet } from './laneRules';
import { ROLLOUT_TIE_COUNTERS, ROLLOUT_TIE_ENDGAME_CARDS, ROLLOUT_TIE_MIN_CARDS_TO_COME, RolloutTieBreaker, validateRolloutTieBreak, type RolloutTieBreakConfig, type RolloutTieBreakResult } from './rolloutTieBreak';
import { RERANK_COUNTERS, rerankValues, type RerankConfig } from './reranker';
import { RERANKER_V1 } from '../strategies/generated/reranker-v1';

export type InnerHoldPolicy = 'FORCED_ONLY' | 'ALL';

export interface SearchConfig {
  /** [maxCardsRemaining, maxDepth] pairs, ascending; the first matching row applies. Depth ≥ 60 means "to the end of the deck". */
  readonly depthSchedule: readonly (readonly [number, number])[];
  /** With this many cards or fewer the search always tries the exact full-depth solve first. */
  readonly endgameExactMaxCards: number;
  readonly innerHolds: InnerHoldPolicy;
  readonly ttSizeLog2: number;
  readonly rootPruneKeep: number;
  readonly rootPruneMargin: number;
  /** Simulation only: abort the current depth when this many nodes were searched in the decision. */
  readonly nodeBudget: number;
  /**
   * SCORING EXTENSIONS: when the last simulated card at the search horizon SCORED, look one more
   * card ahead instead of evaluating a leaf in the middle of a live chain (at most this many times
   * per line). This is what lets the search see 2- and 3-score chains without deepening everything.
   */
  readonly scoringExtensions: number;
  /** STRATEGIC STAY: reply plies up to this number consider EVERY Hold, not only forced ones (0 = forced only). */
  readonly innerHoldsMaxPly: number;
  /** Budget multiplier (time / nodes) in tactical positions – see SearchV2.isTactical. */
  readonly tacticalBudgetFactor: number;
  /**
   * Node values are expected FUTURE points (relative to the banked score) – the default, and the only
   * correct choice for a linear objective: the transposition key does not contain the banked score, so
   * ABSOLUTE values (banked + future) are wrong whenever two paths reach the same board / deck / streak
   * with different banked scores (different streak-bonus histories). Found in phase 4 by checking the
   * "exact" endgame against brute force: 56–80 % of random 4–5-card positions had a wrong value.
   * `false` reproduces the phase-3 engine bit for bit (benchmark baseline only).
   */
  readonly relativeValues?: boolean;
  /**
   * EXACT ENDGAME (phase 4): with `maxCards` or fewer cards remaining (incl. the incoming one) the
   * decision is taken by the specialised exact solver (endgameSolver.ts) instead of the value-model
   * search. `maxExpanded` bounds the newly expanded states per decision (≈ 1 µs each) – when a solve
   * does not finish, the normal search decides and the solved part stays in the memo.
   * `ponderExpanded` models thinking between two cards (the live app does it in a worker while the
   * player looks at the next card): after each move the resulting position is pre-solved with that budget.
   */
  readonly endgame?: EndgameConfig;
  /**
   * ROOT-ACTION CONFIDENCE (phase 4). Calibrated on 1,628 decisions against a 120,000-node reference
   * (scripts/rootConfidence.ts): a lead of more than 300 after depth 1 was never overturned, and the
   * eventual best move was within 300 of the depth-1 best in 99.94 % of decisions.
   *  - `easyGap`   : stop deepening once the best move leads the runner-up by more than this
   *                  (an obvious move costs a few ms instead of the whole budget);
   *  - `closeBoost`: when the two best moves are within `closeGap` at the deepest completed depth and
   *                  the budget is exhausted, allow this factor × the node budget for one more depth
   *                  (live: never beyond the latency ceiling – the deadline still applies).
   * The narrower deepening set itself is `rootPruneKeep` / `rootPruneMargin`.
   */
  readonly confidence?: { readonly easyGap: number; readonly closeGap: number; readonly closeBoost: number };
  /**
   * SAFETY, split into its two halves (phase 8) so they can be measured separately:
   *  - `safetyTieBreak`: ONLY the near-tie preference of `safetyFilter` (keep the STAY, then the board on which
   *    more remaining cards have a safe landing) without banning anything. The engine may still bust on purpose
   *    when the search really values it higher; it just stops doing so for a rounding difference.
   *    Defaults to `safetyFilter`, so existing configurations behave exactly as before.
   *  - `innerSafeMoves`: apply the admissible-action rule INSIDE the tree as well, not only at the root. Without
   *    it a filtered engine plans lines that rely on a bust it will refuse to take when that position arrives
   *    (the root filter is applied again there), so its own search over-values those lines. The all-busting case
   *    is exempt at every ply, exactly as at the root.
   * The exact endgame solver keeps its complete move list: its values are exact under the scoring rules, and its
   * ROOT choice already comes from the filtered list.
   */
  readonly safetyTieBreak?: boolean;
  readonly innerSafeMoves?: boolean;
  /**
   * Phase 14: the exact endgame solver only considers a busting move when every move busts (see
   * EndgameSolver.safeOnly). Defaults to `innerSafeMoves`; optimal-6 (historical) sets it false explicitly.
   */
  readonly endgameSafeOnly?: boolean;
  /**
   * PHASE 9 RESEARCH – five-card SINK shaping. Adds `sinkBonus` points to every search leaf for each lane built
   * as a flexible finisher (4 cards with a hard total ≤ 11: it clears on ANY next card, for 800 or 1,000) and half
   * that for each lane one low card away from it (3 cards, hard total ≤ 8). A shaping term on top of the learned
   * value, not part of the score: it tests whether the model under-values building low cards into five-card hands.
   * Not applied inside the exact endgame solver, whose values stay exact.
   */
  readonly sinkBonus?: number;
  /**
   * PHASE 14 RESEARCH – LEAF-VALUE KNOBS (opponent study, decision classes A and B). Opt-in research tools, NOT
   * production: absent from every OPTIMAL_* configuration (phase9.test.ts pins that); unset / 0 / 1 = production bit
   * for bit (p14LeafKnobs.test.ts; `optimal` still scores 42,800 / 221 / 0 in scripts/opponentMatch.ts).
   * MEASURED 2026-09-27 (sim-results/opponent/p14-leaf-*.json; benchmark engines leaf4 / leaf4x / leaf18 in
   * scripts/engines.ts): the best point of the 36-point grid, four=200+four18=100+gamma=0.9, MATCHED HIM on his five
   * decks – 44,950 to production's 42,800, 226 of his 260 moves, 4 of his 11 clearly-better decisions – and LOST on
   * 200 fresh paired decks (VALIDATION 490,000–490,199): −103.5 ± 65.7 points/game against the frozen production
   * baseline, perfect decks 82 % → 79 %; four=200+four18=200+gamma=0.95: −100.3 ± 70.6, perfect 77 %. Nothing promoted.
   *
   * All three shape the value of a search LEAF only – they never enter the tree rewards, the root's banked score, the
   * exact endgame solver (whose values stay exact, so inside the 12-card window they change nothing) or the live path's
   * depth-0 "instant" list (valueAfterMove); the simulation's depth-0 fallback (oneStep) mirrors the leaf. Like
   * `sinkBonus` they are cached in the transposition table with the leaf and are constant for the searcher's lifetime,
   * so they need no key bit. They are future-point terms: a search without relative values refuses them (an error, not
   * a silent no-op). Root values stay absolute points, so the root thresholds (easyGap 300 / closeGap 100 /
   * rootPruneMargin 300 / tieEpsilon 25) are NOT rescaled: gamma < 1 compresses the future part of every root gap and
   * the bonuses shift it. Measured on the opponent's 181 recorded mid-game positions the search effort barely moves
   * (scripts/p14RootEffort.ts, sim-results/opponent/p14-leaf-root-effort.txt: early stops 53 → 52–53, close boosts
   * 62 → 65–66, mean completed depth 1.70 → 1.70–1.71, median root gap 131 → 114–127 points).
   *  - `fourLowBonus`: +X points per lane holding exactly 4 cards with a HARD total ≤ 12 (Ace counted as 1 – the hard
   *    total is what the fifth card has to fit under, so it is the exact criterion: such a lane clears on every rank
   *    with value ≤ 21 − hard, i.e. on all 10 ranks at hard ≤ 11 and on 9 of 10 at hard 12, for 800 or 1,000). A soft
   *    four-card lane with hard ≤ 11 would already have cleared as a 21 if its soft total were 21, so no lane is
   *    over-counted. The opponent builds and KEEPS these (v1#13 `272A`, v5#11 `2532`); the model's direct four-card
   *    weights net negative in phases 3–4.
   *  - `fourMidBonus`: +Y per lane with exactly 4 cards and a hard total of 13–18 (five-card only with a low card;
   *    the opponent's v3#21 `4257` = 18, which scores on A/2/3 with the 3 making a five-card 21).
   *  - `leafFutureScale`: "bird in hand" – the model's FUTURE estimate at the leaf is multiplied by this factor
   *    (0 < g ≤ 1). Immediate rewards along the tree path keep their full value, so a score banked inside the horizon
   *    is worth relatively more than the model's chain expectation beyond it.
   */
  readonly fourLowBonus?: number;
  readonly fourMidBonus?: number;
  readonly leafFutureScale?: number;
  /**
   * PHASE 9 RESEARCH – choice-aware chain readiness (see chainReadiness.CHAIN_POLICY). The learned model was fitted to
   * the greedy chain statistics, so this changes what its chain features measure without refitting it.
   */
  readonly chainChoice?: boolean;
  /**
   * PHASE 14 RESEARCH – target-aware exact endgame: inside the exact endgame the solver maximises
   * E[final score] + bonus × P(final score ≥ score) instead of E[final score] (see EndgameSolver.targetBonus).
   * Values shown for such a solve include the bonus term. Undefined = plain expected score.
   */
  readonly endgameTarget?: { readonly score: number; readonly bonus: number };
  /**
   * PHASE 14 RESEARCH – leaf shaping from the streak planner (streakPlanner.ts), both off by default:
   *  - `streakShaping` w: + w × the exact choice-aware value of the streak that can start from the leaf board;
   *  - `coverShaping` c: + c × P(the next card clears somewhere) (union over lanes, remaining counts).
   * Shaping terms on top of the learned value (which already predicts streak points), NOT part of the score, and not
   * applied inside the exact endgame solver. They test whether the model under-values scoring coverage.
   */
  readonly streakShaping?: number;
  readonly coverShaping?: number;
  /**
   * PHASE 13 RESEARCH – LATE-GAME DEEPENING. With `cards` or fewer cards remaining (the incoming one included) the
   * search budget is multiplied by `factor`: nodes in simulation, time on the live input path. Motivated by the
   * opponent study: his play was exactly optimal over the last 12 cards in 5 of 5 recorded games, and the decisions
   * where our engine misjudged his moves worst sat at 13–14 cards – just outside the exact window, where the value
   * model is weakest and the deck is small enough for a deeper search to see the end.
   */
  readonly lateBoost?: { readonly cards: number; readonly factor: number };
  /**
   * Drop root / reply moves that are provably never better under the rules: "STAY lane h, play lane t ≠ h"
   * (a STAY has no effect until a card is placed on the emptied lane, so it can always be postponed to
   * that moment) and any STAY while an empty lane exists. Only when a STAY does not reset the streak.
   */
  readonly pruneDominatedStays?: boolean;
  /**
   * PERSISTENT TABLE (phase 5): keep the transposition table between the searches of one game instead of
   * clearing it for every decision. Entries hold expected FUTURE points of a chance node for a given
   * remaining depth, so they stay valid for later decisions and for the pre-searches of the other ranks
   * that could come next (background pondering) – those trees overlap heavily. Requires relative values
   * (absolute values depend on the banked score, which the key does not contain). The key then also
   * carries whether the node's reply ply searches every STAY or only forced ones (`innerHoldsMaxPly`):
   * within one decision that follows from depth and extensions, across decisions it does not.
   * The table is cleared whenever the number of cards remaining goes UP (new game, undo).
   */
  readonly persistentTable?: boolean;
  /**
   * SIMULATION MODEL OF BACKGROUND PONDERING (phase 5). Live, the next decision is pre-searched in a worker
   * while the player places the current card; `nodeBudget` is then the budget of that pre-search. A player
   * who is faster than the worker gets no pre-search for that card ("miss") and the engine searches
   * synchronously with the ordinary live budget. `missRate` of the decisions – chosen by a deterministic
   * hash of the position, so runs stay reproducible and paired – are searched with `syncNodeBudget`
   * (× `syncTacticalFactor` in tactical positions) instead.
   */
  readonly ponderModel?: { readonly missRate: number; readonly syncNodeBudget: number; readonly syncTacticalFactor: number };
  /**
   * SAFETY FIRST (phase 6). The search maximises  E[final score] − bustPenalty × E[further busts]:
   *   · every bust inside the tree (and inside the exact endgame solver) costs `bustPenalty` points on top of its
   *     real consequences (lost life, lost Perfect bonus, game over on the third);
   *   · with `safetyLeaf`, every search leaf is charged bustPenalty × (1 − P(no further bust)), estimated by the
   *     calibrated model of perfectModel.ts;
   *   · with `safetyFilter`, a root move that busts immediately is never chosen while a non-busting play or
   *     STAY-then-play exists, and near-ties (within `tieEpsilon` points) prefer keeping the STAY, then the board
   *     that leaves more ranks a safe landing.
   * A large bustPenalty makes the order lexicographic in practice (a 1 % difference in bust risk outweighs any
   * score difference below bustPenalty / 100 points). Undefined / 0 = the phase-4 objective (pure expected score).
   */
  readonly bustPenalty?: number;
  readonly safetyLeaf?: boolean;
  readonly safetyFilter?: boolean;
  readonly tieEpsilon?: number;
  /**
   * PHASE 14 RESEARCH – DETERMINISTIC ROOT RULES from the opponent study's decision catalogue (see laneRules.ts for the
   * grammar and every predicate): classes a (low four-card lane as an asset: A1 build / A2 keep / A3 seeds), b (cash-first
   * at streak 0 against a dead or redundant build), c (home of a non-scoring ten), d (the lone Ace), e.g. "abcd", "ab",
   * "a13b:300" (":<Z>" = only when the rule's move is within Z points of the best root value). A rule only re-ranks the
   * root moves the search enumerated and valued, never chooses a busting move, and only with ≥ 13 cards still to come –
   * never inside the 12-card exact window. Applied in pickBest, the one root choke point of the simulation, the pre-search
   * consumer and the live input path. Undefined / "" = production's decisions, bit for bit.
   * MEASURED (phase 14, sim-results/opponent/p14-rules-*.json): "abcd" reproduces 10 of the opponent's 11 clearly-better
   * decisions on his own decks (235/260 agreements, production 0 and 221/260) but loses on 200 fresh paired decks
   * (VALIDATION 490,000–490,199: abcd −104.5 ± 67, a −65 ± 47, ab:300 −5 ± 41 points/game against production) –
   * an opt-in research tool, absent from every production configuration.
   */
  readonly laneRules?: string;
  /**
   * PHASE 15 RESEARCH – ROLLOUT TIE-BREAK AT THE ROOT (see rolloutTieBreak.ts). When the best root moves are within `gap`
   * points after the safety tie-break (non-busting moves only, ≥ 13 cards still to come, endgame.maxCards + 1 with a wider
   * window – never inside the exact window nor at its edge), the near-tied moves are settled by `rollouts` PAIRED
   * playouts to the end of the deck under a cheap
   * continuation policy – a separate SearchV2 with `nodes` nodes and endgame {maxCards 8}, its own transposition table
   * and its own PRIVATE exact solver, so the playouts never touch the main search's results – and the move with the
   * higher mean final score plays; an exact tie keeps the search's pick. Deterministic: the continuations come from
   * createRng seeded by a hash of the position and the card. Applied in pickBest, the one root choke point of the
   * simulation, the pre-search consumer and the live input path. Undefined = production's decisions, bit for bit.
   * Knob: `@rolltie=<N>:<gap>[:<nodes>]` (scripts/engines.ts).
   * MEASURED / PREDICTED (rolloutTieBreak.ts has the details): a 16-rollout vote is WORSE than production by 16.0 ± 2.7
   * points per close decision (split-half, 3,333 close decisions of production's own play, 2,000-node policy); a
   * method-of-moments model of the same data predicts a loss below ≈ 64 rollouts and at most +18–20 points per
   * overturnable alternative at ≥ 1,000. Cost: 4–6 s per tie-break decision at N = 16, 26–38 s at N = 128 (one thread).
   * NEVER ON A LIVE CONFIGURATION: recommendMoveV2 calls pickBest on the input path (49 ms ceiling). Research only.
   */
  readonly rolloutTieBreak?: RolloutTieBreakConfig;
  /**
   * PHASE 15 RESEARCH – ROLLOUT-LABELLED ROOT RE-RANKER (see reranker.ts and src/strategies/generated/reranker-v1.ts). Among
   * the non-busting root moves within `maxGap` points of the best root value the decision becomes
   * argmax(value + lambda · predicted rollout advantage), where the prediction is a small linear model over lane-shape
   * features fitted to paired causal rollouts of production's own close decisions (scripts/labelPositions.ts,
   * scripts/fitReranker.ts). Only with ≥ 13 cards still to come – never inside the 12-card exact window – and applied in
   * pickBest, the one root choke point of the simulation, the pre-search consumer and the live input path. Undefined =
   * production's decisions, bit for bit; lambda 0 changes nothing either.
   */
  readonly rerank?: { readonly lambda: number; readonly maxGap: number };
}

export interface EndgameConfig {
  readonly maxCards: number;
  readonly maxExpanded: number;
  readonly ponderExpanded?: number;
  /**
   * PHASE 15 RESEARCH (line 3, 13-card exact endgame): switch on the solver's two exact state-space reductions –
   * lane partitions per remaining deck MULTISET and streak → 0 when no card left can score (EndgameSolver options
   * `multisetPartition` + `streakByBoard`, verified bit-for-bit by scripts/p15VerifyReduction.ts). The values of a
   * finished solve are identical; what changes is how many states a solve needs, so more solves finish inside
   * `maxExpanded` / `ponderExpanded`. A reduced solver has its OWN shared instance and memo (endgameSolverFor), so
   * production's memo and budget accounting never see it. Absent from every production configuration (asserted in
   * src/tests/phase9.test.ts); benchmark knob `@egred=1`, engines `p15eg13` / `p15eg13red` (scripts/engines.ts).
   */
  readonly reductions?: boolean;
}

/**
 * PHASE 3 search settings – FROZEN. Benchmark baselines (`p3`, `old`, the phase-3 ablation engines) are
 * built from this object, so they reproduce the saved 2026-09-20 results bit for bit – including the
 * absolute-value transposition bug (`relativeValues: false`). Never change it.
 */
export const PHASE3_LIVE_SEARCH: SearchConfig = {
  depthSchedule: [
    [10, 99],
    [16, 5],
    [24, 4],
    [52, 3],
  ],
  endgameExactMaxCards: 10,
  innerHolds: 'FORCED_ONLY',
  ttSizeLog2: 17,
  rootPruneKeep: 5,
  rootPruneMargin: 1200,
  nodeBudget: Infinity,
  scoringExtensions: 2,
  innerHoldsMaxPly: 1,
  tacticalBudgetFactor: 1.75,
  relativeValues: false,
};

/**
 * The LIVE search (phase 4). Every change against phase 3 was validated on its own with paired decks
 * (README, phase-4 report): correct relative node values, provably dominated STAYs pruned, root
 * confidence (narrow deepening / easy stop / close-decision budget) and the exact endgame solver for
 * the last 10 cards (time-limited by the decision deadline; the app pre-solves while idle).
 */
export const DEFAULT_LIVE_SEARCH: SearchConfig = {
  ...PHASE3_LIVE_SEARCH,
  relativeValues: true,
  pruneDominatedStays: true,
  rootPruneKeep: 4,
  rootPruneMargin: 300,
  confidence: { easyGap: 300, closeGap: 100, closeBoost: 2 },
  endgame: { maxCards: 10, maxExpanded: Infinity },
};

/** The pre-streak-upgrade search (no extensions, forced-only inner Holds, flat budget) – for OLD-vs-NEW comparisons. Frozen. */
export const LEGACY_SEARCH: SearchConfig = {
  ...PHASE3_LIVE_SEARCH,
  nodeBudget: 8000,
  scoringExtensions: 0,
  innerHoldsMaxPly: 0,
  tacticalBudgetFactor: 1,
};

/**
 * An EXACT full-depth search with the generic engine (tests, cross-checks of the endgame solver):
 * to the end of the deck, every STAY at every ply, no root pruning, no early stop, no exact-solver shortcut.
 */
export const EXACT_ORACLE_SEARCH: SearchConfig = {
  ...PHASE3_LIVE_SEARCH,
  relativeValues: true,
  depthSchedule: [[60, 99]],
  endgameExactMaxCards: 99,
  innerHolds: 'ALL',
  innerHoldsMaxPly: 99,
  nodeBudget: Infinity,
  rootPruneKeep: 99,
  ttSizeLog2: 18,
};

/**
 * Deterministic budgets for simulations, sized to what the live deadlines buy on the reference desktop:
 * 8,000 search nodes per decision (× 1.75 tactical), 40,000 newly expanded endgame states per decision
 * (≈ 45 ms) and 2,000,000 while "idle" between two cards (≈ 2 s of pondering).
 */
export const DEFAULT_SIM_SEARCH: SearchConfig = {
  ...DEFAULT_LIVE_SEARCH,
  nodeBudget: 8000,
  endgame: { maxCards: 10, maxExpanded: 40_000, ponderExpanded: 2_000_000 },
};

/**
 * PHASE 5 research: depth caps for searches that get more nodes than the input path can afford (with 32,000
 * nodes the phase-3 caps of 3 / 4 / 5 plies bind in a noticeable share of mid-game decisions).
 */
export const DEEP_DEPTH_SCHEDULE: SearchConfig['depthSchedule'] = [
  [10, 99],
  [16, 7],
  [24, 6],
  [52, 5],
];

/**
 * SAFETY FIRST (phase 6 research candidate `sf`; production from the phase-6 final test until the switch to
 * NO_AVOIDABLE_BUST): the objective E[final score] − 3,000 × E[further busts] (in the tree, at the leaves via the
 * calibrated bust-risk model, and in the exact endgame), never an avoidable immediate bust, near-ties to the
 * STAY-keeping / more flexible move. On the 1,000 final decks: fewest busts (0.245/game, 81.0 % Perfect) but the
 * lowest scores (8,645, ≥ 9,000 in 41.8 %). Not shipped.
 */
export const SAFETY_FIRST: Pick<SearchConfig, 'bustPenalty' | 'safetyLeaf' | 'safetyFilter' | 'tieEpsilon'> = {
  bustPenalty: 3_000,
  safetyLeaf: true,
  safetyFilter: true,
  tieEpsilon: 1,
};

/**
 * NO AVOIDABLE BUST – production from the end of phase 6 until 2026-09-21 (benchmark engine `p4safe`); since then a
 * RESEARCH option only: on 2,000 fresh VALIDATION decks it cost 53 points per game against the same engine without
 * the rule (95 % CI −74 … −32; head to head 76 wins, 184 losses) and made the worst games worse – some busts the
 * search chooses on purpose are the right play (sim-results/paired/pull-check-fresh-2k.json).
 * Original description: the phase-4 search and objective (expected final score, corrected
 * rewards) with one hard rule: a move that busts immediately is never chosen while a non-busting action (another
 * lane, or a STAY) exists. Near-ties (ε = 1 point) go to the STAY-keeping / more flexible move. Of the policies that
 * never make an avoidable bust it scored best on the 1,000 final decks (sim-results/safe1000/REPORT.md, section 10).
 */
export const NO_AVOIDABLE_BUST: Pick<SearchConfig, 'bustPenalty' | 'safetyLeaf' | 'safetyFilter' | 'tieEpsilon'> = {
  bustPenalty: 0,
  safetyLeaf: false,
  safetyFilter: true,
  tieEpsilon: 1,
};

/**
 * THE SHIPPED SAFETY RULE (phase 8, engine `optimal-5`). The phase-6 version above was applied at the ROOT only, so
 * the search still planned lines that depend on a bust the same rule would refuse when that position arrived; it lost
 * 53 points/game. Applying the rule at every ply as well ("inner") removes that inconsistency, and a wider tie window
 * (25 points instead of 1) lets a genuinely equal move prefer the safer board.
 *
 * Measured on 1,000 fresh decks (VALIDATION 430,000–430,999, sim-results/streak-phase8/final-1000.json) against the
 * unrestricted engine: AVOIDABLE busts 0.20 → 0.00 per game, all busts 0.39 → 0.29, Perfect runs 75.2 % → 78.2 %,
 * decks completed 98.6 % → 99.2 %, for −24.9 points/game (95 % CI −68.0 … +18.3 – a cost that is not distinguishable
 * from zero at this sample size). The root-only phase-6 configuration scored 13 points/game WORSE than this one on
 * the 300-deck screening, which is the consistency argument showing up in the numbers.
 */
export const SAFE_STREAK: Pick<SearchConfig, 'safetyFilter' | 'innerSafeMoves' | 'tieEpsilon'> = {
  safetyFilter: true,
  innerSafeMoves: true,
  tieEpsilon: 25,
};

/**
 * BACKGROUND PRE-SEARCH of the Optimal engine. While the player places a card, the next decision is pre-searched in
 * a Web Worker for every rank that can arrive (most copies first), with EXACTLY the configuration that was evaluated
 * as benchmark engine `p4` / `optimal`: the phase-4 search (8,000 nodes, × 1.75 tactical, × 2 close) maximising the
 * expected final score under the corrected rules. No bust filter: a bust is chosen when the search values it higher.
 * The exact endgame (≤ OPTIMAL_ENDGAME_CARDS = 12 cards since optimal-6) is pre-solved in the same worker
 * (OPTIMAL_WORKER_SEARCH, phase 13) and, as a fallback, in short slices on the main thread.
 *
 * Chosen 2026-09-21 ("the actual best one that wins the majority of the time"): the only engine with a winning
 * head-to-head record against every other candidate. On 2,000 fresh decks it beat the no-bust engine 184 : 76
 * (+53 points/game) and the safety-first engine 1,020 : 779; in the predeclared 10,000-deck final (VALIDATION
 * 310,000–319,999) it beat the phase-4 engine that plans with the old +500 4th-clear bonus 755 : 704, +8.6 points/game
 * (95 % CI +1.9 … +15.3) – sim-results/paired/final-h2h-fresh-10k.json.
 */
/**
 * THE TOURNAMENT CONFIGURATION (benchmark `p4open`) – production from the evening of 2026-09-26 to the morning of
 * 2026-09-27 as optimal-7, then set back to optimal-6 at the user's request (safety over the last ~40 points). Kept as
 * the research / control configuration and as the Coach's "Allow deliberate busts" challenger.
 * What the tournament found: the no-avoidable-bust rule OFF. The engine tournament (26 engines
 * screened on 300 decks, top 3 on 1,000 fresh decks, VALIDATION 470,000–470,999) found this configuration – benchmark
 * engine `p4open`, i.e. optimal-6 with the rule switched off – the highest-scoring of all: +48.9 points/game
 * (95 % CI +7.9 … +89.9, 198 : 150 on the decks that differed), 11 instead of 26 games under 6,000, at the price of
 * 3.1 pp fewer Perfect decks and ≈ 0.2 deliberate busts per game (almost all late, after both STAYs are spent, used as
 * a third STAY to empty a clogged lane). Pooled with the independent phase-8 test the rule costs ≈ 37 points/game.
 * `tieEpsilon` stays at 25 so this configuration is field-for-field the benchmarked `p4open` (it is inert while the
 * safety tie-break is off). sim-results/tournament/REPORT.md.
 */
export const OPEN_STREAK: Pick<SearchConfig, 'safetyFilter' | 'innerSafeMoves' | 'safetyTieBreak' | 'tieEpsilon'> = {
  safetyFilter: false,
  innerSafeMoves: false,
  safetyTieBreak: false,
  tieEpsilon: 25,
};

/**
 * PHASE 14 (2026-09-28): ONE SAFETY POLICY EVERYWHERE – the user's requirement "no deliberate bust when a legal
 * non-busting action exists". Root filter, the same filter at every ply of the search tree, the near-tie preference
 * for keeping a STAY / the more flexible board, and (through innerSafeMoves) a SAFE-ONLY exact endgame solver whose
 * values are those of the policy that never busts on purpose. optimal-6 had the first three but its endgame solver
 * still valued lines through deliberate busts it would then refuse to play.
 */
export const SAFE_EVERYWHERE: Pick<SearchConfig, 'safetyFilter' | 'innerSafeMoves' | 'safetyTieBreak' | 'tieEpsilon'> = {
  safetyFilter: true,
  innerSafeMoves: true,
  safetyTieBreak: true,
  tieEpsilon: 25,
};

/** THE production safety policy (single switch point for every production search configuration below). */
export const PRODUCTION_SAFETY = SAFE_EVERYWHERE;

/**
 * PHASE 14 PRODUCTION OBJECTIVE in the exact endgame (last OPTIMAL_ENDGAME_CARDS cards): E[final score] + 1,500 ×
 * P(final score ≥ 9,000). Promoted after passing every predeclared gate on 1,000 untouched paired decks (VALIDATION
 * 490,000–490,999) against the safety-compliant control: 9,000+ rate 52.0 % vs 49.8 % (paired +2.2 pp, 95 %
 * [+1.1, +3.4]), mean −1.3 (95 % [−13.3, +11.0]), Perfect −0.1 pp, same P10, 0 avoidable busts –
 * sim-results/safe-streak-phase14/REPORT.md. Only the endgame solver uses it; once 9,000 is banked it is plain
 * expected score again. The 1,500 is a planning weight, never awarded or shown as points.
 */
export const PRODUCTION_ENDGAME_TARGET = { score: 9000, bonus: 1500 } as const;

/*
 * History: from 2026-09-27 until phase 14 production was optimal-6 again (SAFE_STREAK: the no-avoidable-bust rule at every
 * ply, but a full-move-list endgame solver); optimal-7 ran for one evening before that.
 */
export const OPTIMAL_PONDER_SEARCH: SearchConfig = { ...DEFAULT_SIM_SEARCH, ...PRODUCTION_SAFETY, endgameTarget: PRODUCTION_ENDGAME_TARGET, endgame: undefined };

/** The input-path search when no pre-search is ready: the phase-4 live search (28 ms, 49 ms tactical), same objective. */
/**
 * EXACT ENDGAME WINDOW of the Optimal engine (phase 9). The phase-4 solver took over with 10 cards left; starting at 12
 * was the one "use all the cards" idea that held up: +20.0 points/game on 1,000 fresh paired decks (95 % CI +7.3 … +32.7,
 * VALIDATION 450,000–450,999) after +18.8 on a separate 300-deck screening – the lanes that would be stranded at the end
 * are planned exactly for two more cards. Everything that decides "is this position in the endgame" reads this.
 */
export const OPTIMAL_ENDGAME_CARDS = 12;

/**
 * BUDGET of the background worker's exact pre-solve: newly expanded solver states per position (≈ 1 µs each). The
 * same order of magnitude the simulation assumes between two cards (ponderExpanded 2,000,000), so the live engine and
 * the benchmark engine solve – or fail to solve – the same kind of positions (a cold 11-card position ranges from
 * 10⁵ to 8 × 10⁷ states). Ranks are pre-solved most-copies first; when the budget is spent the remaining ranks get the
 * ordinary pre-search, and everything solved so far stays in the worker's memo, so the next card's solve resumes.
 */
export const OPTIMAL_WORKER_ENDGAME_STATES = 2_500_000;

/**
 * THE BACKGROUND WORKER'S CONFIGURATION (phase 13): the pre-search (OPTIMAL_PONDER_SEARCH – identical decisions with
 * more than 12 cards left) plus the exact endgame inside the 12-card window. Until phase 13 the worker stopped at 10
 * cards and the exact endgame was pre-solved on the main thread only – 8 ms slices, at most 2.5 s, starting 80 ms after
 * the move. At the recorded player pace (1.3–2.5 s per card) that solve had NOT finished when the 12th- and 11th-from-
 * last cards arrived in 3 of the 5 recorded games (replays: source "ponder" at cards 41–42), and the pre-searched
 * answer cost 75 and 56 points against the provably best line (sim-results/opponent/REPORT.md). The worker has the
 * whole interval between two cards, uninterrupted and off the UI thread; the main-thread slices remain as a fallback.
 */
export const OPTIMAL_WORKER_SEARCH: SearchConfig = {
  ...OPTIMAL_PONDER_SEARCH,
  endgame: { maxCards: OPTIMAL_ENDGAME_CARDS, maxExpanded: OPTIMAL_WORKER_ENDGAME_STATES },
};

export const OPTIMAL_LIVE_SEARCH: SearchConfig = {
  ...DEFAULT_LIVE_SEARCH,
  ...PRODUCTION_SAFETY,
  endgameTarget: PRODUCTION_ENDGAME_TARGET,
  endgame: { ...DEFAULT_LIVE_SEARCH.endgame!, maxCards: OPTIMAL_ENDGAME_CARDS },
};

/**
 * The Optimal engine AS SIMULATIONS RUN IT (benchmark engine `optimal`, the in-app Simulation Lab): the background
 * pre-search configuration + the simulation endgame budgets (40,000 states per decision, 2,000,000 while "idle").
 * Deterministic: a node budget instead of a clock, so the same deck always gives the same game.
 */
export const OPTIMAL_SIM_SEARCH: SearchConfig = { ...OPTIMAL_PONDER_SEARCH, endgame: { ...DEFAULT_SIM_SEARCH.endgame!, maxCards: OPTIMAL_ENDGAME_CARDS } };

/**
 * PHASE 14 FROZEN BASELINE – optimal-7 exactly as shipped on 2026-09-26 (benchmark `optimal7` = `p4open`): no safety
 * rule anywhere. Kept for comparison only; it deliberately busts ≈ 0.19 times per game and is not eligible for
 * production under the no-deliberate-bust requirement.
 */
export const FROZEN_OPTIMAL7_SIM_SEARCH: SearchConfig = { ...DEFAULT_SIM_SEARCH, ...OPEN_STREAK, endgame: { ...DEFAULT_SIM_SEARCH.endgame!, maxCards: OPTIMAL_ENDGAME_CARDS } };

/** PHASE 14 SAFETY-COMPLIANT CONTROL (benchmark `safectl`): the frozen baseline with SAFE_EVERYWHERE. */
export const SAFE_CONTROL_SIM_SEARCH: SearchConfig = { ...FROZEN_OPTIMAL7_SIM_SEARCH, ...SAFE_EVERYWHERE };

/**
 * PHASE 5 research candidate (NOT shipped): a 4 × larger pre-search budget with a persistent table and deeper
 * depth caps. +8 points/game (not significant) over the phase-4 engine on 2,000 VALIDATION decks – not worth
 * 4 × the background computation. Benchmark engine `p5` (scripts/engines.ts).
 */
export const RESEARCH_DEEP_PONDER_SEARCH: SearchConfig = {
  ...DEFAULT_LIVE_SEARCH,
  persistentTable: true,
  ttSizeLog2: 20,
  depthSchedule: DEEP_DEPTH_SCHEDULE,
  tacticalBudgetFactor: 1,
  nodeBudget: 32_000,
  endgame: undefined,
};

/**
 * One budget shared by every search and exact solve of a bounded side computation (see `SearchV2.rootValuesBounded`):
 * an absolute `performance.now()` deadline, the search nodes still allowed and the solver states still allowed. Debited
 * in place. The caps are integer limits on what is USED (nodes and states never exceed them: bounded mode refuses the
 * node / state that would go over); the deadline is cooperative – checked every 32 search nodes and every 8 expanded
 * solver states – not a hard real-time guarantee. `exhausted` names the FIRST limit that stopped further work and
 * `completed` says whether a value vector exists; both can be true at once (a depth completed, the next one was stopped).
 */
export interface SharedSearchBudget {
  readonly deadlineMs: number;
  nodesLeft: number;
  statesLeft: number;
  nodesUsed: number;
  statesUsed: number;
  exhausted: 'deadline' | 'nodes' | 'states' | null;
  /** True once a call produced values (an exact solve or at least one completed search depth). */
  completed: boolean;
}

export function createSharedBudget(deadlineMs: number, nodes: number, states: number): SharedSearchBudget {
  return { deadlineMs, nodesLeft: nodes, statesLeft: states, nodesUsed: 0, statesUsed: 0, exhausted: null, completed: false };
}

export interface SearchTelemetry {
  depth: number;
  exact: boolean;
  nodes: number;
  chanceNodes: number;
  decisionNodes: number;
  leafEvals: number;
  ttLookups: number;
  ttHits: number;
  timeMs: number;
  timedOut: boolean;
  /** Horizon (scoring) extensions performed. */
  extensions: number;
  /** The position was classified as tactical and got the larger budget. */
  tactical: boolean;
  /**
   * What ended the deepening before the deepest possible depth: the wall clock, the node budget (an aborted
   * iteration, or the predictive cut-off that refuses to start an iteration the budget cannot hold), or null when the
   * search finished on its own (full depth, or the root-confidence easy stop). Values at the completed depth stay valid
   * whatever stopped the next one.
   */
  stoppedBy?: 'deadline' | 'nodes' | null;
}

export interface SearchResultV2 {
  /** Value per root move (same order as `moves`) at the completed depth, in utility units. */
  readonly values: Float64Array;
  readonly telemetry: SearchTelemetry;
}

const ABORT: unique symbol = Symbol('search-abort');

/**
 * Per-thread counters for benchmarks: decisions the simulation search could not answer with a completed
 * depth-1 search and answered with the one-ply value instead (`fallbacks`).
 */
export const SEARCH_COUNTERS = { fallbacks: 0 };
const MAX_PLY = 64;
/**
 * Base-17 packing of the deck counts of ranks 0 … 9 ONLY (every Triumph rank has ≤ 16 copies). Ranks ≥ 10 (the wild
 * Jack of an 11-rank preset) are folded into k2 instead – k1 has no headroom, and the Triumph keys must stay byte-identical.
 */
const POW17_RANKS = 10;
const POW17: number[] = Array.from({ length: POW17_RANKS }, (_, i) => 17 ** i);
/**
 * Cost multiplier per extra chance layer (ranks × replies, minus memo hits).
 * Measured ≈ 8–12× live; being conservative avoids starting a layer that will
 * only be aborted, which would burn the budget for nothing.
 */
const DEPTH_GROWTH_ESTIMATE = 10;

const now: () => number =
  typeof performance !== 'undefined' && typeof performance.now === 'function' ? () => performance.now() : () => Date.now();

export class SearchV2 {
  private readonly tt: TranspositionTable;
  private readonly moveBufs: Int32Array[] = Array.from({ length: MAX_PLY }, () => new Int32Array(64));
  private readonly codeIndex: Int32Array;
  /** Ranks packed into k1's base-17 deck key: min(nr, 10). */
  private readonly keyRanks: number;
  private readonly work: CompactState;
  private readonly rootMoves = new Int32Array(64);
  private readonly holdPolicy: 0 | 1 | 2 | 3;
  /** Move-generator mode for "every STAY": 1 = all Hold/target pairs, 3 = without the provably dominated ones. */
  readonly allHolds: 1 | 3;
  /** Values are future points relative to the banked score (linear objectives only). */
  private readonly relative: boolean;
  /** The transposition table survives between decisions of one game (see SearchConfig.persistentTable). */
  private readonly persistent: boolean;
  /** Safety-first objective (see SearchConfig.bustPenalty); 0 = pure expected score. */
  readonly bustPenalty: number;
  private readonly innerSafe: boolean;
  private readonly sinkBonus: number;
  private readonly streakShaping: number;
  private readonly coverShaping: number;
  private readonly chainChoice: boolean;
  /** Phase-14 root rules (null = off, the production decision procedure). */
  readonly laneRules: LaneRuleSet | null;
  /** Phase-15 rollout tie-break (null = off) and its continuation policy – a separate searcher, built once with this one. */
  readonly rolloutTieBreak: RolloutTieBreakConfig | null;
  readonly rolloutPolicy: SearchV2 | null;
  private readonly rolloutBreaker: RolloutTieBreaker | null;
  /** What the last root decision's rollout tie-break did (null when no playouts ran at that decision). */
  lastRolloutTieBreak: RolloutTieBreakResult | null = null;
  /** Phase-15 root re-ranker (null = off, the production decision procedure). */
  readonly rerank: RerankConfig | null;

  /** Lanes built as five-card sinks: 4 cards with hard total ≤ 11 count 1, 3 cards with hard total ≤ 8 count ½. */
  private sinkScore(cols: Int32Array): number {
    const T = this.cr.table;
    let v = 0;
    for (let c = 0; c < cols.length; c++) {
      const code = cols[c]!;
      if (code === 0) continue;
      const cnt = T.count[code]!;
      const hard = T.hard[code]!;
      if (cnt === 4 && hard <= 11) v += 1;
      else if (cnt === 3 && hard <= 8) v += 0.5;
    }
    return v;
  }
  /** Phase-14 leaf-value knobs (SearchConfig.fourLowBonus / fourMidBonus / leafFutureScale); 0 / 0 / 1 = production. */
  private readonly fourLowBonus: number;
  private readonly fourMidBonus: number;
  private readonly leafFutureScale: number;
  /** True when a four-card bonus is non-zero (the leaf then scans the lanes). */
  private readonly leafShaping: boolean;
  /** Four-card lane bonus of a board: `fourLowBonus` per lane with 4 cards and hard total ≤ 12, `fourMidBonus` per lane with 4 cards and hard 13–18. */
  private fourCardBonus(cols: Int32Array): number {
    const T = this.cr.table;
    let v = 0;
    for (let c = 0; c < cols.length; c++) {
      const code = cols[c]!;
      if (code === 0 || T.count[code] !== 4) continue;
      const hard = T.hard[code]!;
      if (hard <= 12) v += this.fourLowBonus;
      else if (hard <= 18) v += this.fourMidBonus;
    }
    return v;
  }
  private readonly safetyLeaf: boolean;
  private lastRootCards = -1;
  /**
   * KNOWN NEXT CARD (21 Blitz: the player may look at the next card). Rank index of the card that will follow the one
   * being decided, or −1. Consumed ONLY at the root's own chance node (ply 1): that node branches deterministically on
   * this rank instead of averaging over the deck, and is never read from or written to the transposition table (every
   * deeper node is an ordinary chance node over the then-remaining deck, so its cached values stay valid). It never
   * enters a key: it is set for the duration of one `search` call and reset to −1 after it.
   */
  private known = -1;
  private readonly endgameSolver: EndgameSolver | null;
  private readonly ponderState: CompactState;
  /** Root-confidence telemetry (lifetime of this searcher): decisions stopped early / given the close-decision boost. */
  easyStops = 0;
  closeBoosts = 0;
  /** Analysis hook: called after every completed iteration with the root values at that depth. */
  depthListener: ((depth: number, values: Float64Array, nodesSoFar: number) => void) | null = null;
  /** Exact-endgame telemetry: decisions in range, decisions solved exactly, states expanded, time. */
  readonly endgameStats = { decisions: 0, solved: 0, expanded: 0, ms: 0 };
  private deadline = Infinity;
  private nodeLimit = Infinity;
  /** Bounded mode (rootValuesBounded): the node budget is a hard cap – no tactical, late-game or close-decision boost. */
  private strictNodes = false;
  private nodes = 0;
  private chanceNodes = 0;
  private decisionNodes = 0;
  private leafEvals = 0;
  private extensions = 0;

  /**
   * `privateSolver` (phase 15): an exact-endgame solver of this searcher's own instead of the process-wide shared one
   * (endgameSolverFor) – used for the rollout tie-break's continuation policy, whose playouts must not fill the memo the
   * main search's 12-card solves are budgeted against. Its bust penalty must be the configuration's.
   */
  constructor(
    readonly vm: ValueModel,
    readonly cr: CompactRules,
    readonly cfg: SearchConfig,
    privateSolver?: EndgameSolver,
  ) {
    // values learned under one rule set mean nothing under another (models of phases 2–4 carry no tag and are not checked)
    const trained = vm.data.rulesVersion;
    if (trained !== undefined && trained !== rulesVersion(cr.rules)) throw new Error(`Model "${vm.data.name}" was trained under rules ${trained}; these rules are ${rulesVersion(cr.rules)}. Retrain.`);
    // the persistent key carries ONE bit for the reply-ply STAY policy, which identifies it only for innerHoldsMaxPly ≤ 1
    if (cfg.persistentTable && cfg.innerHoldsMaxPly > 1) throw new Error('persistentTable supports innerHoldsMaxPly ≤ 1 only');
    this.tt = new TranspositionTable(cfg.ttSizeLog2, cfg.persistentTable === true);
    this.allHolds = cfg.pruneDominatedStays ? 3 : 1;
    this.holdPolicy = cfg.innerHolds === 'ALL' ? this.allHolds : 2;
    this.relative = cfg.relativeValues !== false && vm.profile.linear;
    this.persistent = cfg.persistentTable === true && this.relative;
    this.bustPenalty = this.relative ? (cfg.bustPenalty ?? 0) : 0;
    this.safetyLeaf = this.bustPenalty > 0 && cfg.safetyLeaf === true;
    // The exact solver works with future points, which only equals the objective when it is linear.
    if (privateSolver && privateSolver.bustPenalty !== this.bustPenalty) throw new Error(`private endgame solver has bust penalty ${privateSolver.bustPenalty}, the search ${this.bustPenalty}`);
    // Phase-15 `reductions` (research, absent in production) get their own shared solver and memo – see EndgameConfig.
    // A private solver (the rollout tie-break's continuation policy) is used as given.
    this.endgameSolver = cfg.endgame && vm.profile.linear ? (privateSolver ?? endgameSolverFor(cr, 20, this.bustPenalty, cfg.endgame.reductions === true, { safeOnly: cfg.endgameSafeOnly ?? cfg.innerSafeMoves === true, target: cfg.endgameTarget })) : null;
    // Constant for the lifetime of the searcher, so the transposition key needs no extra bit (searchers are
    // cached per (model, rules, whole config) – see strategyEngineV2Live.searcherFor).
    this.innerSafe = cfg.innerSafeMoves === true;
    this.sinkBonus = cfg.sinkBonus ?? 0;
    this.streakShaping = cfg.streakShaping ?? 0;
    this.coverShaping = cfg.coverShaping ?? 0;
    // phase-14 leaf knobs: future-point terms, defined only for a search in relative values – refused otherwise, so a
    // research sweep can never report "no effect" for a knob that was silently ignored
    this.fourLowBonus = cfg.fourLowBonus ?? 0;
    this.fourMidBonus = cfg.fourMidBonus ?? 0;
    this.leafFutureScale = cfg.leafFutureScale ?? 1;
    if (!Number.isFinite(this.fourLowBonus) || !Number.isFinite(this.fourMidBonus)) throw new Error(`fourLowBonus / fourMidBonus must be finite, got ${this.fourLowBonus} / ${this.fourMidBonus}`);
    if (!(this.leafFutureScale > 0 && this.leafFutureScale <= 1)) throw new Error(`leafFutureScale must be in (0, 1], got ${this.leafFutureScale}`);
    this.leafShaping = this.fourLowBonus !== 0 || this.fourMidBonus !== 0;
    if ((this.leafShaping || this.leafFutureScale !== 1) && !this.relative) throw new Error('fourLowBonus / fourMidBonus / leafFutureScale need relative values (a linear model, relativeValues not false)');
    this.chainChoice = cfg.chainChoice === true;
    this.laneRules = parseLaneRules(cfg.laneRules);
    // phase-15 rollout tie-break: the continuation policy is THIS configuration with the cheap node budget and the 8-card
    // exact endgame, without the tie-break itself (no recursion), the root rules, the ponder-miss model, a persistent table
    // or a late boost – and with a PRIVATE solver, so its playouts never fill the shared memo the main search's 12-card
    // solves are budgeted against (that would change production's decisions inside the window)
    this.rolloutTieBreak = cfg.rolloutTieBreak ?? null;
    if (this.rolloutTieBreak) {
      const rt = this.rolloutTieBreak;
      validateRolloutTieBreak(rt);
      const { rolloutTieBreak: _self, laneRules: _rules, ponderModel: _miss, persistentTable: _persist, lateBoost: _late, ...rest } = cfg;
      // the 8-card window is pre-solved between cards (ponderExpanded), so almost every in-window solve completes; the
      // private memo is cleared before every tie-break decision (resetPolicy) and the policy's table at every search, so
      // a decision's playouts are a function of the position alone (determinism across orders, threads, processes)
      const policyCfg: SearchConfig = { ...rest, nodeBudget: rt.nodes, endgame: { maxCards: ROLLOUT_TIE_ENDGAME_CARDS, maxExpanded: 40_000, ponderExpanded: 2_000_000 } };
      const own = EndgameSolver.supports(cr) ? new EndgameSolver(cr, { memoSizeLog2: 18, bustPenalty: this.bustPenalty }) : undefined;
      const policy = new SearchV2(vm, cr, policyCfg, own);
      this.rolloutPolicy = policy;
      // never inside the host's exact window nor at its edge: ≥ 13 cards to come, more when the window is wider (eg=13)
      const minToCome = Math.max(ROLLOUT_TIE_MIN_CARDS_TO_COME, (cfg.endgame?.maxCards ?? 0) + 1);
      this.rolloutBreaker = new RolloutTieBreaker(rt, cr, (st, card) => policy.chooseForSimulation(st, card), minToCome, () => own?.clearMemo());
    } else {
      this.rolloutPolicy = null;
      this.rolloutBreaker = null;
    }
    if (cfg.rerank !== undefined) {
      if (!(cfg.rerank.lambda >= 0) || !Number.isFinite(cfg.rerank.lambda) || !(cfg.rerank.maxGap > 0)) throw new Error(`rerank needs lambda ≥ 0 and maxGap > 0, got ${JSON.stringify(cfg.rerank)}`);
      if (RERANKER_V1.weights.length !== RERANKER_V1.features.length) throw new Error('reranker-v1: weights and features differ in length');
    }
    this.rerank = cfg.rerank ?? null;
    this.ponderState = createCompactState(cr.rules.columnCount);
    // Dense index for reachable column codes → compact canonical board keys.
    this.codeIndex = new Int32Array(1024).fill(-1);
    this.codeIndex[0] = 0;
    let k = 1;
    for (const code of cr.table.reachable) this.codeIndex[code] = k++;
    for (let c = 0; c < 1024; c++) if (cr.table.valid[c] && this.codeIndex[c]! < 0) this.codeIndex[c] = k++;
    this.work = createCompactState(cr.rules.columnCount);
    // Transposition-key budget (one-time): k1 = deckKey · 2048 + misc with deckKey base-17 over ranks 0 … 9, so every one of
    // those ranks needs < 17 copies and the largest packed k1 must stay below 2^53; ranks ≥ 10 are folded into k2 (see chance).
    const comp = cr.rules.deckComposition;
    this.keyRanks = Math.min(cr.nr, POW17_RANKS);
    let maxDeckKey = 0;
    for (let r = 0; r < this.keyRanks; r++) {
      if (!(comp[r]! < 17)) throw new Error(`SearchV2: rank ${r} has ${comp[r]} copies; the base-17 transposition key supports at most 16`);
      maxDeckKey += comp[r]! * POW17[r]!;
    }
    const maxK1 = maxDeckKey * 2048 + 2047;
    if (!(maxK1 < 2 ** 53)) throw new Error(`SearchV2: the packed transposition key k1 (max ${maxK1}) exceeds 2^53 for this deck composition`);
    let maxK2 = (512 ** 4 - 1) * 64 + 63;
    if (!vm.profile.linear) maxK2 = maxK2 * 512 + 511;
    if (this.persistent) maxK2 = maxK2 * 2 + 1;
    for (let r = POW17_RANKS; r < cr.nr; r++) maxK2 = maxK2 * (comp[r]! + 1) + comp[r]!;
    if (!(maxK2 < 2 ** 53)) throw new Error(`SearchV2: the packed transposition key k2 (max ${maxK2}) exceeds 2^53 for this deck composition / profile`);
  }

  get profile(): StrategyProfile {
    return this.vm.profile;
  }

  /** Maximum depth for `n` cards remaining (99 = to the end of the deck). */
  maxDepthFor(n: number): number {
    if (n <= this.cfg.endgameExactMaxCards) return 99;
    for (const [maxN, depth] of this.cfg.depthSchedule) if (n <= maxN) return depth;
    return this.cfg.depthSchedule[this.cfg.depthSchedule.length - 1]![1];
  }

  private boardKey(cols: Int32Array): number {
    const ci = this.codeIndex;
    let a = ci[cols[0]!]!,
      b = ci[cols[1]!]!,
      c = ci[cols[2]!]!,
      d = ci[cols[3]!]!;
    let t: number;
    if (a > b) { t = a; a = b; b = t; }
    if (c > d) { t = c; c = d; d = t; }
    if (a > c) { t = a; a = c; c = t; }
    if (b > d) { t = b; b = d; d = t; }
    if (b > c) { t = b; b = c; c = t; }
    return ((a * 512 + b) * 512 + c) * 512 + d;
  }

  /** Expected value of a position before the next card is revealed. `ext` = scoring extensions still available on this line. */
  private chance(s: CompactState, depth: number, ply: number, ext: number): number {
    if (s.n <= 0) return this.relative ? 0 : this.vm.profile.utility(s.score);
    if (depth === 0 && !this.relative) {
      // phase-3 behaviour (frozen): leaves are evaluated every time they are reached
      this.leafEvals++;
      return stateValue(this.vm, s, this.cr, false);
    }
    if (depth > 0) this.chanceNodes++;
    if (ply === 1 && this.known >= 0 && depth > 0) {
      // the next card is KNOWN: no averaging, no transposition-table traffic for this node (see `known`)
      const k = this.known;
      const c = s.deck[k]!;
      const n = s.n;
      s.deck[k] = c - 1;
      s.n = n - 1;
      const v = this.maxNode(s, k, depth, ply, ext);
      s.deck[k] = c;
      s.n = n;
      return v;
    }
    const nr = this.cr.nr;
    let deckKey = 0;
    for (let r = 0; r < this.keyRanks; r++) deckKey += s.deck[r]! * POW17[r]!;
    // a leaf's value does not depend on the extensions still available on the line that reached it
    const misc = ((depth === 0 ? 0 : Math.min(ext, 3)) << 9) | ((s.holdsUsed > 0 ? 1 : 0) << 8) | (s.holds << 6) | (s.busts << 4) | Math.min(depth, 15);
    const k1 = deckKey * 2048 + misc;
    let k2 = this.boardKey(s.cols) * 64 + (this.cr.streakActive ? Math.min(s.streak, 63) : 0);
    if (!this.vm.profile.linear) k2 = k2 * 512 + Math.min(511, Math.round(s.score / 50));
    // persistent table: whether this node's reply ply searches every STAY is part of its identity (k2 has the
    // headroom: boardKey < 512^4 ≈ 7·10^10; k1 is within 2.3× of 2^53 and cannot take another bit)
    if (this.persistent) k2 = k2 * 2 + (depth > 0 && ply <= this.cfg.innerHoldsMaxPly ? 1 : 0);
    // ranks beyond the base-17 key (only an 11-rank preset has any): mixed-radix fold into k2, radix = copies + 1
    for (let r = POW17_RANKS; r < nr; r++) k2 = k2 * (this.cr.rules.deckComposition[r]! + 1) + s.deck[r]!;
    const cached = this.tt.get(k1, k2);
    if (cached === cached) return cached; // not NaN
    if (depth === 0) {
      // LEAF (relative values): the learned value of a state does not depend on the path, so it is
      // cached like any other node – transpositions at the horizon are as common as inside the tree,
      // and the leaf evaluation (features + chain model) is 70 % of the search time.
      this.leafEvals++;
      let leaf: number;
      if (this.safetyLeaf) {
        modelFutureAndHazard(this.vm, s.cols, s.deck, s.n, s.holds, s.busts, s.streak, s.score, this.cr);
        leaf = this.leafFutureScale * LEAF.value - this.bustPenalty * LEAF.hazard;
      } else leaf = this.leafFutureScale * modelFuture(this.vm, s.cols, s.deck, s.n, s.holds, s.busts, s.streak, s.score, this.cr);
      if (this.sinkBonus !== 0) leaf += this.sinkBonus * this.sinkScore(s.cols);
      if (this.streakShaping !== 0 || this.coverShaping !== 0) leaf += this.shaping(s);
      if (this.leafShaping) leaf += this.fourCardBonus(s.cols);
      this.tt.set(k1, k2, leaf);
      return leaf;
    }

    let sum = 0;
    const n = s.n;
    for (let r = 0; r < nr; r++) {
      const c = s.deck[r]!;
      if (c === 0) continue;
      s.deck[r] = c - 1;
      s.n = n - 1;
      const best = this.maxNode(s, r, depth, ply, ext);
      s.deck[r] = c;
      s.n = n;
      sum += c * best;
    }
    const v = sum / n;
    this.tt.set(k1, k2, v);
    return v;
  }

  private maxNode(s: CompactState, r: number, depth: number, ply: number, ext: number): number {
    this.decisionNodes++;
    if (this.strictNodes) {
      // BOUNDED MODE: the node budget is an integer cap on nodes USED – refused before the node that would exceed it
      // is counted (no 32-node granularity); the clock stays cooperative (checked every 32 nodes).
      if (this.nodes >= this.nodeLimit) throw ABORT;
      if ((++this.nodes & 31) === 0 && now() > this.deadline) throw ABORT;
    } else if ((++this.nodes & 31) === 0 && (this.nodes > this.nodeLimit || now() > this.deadline)) {
      // A decision node can cost ~50 leaf evaluations (~0.1 ms), so check the clock often.
      throw ABORT;
    }
    const buf = this.moveBufs[ply]!;
    // Strategic STAY: shallow reply plies consider every Hold, deeper ones only forced Holds.
    const holdPolicy = ply <= this.cfg.innerHoldsMaxPly ? this.allHolds : this.holdPolicy;
    const enumerated = enumerateMoves(s, r, holdPolicy, this.cr, buf);
    // The same admissible-action rule the root uses, so the tree never plans on a bust the engine would refuse.
    const k = this.innerSafe ? this.dropBustingMoves(s, r, buf, enumerated) : enumerated;
    let best = -Infinity;
    for (let i = 0; i < k; i++) {
      const v = this.moveValue(s, r, buf[i]!, depth - 1, ply + 1, ext);
      if (v > best) best = v;
    }
    return best;
  }

  private moveValue(s: CompactState, r: number, m: number, futureDepth: number, ply: number, ext: number): number {
    const hold = moveHold(m);
    const target = moveTarget(m);
    const savedHold = hold >= 0 ? s.cols[hold]! : 0;
    const savedTarget = s.cols[target]!;
    const holds = s.holds;
    const holdsUsed = s.holdsUsed;
    const busts = s.busts;
    const streak = s.streak;
    const score = s.score;
    const gained = compactApply(s, r, hold, target, this.cr) - (STEP.bust ? this.bustPenalty : 0);
    let v: number;
    if (STEP.gameOver) {
      v = this.relative ? 0 : this.vm.profile.utility(s.score);
    } else if (futureDepth === 0 && ext > 0 && STEP.scored) {
      // Horizon extension: the chain is alive – look one more card ahead before judging the position.
      this.extensions++;
      v = this.chance(s, 1, ply, ext - 1);
    } else {
      v = this.chance(s, futureDepth, ply, ext);
    }
    if (this.relative) v += gained;
    if (hold >= 0) s.cols[hold] = savedHold;
    s.cols[target] = savedTarget;
    s.holds = holds;
    s.holdsUsed = holdsUsed;
    s.busts = busts;
    s.streak = streak;
    s.score = score;
    return v;
  }

  /**
   * Search the root moves for card `r` (already removed from `root.deck`).
   * `deadlineMs` = absolute performance.now() deadline (Infinity = node budget only).
   */
  search(root: CompactState, r: number, moves: ArrayLike<number>, deadlineMs: number, nodeBudget = this.cfg.nodeBudget, deadlineCeilingMs = deadlineMs, known = -1, strictNodes = false): SearchResultV2 {
    if (known >= 0 && !(root.deck[known]! > 0)) throw new Error(`search: the known next card (rank ${known}) is not in the remaining deck`);
    this.known = known;
    this.strictNodes = strictNodes;
    try {
      return this.searchInner(root, r, moves, deadlineMs, nodeBudget, deadlineCeilingMs);
    } finally {
      this.known = -1;
      this.strictNodes = false;
    }
  }

  private searchInner(root: CompactState, r: number, moves: ArrayLike<number>, deadlineMs: number, nodeBudget: number, deadlineCeilingMs: number): SearchResultV2 {
    // late-game deepening (simulation: a node budget; the live path scales its time budget instead)
    const lb = this.cfg.lateBoost;
    if (lb && root.n + 1 <= lb.cards && Number.isFinite(nodeBudget) && !this.strictNodes) nodeBudget *= lb.factor;
    // the chain policy is process-wide state: every search sets it to its OWN configuration before evaluating
    CHAIN_POLICY.choice = this.chainChoice;
    const t0 = now();
    if (!this.persistent || root.n > this.lastRootCards) this.tt.clear();
    else this.tt.resetStats();
    this.lastRootCards = root.n;
    this.nodes = 0;
    this.chanceNodes = 0;
    this.decisionNodes = 0;
    this.leafEvals = 0;
    this.extensions = 0;
    this.deadline = deadlineMs;
    const tactical = this.cfg.tacticalBudgetFactor !== 1 && this.isTactical(root);
    this.nodeLimit = tactical && !this.strictNodes ? nodeBudget * this.cfg.tacticalBudgetFactor : nodeBudget;
    const maxDepthCfg = this.maxDepthFor(root.n);
    const fullDepth = root.n; // chance layers to the end of the deck
    const maxDepth = Math.min(maxDepthCfg >= 60 ? fullDepth : maxDepthCfg, fullDepth);
    const exactFirst = root.n <= this.cfg.endgameExactMaxCards;
    const work = this.work;
    let best = new Float64Array(moves.length);
    let completed = 0;
    let timedOut = false;
    let lastIterNodes = 0;
    let lastIterMs = 0;

    const order: number[] = [];
    if (exactFirst) order.push(fullDepth);
    for (let d = 1; d <= maxDepth; d++) if (!(exactFirst && d === fullDepth)) order.push(d);
    if (exactFirst) order.sort((a, b) => a - b); // shallow first, full depth last (cheap fallbacks first)

    const conf = this.cfg.confidence;
    let lastIterMoves = moves.length;
    let boosted = false;
    let stoppedBy: 'deadline' | 'nodes' | null = null;
    for (const depth of order) {
      const iterStart = now();
      if (iterStart > this.deadline) {
        timedOut = true;
        stoppedBy = 'deadline';
        break;
      }
      const nodesSoFar = this.nodes;
      // Which root moves are deepened: the contenders of the previous depth.
      const prune = completed > 0 && (moves.length > this.cfg.rootPruneKeep || conf !== undefined);
      let keep: boolean[] | null = null;
      let keptCount = moves.length;
      let gap = Infinity;
      if (completed > 0) {
        const idx = Array.from(best.keys()).sort((a, b) => best[b]! - best[a]!);
        const top = best[idx[0]!]!;
        if (idx.length > 1) gap = top - best[idx[1]!]!;
        if (prune) {
          keep = new Array<boolean>(moves.length).fill(false);
          keptCount = 0;
          idx.forEach((i, rank) => {
            if (rank < this.cfg.rootPruneKeep && best[i]! >= top - this.cfg.rootPruneMargin) {
              keep![i] = true;
              keptCount++;
            }
          });
        }
      }
      // ROOT CONFIDENCE: an obvious decision is not searched deeper (never in the exact endgame pass).
      // (not in the full-depth endgame fallback either: there the last iteration is exact and worth reaching)
      if (conf && !exactFirst && completed > 0 && depth !== fullDepth && gap > conf.easyGap) {
        this.easyStops++;
        break;
      }
      // Predictive cut-off: don't start a layer that will almost surely be aborted.
      if (completed > 0 && depth !== fullDepth) {
        // with root confidence the prediction accounts for how many root moves are still being deepened
        const growth = conf ? (DEPTH_GROWTH_ESTIMATE * keptCount) / Math.max(1, lastIterMoves) : DEPTH_GROWTH_ESTIMATE;
        if (iterStart + lastIterMs * growth > this.deadline) {
          // LATENCY-AWARE BUDGET (live): a genuinely close decision may use the time up to the hard ceiling
          if (conf && !boosted && gap <= conf.closeGap && deadlineCeilingMs > this.deadline && iterStart + lastIterMs * growth <= deadlineCeilingMs) {
            boosted = true;
            this.closeBoosts++;
            this.deadline = deadlineCeilingMs;
          } else {
            timedOut = true;
            stoppedBy = 'deadline';
            break;
          }
        }
        if (nodesSoFar + lastIterNodes * growth > this.nodeLimit) {
          // A genuinely close decision gets one larger budget (the wall-clock deadline still rules) – never in bounded mode.
          if (conf && !boosted && !this.strictNodes && gap <= conf.closeGap && conf.closeBoost > 1) {
            boosted = true;
            this.closeBoosts++;
            this.nodeLimit *= conf.closeBoost;
            if (nodesSoFar + lastIterNodes * growth > this.nodeLimit) {
              timedOut = true;
              stoppedBy = 'nodes';
              break;
            }
          } else {
            timedOut = true;
            stoppedBy = 'nodes';
            break;
          }
        }
      }
      const vals = new Float64Array(moves.length);
      copyCompact(root, work);
      try {
        for (let i = 0; i < moves.length; i++) {
          if (keep && !keep[i]) continue;
          // root values are always reported as expected FINAL scores
          vals[i] = this.moveValue(work, r, moves[i]!, depth, 1, this.cfg.scoringExtensions) + (this.relative ? root.score : 0);
        }
        if (keep) {
          let prevTop = -Infinity;
          let newTop = -Infinity;
          for (let i = 0; i < moves.length; i++) {
            if (!keep[i]) continue;
            prevTop = Math.max(prevTop, best[i]!);
            newTop = Math.max(newTop, vals[i]!);
          }
          for (let i = 0; i < moves.length; i++) if (!keep[i]) vals[i] = newTop - (prevTop - best[i]!) - 1;
        }
      } catch (e) {
        if (e === ABORT) {
          timedOut = true;
          // the abort site tests the node limit first, so a node count at / over the limit is what stopped it
          stoppedBy = (this.strictNodes ? this.nodes >= this.nodeLimit : this.nodes > this.nodeLimit) ? 'nodes' : 'deadline';
          break;
        }
        throw e;
      }
      best = vals;
      completed = depth;
      lastIterNodes = this.nodes - nodesSoFar;
      lastIterMs = now() - iterStart;
      lastIterMoves = keptCount;
      if (this.depthListener) this.depthListener(depth, vals, this.nodes);
      if (depth === fullDepth) break; // exact – nothing deeper exists
    }

    return {
      values: best,
      telemetry: {
        depth: completed,
        exact: completed === fullDepth && completed > 0,
        nodes: this.nodes,
        chanceNodes: this.chanceNodes,
        decisionNodes: this.decisionNodes,
        leafEvals: this.leafEvals,
        ttLookups: this.tt.lookups,
        ttHits: this.tt.hits,
        timeMs: now() - t0,
        timedOut,
        extensions: this.extensions,
        tactical,
        stoppedBy,
      },
    };
  }

  /**
   * Tactical positions get a larger search budget (selective deepening):
   * a live streak, two or more armed lanes, a premium-hand candidate (four-card
   * lane or 7-7 with a 7 left), the late deck, or a real risk of having no safe
   * landing for the next card.
   */
  isTactical(s: CompactState): boolean {
    if (s.streak > 0 || s.n <= 16) return true;
    const T = this.cr.table;
    for (let c = 0; c < s.cols.length; c++) {
      const code = s.cols[c]!;
      if (code === 0) continue;
      if (T.count[code] === 4) return true;
      if (T.allSevens[code] === 1 && T.count[code] === 2 && s.deck[6]! > 0) return true;
    }
    const C = computeChainStats(s.cols, s.deck, s.n, s.streak, this.cr, 1);
    if (C.armedLanes >= 2) return true;
    // Lock danger: a meaningful chance that the next card has no safe column.
    let stuck = 0;
    for (let r = 0; r < this.cr.nr; r++) {
      const k = s.deck[r]!;
      if (k === 0) continue;
      let safe = false;
      for (let c = 0; c < s.cols.length && !safe; c++) if (s.cols[c] === 0 || !(T.flags[s.cols[c]! * RANK_STRIDE + r]! & F_BUST)) safe = true;
      if (!safe) stuck += k;
    }
    return s.n > 0 && stuck / s.n >= 0.15;
  }

  /**
   * The root moves for card `r`: every distinct legal move (without the provably dominated STAYs when configured),
   * and – with `safetyFilter` – without the moves that bust immediately whenever a non-busting play or
   * STAY-then-play exists. Every entry point (simulation, live recommendation, background pre-search, endgame plan)
   * uses this one enumeration, so a pre-searched move list always matches the live one.
   */
  rootMoveList(s: CompactState, r: number, out: Int32Array): number {
    const k = enumerateMoves(s, r, this.allHolds, this.cr, out);
    return this.cfg.safetyFilter ? this.dropBustingMoves(s, r, out, k) : k;
  }

  /**
   * Remove the moves that bust immediately – unless every move busts (locally unavoidable) or none does, in which
   * case the list is returned untouched. Never returns an empty list: a position with no safe action must still
   * produce a move, and the caller must still be able to choose the least bad bust.
   */
  private dropBustingMoves(s: CompactState, r: number, out: Int32Array, k: number): number {
    const T = this.cr.table;
    let safe = 0;
    for (let i = 0; i < k; i++) {
      const m = out[i]!;
      const code = moveHold(m) === moveTarget(m) ? 0 : s.cols[moveTarget(m)]!;
      if (!(T.flags[code * RANK_STRIDE + r]! & F_BUST)) safe++;
    }
    if (safe === 0 || safe === k) return k; // every move busts (locally unavoidable) – or none does
    let j = 0;
    for (let i = 0; i < k; i++) {
      const m = out[i]!;
      const code = moveHold(m) === moveTarget(m) ? 0 : s.cols[moveTarget(m)]!;
      if (!(T.flags[code * RANK_STRIDE + r]! & F_BUST)) out[j++] = m;
    }
    return j;
  }

  /**
   * Index of the best move. Plain argmax (first wins ties) – or, with `safetyFilter`, near-ties within
   * `tieEpsilon` points are broken in favour of keeping the STAY, then of the board after the move on which more of
   * the remaining cards have a safe landing. With `laneRules` (phase 14 research) the deterministic root rules may then
   * re-rank that choice – this is the one place where they act: every root decision that completed depth ≥ 1 (the
   * simulation, the pre-search consumer, the live input path) comes through here; only chooseBySearch's depth-0
   * fallback (a one-ply greedy, never reached with the production budgets) picks elsewhere, as it already did for the
   * tie-break. Without rules the choice is `pickByValue`, unchanged.
   * With `rolloutTieBreak` (phase 15 research) the near-tied root moves are settled by paired playouts first (see
   * rolloutTieBreak.ts); the root rules, if any, then re-rank that choice. Without either the choice is `pickByValue`.
   */
  pickBest(s: CompactState, r: number, moves: ArrayLike<number>, values: ArrayLike<number>): number {
    let pick = this.pickByValue(s, r, moves, values);
    if (this.rolloutBreaker !== null) {
      // the continuation policy's depth-0 fallbacks are ITS telemetry: the simulator reports the per-game difference of
      // SEARCH_COUNTERS.fallbacks as the main engine's, so they are booked to the tie-break's own counter instead
      const fallbacks = SEARCH_COUNTERS.fallbacks;
      pick = this.rolloutBreaker.decide(s, r, moves, values, pick);
      ROLLOUT_TIE_COUNTERS.policyFallbacks += SEARCH_COUNTERS.fallbacks - fallbacks;
      SEARCH_COUNTERS.fallbacks = fallbacks;
      this.lastRolloutTieBreak = this.rolloutBreaker.last;
    }
    if (this.rerank !== null) {
      // phase 15: the rollout-labelled re-ranker – the near-tied candidates are re-valued relative to production's pick and
      // production's own pick rule (argmax + safety tie-break) runs again on the adjusted values (same gate as the lane
      // rules: ≥ 13 cards to come; never a busting move). Zero weights or λ = 0 leave `values` untouched.
      const adjusted = rerankValues(this.rerank, RERANKER_V1, this.cr, s, r, moves, values, pick);
      if (adjusted !== values) {
        const after = this.pickByValue(s, r, moves, adjusted);
        if (after !== pick) RERANK_COUNTERS.changed++;
        pick = after;
        values = adjusted;
      }
    }
    if (this.laneRules !== null) pick = applyLaneRules(this.laneRules, this.cr, s, r, moves, values, pick);
    return pick;
  }

  /** The production choice: argmax, then the safety tie-break (no root rules). */
  private pickByValue(s: CompactState, r: number, moves: ArrayLike<number>, values: ArrayLike<number>): number {
    let best = 0;
    for (let i = 1; i < moves.length; i++) if (values[i]! > values[best]!) best = i;
    if (!(this.cfg.safetyTieBreak ?? this.cfg.safetyFilter)) return best;
    const eps = this.cfg.tieEpsilon ?? 1;
    let pick = best;
    let pickKey = this.tieKey(s, r, moves[best]!);
    for (let i = 0; i < moves.length; i++) {
      if (i === best || values[best]! - values[i]! > eps) continue;
      const key = this.tieKey(s, r, moves[i]!);
      if (key > pickKey) {
        pick = i;
        pickKey = key;
      }
    }
    return pick;
  }

  /** Tie-break key: keeps the STAY (×1000), then the number of remaining cards with a safe landing after the move. */
  private tieKey(s: CompactState, r: number, m: number): number {
    const T = this.cr.table;
    const hold = moveHold(m);
    const target = moveTarget(m);
    const w = this.work;
    copyCompact(s, w);
    compactApply(w, r, hold, target, this.cr);
    let safeCards = 0;
    for (let r2 = 0; r2 < this.cr.nr; r2++) {
      const k = w.deck[r2]!;
      if (k === 0) continue;
      for (let c = 0; c < w.cols.length; c++) {
        if (!(T.flags[w.cols[c]! * RANK_STRIDE + r2]! & F_BUST)) {
          safeCards += k;
          break;
        }
      }
    }
    return (hold >= 0 ? 0 : 1000) + safeCards;
  }

  /** Deterministic best move for simulations (node budget, no clock). Ties keep enumeration order. */
  chooseForSimulation(s: CompactState, r: number, known = -1): number {
    this.lastRolloutTieBreak = null; // a single-move root never reaches pickBest
    const k = this.rootMoveList(s, r, this.rootMoves);
    if (k === 1) return this.ponder(s, r, this.rootMoves[0]!);
    const moves = this.rootMoves.subarray(0, k);
    const exact = this.solveEndgame(s, r, moves, Infinity, undefined, known);
    if (exact) return this.ponder(s, r, moves[this.pickBest(s, r, moves, exact)]!);
    return this.ponder(s, r, this.chooseBySearch(s, r, moves, k, known));
  }

  /**
   * Root values (expected FINAL score per move) for a simulation decision: the exact solver inside its range, else the
   * budgeted search; `known` = the rank of the next card when it has been seen (−1 otherwise). Null when even depth 1
   * did not complete.
   */
  rootValuesForSimulation(s: CompactState, r: number, moves: ArrayLike<number>, known = -1, nodeBudget = this.cfg.nodeBudget): Float64Array | null {
    const exact = this.solveEndgame(s, r, moves, Infinity, undefined, known);
    if (exact) return exact;
    const res = this.search(s, r, moves, Infinity, nodeBudget, Infinity, known);
    return res.telemetry.depth >= 1 ? res.values : null;
  }

  /**
   * BOUNDED root values for an input-path side computation (the 21 Blitz undo-recovery planner): the same procedure as
   * `rootValuesForSimulation` (the exact solver inside its window, else the budgeted search) under ONE shared budget –
   * a wall-clock deadline that both the solver and the search check, a hard cap on search nodes (no tactical, late-game
   * or close-decision boost) and a cap on newly expanded solver states. The budget object is debited in place, so
   * several calls (alternatives, nested searches) share it. Returns null when the computation could not finish inside
   * what is left, and never leaves the searcher or the solver in a different state than an ordinary call would.
   *
   * Overshoot is bounded by the engines' own check granularity: the search tests its limits every 32 decision nodes,
   * the solver after every expanded state with ≥ 4 cards left (subtrees below that always complete, ≈ 1–2 ms).
   */
  rootValuesBounded(s: CompactState, r: number, moves: ArrayLike<number>, known: number, budget: SharedSearchBudget): Float64Array | null {
    const hit = (limit: 'deadline' | 'nodes' | 'states') => {
      if (budget.exhausted === null) budget.exhausted = limit; // the FIRST limit that stopped a computation
    };
    if (now() > budget.deadlineMs) {
      hit('deadline');
      return null;
    }
    const eg = this.cfg.endgame;
    if (eg && this.endgameSolver && s.n + 1 <= eg.maxCards) {
      if (budget.statesLeft > 0) {
        this.endgameStats.decisions++;
        // strict: the state cap is exact (no small-subtree exemption) and the solver reports what stopped it
        const res = this.endgameSolver.solve(s, r, moves, budget.deadlineMs, budget.statesLeft, known, true);
        this.endgameStats.expanded += res.telemetry.expanded;
        this.endgameStats.ms += res.telemetry.timeMs;
        budget.statesLeft -= res.telemetry.expanded;
        budget.statesUsed += res.telemetry.expanded;
        if (res.telemetry.complete) {
          this.endgameStats.solved++;
          budget.completed = true;
          const out = res.values;
          for (let i = 0; i < out.length; i++) out[i]! += s.score;
          return out;
        }
        hit(res.telemetry.stoppedBy ?? 'states');
      } else hit('states');
      // the solve did not finish: the ordinary search takes what is left of the budget (as the live path does)
    }
    if (now() > budget.deadlineMs) {
      hit('deadline');
      return null;
    }
    if (budget.nodesLeft <= 0) {
      hit('nodes');
      return null;
    }
    const res = this.search(s, r, moves, budget.deadlineMs, Math.floor(budget.nodesLeft), budget.deadlineMs, known, true);
    budget.nodesLeft -= res.telemetry.nodes;
    budget.nodesUsed += res.telemetry.nodes;
    // a limit that ended the deepening is recorded even when a completed depth supplies valid values
    if (res.telemetry.stoppedBy) hit(res.telemetry.stoppedBy);
    if (res.telemetry.depth >= 1) {
      budget.completed = true;
      return res.values;
    }
    return null; // depth 0: the stop (if any) is already recorded from the search's own report – never guessed here
  }

  /**
   * Exact values (expected FINAL score per move) from the endgame solver, or null when the position is
   * outside its range / the objective is not linear / the solve did not finish within its budget.
   */
  solveEndgame(s: CompactState, r: number, moves: ArrayLike<number>, deadlineMs: number, maxExpanded = this.cfg.endgame?.maxExpanded ?? Infinity, known = -1): Float64Array | null {
    const eg = this.cfg.endgame;
    if (!eg || !this.endgameSolver || s.n + 1 > eg.maxCards) return null;
    this.endgameStats.decisions++;
    const res = this.endgameSolver.solve(s, r, moves, deadlineMs, maxExpanded, known);
    this.endgameStats.expanded += res.telemetry.expanded;
    this.endgameStats.ms += res.telemetry.timeMs;
    if (!res.telemetry.complete) return null;
    this.endgameStats.solved++;
    const out = res.values;
    for (let i = 0; i < out.length; i++) out[i]! += s.score;
    return out;
  }

  /**
   * Live pondering: spend until `deadlineMs` pre-solving position `s` (before the next card is known).
   * Progress is kept in the solver's memo. Returns true when the position is fully solved or out of range.
   */
  ponderSlice(s: CompactState, deadlineMs: number): boolean {
    const eg = this.cfg.endgame;
    // Only the very next decision is worth preparing: looking two cards ahead multiplies the work by
    // the number of ranks that could come first, almost all of which will never be needed.
    if (!eg || !this.endgameSolver || s.n > eg.maxCards || s.n <= 1) return true;
    const v = this.endgameSolver.stateValue(s, deadlineMs, Infinity);
    return v === v; // NaN = interrupted
  }

  /** Exact plan for every card that can come next (null outside the endgame range or when the time runs out). */
  endgamePlan(s: CompactState, deadlineMs: number): NextCardPlan[] | null {
    const eg = this.cfg.endgame;
    if (!eg || !this.endgameSolver || s.n > eg.maxCards || s.n <= 0) return null;
    return this.endgameSolver.planNextCard(s, (st, r, out) => this.rootMoveList(st, r, out), deadlineMs);
  }

  /** Simulated "thinking between cards": pre-solve the position after move `m` (returns `m`). */
  private ponder(s: CompactState, r: number, m: number): number {
    const eg = this.cfg.endgame;
    if (!eg || !eg.ponderExpanded || !this.endgameSolver || s.n > eg.maxCards || s.n <= 1) return m;
    const w = this.ponderState;
    copyCompact(s, w);
    compactApply(w, r, moveHold(m), moveTarget(m), this.cr);
    if (!STEP.gameOver) this.endgameSolver.stateValue(w, Infinity, eg.ponderExpanded);
    return m;
  }

  /** Deterministic pseudo-random number in [0, 1) from the position (ponder-miss model). */
  private positionHash(s: CompactState, r: number): number {
    let h = (0x811c9dc5 ^ r) >>> 0;
    for (let c = 0; c < s.cols.length; c++) h = Math.imul(h ^ s.cols[c]!, 0x01000193) >>> 0;
    for (let i = 0; i < this.cr.nr; i++) h = Math.imul(h ^ s.deck[i]!, 0x01000193) >>> 0;
    h = Math.imul(h ^ (s.streak * 31 + s.holds * 7 + s.busts), 0x01000193) >>> 0;
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d) >>> 0;
    h ^= h >>> 12;
    return (h >>> 0) / 4294967296;
  }

  private chooseBySearch(s: CompactState, r: number, moves: Int32Array, k: number, known = -1): number {
    const pm = this.cfg.ponderModel;
    const missed = pm !== undefined && pm.missRate > 0 && this.positionHash(s, r) < pm.missRate;
    // search() multiplies the budget by cfg.tacticalBudgetFactor in tactical positions itself – apply the
    // synchronous factor only where the configuration does not already do so
    const syncFactor = missed && this.cfg.tacticalBudgetFactor === 1 && this.isTactical(s) ? pm!.syncTacticalFactor : 1;
    const budget = missed ? pm!.syncNodeBudget * syncFactor : this.cfg.nodeBudget;
    const res = this.search(s, r, moves, Infinity, budget, Infinity, known);
    if (res.telemetry.depth === 0) {
      SEARCH_COUNTERS.fallbacks++;
      // Budget too small even for depth 1: fall back to the one-ply value greedy.
      let best = 0;
      let bestV = -Infinity;
      for (let i = 0; i < k; i++) {
        const v = this.oneStep(s, r, moves[i]!);
        if (v > bestV) {
          bestV = v;
          best = i;
        }
      }
      return moves[best]!;
    }
    return moves[this.pickBest(s, r, moves, res.values)]!;
  }

  private oneStep(s: CompactState, r: number, m: number): number {
    const hold = moveHold(m);
    const target = moveTarget(m);
    const savedHold = hold >= 0 ? s.cols[hold]! : 0;
    const savedTarget = s.cols[target]!;
    const holds = s.holds;
    const holdsUsed = s.holdsUsed;
    const busts = s.busts;
    const streak = s.streak;
    const score = s.score;
    compactApply(s, r, hold, target, this.cr);
    let v = stateValue(this.vm, s, this.cr, STEP.gameOver);
    // phase-14 leaf knobs, mirrored from the search leaf: the future part (stateValue − banked, linear profiles) is scaled,
    // the immediate reward (already inside s.score) is not
    if (this.leafFutureScale !== 1 && !STEP.gameOver && s.n > 0) v = s.score + this.leafFutureScale * (v - s.score);
    if (this.sinkBonus !== 0 && !STEP.gameOver) v += this.sinkBonus * this.sinkScore(s.cols);
    if ((this.streakShaping !== 0 || this.coverShaping !== 0) && !STEP.gameOver) v += this.shaping(s);
    if (this.leafShaping && !STEP.gameOver && s.n > 0) v += this.fourCardBonus(s.cols);
    if (this.bustPenalty > 0) {
      if (STEP.bust) v -= this.bustPenalty;
      if (this.safetyLeaf && !STEP.gameOver && s.n > 0) {
        modelFutureAndHazard(this.vm, s.cols, s.deck, s.n, s.holds, s.busts, s.streak, s.score, this.cr);
        v -= this.bustPenalty * LEAF.hazard;
      }
    }
    if (hold >= 0) s.cols[hold] = savedHold;
    s.cols[target] = savedTarget;
    s.holds = holds;
    s.holdsUsed = holdsUsed;
    s.busts = busts;
    s.streak = streak;
    s.score = score;
    return v;
  }

  /** Phase-14 leaf shaping (streakShaping / coverShaping); a function of the visible state only. */
  private shaping(s: CompactState): number {
    if (s.n <= 0) return 0;
    let v = 0;
    if (this.streakShaping !== 0) v += this.streakShaping * exactStreakValue(s.cols, s.deck, s.n, s.streak, this.cr);
    if (this.coverShaping !== 0) v += this.coverShaping * coverage(s.cols, s.deck, s.n, this.cr).pFire;
    return v;
  }

  /** True when the card busts in every column (used by callers for telemetry / reasons). */
  allPlaysBust(s: CompactState, r: number): boolean {
    const T = this.cr.table;
    for (let c = 0; c < s.cols.length; c++) if (!(T.flags[s.cols[c]! * RANK_STRIDE + r]! & F_BUST)) return false;
    return true;
  }
}

export function createSearchV2(vm: ValueModel, cr: CompactRules, cfg: SearchConfig = DEFAULT_LIVE_SEARCH): SearchV2 {
  return new SearchV2(vm, cr, cfg);
}
