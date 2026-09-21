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
import { F_BUST, NUM_RANKS } from './columnTable';
import { compactApply, copyCompact, createCompactState, enumerateMoves, moveHold, moveTarget, STEP, type CompactRules, type CompactState } from './compactGame';
import { TranspositionTable } from './transpositionTable';
import { modelFuture, stateValue, type ValueModel } from './valueModel';
import { computeChainStats } from './chainReadiness';
import { endgameSolverFor, type EndgameSolver, type NextCardPlan } from './endgameSolver';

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
   * Drop root / reply moves that are provably never better under the rules: "STAY lane h, play lane t ≠ h"
   * (a STAY has no effect until a card is placed on the emptied lane, so it can always be postponed to
   * that moment) and any STAY while an empty lane exists. Only when a STAY does not reset the streak.
   */
  readonly pruneDominatedStays?: boolean;
}

export interface EndgameConfig {
  readonly maxCards: number;
  readonly maxExpanded: number;
  readonly ponderExpanded?: number;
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
}

export interface SearchResultV2 {
  /** Value per root move (same order as `moves`) at the completed depth, in utility units. */
  readonly values: Float64Array;
  readonly telemetry: SearchTelemetry;
}

const ABORT: unique symbol = Symbol('search-abort');
const MAX_PLY = 64;
const POW17: number[] = Array.from({ length: NUM_RANKS }, (_, i) => 17 ** i);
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
  private readonly work: CompactState;
  private readonly rootMoves = new Int32Array(64);
  private readonly holdPolicy: 0 | 1 | 2 | 3;
  /** Move-generator mode for "every STAY": 1 = all Hold/target pairs, 3 = without the provably dominated ones. */
  readonly allHolds: 1 | 3;
  /** Values are future points relative to the banked score (linear objectives only). */
  private readonly relative: boolean;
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
  private nodes = 0;
  private chanceNodes = 0;
  private decisionNodes = 0;
  private leafEvals = 0;
  private extensions = 0;

  constructor(
    readonly vm: ValueModel,
    readonly cr: CompactRules,
    readonly cfg: SearchConfig,
  ) {
    this.tt = new TranspositionTable(cfg.ttSizeLog2);
    this.allHolds = cfg.pruneDominatedStays ? 3 : 1;
    this.holdPolicy = cfg.innerHolds === 'ALL' ? this.allHolds : 2;
    this.relative = cfg.relativeValues !== false && vm.profile.linear;
    // The exact solver works with future points, which only equals the objective when it is linear.
    this.endgameSolver = cfg.endgame && vm.profile.linear ? endgameSolverFor(cr) : null;
    this.ponderState = createCompactState(cr.rules.columnCount);
    // Dense index for reachable column codes → compact canonical board keys.
    this.codeIndex = new Int32Array(1024).fill(-1);
    this.codeIndex[0] = 0;
    let k = 1;
    for (const code of cr.table.reachable) this.codeIndex[code] = k++;
    for (let c = 0; c < 1024; c++) if (cr.table.valid[c] && this.codeIndex[c]! < 0) this.codeIndex[c] = k++;
    this.work = createCompactState(cr.rules.columnCount);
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
    let deckKey = 0;
    for (let r = 0; r < NUM_RANKS; r++) deckKey += s.deck[r]! * POW17[r]!;
    // a leaf's value does not depend on the extensions still available on the line that reached it
    const misc = ((depth === 0 ? 0 : Math.min(ext, 3)) << 9) | ((s.holdsUsed > 0 ? 1 : 0) << 8) | (s.holds << 6) | (s.busts << 4) | Math.min(depth, 15);
    const k1 = deckKey * 2048 + misc;
    let k2 = this.boardKey(s.cols) * 64 + (this.cr.streakActive ? Math.min(s.streak, 63) : 0);
    if (!this.vm.profile.linear) k2 = k2 * 512 + Math.min(511, Math.round(s.score / 50));
    const cached = this.tt.get(k1, k2);
    if (cached === cached) return cached; // not NaN
    if (depth === 0) {
      // LEAF (relative values): the learned value of a state does not depend on the path, so it is
      // cached like any other node – transpositions at the horizon are as common as inside the tree,
      // and the leaf evaluation (features + chain model) is 70 % of the search time.
      this.leafEvals++;
      const leaf = modelFuture(this.vm, s.cols, s.deck, s.n, s.holds, s.busts, s.streak, s.score, this.cr);
      this.tt.set(k1, k2, leaf);
      return leaf;
    }

    let sum = 0;
    const n = s.n;
    for (let r = 0; r < NUM_RANKS; r++) {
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
    // A decision node can cost ~50 leaf evaluations (~0.1 ms), so check the clock often.
    if ((++this.nodes & 31) === 0 && (this.nodes > this.nodeLimit || now() > this.deadline)) throw ABORT;
    const buf = this.moveBufs[ply]!;
    // Strategic STAY: shallow reply plies consider every Hold, deeper ones only forced Holds.
    const holdPolicy = ply <= this.cfg.innerHoldsMaxPly ? this.allHolds : this.holdPolicy;
    const k = enumerateMoves(s, r, holdPolicy, this.cr, buf);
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
    const gained = compactApply(s, r, hold, target, this.cr);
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
  search(root: CompactState, r: number, moves: ArrayLike<number>, deadlineMs: number, nodeBudget = this.cfg.nodeBudget, deadlineCeilingMs = deadlineMs): SearchResultV2 {
    const t0 = now();
    this.tt.clear();
    this.nodes = 0;
    this.chanceNodes = 0;
    this.decisionNodes = 0;
    this.leafEvals = 0;
    this.extensions = 0;
    this.deadline = deadlineMs;
    const tactical = this.cfg.tacticalBudgetFactor !== 1 && this.isTactical(root);
    this.nodeLimit = tactical ? nodeBudget * this.cfg.tacticalBudgetFactor : nodeBudget;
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
    for (const depth of order) {
      const iterStart = now();
      if (iterStart > this.deadline) {
        timedOut = true;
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
            break;
          }
        }
        if (nodesSoFar + lastIterNodes * growth > this.nodeLimit) {
          // A genuinely close decision gets one larger budget (the wall-clock deadline still rules).
          if (conf && !boosted && gap <= conf.closeGap && conf.closeBoost > 1) {
            boosted = true;
            this.closeBoosts++;
            this.nodeLimit *= conf.closeBoost;
            if (nodesSoFar + lastIterNodes * growth > this.nodeLimit) {
              timedOut = true;
              break;
            }
          } else {
            timedOut = true;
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
    for (let r = 0; r < NUM_RANKS; r++) {
      const k = s.deck[r]!;
      if (k === 0) continue;
      let safe = false;
      for (let c = 0; c < s.cols.length && !safe; c++) if (s.cols[c] === 0 || !(T.flags[s.cols[c]! * NUM_RANKS + r]! & F_BUST)) safe = true;
      if (!safe) stuck += k;
    }
    return s.n > 0 && stuck / s.n >= 0.15;
  }

  /** Deterministic best move for simulations (node budget, no clock). Ties keep enumeration order. */
  chooseForSimulation(s: CompactState, r: number): number {
    const k = enumerateMoves(s, r, this.allHolds, this.cr, this.rootMoves);
    if (k === 1) return this.ponder(s, r, this.rootMoves[0]!);
    const moves = this.rootMoves.subarray(0, k);
    const exact = this.solveEndgame(s, r, moves, Infinity);
    if (exact) {
      let bi = 0;
      for (let i = 1; i < k; i++) if (exact[i]! > exact[bi]!) bi = i;
      return this.ponder(s, r, moves[bi]!);
    }
    return this.ponder(s, r, this.chooseBySearch(s, r, moves, k));
  }

  /**
   * Exact values (expected FINAL score per move) from the endgame solver, or null when the position is
   * outside its range / the objective is not linear / the solve did not finish within its budget.
   */
  solveEndgame(s: CompactState, r: number, moves: ArrayLike<number>, deadlineMs: number): Float64Array | null {
    const eg = this.cfg.endgame;
    if (!eg || !this.endgameSolver || s.n + 1 > eg.maxCards) return null;
    this.endgameStats.decisions++;
    const res = this.endgameSolver.solve(s, r, moves, deadlineMs, eg.maxExpanded);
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
    return this.endgameSolver.planNextCard(s, (st, r, out) => enumerateMoves(st, r, this.allHolds, this.cr, out), deadlineMs);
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

  private chooseBySearch(s: CompactState, r: number, moves: Int32Array, k: number): number {
    const res = this.search(s, r, moves, Infinity, this.cfg.nodeBudget);
    if (res.telemetry.depth === 0) {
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
    let best = 0;
    for (let i = 1; i < k; i++) if (res.values[i]! > res.values[best]!) best = i;
    return moves[best]!;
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
    const v = stateValue(this.vm, s, this.cr, STEP.gameOver);
    if (hold >= 0) s.cols[hold] = savedHold;
    s.cols[target] = savedTarget;
    s.holds = holds;
    s.holdsUsed = holdsUsed;
    s.busts = busts;
    s.streak = streak;
    s.score = score;
    return v;
  }

  /** True when the card busts in every column (used by callers for telemetry / reasons). */
  allPlaysBust(s: CompactState, r: number): boolean {
    const T = this.cr.table;
    for (let c = 0; c < s.cols.length; c++) if (!(T.flags[s.cols[c]! * NUM_RANKS + r]! & F_BUST)) return false;
    return true;
  }
}

export function createSearchV2(vm: ValueModel, cr: CompactRules, cfg: SearchConfig = DEFAULT_LIVE_SEARCH): SearchV2 {
  return new SearchV2(vm, cr, cfg);
}
