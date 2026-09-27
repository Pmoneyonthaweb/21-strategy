/**
 * COACH · deviations – where the player did NOT do what the engine said, and what that was (estimated) worth.
 *
 * Pure: reads a ReplayRecord, touches nothing else. A deviation is
 *  · a CARD move whose decision says 'player-corrected' (or whose ActionRecord says followedRecommendation === false)
 *    and whose applied move differs from the recommended one, or
 *  · a standalone HOLD the player performed (no engine decision exists for it).
 *
 * The cost is an ESTIMATE taken from the alternatives the engine listed at decision time
 * (value of the recommended alternative − value of the applied one, in the engine's expected-final-score units).
 * When either value is missing the cost is null and counted in `unknownCosts` – never a misleading 0.
 * The exact hindsight number for the last ten cards is the oracle's job (engine/replayOracle.ts), not this file's.
 */
import type { AnyMove, CardMove, Rank } from '../types/game';
import type { ReplayDecision, ReplayRecord } from '../replay/schema';

export interface Deviation {
  /** Index into `record.moves`. */
  readonly index: number;
  /** 1-based number of the card concerned (for a hold: the number of cards dealt before it). */
  readonly cardNumber: number;
  readonly card: Rank | null;
  readonly kind: 'corrected' | 'hold';
  readonly recommended: CardMove | null;
  readonly applied: AnyMove;
  /** Estimated points given up by the applied move (positive = the recommendation was worth more). Null when unknown. */
  readonly estimatedCost: number | null;
}

export interface DeviationSummary {
  readonly deviations: readonly Deviation[];
  readonly count: number;
  /** Sum of the KNOWN costs only. */
  readonly estimatedCost: number;
  readonly unknownCosts: number;
  /** CARD moves in the record. */
  readonly cardMoves: number;
}

export function sameMove(a: AnyMove | null | undefined, b: AnyMove | null | undefined): boolean {
  if (!a || !b) return false;
  if (a.type !== b.type || a.column !== b.column) return false;
  return a.type === 'HOLD_AND_PLAY' && b.type === 'HOLD_AND_PLAY' ? a.holdColumn === b.holdColumn : true;
}

function valueOf(decision: ReplayDecision | null | undefined, move: AnyMove | null): number | null {
  if (!decision || !decision.alternatives || !move || move.type === 'HOLD') return null;
  const alt = decision.alternatives.find((a) => sameMove(a.move, move));
  return alt && Number.isFinite(alt.value) ? alt.value : null;
}

export function deviationsOf(record: Pick<ReplayRecord, 'moves' | 'decisions'>): DeviationSummary {
  const out: Deviation[] = [];
  let cards = 0;
  record.moves.forEach((m, i) => {
    const decision = record.decisions[i] ?? null;
    if (m.kind === 'CARD') cards++;
    if (m.actualMove.type === 'HOLD' || m.kind === 'HOLD') {
      out.push({ index: i, cardNumber: cards, card: m.incomingCard, kind: 'hold', recommended: null, applied: m.actualMove, estimatedCost: null });
      return;
    }
    const recommended = decision?.recommendedMove ?? m.recommendedMove ?? null;
    const flagged = decision?.actionSource === 'player-corrected' || m.followedRecommendation === false;
    if (!flagged || !recommended || sameMove(recommended, m.actualMove)) return;
    const recValue = valueOf(decision, recommended);
    const appliedValue = valueOf(decision, m.actualMove);
    const cost = recValue !== null && appliedValue !== null ? recValue - appliedValue : null;
    out.push({ index: i, cardNumber: cards, card: m.incomingCard, kind: 'corrected', recommended, applied: m.actualMove, estimatedCost: cost });
  });
  const known = out.filter((d) => d.estimatedCost !== null);
  return {
    deviations: out,
    count: out.length,
    estimatedCost: known.reduce((a, d) => a + (d.estimatedCost as number), 0),
    unknownCosts: out.length - known.length,
    cardMoves: cards,
  };
}

/** Share of CARD moves the player played as recommended (0..1), or null when the record has no card moves. */
export function engineFollowedShare(record: Pick<ReplayRecord, 'moves' | 'decisions'>): number | null {
  const summary = deviationsOf(record);
  if (summary.cardMoves === 0) return null;
  const corrected = summary.deviations.filter((d) => d.kind === 'corrected').length;
  return (summary.cardMoves - corrected) / summary.cardMoves;
}
