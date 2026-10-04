/**
 * Replay one deck with a policy and record a per-card timeline: what was
 * played, what scored, the streak before/after, the streak bonus and the
 * running total – plus whether the policy DECLINED an immediate score (a
 * scoring placement existed but a different move was chosen), which is how the
 * BUILD → ARM → FIRE behaviour shows up in a game record.
 */
import type { ScoreType } from '../types/game';
import { streakLabel } from '../config/gameRules';
import { F_BUST, scoreTypesFromFlags, RANK_STRIDE } from './columnTable';
import { compactApply, createCompactState, moveHold, moveTarget, STEP, type CompactRules, type CompactState } from './compactGame';
import { computeChainStats } from './chainReadiness';
import { resetCompactForNewGame } from './simulator';
import { rankAt, rankLabel } from './cards';

export interface TimelineEntry {
  readonly card: number; // 1-based card number
  readonly rank: string;
  readonly move: string;
  readonly boardBefore: string;
  readonly scored: boolean;
  readonly busted: boolean;
  readonly types: readonly ScoreType[];
  readonly basePoints: number;
  readonly streakBefore: number;
  readonly streakAfter: number;
  readonly streakBonus: number;
  readonly streakLabel: string;
  readonly perfectBonus: number;
  readonly total: number;
  /** A scoring placement was available for this card, but the policy chose not to score. */
  readonly declinedScore: boolean;
  /** Best immediate points that were available (0 if none). */
  readonly availablePoints: number;
  /** Chain readiness of the board AFTER the move. */
  readonly armedLanesAfter: number;
  readonly scoringOutsAfter: number;
  readonly pChain2After: number;
}

function boardString(s: CompactState, cr: CompactRules): string {
  const T = cr.table;
  return Array.from(s.cols, (code) => (code === 0 ? '—' : `${T.total[code]}${T.soft[code] ? 's' : ''}/${T.count[code]}c`)).join(' | ');
}

function moveString(m: number): string {
  const h = moveHold(m);
  return h >= 0 ? `STAY C${h + 1} → C${moveTarget(m) + 1}` : `C${moveTarget(m) + 1}`;
}

export function replayWithTimeline(order: Uint8Array, choose: (s: CompactState, r: number) => number, cr: CompactRules): { timeline: TimelineEntry[]; finalScore: number; busts: number; holdsUsed: number } {
  const s = createCompactState(cr.rules.columnCount);
  resetCompactForNewGame(s, cr.rules);
  const T = cr.table;
  const timeline: TimelineEntry[] = [];
  for (let i = 0; i < order.length; i++) {
    const r = order[i]!;
    s.deck[r]!--;
    s.n--;
    let available = 0;
    for (let c = 0; c < s.cols.length; c++) {
      const idx = s.cols[c]! * RANK_STRIDE + r;
      if (!(T.flags[idx]! & F_BUST) && T.points[idx]! > available) available = T.points[idx]!;
    }
    const before = boardString(s, cr);
    const streakBefore = s.streak;
    const m = choose(s, r);
    compactApply(s, r, moveHold(m), moveTarget(m), cr);
    const scored = STEP.scored;
    const busted = STEP.bust;
    const types = scored ? scoreTypesFromFlags(STEP.flags) : [];
    const base = STEP.basePoints;
    const bonus = STEP.streakBonus;
    const perfect = STEP.perfectBonus;
    const over = STEP.gameOver;
    const total = s.score;
    const streakAfter = s.streak;
    const C = over ? null : computeChainStats(s.cols, s.deck, s.n, s.streak, cr, 2);
    timeline.push({
      card: i + 1,
      rank: rankLabel(rankAt(r)),
      move: moveString(m),
      boardBefore: before,
      scored,
      busted,
      types,
      basePoints: base,
      streakBefore,
      streakAfter,
      streakBonus: bonus,
      streakLabel: bonus > 0 ? streakLabel(streakAfter) : '',
      perfectBonus: perfect,
      total,
      declinedScore: !scored && available > 0,
      availablePoints: available,
      armedLanesAfter: C ? C.armedLanes : 0,
      scoringOutsAfter: C ? C.scoringOutCards : 0,
      pChain2After: C ? C.p2 : 0,
    });
    if (over) break;
  }
  return { timeline, finalScore: s.score, busts: s.busts, holdsUsed: s.holdsUsed };
}

/** Text lines of the scoring-event timeline (card #, hand, base, streak, bonus, total). */
export function formatScoringTimeline(timeline: readonly TimelineEntry[]): string[] {
  const lines: string[] = [];
  for (const e of timeline) {
    if (e.scored) {
      const hand = e.types.join('+').replace('TWENTY_ONE', '21').replace('THREE_SEVENS', '777').replace('FIVE_CARD_21', '5-card 21').replace('FIVE_CARD', '5-card hand');
      lines.push(
        `Card ${String(e.card).padStart(2)}  ${e.rank.padStart(2)} → ${e.move.padEnd(14)} ${hand.padEnd(12)} +${e.basePoints}  streak ${e.streakBefore}→${e.streakAfter}${e.streakBonus ? `  ${e.streakLabel} +${e.streakBonus}` : ''}${e.perfectBonus ? `  PERFECT +${e.perfectBonus}` : ''}  total ${e.total.toLocaleString('en-US')}`,
      );
    } else if (e.busted) {
      lines.push(`Card ${String(e.card).padStart(2)}  ${e.rank.padStart(2)} → ${e.move.padEnd(14)} BUST (−1 life)  streak ${e.streakBefore}→${e.streakAfter}  total ${e.total.toLocaleString('en-US')}`);
    } else if (e.perfectBonus) {
      lines.push(`Card ${String(e.card).padStart(2)}  ${e.rank.padStart(2)} → ${e.move.padEnd(14)} PERFECT +${e.perfectBonus}  total ${e.total.toLocaleString('en-US')}`);
    }
  }
  return lines;
}
