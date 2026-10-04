/**
 * Monte-Carlo simulator. Plays complete shuffled 52-card games with a policy
 * and aggregates statistics. Uses the allocation-free compact model, which
 * tests/compactGame.test.ts proves equivalent to the real game engine.
 *
 * Runs in Node (npm run sim / tune / bench), in tests, and inside Web Workers
 * for the in-app Simulation Lab.
 */

import type { GameState, Rank } from '../types/game';
import { GAME_RULES, type GameRules } from '../config/gameRules';
import { STRATEGY_WEIGHTS, type StrategyWeights } from '../config/strategyWeights';
import { createRng, deriveSeed, rankAt, rankIndex, shuffledDeckIndices } from './cards';
import { F_BUST, F_T21, F_T5, F_T521, F_T777, RANK_STRIDE } from './columnTable';
import { makeEvalContext, type EvalContext } from './boardEvaluator';
import { pickExpert, type DynamicRules } from './dynamicMode';
import {
  compactApply,
  compactFromGame,
  copyCompact,
  createCompactState,
  encodeMove,
  enumerateMoves,
  moveHold,
  moveTarget,
  STEP,
  type CompactRules,
  type CompactState,
} from './compactGame';
import { chooseMoveFast } from './strategyEngineFast';
import { chooseMoveExpectimax } from './strategyEngineExpectimax';
import { chooseMoveValueD1, chooseMoveValueGreedy, loadValueModel, type ValueModelData } from './valueModel';
import { createSearchV2, DEFAULT_SIM_SEARCH, SEARCH_COUNTERS, type SearchConfig } from './strategyEngineV2';
import { laneRuleCounterSnapshot } from './laneRules';
import { rolloutTieCounterSnapshot } from './rolloutTieBreak';
import { applyCard, createInitialState } from './gameEngine';
import { recommendMove, type RecommendOptions } from './strategyEngine';

/**
 * Every per-thread engine counter the simulation reports as a difference (phase 14 lane-rule fires, phase 15 rollout
 * tie-breaks). The key sets are disjoint (lane rules: a1 … pastGate; tie-break: roll*).
 */
export function engineCounterSnapshot(): Record<string, number> {
  return { ...laneRuleCounterSnapshot(), ...rolloutTieCounterSnapshot() };
}

/**
 * 'expectimax-live' = iterative deepening + root pruning exactly as the V1 live UI (minus the time cap).
 * 'value-greedy'    = one-ply greedy over a learned value model (needs SimConfig.model).
 * 'value-search'    = the V2 search (expectimax over the value model, fixed depth schedule; needs model).
 */
export type PolicyId = 'fast' | 'expectimax' | 'expectimax-live' | 'greedy' | 'random' | 'value-greedy' | 'value-d1' | 'value-search' | 'dynamic';

/** One expert of a dynamic policy (any ordinary policy configuration). */
export interface ExpertSpec {
  readonly policy: Exclude<PolicyId, 'dynamic'>;
  readonly depth?: number;
  readonly model?: ValueModelData;
  readonly search?: SearchConfig;
}
/** DYNAMIC mode: expert 0 by default, another expert in the regimes listed (see dynamicMode.ts). */
export interface DynamicSpec {
  readonly experts: readonly ExpertSpec[];
  readonly rules: DynamicRules;
}

export interface SimConfig {
  readonly games: number;
  readonly seed: number;
  readonly policy: PolicyId;
  readonly weights?: StrategyWeights;
  /** The rules the game is SCORED with. */
  readonly rules?: GameRules;
  /** The rules the POLICY decides with (default: the same as `rules`). */
  readonly policyRules?: GameRules;
  /** Learned value model for the value-* policies. */
  readonly model?: ValueModelData;
  /** value-search: search configuration (depth schedule / node budget). */
  readonly search?: SearchConfig;
  /** policy 'dynamic': the experts and the (regime → expert) rules. */
  readonly dynamic?: DynamicSpec;
  /** Expectimax depth (fixed, no time limit – reproducible). */
  readonly depth?: number;
  /** First game index (for splitting a run across workers). */
  readonly startIndex?: number;
  /** Keep a per-game record (RECORD_FIELDS) for top/bottom-game analysis. */
  readonly keepRecords?: boolean;
  /**
   * Explicit decks (rank indices 0–9, 52 per deck) instead of the seeded stream: game g plays decks[startIndex + g].
   * Used for a pre-generated, hashed test set. The POLICY never sees this array – only the dealt card and its state.
   */
  readonly decks?: readonly (readonly number[])[];
  /**
   * Opponent modelling (Triumph head-to-head study): after the policy has decided, with this probability the move is
   * replaced by a uniformly random plain placement (no STAY) – a "human slip". Drawn from the per-game policy RNG, so
   * runs stay reproducible and independent of the thread split. 0 / absent = the policy exactly.
   */
  readonly mistakeRate?: number;
  /**
   * Phase 14: keep a replay of every game – the dealt order and the move code chosen for every card – in
   * `SimAccumulator.replays`, so the exact games of a benchmark can be re-scored independently.
   */
  readonly keepReplays?: boolean;
}

/** One recorded game: deck index, the dealt order (rank indices, only the cards actually played) and one move code per card. */
export interface GameReplay {
  readonly index: number;
  readonly cards: number[];
  readonly moves: number[];
}

export interface GameResult {
  score: number;
  busts: number;
  holdsUsed: number;
  cardsProcessed: number;
  completed: boolean;
  perfect: boolean;
  twentyOnes: number;
  threeSevens: number;
  fiveCards: number;
  fiveCard21s: number;
  longestStreak: number;
  /** Score composition by source (so we can see where high-scoring games get their points). */
  pts21: number;
  pts777: number;
  ptsFive: number;
  ptsFive21: number;
  ptsStreak: number;
  ptsPerfect: number;
  /** Chain structure: scoring events, how many stood alone, and completed chains by length. */
  scoringEvents: number;
  isolatedScores: number;
  chains2: number;
  chains3: number;
  chains4plus: number;
  /** chains4plus split: exactly four, and five or more consecutive scoring cards. */
  chains4: number;
  chains5plus: number;
  /** Streak bonus attached to each hand type, and how many hands of each type scored ALONE (chain of 1): [21, 777, five-card, five-card 21]. */
  handsByType: [number, number, number, number];
  bonusByType: [number, number, number, number];
  isolatedByType: [number, number, number, number];
  /** Σ cards remaining (incl. the incoming card) at each Hold – for "when is STAY used". */
  holdCardsRemainingSum: number;
  /**
   * CARD FLOW – where the 52 cards went: into a lane that then cleared by scoring (scored – counted on the clear
   * itself, whatever the clear paid), into a lane that busted (busted, the busting card included), out of the game
   * with a STAY (held), or still sitting in a lane when the deck (or the lives) ran out (stranded). Every card
   * processed is in exactly one of the four: scored + busted + held + stranded = cardsProcessed, and the cards
   * never dealt (the game ended on the last bust) make up the rest of the deck.
   */
  cardsScored: number;
  cardsBusted: number;
  cardsHeld: number;
  cardsStranded: number;
  /** Busts chosen although a non-busting play or STAY-then-play existed (a safety violation). */
  avoidableBusts: number;
  /** Busts where every legal action busted (locally unavoidable). */
  unavoidableBusts: number;
  /** Card number (1–52) of the first bust, 0 when none. */
  firstBustCard: number;
  /** Policy decision time: total and maximum per game, in microseconds (wall clock of the chooser). */
  decisionUs: number;
  maxDecisionUs: number;
  /** Decisions answered by the one-ply fallback because the search did not complete depth 1. */
  fallbacks: number;
  /** The game threw (engine error) – it is recorded, never silently dropped. */
  failed: boolean;
}

/**
 * Per-game record layout (Int32 per field) kept when SimConfig.keepRecords is set. New fields are only ever
 * APPENDED: saved files carry their own `recordFields`, and readers of saved records must take the stride from
 * that list (see savedRecords), never from the current RECORD_SIZE – files in sim-results/ were saved with 12, 17,
 * 19 or 26 fields per game.
 */
export const RECORD_FIELDS = [
  'score',
  'busts',
  'holds',
  'cards',
  'n21',
  'n777',
  'n5',
  'n521',
  'longestStreak',
  'ptsStreak',
  'completed',
  'perfect',
  'scoringEvents',
  'isolated',
  'chains2',
  'chains3',
  'chains4plus',
  'chains4',
  'chains5plus',
  'avoidableBusts',
  'unavoidableBusts',
  'firstBustCard',
  'decisionUs',
  'maxDecisionUs',
  'fallbacks',
  'failed',
  // card flow (appended in phase 11; files written before have at most the 26 fields above)
  'cardsScored',
  'cardsStranded',
  'cardsHeld',
  'cardsBusted',
] as const;
export const RECORD_SIZE = RECORD_FIELDS.length;
export type RecordField = (typeof RECORD_FIELDS)[number];

/** Read access to per-game records SAVED in a results file, using the FILE's own field list as the layout. */
export interface SavedRecords {
  readonly fields: readonly string[];
  /** Ints per game = the file's recordFields.length (not the current RECORD_SIZE). */
  readonly stride: number;
  readonly games: number;
  has(field: string): boolean;
  /** Column index of a field; throws when the file does not carry it. */
  col(field: string): number;
  /** One field of one game; throws a RangeError when `game` is not an integer in 0 … games − 1. */
  get(game: number, field: string): number;
  /** One field for every game. */
  column(field: string): number[];
}

/**
 * Wrap saved per-game records (`recordFields` + flat `records` of a pairedBenchmark / simulate --records file).
 * Old files store fewer fields per game, so the stride always comes from the file. `what` names the source in errors.
 */
export function savedRecords(
  recordFields: readonly string[] | null | undefined,
  records: ArrayLike<number> | null | undefined,
  what = 'saved records',
): SavedRecords {
  if (!recordFields || recordFields.length === 0) throw new Error(`${what}: no recordFields (saved without per-game records?)`);
  if (!records) throw new Error(`${what}: no per-game records`);
  const fields = recordFields;
  const stride = fields.length;
  if (records.length % stride !== 0) {
    throw new Error(`${what}: ${records.length} record values is not a multiple of the file's ${stride} recordFields`);
  }
  const index = new Map<string, number>();
  fields.forEach((f, i) => index.set(f, i));
  const col = (field: string): number => {
    const i = index.get(field);
    if (i === undefined) throw new Error(`${what}: record field "${field}" missing (the file has ${stride} fields: ${fields.join(', ')})`);
    return i;
  };
  const games = records.length / stride;
  const base = (game: number): number => {
    if (!Number.isInteger(game) || game < 0 || game >= games) {
      throw new RangeError(`${what}: game ${game} is out of range (the records hold ${games} games: 0 … ${games - 1})`);
    }
    return game * stride;
  };
  return {
    fields,
    stride,
    games,
    has: (field) => index.has(field),
    col,
    get: (game, field) => records[base(game) + col(field)]!,
    column: (field) => {
      const c = col(field);
      return Array.from({ length: games }, (_, g) => records[g * stride + c]!);
    },
  };
}

export type Chooser = (s: CompactState, r: number) => number;

const RANDOM_BUF = new Int32Array(64);
const MISTAKE_BUF = new Int32Array(64);

export function makeChooser(
  policy: PolicyId,
  ctx: EvalContext,
  depth = 2,
  rng: () => number = Math.random,
  model?: ValueModelData,
  search?: SearchConfig,
  dynamic?: DynamicSpec,
): Chooser {
  switch (policy) {
    case 'dynamic': {
      if (!dynamic || dynamic.experts.length === 0) throw new Error('policy "dynamic" needs experts');
      const experts = dynamic.experts.map((e) => makeChooser(e.policy, ctx, e.depth ?? depth, rng, e.model, e.search));
      const rules = dynamic.rules;
      return (s, r) => experts[pickExpert(rules, s, ctx.cr)]!(s, r);
    }
    case 'fast':
      return (s, r) => chooseMoveFast(s, r, ctx);
    case 'expectimax':
      return (s, r) => chooseMoveExpectimax(s, r, ctx, depth);
    case 'expectimax-live':
      return (s, r) => chooseMoveExpectimax(s, r, ctx, depth, true);
    case 'value-greedy': {
      if (!model) throw new Error('value-greedy needs a value model');
      const vm = loadValueModel(model);
      return (s, r) => chooseMoveValueGreedy(s, r, vm, ctx.cr);
    }
    case 'value-d1': {
      if (!model) throw new Error('value-d1 needs a value model');
      const vm = loadValueModel(model);
      return (s, r) => chooseMoveValueD1(s, r, vm, ctx.cr);
    }
    case 'value-search': {
      if (!model) throw new Error('value-search needs a value model');
      const searcher = createSearchV2(loadValueModel(model), ctx.cr, search ?? DEFAULT_SIM_SEARCH);
      return (s, r) => searcher.chooseForSimulation(s, r);
    }
    case 'random':
      // Uniformly random plain play (never Holds) – a floor baseline.
      return (s, r) => {
        const k = enumerateMoves(s, r, 0, ctx.cr, RANDOM_BUF);
        return RANDOM_BUF[Math.floor(rng() * k)]!;
      };
    case 'greedy':
      // Naive baseline: the column whose total gets closest to 21 without busting; Hold only if forced.
      return (s, r) => {
        const T = ctx.cr.table;
        let best = -1;
        let bestTotal = -1;
        for (let c = 0; c < s.cols.length; c++) {
          const i = s.cols[c]! * RANK_STRIDE + r;
          if (T.flags[i]! & F_BUST) continue;
          const nc = T.next[i]!;
          const total = nc === 0 ? 21 : T.total[nc]!;
          if (total > bestTotal) {
            bestTotal = total;
            best = c;
          }
        }
        if (best >= 0) return encodeMove(-1, best);
        // Forced: every column busts. Hold (or bust) the highest column.
        let h = 0;
        for (let c = 1; c < s.cols.length; c++) if (T.total[s.cols[c]!]! > T.total[s.cols[h]!]!) h = c;
        return s.holds > 0 ? encodeMove(h, h) : encodeMove(-1, h);
      };
  }
}

export function resetCompactForNewGame(s: CompactState, rules: GameRules): void {
  s.cols.fill(0);
  s.deck.fill(0);
  let n = 0;
  for (let r = 0; r < rules.deckComposition.length; r++) {
    s.deck[r] = rules.deckComposition[r]!;
    n += s.deck[r]!;
  }
  s.n = n;
  s.holds = rules.maxHolds;
  s.holdsUsed = 0;
  s.busts = 0;
  s.streak = 0;
  s.score = 0;
}

/** Play one game on a given deck order with a chooser. `onStep` sees each decision (optional). */
/**
 * Can card `r` be played without busting? True when some lane takes it safely, or a STAY is left (a STAY empties
 * a lane and the card starts it – never a bust). With no STAY left and every lane busting, a bust is locally
 * unavoidable.
 */
export function nonBustingActionExists(s: CompactState, r: number, cr: CompactRules): boolean {
  const T = cr.table;
  for (let c = 0; c < s.cols.length; c++) if (!(T.flags[s.cols[c]! * RANK_STRIDE + r]! & F_BUST)) return true;
  if (s.holds <= 0) return false;
  for (let c = 0; c < s.cols.length; c++) if (s.cols[c] !== 0) return true;
  return false;
}

export function simulateGame(
  order: Uint8Array,
  choose: Chooser,
  ctx: EvalContext,
  s: CompactState = createCompactState(ctx.cr.rules.columnCount),
  onStep?: (r: number, move: number, s: CompactState) => void,
): GameResult {
  const cr = ctx.cr;
  resetCompactForNewGame(s, cr.rules);
  const res: GameResult = {
    score: 0,
    busts: 0,
    holdsUsed: 0,
    cardsProcessed: 0,
    completed: false,
    perfect: false,
    twentyOnes: 0,
    threeSevens: 0,
    fiveCards: 0,
    fiveCard21s: 0,
    longestStreak: 0,
    pts21: 0,
    pts777: 0,
    ptsFive: 0,
    ptsFive21: 0,
    ptsStreak: 0,
    ptsPerfect: 0,
    scoringEvents: 0,
    isolatedScores: 0,
    chains2: 0,
    chains3: 0,
    chains4plus: 0,
    chains4: 0,
    chains5plus: 0,
    handsByType: [0, 0, 0, 0],
    bonusByType: [0, 0, 0, 0],
    isolatedByType: [0, 0, 0, 0],
    holdCardsRemainingSum: 0,
    cardsScored: 0,
    cardsBusted: 0,
    cardsHeld: 0,
    cardsStranded: 0,
    avoidableBusts: 0,
    unavoidableBusts: 0,
    firstBustCard: 0,
    decisionUs: 0,
    maxDecisionUs: 0,
    fallbacks: 0,
    failed: false,
  };
  const rules = cr.rules;
  const T = cr.table;
  const laneCards = new Int32Array(s.cols.length);
  const fallbacksBefore = SEARCH_COUNTERS.fallbacks;
  let chain = 0; // length of the scoring chain currently alive
  let lastType = 0; // hand type of the most recent scoring card (0 = 21, 1 = 777, 2 = five-card, 3 = five-card 21)
  const closeChain = () => {
    if (chain === 1) {
      res.isolatedScores++;
      res.isolatedByType[lastType]!++;
    } else if (chain === 2) res.chains2++;
    else if (chain === 3) res.chains3++;
    else if (chain >= 4) {
      res.chains4plus++;
      if (chain === 4) res.chains4++;
      else res.chains5plus++;
    }
    chain = 0;
  };
  for (let i = 0; i < order.length; i++) {
    const r = order[i]!;
    s.deck[r]!--;
    s.n--;
    const t0 = now();
    const m = choose(s, r);
    const us = Math.round((now() - t0) * 1000);
    res.decisionUs += us;
    if (us > res.maxDecisionUs) res.maxDecisionUs = us;
    if (moveHold(m) >= 0) res.holdCardsRemainingSum += s.n + 1;
    // safety accounting BEFORE the move is applied: did the chosen action bust, and did a non-busting one exist?
    const hold = moveHold(m);
    const tgt = moveTarget(m);
    if (T.flags[(hold === tgt ? 0 : s.cols[tgt]!) * RANK_STRIDE + r]! & F_BUST) {
      if (nonBustingActionExists(s, r, cr)) res.avoidableBusts++;
      else res.unavoidableBusts++;
      if (res.firstBustCard === 0) res.firstBustCard = i + 1;
    }
    compactApply(s, r, hold, tgt, cr);
    {
      // CARD FLOW, from the move's own outcome (STEP). laneCards[c] = cards in lane c not yet accounted for.
      // A STAY throws the held lane's cards away; the card then lands in the (possibly emptied) target lane.
      if (hold >= 0) {
        res.cardsHeld += laneCards[hold]!;
        laneCards[hold] = 0;
      }
      if (STEP.bust) {
        // the lane's cards AND the busting card are lost (under bustClearsColumn = false the dead lane stays on the
        // board, but its cards are already counted here and every later card on it busts again)
        res.cardsBusted += laneCards[tgt]! + 1;
        laneCards[tgt] = 0;
      } else if (STEP.scored) {
        // a scoring clear, whatever it paid (a rule variant may pay 0 for a hand and still clear the lane)
        res.cardsScored += laneCards[tgt]! + 1;
        laneCards[tgt] = 0;
      } else laneCards[tgt]!++;
    }
    if (onStep) onStep(r, m, s);
    res.cardsProcessed = i + 1;
    if (s.streak > res.longestStreak) res.longestStreak = s.streak;
    if (STEP.scored) {
      chain++;
      res.scoringEvents++;
    } else if (chain > 0 && s.streak === 0) {
      closeChain();
    }
    if (STEP.scored) {
      const f = STEP.flags;
      if (f & F_T21) {
        res.twentyOnes++;
        res.pts21 += rules.score21;
      }
      if (f & F_T777) {
        res.threeSevens++;
        res.pts777 += rules.scoreThreeSevens;
      }
      if (f & F_T5) {
        res.fiveCards++;
        res.ptsFive += rules.scoreFiveCard;
      }
      if (f & F_T521) {
        res.fiveCard21s++;
        res.ptsFive21 += rules.scoreFiveCard21;
      }
      res.ptsStreak += STEP.streakBonus;
      // the highest award names the hand (a 7-7-7 is also a 21, a five-card 21 also a five-card hand)
      lastType = f & F_T521 ? 3 : f & F_T5 ? 2 : f & F_T777 ? 1 : 0;
      res.handsByType[lastType]!++;
      res.bonusByType[lastType]! += STEP.streakBonus;
    }
    res.ptsPerfect += STEP.perfectBonus;
    if (STEP.gameOver) break;
  }
  // cards still in a lane when the deck ran out (or the lives did) scored nothing
  for (let c = 0; c < laneCards.length; c++) res.cardsStranded += laneCards[c]!;
  closeChain();
  res.fallbacks = SEARCH_COUNTERS.fallbacks - fallbacksBefore;
  res.score = s.score;
  res.busts = s.busts;
  res.holdsUsed = s.holdsUsed;
  res.completed = res.cardsProcessed === order.length && s.busts < cr.maxLives;
  res.perfect = res.completed && s.busts === 0;
  return res;
}

// ---------------------------------------------------------------------------
// Aggregation (mergeable across workers)
// ---------------------------------------------------------------------------

/**
 * Score histogram resolution: exact 1-point bins. Scores at or above this are
 * counted in the last bin (real games score well under 15,000). Constant-size,
 * so a 1,000,000-game run costs the same memory as a 10-game run and the
 * worker → main-thread message stays small.
 */
export const SCORE_HIST_BINS = 32768;

export interface SimAccumulator {
  games: number;
  sumScore: number;
  sumSqScore: number;
  minScore: number;
  maxScore: number;
  gamesWithBust: number;
  sumBusts: number;
  /** Busts the engine chose although a non-busting action existed, and busts where every action busted. */
  sumAvoidableBusts: number;
  sumCardsScored: number;
  sumCardsBusted: number;
  sumCardsHeld: number;
  sumCardsStranded: number;
  sumUnavoidableBusts: number;
  perfect: number;
  completed: number;
  outOfLives: number;
  sumCards: number;
  sumHolds: number;
  sum21: number;
  sum777: number;
  sumFive: number;
  sumFive21: number;
  sumLongestStreak: number;
  sumPts21: number;
  sumPts777: number;
  sumPtsFive: number;
  sumPtsFive21: number;
  sumPtsStreak: number;
  sumPtsPerfect: number;
  sumScoringEvents: number;
  sumIsolated: number;
  sumChains2: number;
  sumChains3: number;
  sumChains4plus: number;
  sumChains4: number;
  sumChains5plus: number;
  sumHandsByType: number[];
  sumBonusByType: number[];
  sumIsolatedByType: number[];
  sumHoldCardsRemaining: number;
  elapsedMs: number;
  decisions: number;
  /** Exact 1-point score histogram (see SCORE_HIST_BINS). */
  hist: Int32Array;
  /** Optional per-game records (RECORD_SIZE ints per game) for top/bottom-game analysis. */
  records: Int32Array | null;
  /** Per-game replays (SimConfig.keepReplays), in game order; absent otherwise. */
  replays?: GameReplay[];
  /** Optional per-thread engine counters summed over the run (phase 14: lane-rule fires; phase 15: rollout tie-breaks), merged by addition. */
  counters?: Record<string, number>;
}

export function newAccumulator(recordCapacity = 0): SimAccumulator {
  return {
    games: 0,
    sumScore: 0,
    sumSqScore: 0,
    minScore: Infinity,
    maxScore: -Infinity,
    gamesWithBust: 0,
    sumBusts: 0,
    sumAvoidableBusts: 0,
    sumUnavoidableBusts: 0,
    sumCardsScored: 0,
    sumCardsBusted: 0,
    sumCardsHeld: 0,
    sumCardsStranded: 0,
    perfect: 0,
    completed: 0,
    outOfLives: 0,
    sumCards: 0,
    sumHolds: 0,
    sum21: 0,
    sum777: 0,
    sumFive: 0,
    sumFive21: 0,
    sumLongestStreak: 0,
    sumPts21: 0,
    sumPts777: 0,
    sumPtsFive: 0,
    sumPtsFive21: 0,
    sumPtsStreak: 0,
    sumPtsPerfect: 0,
    sumScoringEvents: 0,
    sumIsolated: 0,
    sumChains2: 0,
    sumChains3: 0,
    sumChains4plus: 0,
    sumChains4: 0,
    sumChains5plus: 0,
    sumHandsByType: [0, 0, 0, 0],
    sumBonusByType: [0, 0, 0, 0],
    sumIsolatedByType: [0, 0, 0, 0],
    sumHoldCardsRemaining: 0,
    elapsedMs: 0,
    decisions: 0,
    hist: new Int32Array(SCORE_HIST_BINS),
    records: recordCapacity > 0 ? new Int32Array(recordCapacity * RECORD_SIZE) : null,
  };
}

export function accumulate(acc: SimAccumulator, g: GameResult): void {
  if (acc.records && (acc.games + 1) * RECORD_SIZE <= acc.records.length) {
    const o = acc.games * RECORD_SIZE;
    const rec = acc.records;
    rec[o] = g.score;
    rec[o + 1] = g.busts;
    rec[o + 2] = g.holdsUsed;
    rec[o + 3] = g.cardsProcessed;
    rec[o + 4] = g.twentyOnes;
    rec[o + 5] = g.threeSevens;
    rec[o + 6] = g.fiveCards;
    rec[o + 7] = g.fiveCard21s;
    rec[o + 8] = g.longestStreak;
    rec[o + 9] = g.ptsStreak;
    rec[o + 10] = g.completed ? 1 : 0;
    rec[o + 11] = g.perfect ? 1 : 0;
    rec[o + 12] = g.scoringEvents;
    rec[o + 13] = g.isolatedScores;
    rec[o + 14] = g.chains2;
    rec[o + 15] = g.chains3;
    rec[o + 16] = g.chains4plus;
    rec[o + 17] = g.chains4;
    rec[o + 18] = g.chains5plus;
    rec[o + 19] = g.avoidableBusts;
    rec[o + 20] = g.unavoidableBusts;
    rec[o + 21] = g.firstBustCard;
    rec[o + 22] = g.decisionUs;
    rec[o + 23] = g.maxDecisionUs;
    rec[o + 24] = g.fallbacks;
    rec[o + 25] = g.failed ? 1 : 0;
    rec[o + 26] = g.cardsScored;
    rec[o + 27] = g.cardsStranded;
    rec[o + 28] = g.cardsHeld;
    rec[o + 29] = g.cardsBusted;
  }
  acc.sumScoringEvents += g.scoringEvents;
  acc.sumIsolated += g.isolatedScores;
  acc.sumChains2 += g.chains2;
  acc.sumChains3 += g.chains3;
  acc.sumChains4plus += g.chains4plus;
  acc.sumChains4 += g.chains4;
  acc.sumChains5plus += g.chains5plus;
  for (let t = 0; t < 4; t++) {
    acc.sumHandsByType[t]! += g.handsByType[t]!;
    acc.sumBonusByType[t]! += g.bonusByType[t]!;
    acc.sumIsolatedByType[t]! += g.isolatedByType[t]!;
  }
  acc.sumHoldCardsRemaining += g.holdCardsRemainingSum;
  acc.sumPts21 += g.pts21;
  acc.sumPts777 += g.pts777;
  acc.sumPtsFive += g.ptsFive;
  acc.sumPtsFive21 += g.ptsFive21;
  acc.sumPtsStreak += g.ptsStreak;
  acc.sumPtsPerfect += g.ptsPerfect;
  acc.games++;
  acc.sumScore += g.score;
  acc.sumSqScore += g.score * g.score;
  if (g.score < acc.minScore) acc.minScore = g.score;
  if (g.score > acc.maxScore) acc.maxScore = g.score;
  if (g.busts > 0) acc.gamesWithBust++;
  acc.sumBusts += g.busts;
  acc.sumAvoidableBusts += g.avoidableBusts;
  acc.sumUnavoidableBusts += g.unavoidableBusts;
  acc.sumCardsScored += g.cardsScored;
  acc.sumCardsBusted += g.cardsBusted;
  acc.sumCardsHeld += g.cardsHeld;
  acc.sumCardsStranded += g.cardsStranded;
  if (g.perfect) acc.perfect++;
  if (g.completed) acc.completed++;
  else acc.outOfLives++;
  acc.sumCards += g.cardsProcessed;
  acc.sumHolds += g.holdsUsed;
  acc.sum21 += g.twentyOnes;
  acc.sum777 += g.threeSevens;
  acc.sumFive += g.fiveCards;
  acc.sumFive21 += g.fiveCard21s;
  acc.sumLongestStreak += g.longestStreak;
  acc.decisions += g.cardsProcessed;
  acc.hist[Math.min(SCORE_HIST_BINS - 1, Math.max(0, Math.round(g.score)))]!++;
}

export function mergeAccumulators(parts: readonly SimAccumulator[]): SimAccumulator {
  const allRecords = parts.length > 0 && parts.every((p) => p.records !== null);
  const out = newAccumulator(allRecords ? parts.reduce((n, p) => n + p.games, 0) : 0);
  if (parts.length > 0 && parts.every((p) => p.replays)) out.replays = parts.flatMap((p) => p.replays!);
  let recOffset = 0;
  for (const p of parts) {
    if (allRecords && out.records && p.records) {
      out.records.set(p.records.subarray(0, p.games * RECORD_SIZE), recOffset);
      recOffset += p.games * RECORD_SIZE;
    }
    out.sumPts21 += p.sumPts21;
    out.sumPts777 += p.sumPts777;
    out.sumPtsFive += p.sumPtsFive;
    out.sumPtsFive21 += p.sumPtsFive21;
    out.sumPtsStreak += p.sumPtsStreak;
    out.sumPtsPerfect += p.sumPtsPerfect;
    out.sumScoringEvents += p.sumScoringEvents;
    out.sumIsolated += p.sumIsolated;
    out.sumChains2 += p.sumChains2;
    out.sumChains3 += p.sumChains3;
    out.sumChains4plus += p.sumChains4plus;
    out.sumChains4 += p.sumChains4;
    out.sumChains5plus += p.sumChains5plus;
    for (let t = 0; t < 4; t++) {
      out.sumHandsByType[t]! += p.sumHandsByType[t]!;
      out.sumBonusByType[t]! += p.sumBonusByType[t]!;
      out.sumIsolatedByType[t]! += p.sumIsolatedByType[t]!;
    }
    out.sumHoldCardsRemaining += p.sumHoldCardsRemaining;
    out.games += p.games;
    out.sumScore += p.sumScore;
    out.sumSqScore += p.sumSqScore;
    out.minScore = Math.min(out.minScore, p.minScore);
    out.maxScore = Math.max(out.maxScore, p.maxScore);
    out.gamesWithBust += p.gamesWithBust;
    out.sumBusts += p.sumBusts;
    out.sumAvoidableBusts += p.sumAvoidableBusts;
    out.sumUnavoidableBusts += p.sumUnavoidableBusts;
    out.sumCardsScored += p.sumCardsScored;
    out.sumCardsBusted += p.sumCardsBusted;
    out.sumCardsHeld += p.sumCardsHeld;
    out.sumCardsStranded += p.sumCardsStranded;
    out.perfect += p.perfect;
    out.completed += p.completed;
    out.outOfLives += p.outOfLives;
    out.sumCards += p.sumCards;
    out.sumHolds += p.sumHolds;
    out.sum21 += p.sum21;
    out.sum777 += p.sum777;
    out.sumFive += p.sumFive;
    out.sumFive21 += p.sumFive21;
    out.sumLongestStreak += p.sumLongestStreak;
    out.elapsedMs = Math.max(out.elapsedMs, p.elapsedMs);
    out.decisions += p.decisions;
    const h = out.hist;
    const ph = p.hist;
    for (let i = 0; i < h.length; i++) h[i]! += ph[i]!;
    if (p.counters) {
      out.counters ??= {};
      for (const [key, v] of Object.entries(p.counters)) out.counters[key] = (out.counters[key] ?? 0) + v;
    }
  }
  return out;
}

export interface SimStats {
  games: number;
  meanScore: number;
  medianScore: number;
  stdDevScore: number;
  /** 95 % confidence half-width of the mean. */
  meanCi95: number;
  maxScore: number;
  minScore: number;
  p1Score: number;
  p5Score: number;
  p10Score: number;
  p25Score: number;
  p75Score: number;
  p90Score: number;
  p95Score: number;
  p99Score: number;
  /** Fraction of games scoring at least each threshold. */
  atLeast: readonly { threshold: number; rate: number }[];
  /** Average points per game by source. */
  composition: {
    normal21: number;
    threeSevens: number;
    fiveCard: number;
    fiveCard21: number;
    streak: number;
    perfectDeck: number;
  };
  /** Fraction of games with at least one bust. */
  bustRate: number;
  avgBusts: number;
  /** Busts per game the engine chose although a safe action existed – the number a "never bust avoidably" policy must drive to 0. */
  avgAvoidableBusts: number;
  avgUnavoidableBusts: number;
  /** Card flow per game: scored / busted / held (STAY) / stranded at the end. */
  avgCardsScored: number;
  avgCardsBusted: number;
  avgCardsHeld: number;
  avgCardsStranded: number;
  perfectRate: number;
  /** Fraction of games that reached the end of the deck (did not run out of lives). */
  completionRate: number;
  /** Average fraction of the deck processed. */
  avgDeckProcessed: number;
  avgHoldsUsed: number;
  avg21s: number;
  avgFiveCards: number;
  avgFiveCard21s: number;
  avgThreeSevens: number;
  avgLongestStreak: number;
  /** Chain quality. */
  avgScoringEvents: number;
  avgChains2: number;
  avgChains3: number;
  avgChains4plus: number;
  avgChains4: number;
  avgChains5plus: number;
  /**
   * Special hands inside chains, per hand type [21, 777, five-card, five-card 21]:
   * average streak bonus attached to one hand of that type, and the share of those hands that scored alone.
   */
  streakBonusPerHand: number[];
  isolatedShareByHand: number[];
  /** Average card number (1…52) at which STAY was used. */
  avgStayCardNumber: number;
  /** Share of scoring events that stood alone (not part of a 2+ chain). */
  isolatedScoringShare: number;
  /** (base + streak points) / scoring events. */
  pointsPerScoringEvent: number;
  /** Average cards remaining (incl. the incoming card) when a Hold was used. */
  avgCardsRemainingAtHold: number;
  elapsedMs: number;
  gamesPerSecond: number;
}

/** Rate of games scoring ≥ threshold (0 when the threshold was not tabulated). */
export function rateAtLeast(stats: Pick<SimStats, 'atLeast'>, threshold: number): number {
  return stats.atLeast.find((t) => t.threshold === threshold)?.rate ?? 0;
}

/** Nearest-rank quantile from the histogram: the smallest score s with count(≤ s) ≥ ceil(p·n). */
export function histQuantile(hist: Int32Array, n: number, p: number): number {
  if (n <= 0) return 0;
  const target = Math.max(1, Math.ceil(p * n));
  let cum = 0;
  for (let i = 0; i < hist.length; i++) {
    cum += hist[i]!;
    if (cum >= target) return i;
  }
  return hist.length - 1;
}

export const SCORE_THRESHOLDS = [7000, 8000, 8500, 9000, 9500, 10000, 10500, 11000, 12000] as const;

/** Fraction of games scoring ≥ threshold, from the histogram. */
export function histAtLeast(hist: Int32Array, n: number, threshold: number): number {
  if (n <= 0) return 0;
  let c = 0;
  for (let i = Math.max(0, Math.ceil(threshold)); i < hist.length; i++) c += hist[i]!;
  return c / n;
}

export function finalizeStats(acc: SimAccumulator, deckSize = 52): SimStats {
  const n = Math.max(1, acc.games);
  const mean = acc.sumScore / n;
  const variance = Math.max(0, acc.sumSqScore / n - mean * mean);
  const sd = Math.sqrt(variance);
  return {
    games: acc.games,
    meanScore: mean,
    medianScore: histQuantile(acc.hist, acc.games, 0.5),
    stdDevScore: sd,
    meanCi95: (1.96 * sd) / Math.sqrt(n),
    maxScore: acc.games ? acc.maxScore : 0,
    minScore: acc.games ? acc.minScore : 0,
    p1Score: histQuantile(acc.hist, acc.games, 0.01),
    p5Score: histQuantile(acc.hist, acc.games, 0.05),
    p10Score: histQuantile(acc.hist, acc.games, 0.1),
    p25Score: histQuantile(acc.hist, acc.games, 0.25),
    p75Score: histQuantile(acc.hist, acc.games, 0.75),
    p90Score: histQuantile(acc.hist, acc.games, 0.9),
    p95Score: histQuantile(acc.hist, acc.games, 0.95),
    p99Score: histQuantile(acc.hist, acc.games, 0.99),
    atLeast: SCORE_THRESHOLDS.map((threshold) => ({ threshold, rate: histAtLeast(acc.hist, acc.games, threshold) })),
    composition: {
      normal21: acc.sumPts21 / n,
      threeSevens: acc.sumPts777 / n,
      fiveCard: acc.sumPtsFive / n,
      fiveCard21: acc.sumPtsFive21 / n,
      streak: acc.sumPtsStreak / n,
      perfectDeck: acc.sumPtsPerfect / n,
    },
    bustRate: acc.gamesWithBust / n,
    avgBusts: acc.sumBusts / n,
    avgAvoidableBusts: acc.sumAvoidableBusts / n,
    avgUnavoidableBusts: acc.sumUnavoidableBusts / n,
    avgCardsScored: acc.sumCardsScored / n,
    avgCardsBusted: acc.sumCardsBusted / n,
    avgCardsHeld: acc.sumCardsHeld / n,
    avgCardsStranded: acc.sumCardsStranded / n,
    perfectRate: acc.perfect / n,
    completionRate: acc.completed / n,
    avgDeckProcessed: acc.sumCards / n / deckSize,
    avgHoldsUsed: acc.sumHolds / n,
    avg21s: acc.sum21 / n,
    avgFiveCards: acc.sumFive / n,
    avgFiveCard21s: acc.sumFive21 / n,
    avgThreeSevens: acc.sum777 / n,
    avgLongestStreak: acc.sumLongestStreak / n,
    avgScoringEvents: acc.sumScoringEvents / n,
    avgChains2: acc.sumChains2 / n,
    avgChains3: acc.sumChains3 / n,
    avgChains4plus: acc.sumChains4plus / n,
    avgChains4: acc.sumChains4 / n,
    avgChains5plus: acc.sumChains5plus / n,
    streakBonusPerHand: acc.sumHandsByType.map((count, t) => (count > 0 ? acc.sumBonusByType[t]! / count : 0)),
    isolatedShareByHand: acc.sumHandsByType.map((count, t) => (count > 0 ? acc.sumIsolatedByType[t]! / count : 0)),
    avgStayCardNumber: acc.sumHolds > 0 ? deckSize + 1 - acc.sumHoldCardsRemaining / acc.sumHolds : 0,
    isolatedScoringShare: acc.sumScoringEvents > 0 ? acc.sumIsolated / acc.sumScoringEvents : 0,
    pointsPerScoringEvent:
      acc.sumScoringEvents > 0 ? (acc.sumPts21 + acc.sumPts777 + acc.sumPtsFive + acc.sumPtsFive21 + acc.sumPtsStreak) / acc.sumScoringEvents : 0,
    avgCardsRemainingAtHold: acc.sumHolds > 0 ? acc.sumHoldCardsRemaining / acc.sumHolds : 0,
    elapsedMs: acc.elapsedMs,
    gamesPerSecond: acc.elapsedMs > 0 ? (acc.games * 1000) / acc.elapsedMs : 0,
  };
}

const now: () => number =
  typeof performance !== 'undefined' && typeof performance.now === 'function' ? () => performance.now() : () => Date.now();

/**
 * Run `config.games` games (deck i uses deriveSeed(seed, startIndex + i), so
 * results are independent of how a run is split across workers, and two
 * strategies run with the same seed face exactly the same decks).
 */
export function runSimulation(
  config: SimConfig,
  onProgress?: (done: number, acc: SimAccumulator) => void,
  progressEvery = 1000,
): SimAccumulator {
  const rules = config.rules ?? GAME_RULES;
  const ctx = makeEvalContext(config.weights ?? STRATEGY_WEIGHTS, rules);
  // The rules the POLICY believes may differ from the rules the game is SCORED with
  // (e.g. the pre-discovery engine decides as if streaks paid nothing).
  const policyCtx = config.policyRules ? makeEvalContext(config.weights ?? STRATEGY_WEIGHTS, config.policyRules) : ctx;
  // The policy's own randomness (only the 'random' baseline uses it) is also derived per game
  // index, so a run split across workers gives exactly the same result as a single-threaded one.
  let policyRng: () => number = Math.random;
  const decide = makeChooser(config.policy, policyCtx, config.depth ?? 2, () => policyRng(), config.model, config.search, config.dynamic);
  const mistakeRate = config.mistakeRate ?? 0;
  const choose: Chooser =
    mistakeRate > 0
      ? (st, r) => {
          const m = decide(st, r);
          if (policyRng() >= mistakeRate) return m;
          const k = enumerateMoves(st, r, 0, ctx.cr, MISTAKE_BUF);
          return MISTAKE_BUF[Math.floor(policyRng() * k)]!;
        }
      : decide;
  const s = createCompactState(rules.columnCount);
  const acc = newAccumulator(config.keepRecords ? config.games : 0);
  if (config.keepReplays) acc.replays = [];
  const start = now();
  const countersBefore = engineCounterSnapshot();
  const deck = new Uint8Array(ctx.cr.deckSize);
  const first = config.startIndex ?? 0;
  for (let g = 0; g < config.games; g++) {
    policyRng = createRng(deriveSeed(config.seed ^ 0x5bd1e995, first + g));
    if (config.decks) {
      const d = config.decks[first + g];
      if (!d || d.length !== deck.length) throw new Error(`deck ${first + g} missing or malformed`);
      deck.set(d);
    } else shuffledDeckIndices(createRng(deriveSeed(config.seed, first + g)), rules, deck);
    let result: GameResult;
    const moves: number[] | null = config.keepReplays ? [] : null;
    try {
      result = moves ? simulateGame(deck, choose, ctx, s, (_r, m) => moves.push(m)) : simulateGame(deck, choose, ctx, s);
    } catch (e) {
      // an engine error is a FAILED game: recorded (score 0, failed = 1) so paired runs stay aligned and it is reported
      result = { ...simulateGame(new Uint8Array(0), () => 0, ctx, s), failed: true };
      console.error(`[sim] game ${first + g} failed:`, e instanceof Error ? e.message : e);
    }
    accumulate(acc, result);
    if (moves) acc.replays!.push({ index: first + g, cards: Array.from(deck.subarray(0, moves.length)), moves });
    if (onProgress && (g + 1) % progressEvery === 0) {
      acc.elapsedMs = now() - start;
      onProgress(g + 1, acc);
    }
  }
  acc.elapsedMs = now() - start;
  // phase 14/15: engine counters of this run (this thread); attached only when one ever moved, so plain runs are unchanged
  const countersAfter = engineCounterSnapshot();
  const delta = Object.fromEntries(Object.keys(countersAfter).map((k) => [k, countersAfter[k]! - (countersBefore[k] ?? 0)]));
  if (Object.values(delta).some((v) => v > 0)) acc.counters = delta;
  return acc;
}

export interface RolloutResult {
  readonly move: number;
  readonly meanScore: number;
  /** Mean final score minus the score already banked before this card. */
  readonly meanGain: number;
  readonly ci95: number;
  readonly perfectRate: number;
  readonly bustRate: number;
  readonly samples: number;
}

/**
 * Policy-evaluation referee: for each candidate move with `card`, finish the
 * game `samples` times (remaining cards reshuffled; the SAME shuffles for every
 * candidate) with the given policy, and report the real final score.
 * Independent of the heuristic's own opinion of the position after the move.
 */
export function rolloutEvaluate(
  state: GameState,
  card: Rank,
  moves: readonly number[],
  samples: number,
  config: { policy?: PolicyId; weights?: StrategyWeights; rules?: GameRules; seed?: number; depth?: number } = {},
): RolloutResult[] {
  const rules = config.rules ?? GAME_RULES;
  const ctx = makeEvalContext(config.weights ?? STRATEGY_WEIGHTS, rules);
  const choose = makeChooser(config.policy ?? 'fast', ctx, config.depth ?? 2);
  const root = compactFromGame(state, card, rules);
  const r = rankIndex(card);
  const rest: number[] = [];
  for (let k = 0; k < rules.deckComposition.length; k++) for (let i = 0; i < root.deck[k]!; i++) rest.push(k);
  const order = new Uint8Array(rest.length);
  const s = createCompactState(rules.columnCount);
  const out: RolloutResult[] = [];
  for (const m of moves) {
    let sum = 0;
    let sumSq = 0;
    let perfect = 0;
    let busted = 0;
    for (let i = 0; i < samples; i++) {
      const rng = createRng(deriveSeed(config.seed ?? 12345, i));
      for (let j = 0; j < rest.length; j++) order[j] = rest[j]!;
      for (let j = order.length - 1; j > 0; j--) {
        const x = Math.floor(rng() * (j + 1));
        const t = order[j]!;
        order[j] = order[x]!;
        order[x] = t;
      }
      copyCompact(root, s);
      compactApply(s, r, moveHold(m), moveTarget(m), ctx.cr);
      let over = STEP.gameOver;
      for (let j = 0; j < order.length && !over; j++) {
        const c = order[j]!;
        s.deck[c]!--;
        s.n--;
        const mv = choose(s, c);
        compactApply(s, c, moveHold(mv), moveTarget(mv), ctx.cr);
        over = STEP.gameOver;
      }
      sum += s.score;
      sumSq += s.score * s.score;
      if (s.busts === 0) perfect++;
      if (s.busts > state.bustsUsed) busted++;
    }
    const mean = sum / samples;
    const sd = Math.sqrt(Math.max(0, sumSq / samples - mean * mean));
    out.push({
      move: m,
      meanScore: mean,
      meanGain: mean - state.currentScore,
      ci95: (1.96 * sd) / Math.sqrt(samples),
      perfectRate: perfect / samples,
      bustRate: busted / samples,
      samples,
    });
  }
  return out;
}

/**
 * Auto-simulation of ONE game through the real engine (full GameState with
 * complete action history) – used by the in-app Auto-Sim / replay view.
 */
export function playFullGame(
  seed: number,
  options: RecommendOptions = {},
): { final: GameState; order: Rank[]; decisionMs: number[] } {
  const rules = options.rules ?? GAME_RULES;
  const rng = createRng(seed);
  const order = Array.from(shuffledDeckIndices(rng, rules), (i) => rankAt(i));
  let state = createInitialState(rules);
  const decisionMs: number[] = [];
  for (const card of order) {
    if (state.gameOver) break;
    const rec = recommendMove(state, card, options);
    decisionMs.push(rec.decisionMs);
    const res = applyCard(state, card, rec.move, { recommendedMove: rec.move, reason: rec.reasons[0], decisionTimeMs: rec.decisionMs }, rules);
    if (!res.ok) throw new Error(`Engine produced an illegal move: ${res.error.message}`);
    state = res.state;
  }
  return { final: state, order, decisionMs };
}
