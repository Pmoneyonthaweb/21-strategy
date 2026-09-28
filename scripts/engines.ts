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
import { GAME_RULES, HISTORICAL_PHASE5_RULES, RESEARCH_BONUS_PER_CARD_MAX, checkResearchBonusPerClearedCard, withRules } from '../src/config/gameRules';
import { PRE_STREAK_WEIGHTS, STRATEGY_WEIGHTS } from '../src/config/strategyWeights';
import { makeChooser, type Chooser, type ExpertSpec, type SimConfig } from '../src/engine/simulator';
import { REGIMES, type RegimeId } from '../src/engine/dynamicMode';
import { makeEvalContext, type EvalContext } from '../src/engine/boardEvaluator';
import { createRng, deriveSeed, shuffledDeckIndices } from '../src/engine/cards';
import { DEEP_DEPTH_SCHEDULE, FROZEN_OPTIMAL7_SIM_SEARCH, LEGACY_SEARCH, OPTIMAL_SIM_SEARCH, PHASE3_LIVE_SEARCH, SAFE_CONTROL_SIM_SEARCH, RESEARCH_DEEP_PONDER_SEARCH, SAFE_STREAK, type SearchConfig } from '../src/engine/strategyEngineV2';
import { parseLaneRules } from '../src/engine/laneRules';
import { parseRolloutTieBreak } from '../src/engine/rolloutTieBreak';
import { parseRerank, RERANK_DEFAULT_GAP } from '../src/engine/reranker';
import { STRATEGY_MODELS } from '../src/strategies/index';

const NO_STREAK = withRules({ streakFormula: 'NONE' });

export const MODEL_NAMES = {
  base: 'streak-base-v1',
  chain: 'streak-chain-v1',
  full: 'streak-full-v2',
} as const;

// PHASE 3 (frozen): the search exactly as benchmarked on 2026-09-20 – including the transposition-value
// bug found in phase 4 (`relativeValues: false`), so the 8,582 baseline stays reproducible bit for bit.
const E_SEARCH: SearchConfig = { ...PHASE3_LIVE_SEARCH, nodeBudget: 8000 };
const D_SEARCH: SearchConfig = { ...E_SEARCH, innerHoldsMaxPly: 0 };

// PHASE 4 building blocks (each one is benchmarked on its own against the phase-3 baseline).
/** p4a: phase 3 + correct (relative) node values. */
const P4A_SEARCH: SearchConfig = { ...E_SEARCH, relativeValues: true };
/** p4b: p4a + the exact endgame solver (unbounded by default – thresholds / budgets via overrides). */
const P4B_SEARCH: SearchConfig = { ...P4A_SEARCH, endgame: { maxCards: 10, maxExpanded: Infinity } };
/** p4s: p4a + the two validated search changes – dominated STAYs pruned, root confidence (narrow deepening, easy stop, close boost). */
const P4S_SEARCH: SearchConfig = { ...P4A_SEARCH, pruneDominatedStays: true, rootPruneKeep: 4, rootPruneMargin: 300, confidence: { easyGap: 300, closeGap: 100, closeBoost: 2 } };
/**
 * p4: p4s + the exact endgame as the LIVE app can run it: ≤ 10 cards, at most 40,000 newly expanded
 * states per decision (≈ 45 ms on the reference desktop) and 2,000,000 while idle between two cards (≈ 2 s).
 */
const P4_SEARCH: SearchConfig = { ...P4S_SEARCH, endgame: { maxCards: 10, maxExpanded: 40_000, ponderExpanded: 2_000_000 } };

/**
 * PHASE 5 building blocks.
 *  optimal : the shipped engine – `p4`'s decision procedure in phase 5, `p4safe` (no-avoidable-bust rule) from the end of
 *            phase 6, `p4` again since 2026-09-21 (optimal-4), pre-searched in the background.
 *  p5t     : p4 + persistent transposition table (same budgets) – cache reuse across decisions alone.
 *  p5      : research candidate – BACKGROUND PONDERING with 4 × the nodes, persistent table, deeper caps; modelled
 *            deterministically as the node budget the pre-search of the rank that actually arrives gets (the
 *            pre-searches of the other ranks are wasted work and cost nothing in a simulation); `+miss=q` sends a
 *            share q of the decisions (a player faster than the worker) to the ordinary 8,000-node search. The
 *            idle window is the same one phase 4 already assumes for its endgame pondering.
 *            Value model with `+m=<model>`, budgets with `+nodes=`.
 */
const P5T_SEARCH: SearchConfig = { ...P4_SEARCH, persistentTable: true };
/** Phase-5 research candidate: 4 × larger pondered budget, persistent table, deeper caps (+ the phase-4 exact endgame). */
const P5_SEARCH: SearchConfig = { ...RESEARCH_DEEP_PONDER_SEARCH, endgame: P4_SEARCH.endgame };
/**
 * THE SHIPPED ENGINE ("Optimal"), as the simulator sees it: the app's background pre-search configuration
 * (OPTIMAL_PONDER_SEARCH) + the phase-4 exact endgame budgets. Since 2026-09-21 (optimal-4) identical to `p4`: the
 * phase-4 search with the corrected rules and no bust filter (a unit test compares the two configurations field by
 * field). From the end of phase 6 until then it was `p4safe` (no avoidable bust).
 */
const OPTIMAL_SEARCH: SearchConfig = OPTIMAL_SIM_SEARCH;

/**
 * PHASE 6 – safety first. `sf` = the phase-4 search (same node, endgame and pondering budgets) with the safety-first
 * objective: E[score] − λ × E[further busts] in the tree, the leaves and the exact endgame solver, no avoidable
 * immediate bust, near-ties to the STAY-keeping / more flexible move. λ with `@lambda=`, leaf risk with `+leaf=0|1`.
 */
export const SF_DEFAULT_LAMBDA = 3_000;
/**
 * FROZEN phase-6 candidate (selected on 100 development decks, VALIDATION 110,000–110,099 – sim-results/safe1000/NOTES.md):
 * λ 3,000, leaf risk on, no avoidable bust, tie-breaks; 4,300 search nodes = the EQUAL-TIME budget (its leaf costs
 * 1.86 × p4's per node, scripts/nodeCost.ts). Endgame and pondering budgets as p4 (the penalised solver costs the same).
 */
const SF_SEARCH: SearchConfig = { ...P4_SEARCH, nodeBudget: 4_300, bustPenalty: SF_DEFAULT_LAMBDA, safetyLeaf: true, safetyFilter: true, tieEpsilon: 1 };
/**
 * The evaluated FALLBACK, production from the end of phase 6 until 2026-09-21 (then replaced by `p4`, which beat it on
 * fresh decks – see OPTIMAL_PONDER_SEARCH): the phase-4 policy with the corrected rewards (it decides with the 4th clear at +1,000) and
 * the mandatory safety rule (no avoidable immediate bust, same tie-breaks), no bust penalty, phase-4 budgets.
 */
const P4SAFE_SEARCH: SearchConfig = { ...P4_SEARCH, bustPenalty: 0, safetyLeaf: false, safetyFilter: true, tieEpsilon: 1 };

export type EngineSpec = Pick<SimConfig, 'policy' | 'depth' | 'weights' | 'policyRules' | 'model' | 'search' | 'dynamic' | 'mistakeRate'> & { readonly label: string };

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
  keep: 'rootPruneKeep',
  margin: 'rootPruneMargin',
  // phase-14 leaf-value knobs (search leaf only, never the exact solver – see SearchConfig):
  //   four=X    +X points per lane with exactly 4 cards and hard total ≤ 12 (clears on ≥ 9 of the 10 ranks)
  //   four18=Y  +Y points per lane with exactly 4 cards and hard total 13–18 (five-card only with a low card)
  //   gamma=g   the model's future estimate at the leaf × g (0 < g ≤ 1, "bird in hand"; rewards on the path stay full)
  four: 'fourLowBonus',
  four18: 'fourMidBonus',
  gamma: 'leafFutureScale',
};

/**
 * Hand-value overrides for the rules the POLICY decides with (phase 10, five-card chase): p21 = a 21 of 2–4 cards,
 * p5 = a five-card hand under 21, p521 = a five-card 21, p777 = 7-7-7. Every game is still scored with REAL_RULES.
 */
const BELIEVED_HAND_POINTS: Record<string, 'score21' | 'scoreFiveCard' | 'scoreFiveCard21' | 'scoreThreeSevens'> = {
  p21: 'score21',
  p5: 'scoreFiveCard',
  p521: 'scoreFiveCard21',
  p777: 'scoreThreeSevens',
};

/**
 * Policy-only RESEARCH knobs (phase 11, "use every card"), carried on the POLICY's rules exactly like the believed hand
 * values above and composing with them: pcard = X extra points for every card of a scoring clear
 * (GameRules.researchBonusPerClearedCard), so the engine decides as if a card thrown away by a STAY, lost in a bust or
 * stranded at the end cost X. Every game is still SCORED with REAL_RULES (which never carry the key).
 * Parsed strictly: "pcard=<digits>" exactly once per engine name, 0 … RESEARCH_BONUS_PER_CARD_MAX (no fractions – the
 * column table is Int32; no negatives – clears at ≤ 0 points read as non-scoring; see gameRules.ts).
 *
 * CONFOUND – the tilt changes how much the engine SEARCHES, not only what it wants. The root thresholds easyGap (300),
 * closeGap (100), rootPruneMargin (300) and tieEpsilon (25) are absolute points tuned to real values; the tilt adds
 * 3X–5X to every clear inside the tree, so the gaps between root moves widen and a tilted engine stops deepening more
 * often. Measured on the same 113 pre-endgame positions (optimal's own games on TRAIN decks 900,000–900,002, 8,000-node
 * root searches; early stops / mean completed depth / mean nodes / mean best-minus-second gap):
 *   optimal                      39 / 1.76 / 5,756 / 226
 *   pcard=60                     48 / 1.63 / 5,037 / 270      + gapscale=1.2    44 / 1.69 / 5,322
 *   pcard=150                    51 / 1.59 / 4,662 / 341      + gapscale=1.5    42 / 1.70 / 5,391   (gapscale=2: 26 / 1.85 / 6,581)
 *   pcard=400                    68 / 1.49 / 3,760 / 561      + gapscale=2.33   39 / 1.73 / 5,493
 * so gapscale ≈ 1 + X/300 roughly restores production's search effort (a 3-deck calibration, not a law). The extra
 * search does not always change a move: on TRAIN 900,000–900,005 pcard=150 and pcard=150+gapscale=1.5 played the same
 * moves in all 6 games (90 against 61 early stops).
 * A sweep over X must therefore carry control arms, e.g.
 *   optimal, optimal@pcard=X, optimal@pcard=X+gapscale=<1+X/300>   (thresholds scaled – see `gapscale` below)
 *   optimal@easy=inf, optimal@pcard=X+easy=inf                     (no early stop in either arm)
 * or "wrong objective" cannot be told apart from "less search".
 */
const POLICY_RESEARCH_KNOBS: Record<string, 'researchBonusPerClearedCard'> = {
  pcard: 'researchBonusPerClearedCard',
};

/**
 * Play-style beliefs (engine tournament): what the POLICY believes the streak and the perfect deck pay. s2 / s3 / s4 =
 * the bonus for the 2nd / 3rd / 4th consecutive clear (entries of streakBonusTable), perfect = the perfect-deck bonus.
 * "s4=1500" plays as a chain hunter, "perfect=2000" guards the no-bust run harder, "perfect=500" worries less about
 * busts. Every game is still SCORED with REAL_RULES. Like pcard, inflated values also widen the root's point gaps
 * (see gapscale).
 */
const BELIEVED_STREAK_ENTRY: Record<string, number> = { s2: 1, s3: 2, s4: 3 };

/**
 * `gapscale=<f>` (f > 0, finite): multiplies every ABSOLUTE-POINT threshold of the root search by f – confidence
 * easyGap and closeGap, rootPruneMargin and tieEpsilon (unset = the search's default 1) – after all other overrides,
 * whatever their order. A search control for belief tilts such as pcard, whose root values are inflated; it changes no
 * belief and no budget. gapscale=1 is the identity.
 */
function applyGapScale(search: Record<string, unknown>, f: number): void {
  const conf = search.confidence as { easyGap: number; closeGap: number; closeBoost: number } | undefined;
  if (conf) search.confidence = { ...conf, easyGap: conf.easyGap * f, closeGap: conf.closeGap * f };
  if (typeof search.rootPruneMargin === 'number') search.rootPruneMargin = search.rootPruneMargin * f;
  search.tieEpsilon = ((search.tieEpsilon as number | undefined) ?? 1) * f;
}

/**
 * `name` may carry search overrides for sensitivity runs: "new@exact=12+nodes=16000"
 * (exact = endgame-exact threshold, nodes = node budget, ext = scoring extensions,
 * holdsPly = deepest ply at which every STAY is searched, tactical = tactical budget factor).
 * Policy-belief overrides (p21 / p5 / p521 / p777, pcard) change only the rules the POLICY decides with;
 * gapscale scales the root's absolute-point thresholds (a search control for pcard sweeps).
 * Phase-14 leaf-value knobs (four / four18 / gamma, see SEARCH_OVERRIDES) shape the search leaf only – never the exact
 * endgame solver – and are the same code path in simulation, worker pre-search and live input (SearchV2.chance).
 * rules=<letters>[:<margin>] (phase 14) switches on the deterministic root rules of src/engine/laneRules.ts.
 * rolltie=<rollouts>:<gap>[:<nodes>] (phase 15) settles near-tied root moves by paired playouts (src/engine/rolloutTieBreak.ts).
 * Exact endgame: eg=<cards> (window), egx=<states per decision>, egp=<states pondered between cards>, egred=1 (phase 15:
 * the solver's exact research reductions, EndgameConfig.reductions – e.g. "optimal@eg=13+egred=1").
 */
export function engineSpec(name: string, modelOverride?: string): EngineSpec {
  // Opponent modelling (Triumph study): "slip25:p4" = engine p4 whose move is replaced by a random plain placement
  // on 25 % of the cards (a human slip). Works with any engine, including ones without a search configuration.
  const slip = /^slip(\d{1,2}):(.+)$/.exec(name);
  if (slip) {
    const base = engineSpec(slip[2]!, modelOverride);
    return { ...base, mistakeRate: Number(slip[1]) / 100, label: `${base.label} + ${slip[1]} % random slips` };
  }
  const at = name.indexOf('@');
  if (at >= 0) {
    const base = engineSpec(name.slice(0, at), modelOverride);
    if (!base.search) throw new Error(`Engine "${name.slice(0, at)}" has no search configuration to override`);
    const search: Record<string, unknown> = { ...base.search };
    let modelData = base.model;
    const believed: Record<string, number> = {};
    let believedStreak: number[] | null = null;
    let gapScale: number | undefined;
    for (const kv of name.slice(at + 1).split('+')) {
      const [k, v] = kv.split('=');
      if (k && k in BELIEVED_HAND_POINTS) {
        // what the POLICY believes a hand pays (the game is still SCORED with the real rules): "p21=-2000" makes the
        // engine treat a 21 of 2–4 cards as a heavy loss, i.e. it only takes one when every other move busts
        if (v === undefined || Number.isNaN(Number(v))) throw new Error(`Bad hand-points override "${kv}"`);
        believed[BELIEVED_HAND_POINTS[k]!] = Number(v);
        continue;
      }
      if (k && (Object.hasOwn(BELIEVED_STREAK_ENTRY, k) || k === 'perfect')) {
        if (v === undefined || v.trim() === '' || !Number.isFinite(Number(v))) throw new Error(`Bad style override "${kv}"`);
        if (k === 'perfect') believed.perfectDeckBonus = Number(v);
        else {
          believedStreak ??= [...(base.policyRules ?? GAME_RULES).streakBonusTable];
          believedStreak[BELIEVED_STREAK_ENTRY[k]!] = Number(v);
        }
        continue;
      }
      if (k && Object.hasOwn(POLICY_RESEARCH_KNOBS, k)) {
        // "pcard=150": the POLICY decides as if every card that ends in a scoring clear were worth 150 more.
        // Strict: exactly one "=", decimal digits only (no "0x10", " 5", "1e3", "1.5", "-50"), given once, in range.
        const field = POLICY_RESEARCH_KNOBS[k]!;
        if (kv.split('=').length !== 2 || v === undefined || !/^\d+$/.test(v)) throw new Error(`Bad research override "${kv}" (want ${k}=<integer 0…${RESEARCH_BONUS_PER_CARD_MAX}>)`);
        if (Object.hasOwn(believed, field)) throw new Error(`Research override "${k}" given twice in "${name}"`);
        believed[field] = checkResearchBonusPerClearedCard(Number(v));
        continue;
      }
      if (k === 'gapscale') {
        const f = Number(v);
        if (kv.split('=').length !== 2 || v === undefined || !/^\d+(\.\d+)?$/.test(v) || !(f > 0)) throw new Error(`Bad gap scale "${kv}" (want gapscale=<decimal number > 0>)`);
        if (gapScale !== undefined) throw new Error(`"gapscale" given twice in "${name}"`);
        gapScale = f;
        continue;
      }
      if (k === 'm') {
        modelData = model(v ?? ''); // per-engine value model: "p4s@m=streak-long-v1"
        continue;
      }
      if (k === 'eg' || k === 'egx' || k === 'egp') {
        // exact endgame: eg = threshold (cards remaining), egx = states expanded per decision, egp = ponder budget between cards
        const cur = (search.endgame as { maxCards: number; maxExpanded: number; ponderExpanded?: number } | undefined) ?? { maxCards: 10, maxExpanded: Infinity };
        const num = v === 'inf' ? Infinity : Number(v);
        if (Number.isNaN(num)) throw new Error(`Bad endgame override "${kv}"`);
        search.endgame = k === 'eg' ? (num > 0 ? { ...cur, maxCards: num } : undefined) : k === 'egx' ? { ...cur, maxExpanded: num } : { ...cur, ponderExpanded: num };
        continue;
      }
      if (k === 'egred') {
        // phase 15: the exact solver's research reductions (multiset lane partitions + streak-by-board, EndgameConfig.reductions).
        // Same values when a solve finishes, fewer states per solve, own solver + memo. egred=0 removes the key (= production).
        if (kv.split('=').length !== 2 || (v !== '0' && v !== '1')) throw new Error(`Bad endgame-reduction override "${kv}" (want egred=0 or egred=1)`);
        const cur = search.endgame as Record<string, unknown> | undefined;
        if (!cur) throw new Error(`"egred" needs an exact endgame (the engine has none, or eg=0 came first) in "${name}"`);
        const { reductions: _old, ...rest } = cur;
        search.endgame = v === '1' ? { ...rest, reductions: true } : rest;
        continue;
      }
      if (k === 'dom') {
        search.pruneDominatedStays = Number(v) > 0;
        continue;
      }
      if (k === 'lambda') {
        search.bustPenalty = Number(v);
        continue;
      }
      if (k === 'leaf') {
        search.safetyLeaf = Number(v) > 0;
        continue;
      }
      if (k === 'filter') {
        search.safetyFilter = Number(v) > 0;
        continue;
      }
      if (k === 'sink') {
        // five-card sink shaping: points per flexible-finisher lane at every leaf
        search.sinkBonus = Number(v);
        continue;
      }
      if (k === 'rules') {
        // phase 14: deterministic root rules from the opponent study's decision catalogue – "rules=abcd", "rules=ab:300"
        // (letters = classes a/b/c/d with optional sub-rule digits, ":<Z>" = only within Z points of the best root value)
        if (kv.split('=').length !== 2 || v === undefined || v === '') throw new Error(`Bad lane-rule override "${kv}" (want rules=<letters>[:<margin>], e.g. rules=abcd or rules=a13b:300)`);
        parseLaneRules(v); // throws on a spec the engine would not accept
        search.laneRules = v;
        continue;
      }
      if (k === 'rolltie') {
        // phase 15: rollout tie-break at the root – "rolltie=16:40" = when the best non-busting root values are within 40
        // points, 16 paired playouts under a 400-node continuation policy decide; "rolltie=32:100:2000" = 2,000 nodes
        if (kv.split('=').length !== 2 || v === undefined || v === '') throw new Error(`Bad rollout tie-break override "${kv}" (want rolltie=<rollouts>:<gap>[:<nodes>], e.g. rolltie=16:40 or rolltie=32:100:2000)`);
        search.rolloutTieBreak = parseRolloutTieBreak(v);
        continue;
      }
      if (k === 'rerank') {
        // phase 15: the rollout-labelled root re-ranker – "rerank=1" (λ = 1, gap 200), "rerank=0.5:300" (λ = 0.5, only within 300
        // points of the best root value); λ = 0 or the knob absent = production
        if (kv.split('=').length !== 2 || v === undefined || v === '') throw new Error(`Bad rerank override "${kv}" (want rerank=<lambda>[:<gap>], e.g. rerank=1 or rerank=0.5:300)`);
        search.rerank = parseRerank(v)!;
        continue;
      }
      if (k === 'late') {
        // late-game deepening: "late=20x8" = with 20 or fewer cards left, 8x the search budget
        const [cards, factor] = String(v).split('x').map(Number);
        if (!cards || !factor) throw new Error(`Bad late override "${kv}" (expected late=<cards>x<factor>)`);
        search.lateBoost = { cards, factor };
        continue;
      }
      if (k === 'chain') {
        // choice-aware chain readiness instead of the greedy "fire" policy
        search.chainChoice = Number(v) > 0;
        continue;
      }
      if (k === 'streakw') {
        // phase 14: exact choice-aware streak value as leaf shaping (weight)
        search.streakShaping = Number(v);
        continue;
      }
      if (k === 'cover') {
        // phase 14: union P(next card clears somewhere) as leaf shaping (points per unit probability)
        search.coverShaping = Number(v);
        continue;
      }
      if (k === 'target' || k === 'tbonus') {
        // phase 14: target-aware exact endgame – "target=9000+tbonus=1000" (target defaults to 9,000)
        const cur = (search.endgameTarget as { score: number; bonus: number } | undefined) ?? { score: 9000, bonus: 0 };
        search.endgameTarget = k === 'target' ? { ...cur, score: Number(v) } : { ...cur, bonus: Number(v) };
        continue;
      }
      if (k === 'inner') {
        // apply the no-avoidable-bust rule inside the tree as well, not only at the root
        search.innerSafeMoves = Number(v) > 0;
        continue;
      }
      if (k === 'tiebreak') {
        // the near-tie safety preference WITHOUT banning busts
        search.safetyTieBreak = Number(v) > 0;
        continue;
      }
      if (k === 'tie') {
        // how close two root values must be before the safety tie-break decides (points)
        search.tieEpsilon = Number(v);
        continue;
      }
      if (k === 'persist') {
        search.persistentTable = Number(v) > 0;
        continue;
      }
      if (k === 'tt') {
        search.ttSizeLog2 = Number(v);
        continue;
      }
      if (k === 'miss') {
        // background-pondering miss model: this share of the decisions gets the synchronous live budget (8,000 × 1.75 tactical)
        search.ponderModel = { missRate: Number(v), syncNodeBudget: 8000, syncTacticalFactor: 1.75 };
        continue;
      }
      if (k === 'deep') {
        search.depthSchedule = Number(v) > 0 ? DEEP_DEPTH_SCHEDULE : P4_SEARCH.depthSchedule;
        continue;
      }
      if (k === 'easy' || k === 'close' || k === 'boost') {
        // root confidence: easy = stop when the lead exceeds it, close/boost = larger budget for close decisions
        const cur = (search.confidence as { easyGap: number; closeGap: number; closeBoost: number } | undefined) ?? { easyGap: Infinity, closeGap: 0, closeBoost: 1 };
        const num = v === 'inf' ? Infinity : Number(v);
        search.confidence = k === 'easy' ? { ...cur, easyGap: num } : k === 'close' ? { ...cur, closeGap: num } : { ...cur, closeBoost: num };
        continue;
      }
      const field = SEARCH_OVERRIDES[k ?? ''];
      if (!field || v === undefined || Number.isNaN(Number(v))) throw new Error(`Bad search override "${kv}" (${Object.keys(SEARCH_OVERRIDES).join(', ')})`);
      search[field] = Number(v);
      // phase-14 leaf knobs: fail at parse time with the knob's own name (the searcher would refuse them later anyway)
      if (field === 'leafFutureScale' && !(Number(v) > 0 && Number(v) <= 1)) throw new Error(`Bad leaf future scale "${kv}" (want gamma=<number in (0, 1]>)`);
      if ((field === 'fourLowBonus' || field === 'fourMidBonus') && !Number.isFinite(Number(v))) throw new Error(`Bad leaf bonus "${kv}" (want ${k}=<finite number of points>)`);
      if (k === 'exact') {
        // The full-depth endgame lives in the depth schedule (first entry = "solve to the end when ≤ N cards remain").
        const schedule = (base.search.depthSchedule as readonly (readonly [number, number])[]).filter(([, d]) => d < 60);
        search.depthSchedule = [[Number(v), 99], ...schedule];
      }
    }
    // root thresholds scaled last, so "easy=400+gapscale=2" and "gapscale=2+easy=400" both give 800
    if (gapScale !== undefined) applyGapScale(search, gapScale);
    // ONE rule set for the policy carrying every override (believed hand values AND research knobs such as pcard), on top of
    // whatever the base engine already believes; the game itself is scored with REAL_RULES
    const policyRules =
      Object.keys(believed).length > 0 || believedStreak
        ? withRules({ ...(base.policyRules ?? GAME_RULES), ...believed, ...(believedStreak ? { streakBonusTable: believedStreak } : {}) })
        : base.policyRules;
    return { ...base, model: modelData, search: search as unknown as SearchConfig, policyRules, label: `${base.label} [${name.slice(at + 1)}]` };
  }
  if (name.startsWith('dyn:')) {
    // DYNAMIC mode experiments: "dyn:<REGIME>:<expert>[~<REGIME>:<expert>…]" – the named expert decides in that
    // regime (see src/engine/dynamicMode.ts), the phase-4 SCORE search (p4s) everywhere else.
    const experts: ExpertSpec[] = [{ policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.full), search: P4S_SEARCH }];
    const index: Record<string, number> = {};
    const expert = (id: string): number => {
      if (index[id] !== undefined) return index[id]!;
      const e: ExpertSpec | null =
        id === 'safe'
          ? { policy: 'value-search', model: model('safe-c-v1'), search: { ...P4S_SEARCH, confidence: undefined } }
          : id === 'highroll'
            ? { policy: 'value-search', model: model('highroll-d-v1'), search: { ...P4S_SEARCH, confidence: undefined } }
            : id === 'classic'
              ? { policy: 'expectimax', depth: 2 }
              : id === 'fast'
                ? { policy: 'fast' }
                : null;
      if (!e) throw new Error(`Unknown dynamic expert "${id}" (safe, highroll, classic, fast)`);
      experts.push(e);
      return (index[id] = experts.length - 1);
    };
    const rules = name
      .slice(4)
      .split('~')
      .map((part) => {
        const [regime, id] = part.split(':');
        if (!regime || !(regime in REGIMES) || !id) throw new Error(`Bad dynamic rule "${part}" (regimes: ${Object.keys(REGIMES).join(', ')})`);
        return [regime as RegimeId, expert(id)] as const;
      });
    return { label: `DYNAMIC · ${name.slice(4)} (else SCORE p4s)`, policy: 'dynamic', dynamic: { experts, rules } };
  }
  switch (name) {
    case 'classic-old':
      return { label: 'Classic OLD (V1 d2, streak-unaware)', policy: 'expectimax-live', depth: 2, weights: PRE_STREAK_WEIGHTS, policyRules: NO_STREAK };
    case 'classic-new':
      return { label: 'Classic NEW (V1 d2, streak-aware weights)', policy: 'expectimax-live', depth: 2, weights: STRATEGY_WEIGHTS };
    case 'fast-old':
      return { label: 'Fast OLD (V1 heuristic, streak-unaware)', policy: 'fast', weights: PRE_STREAK_WEIGHTS, policyRules: NO_STREAK };
    case 'greedy':
      return { label: 'Greedy novice (closest to 21 without busting, STAY only when forced)', policy: 'greedy' };
    case 'random':
      return { label: 'Random placements', policy: 'random' };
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
    case 'p3':
      return { label: 'F · phase-3 SCORE engine (frozen baseline)', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.full), search: E_SEARCH };
    case 'p4a':
      return { label: 'p4a · p3 + correct transposition values', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.full), search: P4A_SEARCH };
    case 'p4s':
      return { label: 'p4s · p4a + dominated STAYs pruned + root confidence', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.full), search: P4S_SEARCH };
    case 'p4':
      return { label: 'p4 · p4s + exact endgame (live budget + idle pondering)', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.full), search: P4_SEARCH };
    case 'p4frozen':
      // the production policy as it was before phase 6, frozen: it still DECIDES with the rewards it was built for
      // (4th consecutive clear +500); every game is SCORED with the corrected rules (+1,000)
      return { label: 'p4frozen · phase-4/5 policy, decides with the historical 4th-clear +500', policy: 'value-search', model: model(MODEL_NAMES.full), search: P4_SEARCH, policyRules: HISTORICAL_PHASE5_RULES };
    case 'sf':
      return { label: `sf · safety-first candidate (λ ${SF_DEFAULT_LAMBDA}/bust, leaf risk, no avoidable bust, 4,300 nodes = equal time)`, policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.full), search: SF_SEARCH };
    case 'p4safe':
      return { label: 'p4safe · phase-4 policy, corrected rewards + no avoidable bust (Optimal from phase 6 until 2026-09-21)', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.full), search: P4SAFE_SEARCH };
    case 'optimal':
      return { label: 'Optimal · production (optimal-8: never busts when a non-busting action exists – root, tree and exact endgame; 9,000-target endgame)', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.full), search: OPTIMAL_SEARCH };
    case 'optimal6': {
      // the engine shipped 2026-09-25/26 (optimal-6): production's search WITH the no-avoidable-bust rule at every ply.
      // OPEN_STREAK sets safetyTieBreak: false explicitly; optimal-6 left it unset (= follows safetyFilter), so drop it.
      const { safetyTieBreak: _open, ...open } = FROZEN_OPTIMAL7_SIM_SEARCH;
      return { label: 'optimal6 · production until 2026-09-26 (never busts when a safe move exists)', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.full), search: { ...open, ...SAFE_STREAK, endgameSafeOnly: false } };
    }
    case 'optimal7':
      // phase 14 FROZEN BASELINE: optimal-7 exactly as shipped 2026-09-26 (no safety rule anywhere)
      return { label: 'optimal7 · frozen baseline (optimal-7: deliberate busts allowed)', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.full), search: FROZEN_OPTIMAL7_SIM_SEARCH };
    case 'safectl': {
      // phase 14 SAFETY-COMPLIANT CONTROL: optimal-7's search with the no-avoidable-bust rule at the root, inside the
      // tree AND inside the exact endgame solver (safe-only move lists everywhere)
      return { label: 'safectl · safety-compliant control (never busts when a non-busting action exists, every path)', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.full), search: SAFE_CONTROL_SIM_SEARCH };
    }
    // PHASE 14 – leaf-value knob candidates (opponent study, classes A/B). Equivalent to the @knob forms named in the labels;
    // measured 2026-09-27 (sim-results/opponent/p14-leaf-*.json): none reached the ACCEPTANCE-2 bar and both screens were ≤ 0.
    case 'leaf4':
      // best of the 36-point grid on his five decks: 44,950 · 226/260 · 4 of his 11 clearly-better moves, all 5 clearly-ours kept;
      // tuning 100 decks +54 (SE 91); SCREEN 200 decks −103.5 (SE 65.7) vs production, perfect −3 pp
      return { label: 'leaf4 · optimal + four-card leaf bonus 200/100 + leaf future ×0.9 [four=200+four18=100+gamma=0.9]', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.full), search: { ...OPTIMAL_SEARCH, fourLowBonus: 200, fourMidBonus: 100, leafFutureScale: 0.9 } };
    case 'leaf4x':
      // most of his moves reproduced (5 of 11, incl. v3#21) but 41,000 on his decks; tuning +28 (SE 84); SCREEN −100.3 (SE 70.6), perfect −5 pp
      return { label: 'leaf4x · optimal + four-card leaf bonus 200/200 + leaf future ×0.95 [four=200+four18=200+gamma=0.95]', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.full), search: { ...OPTIMAL_SEARCH, fourLowBonus: 200, fourMidBonus: 200, leafFutureScale: 0.95 } };
    case 'leaf18':
      // the clean single knob: 44,500 · 224/260 · 3 of 11, no wrong flip among the 17 catalogue positions; tuning −45.5 (SE 65), not screened
      return { label: 'leaf18 · optimal + 100 per four-card lane with hard total 13–18 at the leaf [four18=100]', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.full), search: { ...OPTIMAL_SEARCH, fourMidBonus: 100 } };
    case 'p4open':
      // the tournament name of the configuration that became production on 2026-09-26 (optimal-7); kept so the saved
      // tournament files keep reading. NOT the engine shipped until 2026-09-25: that was optimal-4 = `p4` (10-card endgame).
      return { label: 'p4open · = optimal-7 (optimal-6 search without the no-avoidable-bust rule, 12-card endgame)', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.full), search: FROZEN_OPTIMAL7_SIM_SEARCH };
    // PHASE 14 – deterministic root rules from the opponent study's decision catalogue (src/engine/laneRules.ts), on top of
    // production: `p14rules` = all four classes (a: four-card lane as an asset, b: cash-first against a dead/redundant build,
    // c: home of a non-scoring ten, d: the lone Ace), `p14ab` = the two classes that carry the rollout value; the `300`
    // variants only re-rank when the rule's move is within 300 points of the best root value. Identical to `optimal@rules=…`.
    // MEASURED (sim-results/opponent/p14-rules-*.json): on his five decks `abcd` reproduces 10 of his 11 clearly-better moves
    // (235/260 agreements); on 200 fresh paired decks (VALIDATION 490,000–490,199) abcd −104.5 ± 67, a −65 ± 47,
    // ab:300 −5 ± 41 points/game against production. Research engines – none is shipped.
    case 'p14rules':
      return { label: 'p14rules · optimal + root rules a b c d (opponent catalogue)', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.full), search: { ...OPTIMAL_SIM_SEARCH, laneRules: 'abcd' } };
    case 'p14rules300':
      return { label: 'p14rules300 · optimal + root rules a b c d within 300 points of the best', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.full), search: { ...OPTIMAL_SIM_SEARCH, laneRules: 'abcd:300' } };
    case 'p14ab':
      return { label: 'p14ab · optimal + root rules a b (four-card lane, cash-first)', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.full), search: { ...OPTIMAL_SIM_SEARCH, laneRules: 'ab' } };
    case 'p14ab300':
      return { label: 'p14ab300 · optimal + root rules a b within 300 points of the best', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.full), search: { ...OPTIMAL_SIM_SEARCH, laneRules: 'ab:300' } };
    // PHASE 15 – rollout tie-break at the root (src/engine/rolloutTieBreak.ts) on top of production; identical to
    // `optimal@rolltie=…`. Near-tied root moves (within the gap, after the safety tie-break, ≥ 13 cards to come) are
    // settled by N paired playouts under a cheap continuation policy. Research engines – none is shipped. Measured: a
    // 16-rollout vote is −16.0 ± 2.7 points per close decision against production (split-half); predicted to lose below
    // ≈ 64 rollouts – these two are cost/mechanics references, not candidates (screen N = 128–256, gap 25–50, if at all).
    case 'p15tie16':
      return { label: 'p15tie16 · optimal + rollout tie-break 16 playouts within 40 points, 400-node policy [rolltie=16:40:400]', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.full), search: { ...OPTIMAL_SIM_SEARCH, rolloutTieBreak: { rollouts: 16, gap: 40, nodes: 400 } } };
    case 'p15tie32':
      return { label: 'p15tie32 · optimal + rollout tie-break 32 playouts within 100 points, 2,000-node policy [rolltie=32:100:2000]', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.full), search: { ...OPTIMAL_SIM_SEARCH, rolloutTieBreak: { rollouts: 32, gap: 100, nodes: 2000 } } };
    // PHASE 15 – line 1: the rollout-labelled root re-ranker (src/engine/reranker.ts, weights src/strategies/generated/reranker-v1.ts)
    // on top of production, λ = 1 within the labelling gap. Identical to `optimal@rerank=1`. Research engine – not shipped:
    // held-out null (sim-results/opponent/p15-rerank-fit.txt), weights marked "not recommended", never screened.
    case 'rerank1':
      return { label: `rerank1 · optimal + rollout-labelled root re-ranker λ 1 within ${RERANK_DEFAULT_GAP} points [rerank=1]`, policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.full), search: { ...OPTIMAL_SIM_SEARCH, rerank: { lambda: 1, maxGap: RERANK_DEFAULT_GAP } } };
    // PHASE 15 line 3 – the exact endgame from 13 cards instead of 12 (simulation budgets unchanged: 40,000 states per
    // decision, 2,000,000 pondered between cards). `p15eg13` = `optimal@eg=13`, `p15eg13red` = `optimal@eg=13+egred=1`
    // (same window + the solver's exact research reductions, own solver and memo – EndgameConfig.reductions).
    // Research engines – neither is shipped.
    case 'p15eg13':
      return { label: 'p15eg13 · optimal + exact endgame from 13 cards [eg=13]', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.full), search: { ...OPTIMAL_SEARCH, endgame: { ...OPTIMAL_SEARCH.endgame!, maxCards: 13 } } };
    case 'p15eg13red':
      return { label: 'p15eg13red · optimal + exact endgame from 13 cards + exact solver reductions [eg=13+egred=1]', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.full), search: { ...OPTIMAL_SEARCH, endgame: { ...OPTIMAL_SEARCH.endgame!, maxCards: 13, reductions: true } } };
    case 'p5t':
      return { label: 'p5t · p4 + persistent transposition table', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.full), search: P5T_SEARCH };
    case 'p5':
      return { label: 'p5 · p4 + persistent table + deeper schedule + pondered node budget', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.full), search: P5_SEARCH };
    case 'p4b':
      return { label: 'p4b · p4a + exact endgame solver', policy: 'value-search', model: model(modelOverride ?? MODEL_NAMES.full), search: P4B_SEARCH };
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
  return { choose: makeChooser(spec.policy, policyCtx, spec.depth ?? 2, Math.random, spec.model, spec.search, spec.dynamic), ctx };
}

/** Deck `index` of a paired deck set – identical to what the simulator deals for that index. */
export function deckOf(setSeed: number, index: number): Uint8Array {
  return shuffledDeckIndices(createRng(deriveSeed(setSeed, index)), REAL_RULES);
}
