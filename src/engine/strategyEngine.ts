/**
 * Public strategy API used by the UI:
 *
 *     recommendMove(state, incomingCard, options) → Recommendation
 *
 * 1. The FAST engine always runs first (microseconds) and produces every
 *    candidate with a full term breakdown.
 * 2. If the Expectimax engine is selected, it refines those values by
 *    iterative deepening under a hard deadline (MAX_DECISION_TIME_MS). If it
 *    cannot complete even depth 1 in time, the fast result is returned
 *    unchanged (`fellBack: true`). The UI therefore never waits longer than
 *    the budget, and normally waits a few milliseconds at most.
 *
 * The UI contains NO strategy logic – everything the UI shows about a
 * decision (move, reasons, alternatives, confidence) comes from here.
 */

import type {
  CandidateEvaluation,
  CardMove,
  EngineId,
  EvalTerm,
  GameState,
  MoveOutcome,
  Rank,
  Recommendation,
  RecommendedAction,
} from '../types/game';
import { GAME_RULES, type GameRules } from '../config/gameRules';
import { STRATEGY_WEIGHTS, type StrategyWeights } from '../config/strategyWeights';
import { rankIndex, rankLabel } from './cards';
import { F_BUST, F_CLEARS, RANK_STRIDE } from './columnTable';
import { compactFromGame, enumerateMoves, moveHold, moveTarget, type CompactState } from './compactGame';
import { makeEvalContext, stuckProbability, TERM, TERM_COUNT, TERM_KEYS, TERM_LABELS, type EvalContext } from './boardEvaluator';
import { evalMoveInPlace, newMoveEvalInfo, type MoveEvalInfo } from './strategyEngineFast';
import { searchExpectimax, type InnerHoldPolicy } from './strategyEngineExpectimax';
import { scoreTypeLabel } from './scoringEngine';
import { recommendMoveV2, type PrecomputedSearch } from './strategyEngineV2Live';
import type { ValueModelData } from './valueModel';
import type { SearchConfig } from './strategyEngineV2';

/** Hard budget for the optional deep search (ms). */
export const MAX_DECISION_TIME_MS = 35;

export interface RecommendOptions {
  readonly engine?: EngineId;
  /** engine 'v2': the learned value model to search over. */
  readonly model?: ValueModelData;
  readonly engineLabel?: string;
  readonly weights?: StrategyWeights;
  readonly rules?: GameRules;
  /** Expectimax time budget in ms (default MAX_DECISION_TIME_MS). */
  readonly timeBudgetMs?: number;
  /** Expectimax maximum depth (default 3). */
  readonly maxDepth?: number;
  /** Ignore the deadline and search exactly `maxDepth` (tests / analysis). */
  readonly fixedDepth?: boolean;
  readonly innerHolds?: InnerHoldPolicy;
  /** engine 'v2': override the live search configuration (tests / analysis). */
  readonly search?: SearchConfig;
  /** engine 'v2': root values pre-searched in the background for exactly this state and card. */
  readonly precomputed?: PrecomputedSearch | null;
  /** engine 'v2' (21 Blitz): the observed next card the decision is conditioned on. */
  readonly knownNext?: Rank | null;
}

const now: () => number =
  typeof performance !== 'undefined' && typeof performance.now === 'function' ? () => performance.now() : () => Date.now();

interface Scored {
  readonly m: number;
  readonly index: number;
  value: number;
  readonly fastValue: number;
  readonly bd: Float64Array;
  readonly info: MoveEvalInfo;
  readonly after: Int32Array;
}

function toCardMove(m: number): CardMove {
  const hold = moveHold(m);
  const column = moveTarget(m);
  return hold >= 0 ? { type: 'HOLD_AND_PLAY', holdColumn: hold, column } : { type: 'PLAY', column };
}

export function moveLabel(move: CardMove): string {
  return move.type === 'HOLD_AND_PLAY'
    ? `HOLD C${move.holdColumn + 1} → PLAY C${move.column + 1}`
    : `PLAY C${move.column + 1}`;
}

function outcomeOf(sc: Scored, ctx: EvalContext): MoveOutcome {
  const f = ctx.cr.table.flags[sc.info.tableIndex]!;
  return {
    points: sc.info.points,
    streakBonus: sc.info.streakBonus,
    scores: sc.info.scored ? ctx.cr.scoreTypes[sc.info.tableIndex]! : [],
    busts: sc.info.bust,
    usesHold: moveHold(sc.m) >= 0,
    clearsColumn: (f & F_CLEARS) !== 0,
    gameOver: sc.info.gameOver,
  };
}

function termsOf(bd: Float64Array): EvalTerm[] {
  const out: EvalTerm[] = [];
  for (let t = 0; t < TERM_COUNT; t++) {
    const v = bd[t]!;
    if (Math.abs(v) >= 0.5) out.push({ key: TERM_KEYS[t]!, label: TERM_LABELS[t]!, value: v });
  }
  return out;
}

const fmt = (n: number) => Math.round(n).toLocaleString('en-US');

/** Phrase for "why this beat the runner-up" per term. */
const TERM_REASON: Partial<Record<number, string>> = {
  [TERM.STUCK]: 'Lowest risk of a forced Hold/bust next card',
  [TERM.FRAGILE]: 'Keeps two+ safe landing spots for most cards',
  [TERM.BREADTH]: 'Keeps the board flexible for the next card',
  [TERM.SHAPE]: 'Leaves safer column totals',
  [TERM.EMPTY]: 'Keeps an empty column open',
  [TERM.LONE_ACE]: 'Keeps the lone Ace waiting for a 10',
  [TERM.SEVENS]: 'Builds toward three 7s',
  [TERM.FIVE_SETUP]: 'Builds toward a five-card hand',
  [TERM.READINESS]: 'Sets up future 21s',
  [TERM.NEXT_BEST]: 'Sets up a score for the next card',
  [TERM.HOLD_RESERVE]: 'No Hold required',
  [TERM.LOOKAHEAD]: 'Deeper search prefers this line',
  [TERM.CHAIN]: 'Keeps more lanes armed for a scoring streak (ON A ROLL / ON FIRE)',
};

function buildReasons(
  best: Scored,
  ranked: readonly Scored[],
  s: CompactState,
  r: number,
  ctx: EvalContext,
): string[] {
  const reasons: string[] = [];
  const o = best.info;
  const hold = moveHold(best.m);
  const target = moveTarget(best.m);
  const T = ctx.cr.table;
  const card = rankLabel((['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'] as const)[r]!);

  // Could any plain play land safely?
  let safePlayExists = false;
  for (let c = 0; c < s.cols.length; c++) {
    if (!(T.flags[s.cols[c]! * RANK_STRIDE + r]! & F_BUST)) safePlayExists = true;
  }

  if (o.bust) {
    reasons.push(
      s.holds > 0
        ? `Bust accepted in C${target + 1} (−1 life) – saving the Hold is worth more here`
        : `No safe column and no Holds left – bust C${target + 1} (−1 life)`,
    );
  }
  if (hold >= 0) {
    reasons.push(
      safePlayExists
        ? `Hold C${hold + 1} escapes a locked board (${s.holds - 1} Hold${s.holds - 1 === 1 ? '' : 's'} left)`
        : `Every column busts on this ${card} – Hold C${hold + 1} saves a life`,
    );
  }
  if (o.scored) {
    const types = ctx.cr.scoreTypes[o.tableIndex]!;
    const label = types.map(scoreTypeLabel).join(' + ');
    reasons.push(`Completes ${label} (+${fmt(o.basePoints)})${o.streakBonus ? ` · streak +${fmt(o.streakBonus)}` : ''}`);
  }
  if (o.perfectBonus > 0) reasons.push(`Deck complete with no busts: +${fmt(o.perfectBonus)}`);

  const runnerUp = ranked[1];
  if (runnerUp && reasons.length < 3) {
    const deltas: { t: number; d: number }[] = [];
    for (let t = 0; t < TERM_COUNT; t++) {
      if (t === TERM.IMMEDIATE || t === TERM.PERFECT || t === TERM.BUST) continue;
      const d = best.bd[t]! - runnerUp.bd[t]!;
      if (d > 5 && TERM_REASON[t]) deltas.push({ t, d });
    }
    deltas.sort((a, b) => b.d - a.d);
    for (const { t } of deltas) {
      if (reasons.length >= 3) break;
      if (t === TERM.HOLD_RESERVE && hold >= 0) continue;
      const text = TERM_REASON[t]!;
      if (!reasons.includes(text)) reasons.push(text);
    }
  }
  if (reasons.length < 3 && hold < 0 && !o.bust && ranked.some((x) => moveHold(x.m) >= 0)) {
    if (!reasons.includes('No Hold required')) reasons.push('No Hold required');
  }

  // Risk warning for the position we are leaving behind.
  if (!o.gameOver && reasons.length < 4) {
    const p = stuckProbability(best.after, s.deck, s.n, ctx);
    if (p >= 0.1) reasons.push(`Warning: ${Math.round(p * 100)}% chance the next card has no safe column`);
  }
  if (reasons.length === 0) reasons.push('Best overall board value');
  return reasons;
}

/**
 * Recommend a move for `incomingCard`. Pure with respect to `state`.
 * Throws only if the card is not available (callers validate first).
 */
export function recommendMove(state: GameState, incomingCard: Rank, options: RecommendOptions = {}): Recommendation {
  if (options.engine === 'v2') {
    if (!options.model) throw new Error('engine "v2" needs a value model');
    return recommendMoveV2(state, incomingCard, {
      model: options.model,
      rules: options.rules,
      timeBudgetMs: options.timeBudgetMs,
      engineLabel: options.engineLabel,
      search: options.search,
      precomputed: options.precomputed,
      knownNext: options.knownNext,
    });
  }
  const t0 = now();
  const rules = options.rules ?? GAME_RULES;
  const weights = options.weights ?? STRATEGY_WEIGHTS;
  const engine: EngineId = options.engine ?? 'fast';
  const ctx = makeEvalContext(weights, rules);
  const r = rankIndex(incomingCard);
  if ((state.remainingDeck[r] ?? 0) <= 0) throw new Error(`No ${rankLabel(incomingCard)} remaining in the deck`);
  if (state.gameOver) throw new Error('Game is over');

  const s = compactFromGame(state, incomingCard, rules);
  const buf = new Int32Array(64);
  const k = enumerateMoves(s, r, 1, ctx.cr, buf);

  const scored: Scored[] = [];
  for (let i = 0; i < k; i++) {
    const m = buf[i]!;
    const bd = new Float64Array(TERM_COUNT);
    const info = newMoveEvalInfo();
    const after = new Int32Array(s.cols.length);
    const v = evalMoveInPlace(s, r, m, ctx, bd, info, after);
    scored.push({ m, index: i, value: v, fastValue: v, bd, info, after });
  }

  let depth = 0;
  let fellBack = false;
  if (engine === 'expectimax' && k > 1) {
    const budget = options.timeBudgetMs ?? MAX_DECISION_TIME_MS;
    const res = searchExpectimax(s, r, buf.subarray(0, k), ctx, {
      maxDepth: options.maxDepth ?? 3,
      deadline: options.fixedDepth ? Infinity : t0 + budget,
      fixedDepth: options.fixedDepth,
      innerHolds: options.innerHolds,
    });
    if (res.depth >= 1) {
      depth = res.depth;
      for (const sc of scored) {
        const v = res.values[sc.index]!;
        sc.bd[TERM.LOOKAHEAD] = v - sc.fastValue;
        sc.value = v;
      }
    } else {
      fellBack = true;
    }
  }

  // Highest value first; ties keep enumeration order (plain plays, left columns first).
  const ranked = [...scored].sort((a, b) => b.value - a.value || a.index - b.index);
  const best = ranked[0]!;
  const move = toCardMove(best.m);
  const gap = ranked.length > 1 ? best.value - ranked[1]!.value : Infinity;
  const confidence = gap === Infinity ? 1 : gap / (gap + Math.max(1e-9, weights.confidenceScale));
  const outcome = outcomeOf(best, ctx);

  let action: RecommendedAction = 'PLAY';
  if (outcome.busts) action = 'BUST_ACCEPTED';
  else if (move.type === 'HOLD_AND_PLAY') action = 'HOLD_AND_PLAY';

  const alternatives: CandidateEvaluation[] = ranked.map((sc) => {
    const mv = toCardMove(sc.m);
    return { move: mv, label: moveLabel(mv), value: sc.value, outcome: outcomeOf(sc, ctx), terms: termsOf(sc.bd) };
  });

  const reasons = buildReasons(best, ranked, s, r, ctx);

  return {
    action,
    move,
    columnIndex: move.column,
    holdColumnIndex: move.type === 'HOLD_AND_PLAY' ? move.holdColumn : null,
    incomingCard,
    value: best.value,
    confidence,
    alternatives,
    reasons,
    outcome,
    engine,
    depth,
    decisionMs: now() - t0,
    fellBack,
  };
}
