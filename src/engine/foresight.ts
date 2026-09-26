/**
 * PERFECT-FORESIGHT CARD USAGE — the ceiling on "use all 52 cards".
 *
 * Even a player who knows the whole card order in advance cannot always put every card into a lane that
 * clears with points. This module answers, exactly, for one known order:
 *
 *   fullClearPossible(order)          can EVERY card end in a scoring clear (no STAY, no bust, all four lanes
 *                                     empty after the last card)?
 *   maxCardsScored(order, options)    the most cards that can end in a scoring clear, with or without STAYs and
 *                                     with a chosen number of survivable busts.
 *
 * Method: a layered forward dynamic programme over the known order (the template of scripts/clairvoyant.ts).
 * After card i a state is the MULTISET of the four lane codes (lanes are interchangeable, so the codes are sorted)
 * plus the STAYs left and the busts used; its value is the most cards scored so far. Two lines that reach the same
 * state have identical futures, so only the larger value is kept. Moves, lane transitions, clears and busts come
 * from the production rule machinery (enumerateMoves / compactApply / the generated lane table), so the solver
 * follows GAME_RULES exactly.
 *
 * Supported rule sets: 4 lanes and bustClearsColumn = true (GAME_RULES). Every entry point THROWS for other rule sets
 * (see assertSupportedRules) rather than answer for a game it does not model; in particular the ASSUMED alternative
 * "a busted lane stays on the board" (bustClearsColumn = false) is refused.
 *
 * A card counts as SCORED when the placement clears its lane with points: the lane's cards plus the card. Cards
 * thrown away by a STAY, lost in a bust, still sitting in a lane when the deck runs out, or never dealt because a
 * bust ended the game, do not count.
 *
 * Exact reductions (each one validated against an independent brute force in src/tests/fullClear.test.ts):
 *  - Dominance: for the same lanes, a state with at least as many STAYs left, at most as many busts used and at
 *    least as many cards scored can copy every future of the other one, so the other one is dropped.
 *  - Dominated STAYs (enumerateMoves mode 3): "STAY h, play t != h" is never better than playing t now and using
 *    the STAY later; with an empty lane available a STAY is never needed. The proof in compactGame.ts is about
 *    points but holds move-for-move for card counts (scored cards are identical along the emulating line).
 *  - Bound pruning: scored cards never un-score, so every value reached is achievable. A state whose value plus
 *    the cards in its lanes plus the cards still to come cannot beat the best achievable count is dropped.
 *  - Loss budget: cards thrown away (STAY, bust) never come back, so a pass that allows at most k lost cards finds
 *    the optimum whenever it is ≥ N − k (maxCardsScored deepens k, or starts at the proving k for a known bound).
 */

import { GAME_RULES, type GameRules } from '../config/gameRules';
import { F_BUST, NUM_RANKS } from './columnTable';
import { compactApply, createCompactState, enumerateMoves, getCompactRules, moveHold, moveTarget, STEP, type CompactRules } from './compactGame';

// ---------------------------------------------------------------------------
// Lane-multiset indexing
// ---------------------------------------------------------------------------

interface Codec {
  readonly cr: CompactRules;
  /** Number of distinct lane codes including the empty lane (dense indices 0..R-1, 0 = empty). */
  readonly R: number;
  /** lane code → dense index (−1 = unreachable code). */
  readonly codeIndex: Int32Array;
  /** dense index → lane code. */
  readonly indexCode: Int32Array;
  /** dense index → cards in the lane. */
  readonly idxCount: Uint8Array;
  /** Binomial tables for the combinatorial rank of a sorted 4-multiset. */
  readonly C2: Int32Array;
  readonly C3: Int32Array;
  readonly C4: Int32Array;
  /** Number of distinct sorted 4-multisets (= C(R+3, 4)). */
  readonly rankSpace: number;
}

const codecCache = new WeakMap<GameRules, Codec>();

/**
 * Rule sets the solver cannot model. It REFUSES them instead of answering: its state space holds only the empty lane
 * and the lane table's live codes, and minBustLoss / analyseDeck's loss bound assume a bust empties the lane.
 *  - columnCount ≠ 4: the multiset rank and the Layer storage are written for four lanes.
 *  - bustClearsColumn = false: a busted lane stays on the board as the absorbing DEAD_CODE (every later card busts it
 *    again and it can only be emptied by a STAY). That code is not a live lane code, so it would alias the empty lane
 *    (a dead lane would be treated as reusable) and a bust would lose 1 card, not 3.
 * The closure check below is the structural version of the second rule: every transition from an indexed lane code
 * must land on an indexed code, so no other unmodelled lane state can slip through silently either.
 */
function assertSupportedRules(rules: GameRules): void {
  if (rules.columnCount !== 4) throw new RangeError(`foresight solver is written for 4 lanes (rules have ${rules.columnCount})`);
  if (!rules.bustClearsColumn) {
    throw new RangeError('foresight solver requires bustClearsColumn = true (a busted lane that stays on the board as a dead lane is not modelled)');
  }
}

function codecFor(rules: GameRules): Codec {
  const hit = codecCache.get(rules);
  if (hit) return hit;
  assertSupportedRules(rules);
  const cr = getCompactRules(rules);
  const T = cr.table;
  const codeIndex = new Int32Array(T.valid.length).fill(-1);
  codeIndex[0] = 0;
  let n = 1;
  for (const c of T.reachable) codeIndex[c] = n++;
  const R = n;
  // Lanes are stored as Uint8Array dense indices.
  if (R > 255) throw new RangeError(`foresight solver supports at most 255 lane codes (rules have ${R})`);
  // Closure: from the empty lane and every live code, every card leads to an indexed code (0 after a clear or a bust).
  for (let i = 0; i < R; i++) {
    const c = i === 0 ? 0 : T.reachable[i - 1]!;
    for (let r = 0; r < NUM_RANKS; r++) {
      const nc = T.next[c * NUM_RANKS + r]!;
      if (codeIndex[nc]! < 0) throw new RangeError(`foresight solver: lane code ${c} + rank ${r} leads to code ${nc}, which it does not model`);
    }
  }
  const indexCode = new Int32Array(R);
  const idxCount = new Uint8Array(R);
  for (let c = 0; c < codeIndex.length; c++) {
    const i = codeIndex[c]!;
    if (i >= 0) {
      indexCode[i] = c;
      idxCount[i] = T.count[c]!;
    }
  }
  const M = R + 4;
  const C2 = new Int32Array(M);
  const C3 = new Int32Array(M);
  const C4 = new Int32Array(M);
  for (let x = 0; x < M; x++) {
    C2[x] = (x * (x - 1)) / 2;
    C3[x] = (x * (x - 1) * (x - 2)) / 6;
    C4[x] = (x * (x - 1) * (x - 2) * (x - 3)) / 24;
  }
  const codec: Codec = { cr, R, codeIndex, indexCode, idxCount, C2, C3, C4, rankSpace: C4[R + 3]! };
  codecCache.set(rules, codec);
  return codec;
}

/** Slot storage for one DP layer: the sorted dense lane indices and 16 values ([STAYs left * 4 + busts used]). */
class Layer {
  size = 0;
  lanes: Uint8Array;
  rank: Int32Array;
  vals: Int8Array;
  constructor(cap: number) {
    this.lanes = new Uint8Array(cap * 4);
    this.rank = new Int32Array(cap);
    this.vals = new Int8Array(cap * 16);
  }
  /** Returns the slot for a sorted multiset, creating it (all values absent) when new. */
  slot(slotOf: Int32Array, rank: number, a: number, b: number, c: number, d: number): number {
    const s1 = slotOf[rank]!;
    if (s1 > 0) return s1 - 1;
    const s = this.size++;
    if (s >= this.rank.length) this.grow();
    slotOf[rank] = s + 1;
    this.rank[s] = rank;
    const p = s * 4;
    this.lanes[p] = a;
    this.lanes[p + 1] = b;
    this.lanes[p + 2] = c;
    this.lanes[p + 3] = d;
    this.vals.fill(-1, s * 16, s * 16 + 16);
    return s;
  }
  private grow(): void {
    const cap = this.rank.length * 2;
    const lanes = new Uint8Array(cap * 4);
    lanes.set(this.lanes);
    const rank = new Int32Array(cap);
    rank.set(this.rank);
    const vals = new Int8Array(cap * 16);
    vals.set(this.vals);
    this.lanes = lanes;
    this.rank = rank;
    this.vals = vals;
  }
  /** Forget this layer's entries in the shared rank → slot index. */
  release(slotOf: Int32Array): void {
    for (let s = 0; s < this.size; s++) slotOf[this.rank[s]!] = 0;
  }
}

/** Shared rank → slot+1 index per rule set (one DP runs at a time in a thread; it is left all-zero after each run). */
const slotOfCache = new WeakMap<GameRules, Int32Array>();
function slotIndexFor(rules: GameRules, codec: Codec): Int32Array {
  let a = slotOfCache.get(rules);
  if (!a) {
    a = new Int32Array(codec.rankSpace);
    slotOfCache.set(rules, a);
  }
  return a;
}

/** Sorted dense lane indices of `cols` (lane codes) written to SORTED, their rank returned; SORTED[4] = cards in lanes, SORTED[5] = non-empty lanes. */
const SORTED = new Int32Array(6);
function sortAndRank(codec: Codec, cols: Int32Array): number {
  const ci = codec.codeIndex;
  let a = ci[cols[0]!]!,
    b = ci[cols[1]!]!,
    c = ci[cols[2]!]!,
    d = ci[cols[3]!]!,
    t: number;
  // Sorting network for four values.
  if (a > b) {
    t = a;
    a = b;
    b = t;
  }
  if (c > d) {
    t = c;
    c = d;
    d = t;
  }
  if (a > c) {
    t = a;
    a = c;
    c = t;
  }
  if (b > d) {
    t = b;
    b = d;
    d = t;
  }
  if (b > c) {
    t = b;
    b = c;
    c = t;
  }
  SORTED[0] = a;
  SORTED[1] = b;
  SORTED[2] = c;
  SORTED[3] = d;
  const cnt = codec.idxCount;
  SORTED[4] = cnt[a]! + cnt[b]! + cnt[c]! + cnt[d]!;
  SORTED[5] = (a > 0 ? 1 : 0) + (b > 0 ? 1 : 0) + (c > 0 ? 1 : 0) + (d > 0 ? 1 : 0);
  // Combinatorial number system on the strictly increasing (a, b+1, c+2, d+3).
  return a + codec.C2[b + 1]! + codec.C3[c + 2]! + codec.C4[d + 3]!;
}

// ---------------------------------------------------------------------------
// (a) Full clear
// ---------------------------------------------------------------------------

export interface FullClearResult {
  /** Every card can end in a scoring clear with no STAY and no bust. */
  readonly possible: boolean;
  /**
   * Index of the first card after which no line is still compatible with a full clear (nothing lost so far and no
   * more non-empty lanes than cards left); −1 when a full clear is possible.
   */
  readonly diesAt: number;
  /** Largest number of distinct lane multisets in one layer. */
  readonly maxLayer: number;
  /** With `withLine`: the lane (0–3) each card goes to on one full-clearing line (null when none exists). */
  readonly line: number[] | null;
  readonly ms: number;
}

/**
 * Can EVERY card of `order` (rank indices 0 = A … 9 = ten-valued) end in a scoring clear — no STAY, no bust, all
 * lanes empty after the last card? Layered DP over the set of reachable sorted lane-code tuples. `withLine` also
 * returns one full-clearing line (lane per card) so it can be replayed through the game engine.
 */
export function fullClearPossible(order: ArrayLike<number>, rules: GameRules = GAME_RULES, withLine = false): FullClearResult {
  const t0 = performance.now();
  const codec = codecFor(rules);
  const { cr, indexCode } = codec;
  const T = cr.table;
  const slotOf = slotIndexFor(rules, codec);
  const N = order.length;
  let cur = new Layer(1024);
  let nxt = new Layer(1024);
  const st = createCompactState(4);
  const base = new Int32Array(4);
  const buf = new Int32Array(64);
  // Witness: per layer, the parent slot of each slot and the code of the lane the card went onto.
  const parents: Int32Array[] = [];
  const ontos: Int16Array[] = [];
  let par = new Int32Array(withLine ? 1024 : 0);
  let onto = new Int16Array(withLine ? 1024 : 0);
  cur.slot(slotOf, 0, 0, 0, 0, 0);
  cur.release(slotOf);
  let maxLayer = 1;
  let diesAt = -1;
  try {
    for (let i = 0; i < N; i++) {
      const r = order[i]!;
      const remaining = N - i - 1;
      nxt.size = 0;
      for (let s = 0; s < cur.size; s++) {
        const p = s * 4;
        for (let j = 0; j < 4; j++) base[j] = indexCode[cur.lanes[p + j]!]!;
        st.cols.set(base);
        st.holds = 0;
        const mc = enumerateMoves(st, r, 0, cr, buf);
        for (let j = 0; j < mc; j++) {
          const m = buf[j]!;
          const t = moveTarget(m);
          st.cols.set(base);
          st.holds = 0;
          st.holdsUsed = 0;
          st.busts = 0;
          st.streak = 0;
          st.score = 0;
          st.n = remaining;
          compactApply(st, r, moveHold(m), t, cr);
          if (STEP.bust) continue;
          const rank = sortAndRank(codec, st.cols);
          if (SORTED[5]! > remaining) continue; // every non-empty lane still needs at least one more card
          const before = nxt.size;
          const slot = nxt.slot(slotOf, rank, SORTED[0]!, SORTED[1]!, SORTED[2]!, SORTED[3]!);
          if (withLine && nxt.size > before) {
            if (slot >= par.length) {
              const p2 = new Int32Array(par.length * 2);
              p2.set(par);
              par = p2;
              const o2 = new Int16Array(onto.length * 2);
              o2.set(onto);
              onto = o2;
            }
            par[slot] = s;
            onto[slot] = base[t]!;
          }
        }
      }
      nxt.release(slotOf);
      if (withLine) {
        parents.push(par.slice(0, nxt.size));
        ontos.push(onto.slice(0, nxt.size));
      }
      const tmp = cur;
      cur = nxt;
      nxt = tmp;
      if (cur.size > maxLayer) maxLayer = cur.size;
      if (cur.size === 0) {
        diesAt = i;
        break;
      }
    }
  } finally {
    nxt.release(slotOf);
  }
  // With the "non-empty lanes <= cards remaining" rule the last layer can only hold the all-empty state.
  const possible = cur.size > 0;
  let line: number[] | null = null;
  if (withLine && possible) {
    // Walk back to the lane codes each card went onto, then replay on a real (unsorted) board.
    const ontoCodes = new Array<number>(N);
    let slot = 0;
    for (let i = N - 1; i >= 0; i--) {
      ontoCodes[i] = ontos[i]![slot]!;
      slot = parents[i]![slot]!;
    }
    const board = [0, 0, 0, 0];
    line = [];
    for (let i = 0; i < N; i++) {
      const lane = board.indexOf(ontoCodes[i]!);
      if (lane < 0) throw new Error('foresight: witness reconstruction failed');
      line.push(lane);
      board[lane] = T.next[board[lane]! * NUM_RANKS + order[i]!]!;
    }
  }
  return { possible, diesAt: possible ? -1 : diesAt, maxLayer, line, ms: performance.now() - t0 };
}

// ---------------------------------------------------------------------------
// (b) Maximum cards scored
// ---------------------------------------------------------------------------

export interface MaxCardsOptions {
  /** true = the rules' STAYs (GAME_RULES.maxHolds = 2) may be used; false = no STAY. */
  readonly allowStays: boolean;
  /**
   * Busts the player may survive; the (maxBusts+1)-th bust ends the game at once and every later card is unused.
   * Real rules: maxLives − 1 = 2 (the 3rd bust ends the game). 0 = "no busts": the first bust ends the game (the
   * cards scored before it still count), so an optimal line never busts unless it is forced to.
   */
  readonly maxBusts: number;
  /**
   * A card count KNOWN to be achievable under these same options, e.g. the answer of a more restricted variant
   * (no STAY ⊂ STAYs, fewer survivable busts ⊂ more). Passing a count that is not achievable gives a wrong answer.
   */
  readonly lowerBound?: number;
  /** A card count known NOT to be beatable (e.g. N − 1 once a full clear is known to be impossible). */
  readonly upperBound?: number;
  /**
   * Try the small loss budgets first (default: only when no lowerBound is given). With a tight lowerBound one
   * proving pass (budget N − lowerBound − 1) is cheaper, and it is exact on its own.
   */
  readonly deepen?: boolean;
  /** Pruning on/off (default on). Off = one plain DP over every reachable state, for measurements and tests. */
  readonly prune?: boolean;
  /** Enumerate every STAY instead of skipping the provably dominated ones (default false; for tests). */
  readonly allStays?: boolean;
}

export interface MaxCardsResult {
  /** Most cards that can end in a scoring clear. */
  readonly maxCards: number;
  /** Largest number of (lanes, STAYs left, busts used) states in one layer (after pruning). */
  readonly maxLayer: number;
  /** Largest number of distinct lane multisets in one layer. */
  readonly maxLayerLanes: number;
  /** States expanded over all passes. */
  readonly expanded: number;
  /** DP passes run (loss budgets tried). */
  readonly passes: number;
  readonly ms: number;
}

interface PassResult {
  /** Best count reached (every count reached is achievable). */
  best: number;
  /** Some state was dropped by the loss budget alone (so a lower count than N − budget may be inexact). */
  budgetPruned: boolean;
  maxLayer: number;
  maxLayerLanes: number;
  expanded: number;
}

/**
 * One layered pass. A line's LOST cards (thrown away by a STAY or a bust) never decrease, and a line that ends
 * with ≥ N − budget cards scored has lost ≤ budget cards at every step. States are dropped when
 *   scored + cards in lanes + cards to come  ≤ lb               (cannot beat an achievable count), or
 *   scored + cards in lanes + cards to come  < N − budget        (lost more than the budget).
 * budget = Infinity / prune = false disable the respective rule.
 */
function runPass(order: ArrayLike<number>, rules: GameRules, stays0: number, maxBusts: number, mode: 1 | 3, prune: boolean, budget: number, lbStart: number): PassResult {
  const codec = codecFor(rules);
  const { cr, indexCode } = codec;
  const T = cr.table;
  const slotOf = slotIndexFor(rules, codec);
  const N = order.length;
  let lb = lbStart;
  const floor = N - budget; // keep only lines that can still reach this many cards
  let budgetPruned = false;
  let cur = new Layer(4096);
  let nxt = new Layer(4096);
  const st = createCompactState(4);
  const base = new Int32Array(4);
  const buf = new Int32Array(64);
  const es = new Int32Array(16);
  const eb = new Int32Array(16);
  const ev = new Int32Array(16);
  {
    const s0 = cur.slot(slotOf, 0, 0, 0, 0, 0);
    cur.vals[s0 * 16 + stays0 * 4] = 0;
    cur.release(slotOf);
  }
  let maxLayer = 1;
  let maxLayerLanes = 1;
  let expanded = 0;
  try {
    for (let i = 0; i < N; i++) {
      const r = order[i]!;
      const remaining = N - i - 1;
      nxt.size = 0;
      let entries = 0;
      for (let s = 0; s < cur.size; s++) {
        // Non-dominated (STAYs left, busts used, value) entries of this lane multiset.
        const vb = s * 16;
        const vals = cur.vals;
        let ne = 0;
        let anyStay = false;
        for (let sl = 0; sl <= stays0; sl++) {
          for (let bu = 0; bu <= maxBusts; bu++) {
            const v = vals[vb + sl * 4 + bu]!;
            if (v < 0) continue;
            let dominated = false;
            for (let s2 = sl; s2 <= stays0 && !dominated; s2++)
              for (let b2 = 0; b2 <= bu; b2++) {
                if (s2 === sl && b2 === bu) continue;
                if (vals[vb + s2 * 4 + b2]! >= v) {
                  dominated = true;
                  break;
                }
              }
            if (dominated) continue;
            es[ne] = sl;
            eb[ne] = bu;
            ev[ne] = v;
            ne++;
            if (sl > 0) anyStay = true;
          }
        }
        if (ne === 0) continue;
        expanded += ne;
        const p = s * 4;
        for (let j = 0; j < 4; j++) base[j] = indexCode[cur.lanes[p + j]!]!;
        st.cols.set(base);
        st.holds = anyStay ? 1 : 0;
        const mc = enumerateMoves(st, r, anyStay ? mode : 0, cr, buf);
        for (let j = 0; j < mc; j++) {
          const m = buf[j]!;
          const h = moveHold(m);
          const t = moveTarget(m);
          st.cols.set(base);
          st.holds = 1;
          st.holdsUsed = 0;
          st.busts = 0;
          st.streak = 0;
          st.score = 0;
          st.n = remaining;
          compactApply(st, r, h, t, cr);
          // Cards scored by this placement: the lane's cards (after an optional STAY on it) plus the card.
          const gain = STEP.scored ? (h === t ? 0 : T.count[base[t]!]!) + 1 : 0;
          const bust = STEP.bust ? 1 : 0;
          const stay = h >= 0 ? 1 : 0;
          const rank = sortAndRank(codec, st.cols);
          const reach = SORTED[4]! + remaining; // cards that could still score
          let slot = -1;
          for (let e = 0; e < ne; e++) {
            if (stay && es[e] === 0) continue;
            const v2 = ev[e]! + gain;
            if (v2 > lb) lb = v2;
            const b2 = eb[e]! + bust;
            if (b2 > maxBusts) continue; // this bust ends the game; its count is already in lb
            if (prune) {
              if (v2 + reach <= lb) continue; // cannot beat an achievable count
              if (v2 + reach < floor) {
                budgetPruned = true;
                continue;
              }
            }
            if (slot < 0) slot = nxt.slot(slotOf, rank, SORTED[0]!, SORTED[1]!, SORTED[2]!, SORTED[3]!);
            const q = slot * 16 + (es[e]! - stay) * 4 + b2;
            const old = nxt.vals[q]!;
            if (v2 > old) {
              if (old < 0) entries++;
              nxt.vals[q] = v2;
            }
          }
        }
      }
      nxt.release(slotOf);
      const tmp = cur;
      cur = nxt;
      nxt = tmp;
      if (entries > maxLayer) maxLayer = entries;
      if (cur.size > maxLayerLanes) maxLayerLanes = cur.size;
      if (cur.size === 0) break;
    }
  } finally {
    nxt.release(slotOf);
  }
  // Every value of the last layer was already folded into lb when it was generated.
  return { best: lb, budgetPruned, maxLayer, maxLayerLanes, expanded };
}

/**
 * The most cards of `order` (rank indices 0 = A … 9 = ten-valued) that can end in a scoring clear.
 *
 * ITERATIVE DEEPENING on the loss budget: pass k keeps only lines that have thrown away ≤ k cards, so it finds the
 * optimum whenever the optimum is ≥ N − k; otherwise the optimum is ≤ N − k − 1 and the next pass allows one more
 * lost card. The small budgets are cheap, and the search stops as soon as the best achievable count meets the
 * proven ceiling. A pass in which the budget dropped nothing is a plain exact DP and ends the search too. With a
 * known lowerBound (and deepen off) the first pass is the proving pass k = N − lowerBound − 1, which settles it.
 */
export function maxCardsScored(order: ArrayLike<number>, opts: MaxCardsOptions, rules: GameRules = GAME_RULES): MaxCardsResult {
  const t0 = performance.now();
  codecFor(rules); // refuses unsupported rule sets even when no pass runs (e.g. lowerBound ≥ upperBound)
  const N = order.length;
  const stays0 = opts.allowStays ? rules.maxHolds : 0;
  const maxBusts = opts.maxBusts;
  if (stays0 > 3 || maxBusts > 3 || maxBusts < 0) throw new RangeError('foresight solver supports at most 3 STAYs and 3 survivable busts');
  if (N > 127) throw new RangeError('foresight solver supports at most 127 cards');
  const mode = opts.allStays ? 1 : 3;
  if (opts.prune === false) {
    const r = runPass(order, rules, stays0, maxBusts, mode, false, Infinity, 0);
    return { maxCards: r.best, maxLayer: r.maxLayer, maxLayerLanes: r.maxLayerLanes, expanded: r.expanded, passes: 1, ms: performance.now() - t0 };
  }
  let lb = opts.lowerBound ?? 0; // achievable
  let ub = Math.min(N, opts.upperBound ?? N); // not beatable
  let maxLayer = 0;
  let maxLayerLanes = 0;
  let expanded = 0;
  let passes = 0;
  const deepen = opts.deepen ?? opts.lowerBound === undefined;
  for (let budget = deepen ? N - ub : Math.max(N - ub, N - lb - 1); lb < ub; budget++) {
    const r = runPass(order, rules, stays0, maxBusts, mode, true, budget, lb);
    passes++;
    maxLayer = Math.max(maxLayer, r.maxLayer);
    maxLayerLanes = Math.max(maxLayerLanes, r.maxLayerLanes);
    expanded += r.expanded;
    lb = Math.max(lb, r.best);
    if (r.best >= N - budget || !r.budgetPruned) {
      ub = lb; // exact: every line that could reach N − budget (or every line) was kept
      break;
    }
    ub = Math.min(ub, N - budget - 1);
  }
  return { maxCards: lb, maxLayer, maxLayerLanes, expanded, passes, ms: performance.now() - t0 };
}

// ---------------------------------------------------------------------------
// Per-deck bundle used by scripts/fullClear.ts
// ---------------------------------------------------------------------------

/**
 * Fewest cards a bust can throw away: the busted lane's cards plus the busting card (a lane needs 2+ cards before
 * any card can bust it, so this is 3 under GAME_RULES). Read from the lane table. Only valid when a bust empties the
 * lane, so it throws (via codecFor) for bustClearsColumn = false, where a bust into a dead lane loses just 1 card.
 */
export function minBustLoss(rules: GameRules = GAME_RULES): number {
  const T = codecFor(rules).cr.table;
  let best = Infinity;
  for (const c of [0, ...T.reachable])
    for (let r = 0; r < NUM_RANKS; r++) if (T.flags[c * NUM_RANKS + r]! & F_BUST) best = Math.min(best, T.count[c]! + 1);
  return best;
}

/** How a variant's value was obtained. */
export type VariantMethod =
  /** its own DP */
  | 'dp'
  /** a full-clearing line exists (no STAY, no bust), so every variant scores all cards */
  | 'full-clear'
  /** a more restricted variant already reaches N − (fewest cards a STAY / bust must throw away): nothing can beat it */
  | 'loss-bound';

export interface VariantResult extends MaxCardsResult {
  readonly method: VariantMethod;
}

export interface DeckForesight {
  readonly cards: number;
  readonly fullClear: FullClearResult;
  /** No STAY, no bust (the first bust ends the game). */
  readonly noStayNoBust: VariantResult;
  /** 2 STAYs, no bust (the first bust ends the game). */
  readonly noBust: VariantResult;
  /** Real resources: 2 STAYs, the 3rd bust ends the game. */
  readonly real: VariantResult;
}

/**
 * Every variant for one order, as cheaply as exactness allows:
 *  - a full clear (no STAY, no bust) is valid in every variant, so all of them score every card;
 *  - the variants are nested (no STAY ⊂ STAYs, no bust ⊂ busts), so each answer is an achievable lower bound that
 *    prunes the next DP;
 *  - LOSS BOUND: a STAY throws away at least 1 card and a bust at least minBustLoss (3) cards, so a line that uses
 *    one scores at most N − 1 (resp. N − 3). When the restricted variant already reaches that, the relaxed one
 *    cannot do better and its DP is skipped.
 * `crossCheck` also runs the no-STAY/no-bust DP on full-clear decks and asserts it scores every card.
 */
export function analyseDeck(order: ArrayLike<number>, rules: GameRules = GAME_RULES, opts: { withLine?: boolean; crossCheck?: boolean } = {}): DeckForesight {
  const N = order.length;
  const fullClear = fullClearPossible(order, rules, opts.withLine ?? false);
  const same = (v: MaxCardsResult, method: VariantMethod): VariantResult => ({ maxCards: v.maxCards, maxLayer: 0, maxLayerLanes: 0, expanded: 0, passes: 0, ms: 0, method });
  const all: MaxCardsResult = { maxCards: N, maxLayer: 0, maxLayerLanes: 0, expanded: 0, passes: 0, ms: 0 };
  if (fullClear.possible) {
    let noStayNoBust: VariantResult = same(all, 'full-clear');
    if (opts.crossCheck) {
      const dp = maxCardsScored(order, { allowStays: false, maxBusts: 0 }, rules);
      if (dp.maxCards !== N) throw new Error(`foresight: full clear possible but maxCards(no STAY, no bust) = ${dp.maxCards}/${N}`);
      noStayNoBust = { ...dp, method: 'dp' };
    }
    return { cards: N, fullClear, noStayNoBust, noBust: same(all, 'full-clear'), real: same(all, 'full-clear') };
  }
  const nsnb = maxCardsScored(order, { allowStays: false, maxBusts: 0 }, rules);
  if (nsnb.maxCards >= N) throw new Error(`foresight: no full clear, but maxCards(no STAY, no bust) = ${nsnb.maxCards}/${N}`);
  const noStayNoBust: VariantResult = { ...nsnb, method: 'dp' };
  const bustLoss = minBustLoss(rules);
  const noBust: VariantResult =
    nsnb.maxCards >= N - Math.min(1, bustLoss)
      ? same(nsnb, 'loss-bound')
      : { ...maxCardsScored(order, { allowStays: true, maxBusts: 0, lowerBound: nsnb.maxCards, upperBound: N - 1 }, rules), method: 'dp' };
  const real: VariantResult =
    noBust.maxCards >= N - bustLoss
      ? same(noBust, 'loss-bound')
      : { ...maxCardsScored(order, { allowStays: true, maxBusts: rules.maxLives - 1, lowerBound: noBust.maxCards, upperBound: N - 1 }, rules), method: 'dp' };
  return { cards: N, fullClear, noStayNoBust, noBust, real };
}

/** Rank indices → compact text ("A23…9T"). */
export function orderText(order: ArrayLike<number>): string {
  let s = '';
  for (let i = 0; i < order.length; i++) s += 'A23456789T'[order[i]!]!;
  return s;
}
