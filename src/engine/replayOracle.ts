/**
 * REPLAY ORACLE – what the last cards of a recorded game were really worth.
 *
 * Replays an action history through the real game engine and, for every card inside the exact
 * endgame range, asks the exact solver for the value of (a) the move that was actually played,
 * (b) the move the live engine recommended at the time and (c) the best move. Values are exact
 * expected FINAL scores under the configured rules with the remaining cards in random order – so a
 * "loss" is a real, provable loss in expectation, not an opinion of the value model.
 *
 * Used by the Replay screen (learning from real matches) – never on the live input path.
 */
import type { ActionRecord, CardMove, GameState, Rank } from '../types/game';
import { GAME_RULES, type GameRules } from '../config/gameRules';
import { rankIndex } from './cards';
import { F_BUST, F_CLEARS, RANK_STRIDE } from './columnTable';
import { compactFromGame, encodeMove, enumerateMoves, getCompactRules, moveHold, moveTarget } from './compactGame';
import { endgameSolverFor } from './endgameSolver';
import { applyCard, applyStandaloneHold, createInitialState } from './gameEngine';

export interface OracleCheckRow {
  /** Index into the action history. */
  readonly index: number;
  readonly cardNumber: number;
  readonly card: Rank;
  /** Cards remaining including this one. */
  readonly cardsRemaining: number;
  readonly actual: CardMove;
  readonly recommended: CardMove | null;
  readonly best: CardMove;
  /** Exact expected final score after each move. */
  readonly actualValue: number;
  readonly recommendedValue: number | null;
  readonly bestValue: number;
  /** Points scored immediately (hand + streak bonus). */
  readonly actualImmediate: number;
  readonly bestImmediate: number;
  /** Plain-language effects of choosing the best move instead of the actual one. */
  readonly effects: readonly string[];
}

export interface OracleCheck {
  readonly rows: readonly OracleCheckRow[];
  /** Decisions analysed / decisions inside the range that could not be solved within the time budget. */
  readonly analysed: number;
  readonly skipped: number;
  /** Σ (best − actual) and Σ (best − recommended) over the analysed decisions. */
  readonly lossActual: number;
  readonly lossRecommended: number;
  readonly maxCards: number;
}

const toCardMove = (m: number): CardMove => (moveHold(m) >= 0 ? { type: 'HOLD_AND_PLAY', holdColumn: moveHold(m), column: moveTarget(m) } : { type: 'PLAY', column: moveTarget(m) });
const encode = (mv: CardMove): number => (mv.type === 'HOLD_AND_PLAY' ? encodeMove(mv.holdColumn, mv.column) : encodeMove(-1, mv.column));
const now: () => number = typeof performance !== 'undefined' && typeof performance.now === 'function' ? () => performance.now() : () => Date.now();

export function oracleCheck(history: readonly ActionRecord[], opts: { maxCards?: number; budgetMs?: number; rules?: GameRules } = {}): OracleCheck {
  const rules = opts.rules ?? GAME_RULES;
  const maxCards = opts.maxCards ?? 10;
  const deadline = now() + (opts.budgetMs ?? 4000);
  const cr = getCompactRules(rules);
  const solver = endgameSolverFor(cr);
  const rows: OracleCheckRow[] = [];
  let analysed = 0;
  let skipped = 0;
  let lossActual = 0;
  let lossRecommended = 0;
  if (!solver) return { rows, analysed, skipped, lossActual, lossRecommended, maxCards };

  // Collect the positions first, then solve from the END of the game backwards: the small positions
  // are instant and leave their sub-results in the solver's memo for the bigger ones.
  const pending: { index: number; state: GameState; record: ActionRecord }[] = [];
  let state = createInitialState(rules);
  for (let i = 0; i < history.length; i++) {
    const rec = history[i]!;
    if (rec.kind === 'CARD' && rec.incomingCard && rec.actualMove.type !== 'HOLD') {
      const remaining = state.remainingDeck.reduce((a, b) => a + b, 0);
      if (remaining <= maxCards) pending.push({ index: i, state, record: rec });
      const r = applyCard(state, rec.incomingCard, rec.actualMove, {}, rules);
      if (!r.ok) break; // a history the engine cannot replay (edited state) – analyse what we have
      state = r.state;
    } else if (rec.kind === 'HOLD' && rec.actualMove.type === 'HOLD') {
      const r = applyStandaloneHold(state, rec.actualMove.column, {}, rules);
      if (!r.ok) break;
      state = r.state;
    }
  }

  const buf = new Int32Array(64);
  const T = cr.table;
  for (let p = pending.length - 1; p >= 0; p--) {
    const { index, state: st, record } = pending[p]!;
    const card = record.incomingCard!;
    const r = rankIndex(card);
    const s = compactFromGame(st, card, rules);
    const k = enumerateMoves(s, r, 1, cr, buf);
    const moves = buf.subarray(0, k);
    const res = solver.solve(s, r, moves, deadline);
    if (!res.telemetry.complete) {
      skipped += p + 1;
      break;
    }
    analysed++;
    // The move generator lists identical lanes once (the first one): map a recorded move onto that form.
    const canonical = (m: number): number => {
      const h = moveHold(m);
      const t = moveTarget(m);
      const firstWith = (code: number, skip: number): number => {
        for (let c = 0; c < s.cols.length; c++) if (c !== skip && s.cols[c] === code) return c;
        return t;
      };
      if (h < 0) return encodeMove(-1, firstWith(s.cols[t]!, -1));
      const h2 = firstWith(s.cols[h]!, -1);
      if (t === h || s.cols[t] === 0) return encodeMove(h2, h2); // into the emptied lane (or any other empty one)
      return encodeMove(h2, firstWith(s.cols[t]!, h2));
    };
    const valueOf = (mv: CardMove | null): number | null => {
      if (!mv) return null;
      const code = canonical(encode(mv));
      for (let i = 0; i < k; i++) if (moves[i] === code) return res.values[i]! + st.currentScore;
      return null;
    };
    let bi = 0;
    for (let i = 1; i < k; i++) if (res.values[i]! > res.values[bi]!) bi = i;
    const best = toCardMove(moves[bi]!);
    const bestValue = res.values[bi]! + st.currentScore;
    const actual = record.actualMove as CardMove;
    const actualValue = valueOf(actual) ?? bestValue;
    const recommendedValue = valueOf(record.recommendedMove);
    lossActual += bestValue - actualValue;
    if (recommendedValue !== null) lossRecommended += bestValue - recommendedValue;
    if (bestValue - actualValue < 0.5 && (recommendedValue === null || bestValue - recommendedValue < 0.5)) continue;

    const outcome = (mv: CardMove) => {
      const code = mv.type === 'HOLD_AND_PLAY' && mv.holdColumn === mv.column ? 0 : s.cols[mv.column]!;
      const i = code * RANK_STRIDE + r;
      const f = T.flags[i]!;
      const scores = !(f & F_BUST) && (f & F_CLEARS) !== 0;
      const streakAfter = scores ? st.currentStreak + 1 : 0;
      return { bust: (f & F_BUST) !== 0, scores, immediate: scores ? T.points[i]! + cr.streakBonusAt(streakAfter, i) : 0, streakAfter };
    };
    const a = outcome(actual);
    const b = outcome(best);
    const effects: string[] = [];
    if (b.immediate !== a.immediate) effects.push(`immediate ${b.immediate >= a.immediate ? '+' : '−'}${Math.abs(b.immediate - a.immediate).toLocaleString('en-US')}`);
    if (a.scores && !b.scores) effects.push('delays the score to fire it inside a chain');
    if (!a.scores && b.scores) effects.push('takes a score that was available');
    if (b.streakAfter !== a.streakAfter) effects.push(`streak after the card ${a.streakAfter} → ${b.streakAfter}`);
    if (a.bust && !b.bust) effects.push(st.perfectRunStillPossible ? 'avoids the bust – keeps the Perfect bonus alive' : 'avoids the bust');
    if (best.type === 'HOLD_AND_PLAY' && actual.type !== 'HOLD_AND_PLAY') effects.push('uses a STAY here');
    if (best.type !== 'HOLD_AND_PLAY' && actual.type === 'HOLD_AND_PLAY') effects.push('keeps the STAY');
    rows.push({
      index,
      cardNumber: st.cardsProcessed + 1,
      card,
      cardsRemaining: s.n + 1,
      actual,
      recommended: record.recommendedMove,
      best,
      actualValue,
      recommendedValue,
      bestValue,
      actualImmediate: a.immediate,
      bestImmediate: b.immediate,
      effects,
    });
  }
  rows.reverse();
  return { rows, analysed, skipped, lossActual, lossRecommended, maxCards };
}
