/**
 * HONEST LABELS for one decision: the revealed card `r` on position `s` (card already removed from `s.deck`), and the
 * production move list (what Optimal-8 chooses among: safety-filtered, dominated Holds pruned).
 *
 * Three label sources, never mixed up:
 *  - exact      : EndgameSolver (safe-only, plain expected score) – only when the whole remaining maze is solved.
 *  - rollout    : V of continuation policy π_c (documented search policy), K sampled futures SHARED by every action
 *                 (common random numbers), futures drawn from the visible remaining COUNTS with a separate seed stream.
 *                 A value for π_c, not an optimal value.
 *  - search     : SearchV2 with a large node budget (estimate; records completed depth).
 *
 * HIDDEN CARDS: nothing here receives a deck order. Rollout futures are generated from `s.deck` counts with the rollout
 * RNG, the continuation policy is called card by card (it sees a revealed card + counts), and the search policies are
 * deterministic (no internal RNG shared with deck generation).
 */
import { createRng } from '../../src/engine/cards';
import { compactApply, copyCompact, createCompactState, enumerateMoves, moveHold, moveTarget, STEP, type CompactRules, type CompactState } from '../../src/engine/compactGame';
import { EndgameSolver } from '../../src/engine/endgameSolver';
import { createSearchV2, OPTIMAL_SIM_SEARCH, SearchV2, type SearchConfig } from '../../src/engine/strategyEngineV2';
import { modelFuture, valueAfterMove, type ValueModel } from '../../src/engine/valueModel';

/**
 * The continuation policy π_c used by rollout labels: Optimal-8's search (same value model, same safety rules) at a small
 * node budget with a PRIVATE exact-endgame solver for the last ≤ 9 cards (20,000 states per decision), plain expected
 * score. `reset()` clears the solver memo so each trajectory is computed from the same starting state (the search's
 * transposition table is already cleared at every root). Deterministic: no random numbers anywhere in the policy.
 */
export interface ContPolicy {
  readonly search: SearchV2;
  reset(): void;
}

export function contSearch(nodes: number): SearchConfig {
  return { ...OPTIMAL_SIM_SEARCH, nodeBudget: nodes, endgameTarget: undefined, endgame: { maxCards: 9, maxExpanded: 20_000, ponderExpanded: 0 } };
}

export function makeContPolicy(vm: ValueModel, cr: CompactRules, nodes: number): ContPolicy {
  const solver = new EndgameSolver(cr, { memoSizeLog2: 18, safeOnly: true });
  const search = new SearchV2(vm, cr, contSearch(nodes), solver);
  return { search, reset: () => solver.clearMemo() };
}
export { createSearchV2 };

/** A post-decision (chance-node) position, compact – enough to recompute any feature set later. */
export interface PostState {
  cols: number[];
  deck: number[];
  n: number;
  holds: number;
  holdsUsed: number;
  busts: number;
  streak: number;
  score: number;
}

export interface ActionLabel {
  move: number;
  hold: number;
  target: number;
  /** points earned by the action itself (hand + streak bonus + perfect bonus if it was the last card) */
  reward: number;
  bust: boolean;
  gameOver: boolean;
  post: PostState;
}

export function postOf(s: CompactState): PostState {
  return { cols: Array.from(s.cols), deck: Array.from(s.deck.subarray(0, 10)), n: s.n, holds: s.holds, holdsUsed: s.holdsUsed, busts: s.busts, streak: s.streak, score: s.score };
}

export function actionLabels(s: CompactState, r: number, moves: ArrayLike<number>, cr: CompactRules): ActionLabel[] {
  const w = createCompactState(s.cols.length);
  const out: ActionLabel[] = [];
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i]!;
    copyCompact(s, w);
    const reward = compactApply(w, r, moveHold(m), moveTarget(m), cr);
    out.push({ move: m, hold: moveHold(m), target: moveTarget(m), reward, bust: STEP.bust, gameOver: STEP.gameOver, post: postOf(w) });
  }
  return out;
}

/** Fisher–Yates over the remaining COUNTS (not over any real deck order). */
export function sampleFuture(deck: ArrayLike<number>, rng: () => number): Uint8Array {
  let n = 0;
  for (let r = 0; r < 10; r++) n += deck[r]!;
  const out = new Uint8Array(n);
  let k = 0;
  for (let r = 0; r < 10; r++) for (let c = 0; c < deck[r]!; c++) out[k++] = r;
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = out[i]!;
    out[i] = out[j]!;
    out[j] = t;
  }
  return out;
}

/**
 * Rollout returns, CRN: returns[a][k] = reward(a) + points the continuation policy scores on future k after action a.
 * Every action sees the SAME future k (drawn from the counts after the revealed card), so differences between actions
 * are measured on identical luck.
 */
export function rolloutReturns(s: CompactState, r: number, moves: ArrayLike<number>, K: number, seed: number, policy: ContPolicy, cr: CompactRules): number[][] {
  const futures: Uint8Array[] = [];
  const rng = createRng(seed);
  for (let k = 0; k < K; k++) futures.push(sampleFuture(s.deck, rng));
  const w = createCompactState(s.cols.length);
  const out: number[][] = [];
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i]!;
    const row: number[] = [];
    for (let k = 0; k < K; k++) {
      policy.reset(); // every trajectory starts from the same policy state: labels reproducible, CRN comparisons fair
      copyCompact(s, w);
      const start = w.score;
      compactApply(w, r, moveHold(m), moveTarget(m), cr);
      if (!STEP.gameOver) {
        const fut = futures[k]!;
        for (let j = 0; j < fut.length; j++) {
          const c = fut[j]!;
          w.deck[c]!--;
          w.n--;
          const mv = policy.search.chooseForSimulation(w, c); // sees card c and the counts only
          compactApply(w, c, moveHold(mv), moveTarget(mv), cr);
          if (STEP.gameOver) break;
        }
      }
      row.push(w.score - start);
    }
    out.push(row);
  }
  return out;
}

/**
 * TRUNCATED rollouts (label kind `trunc`): CRN futures as in `rolloutReturns`, but π_c plays only `H` cards; then the
 * value of the reached position is added from `tail` (the production model's estimate of the future – a bootstrapped,
 * n-step target). Measured on 40 decisions: paired standard error of the top-2 difference 157 vs 327 for full rollouts
 * (maze/scripts/probeTruncated.ts) at about a quarter of the cost. Biased by the tail model where it is wrong – kept
 * apart from full rollouts in storage and training.
 */
export function truncatedReturns(s: CompactState, r: number, moves: ArrayLike<number>, K: number, H: number, seed: number, policy: ContPolicy, tail: ValueModel, cr: CompactRules): number[][] {
  const rng = createRng(seed);
  const futures: Uint8Array[] = [];
  for (let k = 0; k < K; k++) futures.push(sampleFuture(s.deck, rng));
  const w = createCompactState(s.cols.length);
  const out: number[][] = [];
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i]!;
    const row: number[] = [];
    for (let k = 0; k < K; k++) {
      policy.reset();
      copyCompact(s, w);
      const start = w.score;
      compactApply(w, r, moveHold(m), moveTarget(m), cr);
      let over = STEP.gameOver;
      for (let j = 0; j < H && !over; j++) {
        const c = futures[k]![j]!;
        w.deck[c]!--;
        w.n--;
        const mv = policy.search.chooseForSimulation(w, c);
        compactApply(w, c, moveHold(mv), moveTarget(mv), cr);
        over = STEP.gameOver;
      }
      const future = over ? 0 : modelFuture(tail, w.cols, w.deck, w.n, w.holds, w.busts, w.streak, w.score, cr);
      row.push(w.score - start + future);
    }
    out.push(row);
  }
  return out;
}

/** Exact values (reward + exact expected future) of `moves`, or null when the solve did not finish in its budget. */
export function exactValues(s: CompactState, r: number, moves: ArrayLike<number>, solver: EndgameSolver, maxExpanded: number): { values: number[]; expanded: number } | null {
  const res = solver.solve(s, r, moves, Infinity, maxExpanded);
  if (!res.telemetry.complete) return null;
  return { values: Array.from(res.values), expanded: res.telemetry.expanded };
}

/** Bounded-search estimates (reward + estimated future), with the completed depth. */
export function searchValues(s: CompactState, r: number, moves: ArrayLike<number>, search: SearchV2): { values: number[]; depth: number; exact: boolean; nodes: number } {
  const w = createCompactState(s.cols.length);
  copyCompact(s, w);
  const res = search.search(w, r, moves, Infinity);
  return { values: Array.from(res.values, (v) => v - s.score), depth: res.telemetry.depth, exact: res.telemetry.exact, nodes: res.telemetry.nodes };
}

// ---------------------------------------------------------------------------------------------------------------------
// LUCK-CORRECTED ROLLOUTS (control variate; label kind `rollout-cv`).
//
// At every dealt card c_t of a trajectory, with w_t the position BEFORE the card (its counts include c_t),
//   luck_t = f(w_t, c_t) − Σ_c P(c | w_t) · f(w_t, c),     P(c | w_t) = count_c / n,
// where f(w, c) = max over moves of the value model's estimate after placing c (one-ply, any fixed function works).
// E[luck_t | w_t] = 0 exactly – it is a weighted mean minus itself – whatever f is and whatever the policy does, so
//   G_cv = G − Σ_t luck_t
// has the SAME expectation as the raw return G (the label stays an unbiased value of π_c) and a smaller variance to
// the extent that f tracks how good each dealt card was. The standard variance reduction of backgammon rollouts.
// f only uses the visible counts and the card actually dealt in the SAMPLED future – never the real deck order.
// ---------------------------------------------------------------------------------------------------------------------
const CV_MOVES = new Int32Array(64);

/** f(w, c): best one-ply model value of placing card c on w (c is removed from the counts inside, then restored). */
function cardValue(w: CompactState, c: number, vm: ValueModel, cr: CompactRules): number {
  w.deck[c]!--;
  w.n--;
  const k = enumerateMoves(w, c, 2, cr, CV_MOVES);
  let best = -Infinity;
  for (let j = 0; j < k; j++) {
    const v = valueAfterMove(w, c, CV_MOVES[j]!, vm, cr);
    if (v > best) best = v;
  }
  w.deck[c]!++;
  w.n++;
  return best;
}

/** luck of dealing card c to w (w's counts still include c). */
export function luckOf(w: CompactState, c: number, vm: ValueModel, cr: CompactRules): number {
  let mean = 0;
  let fc = 0;
  for (let r2 = 0; r2 < cr.nr; r2++) {
    const cnt = w.deck[r2]!;
    if (cnt === 0) continue;
    const f = cardValue(w, r2, vm, cr);
    mean += cnt * f;
    if (r2 === c) fc = f;
  }
  return fc - mean / w.n;
}

/**
 * CRN rollouts with the luck correction. Same futures and trajectories as `rolloutReturns` (identical `raw`), plus
 * `cv[a][k]` = raw − Σ luck. With `H` set, trajectories stop after H cards and add the tail model's future (as
 * `truncatedReturns`); the luck terms then cover those H cards only.
 */
export function rolloutReturnsCV(s: CompactState, r: number, moves: ArrayLike<number>, K: number, seed: number, policy: ContPolicy, cvModel: ValueModel, cr: CompactRules, H = Infinity, tail?: ValueModel): { raw: number[][]; cv: number[][] } {
  const futures: Uint8Array[] = [];
  const rng = createRng(seed);
  for (let k = 0; k < K; k++) futures.push(sampleFuture(s.deck, rng));
  const w = createCompactState(s.cols.length);
  const raw: number[][] = [];
  const cv: number[][] = [];
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i]!;
    const rr: number[] = [];
    const cc: number[] = [];
    for (let k = 0; k < K; k++) {
      policy.reset();
      copyCompact(s, w);
      const start = w.score;
      compactApply(w, r, moveHold(m), moveTarget(m), cr);
      let over = STEP.gameOver;
      let luck = 0;
      const fut = futures[k]!;
      for (let j = 0; j < fut.length && j < H && !over; j++) {
        const c = fut[j]!;
        luck += luckOf(w, c, cvModel, cr);
        w.deck[c]!--;
        w.n--;
        const mv = policy.search.chooseForSimulation(w, c);
        compactApply(w, c, moveHold(mv), moveTarget(mv), cr);
        over = STEP.gameOver;
      }
      const future = !over && tail && Number.isFinite(H) ? modelFuture(tail, w.cols, w.deck, w.n, w.holds, w.busts, w.streak, w.score, cr) : 0;
      const g = w.score - start + future;
      rr.push(g);
      cc.push(g - luck);
    }
    raw.push(rr);
    cv.push(cc);
  }
  return { raw, cv };
}
