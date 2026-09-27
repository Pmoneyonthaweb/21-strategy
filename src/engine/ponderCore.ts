/**
 * BACKGROUND PONDERING – the pure part (no DOM, no Worker): what the ponder worker computes, how its
 * results are keyed, and the bounded cache the main thread keeps them in.
 *
 * Between two cards the player is busy placing the last one; the engine is idle. The ponder worker
 * pre-searches the NEXT decision for every rank that can still arrive (most copies first) with
 * OPTIMAL_WORKER_SEARCH – more nodes than the input path can afford, and inside the exact-endgame window
 * (≤ 12 cards) the EXACT solver's values (phase 13). When the card is entered, the pre-searched values for
 * exactly that position and card are used instead of searching now; exact ones are the exact endgame.
 *
 * IDENTITY. A result is keyed on the complete position BEFORE the card – lanes in their actual order
 * (move codes are lane indices, so lanes must not be sorted here), all ten deck counts, cards left,
 * STAYs left and used, busts, streak, banked score – plus the card, and a signature of the value model,
 * the rules version and the search configuration. A result for any other position, card, model, rule
 * set or configuration can never match; undo, a correction, a manual STAY or a new game simply produce
 * a key that has no entry.
 */
import type { GameRules } from '../config/gameRules';
import { rulesVersion } from '../config/gameRules';
import { NUM_RANKS } from './columnTable';
import { copyCompact, createCompactState, type CompactState } from './compactGame';
import type { SearchConfig, SearchV2 } from './strategyEngineV2';
import type { PrecomputedSearch } from './strategyEngineV2Live';
import type { ValueModelData } from './valueModel';

const now: () => number = typeof performance !== 'undefined' ? () => performance.now() : () => Date.now();

/** Everything a result depends on besides the position: model, rules, search configuration. */
export function ponderSignature(model: ValueModelData, rules: GameRules, cfg: SearchConfig): string {
  return `${model.name}@${model.version}|${rulesVersion(rules)}|${JSON.stringify(cfg)}`;
}

/** Key of the position BEFORE the next card (compact state with the card NOT yet removed). */
export function ponderStateKey(sig: string, s: CompactState): string {
  return `${sig}|${Array.from(s.cols).join(',')}|${Array.from(s.deck).join(',')}|${s.n}|${s.holds}|${s.holdsUsed}|${s.busts}|${s.streak}|${s.score}`;
}

/** Key of one decision: the position before the card + the card's rank index. */
export function ponderKey(stateKey: string, rank: number): string {
  return `${stateKey}|r${rank}`;
}

/** Plain-data copy of a compact state (what is posted to the worker). */
export interface PonderState {
  readonly cols: number[];
  readonly deck: number[];
  readonly n: number;
  readonly holds: number;
  readonly holdsUsed: number;
  readonly busts: number;
  readonly streak: number;
  readonly score: number;
}

export function toPonderState(s: CompactState): PonderState {
  return { cols: Array.from(s.cols), deck: Array.from(s.deck), n: s.n, holds: s.holds, holdsUsed: s.holdsUsed, busts: s.busts, streak: s.streak, score: s.score };
}

export function fromPonderState(p: PonderState, out: CompactState = createCompactState(p.cols.length)): CompactState {
  out.cols.set(p.cols);
  out.deck.set(p.deck);
  out.n = p.n;
  out.holds = p.holds;
  out.holdsUsed = p.holdsUsed;
  out.busts = p.busts;
  out.streak = p.streak;
  out.score = p.score;
  return out;
}

/**
 * Should this position (before the next card) be pondered by the worker? Every position with a decision
 * still to come – outside the exact-endgame window the pre-search, inside it the exact solve (phase 13; until
 * then the worker stopped at 10 cards and the main-thread slices owned the endgame). Not with one card left
 * (nothing to choose after it) and not after the game.
 */
export function wantsPonder(s: CompactState): boolean {
  return s.n > 1;
}

/** Bounded map of pre-searched decisions; when two results arrive for one key the exact one, else the deeper one, is kept. */
export class PonderCache {
  private readonly map = new Map<string, PrecomputedSearch>();
  constructor(private readonly capacity = 64) {}

  get size(): number {
    return this.map.size;
  }

  get(key: string): PrecomputedSearch | null {
    return this.map.get(key) ?? null;
  }

  set(key: string, value: PrecomputedSearch): void {
    const old = this.map.get(key);
    if (old && !value.exact && (old.exact || old.depth > value.depth || (old.depth === value.depth && old.nodes >= value.nodes))) return;
    this.map.delete(key);
    this.map.set(key, value);
    while (this.map.size > this.capacity) this.map.delete(this.map.keys().next().value!);
  }

  clear(): void {
    this.map.clear();
  }
}

export interface PonderStep {
  readonly rank: number;
  readonly precomputed: PrecomputedSearch;
}

/**
 * The work of one position, one card rank at a time (the worker yields to its event loop between
 * steps, so a newer position cancels the rest). Ranks with more copies left come first – they are the
 * likelier next card. A rank with a single distinct move needs no search and yields nothing.
 * Values are expected FINAL scores (the banked score included), exactly what the live path expects.
 *
 * EXACT ENDGAME (phase 13): when the searcher has an endgame configuration and the position is inside its
 * window, the ordinary pre-search of every rank is yielded FIRST (a few hundred ms for the whole position, so an
 * answer is ready even at a fast pace), then the ranks are given to the exact solver, likeliest first, with ONE
 * budget of newly expanded states for the whole position (the configuration's maxExpanded). A rank the solver
 * finishes yields its exact values flagged `exact` – an upgrade the consumer's cache keeps over the pre-search.
 * Whatever the solver expanded stays in its memo, so the next card's solve resumes instead of restarting.
 * (Measured with the solver first: at 1.5 s per card 5 % of the window's decisions had NO pre-search ready and
 * fell to the 28–49 ms input-path search; pre-search first, the same decisions keep their pre-searched answer.)
 */
export function* ponderSteps(searcher: SearchV2, state: CompactState, nodeBudget: number = searcher.cfg.nodeBudget): Generator<PonderStep> {
  const order: number[] = [];
  for (let r = 0; r < NUM_RANKS; r++) if (state.deck[r]! > 0) order.push(r);
  order.sort((a, b) => state.deck[b]! - state.deck[a]! || a - b);
  const work = createCompactState(state.cols.length);
  const buf = new Int32Array(64);
  for (const r of order) {
    copyCompact(state, work);
    work.deck[r]!--;
    work.n--;
    const k = searcher.rootMoveList(work, r, buf);
    if (k <= 1) continue;
    const moves = buf.slice(0, k);
    const res = searcher.search(work, r, moves, Infinity, nodeBudget);
    if (res.telemetry.depth < 1) continue;
    yield { rank: r, precomputed: { moves: Array.from(moves), values: Array.from(res.values), depth: res.telemetry.depth, nodes: res.telemetry.nodes, timeMs: res.telemetry.timeMs } };
  }
  const eg = searcher.cfg.endgame;
  let statesLeft = eg && state.n <= eg.maxCards ? eg.maxExpanded : 0;
  for (const r of order) {
    if (statesLeft <= 0) break;
    copyCompact(state, work);
    work.deck[r]!--;
    work.n--;
    const k = searcher.rootMoveList(work, r, buf);
    if (k <= 1) continue;
    const moves = buf.slice(0, k);
    const t0 = now();
    const expandedBefore = searcher.endgameStats.expanded;
    const exact = searcher.solveEndgame(work, r, moves, Infinity, statesLeft);
    statesLeft -= searcher.endgameStats.expanded - expandedBefore;
    if (exact) yield { rank: r, precomputed: { moves: Array.from(moves), values: Array.from(exact), depth: work.n + 1, nodes: searcher.endgameStats.expanded - expandedBefore, timeMs: now() - t0, exact: true } };
  }
}
