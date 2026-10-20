/**
 * Compact column representation for the hot paths (strategy search and
 * Monte-Carlo simulation).
 *
 * A column is packed into a small integer "code":
 *     bits 0-2  card count (0..7)
 *     bits 3-7  hard total (0..31)
 *     bit  8    contains an Ace
 *     bit  9    every card is a 7
 * Code 0 is the empty column.
 *
 * The transition table (code × rank → next code / points / flags) is GENERATED
 * by calling the canonical scoring engine for every reachable state, so the
 * rules still live in exactly one place (scoringEngine.ts + gameRules.ts).
 */

import type { Column, Rank, ScoreType } from '../types/game';
import { GAME_RULES, type GameRules } from '../config/gameRules';
import { addCardToSummary, bestTotal, summarizeColumn, type ColumnSummary } from './handEvaluator';
import { resolveColumnSummary } from './scoringEngine';
import { rankIndex } from './cards';
import { resolveWildPlacement } from './wildScoring';

/**
 * Row width of every per-(code, rank) table: `code * RANK_STRIDE + r`. It is the size of the full RANKS alphabet
 * (11, including the wild black Jack), NOT the number of ranks a rule set uses – that is `ColumnTable.nr` /
 * `CompactRules.nr` (= rules.deckComposition.length, 10 for Triumph). Use RANK_STRIDE for array sizing and index
 * math only; loops over ranks / deck entries go to `nr`. A rank row outside the rules' alphabet is a loud bust.
 */
export const RANK_STRIDE = 11;
export const CODE_SPACE = 1024;

export const F_BUST = 1;
export const F_SCORED = 2;
export const F_CLEARS = 4;
export const F_T21 = 8;
export const F_T777 = 16;
export const F_T5 = 32;
export const F_T521 = 64;
/** Blitz: the placed card was the wild black Jack (always a scoring clear, never a bust; see wildScoring.ts). */
export const F_WILD = 128;

export function packSummary(s: ColumnSummary): number {
  return (s.cardCount & 7) | ((s.hardTotal & 31) << 3) | ((s.hasAce ? 1 : 0) << 8) | ((s.allSevens ? 1 : 0) << 9);
}

export function unpackCode(code: number): ColumnSummary {
  return {
    cardCount: code & 7,
    hardTotal: (code >> 3) & 31,
    hasAce: ((code >> 8) & 1) === 1,
    allSevens: ((code >> 9) & 1) === 1,
  };
}

/**
 * Absorbing code for a busted column that stays on the board (only possible
 * when GAME_RULES.bustClearsColumn is false). Every further card busts it again.
 */
export const DEAD_CODE = packSummary({ cardCount: 7, hardTotal: 31, hasAce: false, allSevens: false });

export function columnToCode(column: Column): number {
  const s = summarizeColumn(column);
  return s.hardTotal > 21 ? DEAD_CODE : packSummary(s);
}

export function scoreTypesFromFlags(flags: number): ScoreType[] {
  const out: ScoreType[] = [];
  if (flags & F_T21) out.push('TWENTY_ONE');
  if (flags & F_T777) out.push('THREE_SEVENS');
  if (flags & F_T5) out.push('FIVE_CARD');
  if (flags & F_T521) out.push('FIVE_CARD_21');
  if (flags & F_WILD) out.push('WILD');
  return out;
}

export interface ColumnTable {
  readonly rules: GameRules;
  /** Number of ranks in the rules' alphabet (rules.deckComposition.length; 10 for Triumph). Rows nr … RANK_STRIDE−1 are busts. */
  readonly nr: number;
  /** [code*RANK_STRIDE + rank] → code after placing (0 when the column cleared). */
  readonly next: Uint16Array;
  /** [code*RANK_STRIDE + rank] → base points scored (before streak bonus). */
  readonly points: Int32Array;
  /** [code*RANK_STRIDE + rank] → F_* flags. */
  readonly flags: Uint8Array;
  /** [code] → best total (Ace-adjusted). */
  readonly total: Uint8Array;
  readonly hard: Uint8Array;
  readonly count: Uint8Array;
  readonly soft: Uint8Array;
  readonly hasAce: Uint8Array;
  readonly allSevens: Uint8Array;
  /** [code] → 1 when the code is reachable in real play. */
  readonly valid: Uint8Array;
  /** Reachable non-empty codes (for tests / enumeration). */
  readonly reachable: readonly number[];
}

const cache = new WeakMap<GameRules, ColumnTable>();

export function getColumnTable(rules: GameRules = GAME_RULES): ColumnTable {
  const hit = cache.get(rules);
  if (hit) return hit;
  const t = buildColumnTable(rules);
  cache.set(rules, t);
  return t;
}

function buildColumnTable(rules: GameRules): ColumnTable {
  const nr = rules.deckComposition.length;
  if (!(nr >= 1 && nr <= RANK_STRIDE)) throw new RangeError(`deckComposition has ${nr} ranks; the column table supports 1 … ${RANK_STRIDE}`);
  const next = new Uint16Array(CODE_SPACE * RANK_STRIDE);
  const points = new Int32Array(CODE_SPACE * RANK_STRIDE);
  const flags = new Uint8Array(CODE_SPACE * RANK_STRIDE);
  const total = new Uint8Array(CODE_SPACE);
  const hard = new Uint8Array(CODE_SPACE);
  const count = new Uint8Array(CODE_SPACE);
  const soft = new Uint8Array(CODE_SPACE);
  const hasAce = new Uint8Array(CODE_SPACE);
  const allSevens = new Uint8Array(CODE_SPACE);
  const valid = new Uint8Array(CODE_SPACE);
  const reachable: number[] = [];

  // Ranks outside the rules' alphabet (rows nr … RANK_STRIDE−1, e.g. the wild row of a 10-rank preset) must be a LOUD
  // bust on every code – never a free clear – so an out-of-alphabet index can only ever lose a life, not score.
  for (let code = 0; code < CODE_SPACE; code++) {
    for (let r = nr; r < RANK_STRIDE; r++) {
      const i = code * RANK_STRIDE + r;
      flags[i] = F_BUST;
      next[i] = DEAD_CODE;
      points[i] = 0;
    }
  }

  // Breadth-first enumeration of every column state reachable from empty (over the rules' ranks only).
  const queue: ColumnSummary[] = [{ cardCount: 0, hardTotal: 0, hasAce: false, allSevens: false }];
  valid[0] = 1;
  while (queue.length > 0) {
    const s = queue.shift()!;
    const code = packSummary(s);
    total[code] = bestTotal(s.hardTotal, s.hasAce);
    hard[code] = s.hardTotal;
    count[code] = s.cardCount;
    soft[code] = s.hasAce && s.hardTotal + 10 <= 21 ? 1 : 0;
    hasAce[code] = s.hasAce ? 1 : 0;
    allSevens[code] = s.allSevens ? 1 : 0;
    for (let r = 0; r < nr; r++) {
      const i = code * RANK_STRIDE + r;
      // The wild (Blitz black Jack) never joins the column: its row is a scoring clear on EVERY code, the empty
      // column included, decided by resolveWildPlacement (the single home of the wild semantics).
      const wild = rules.blitz !== undefined && r === rules.blitz.wildRank;
      const ns = wild ? s : addCardToSummary(s, r);
      const ev = wild ? resolveWildPlacement(s, rules)! : resolveColumnSummary(ns, rules);
      let f = 0;
      if (ev.busted) f |= F_BUST;
      if (ev.points > 0 || ev.scores.length > 0) f |= F_SCORED;
      if (ev.clears) f |= F_CLEARS;
      for (const st of ev.scores) {
        if (st === 'TWENTY_ONE') f |= F_T21;
        else if (st === 'THREE_SEVENS') f |= F_T777;
        else if (st === 'FIVE_CARD') f |= F_T5;
        else if (st === 'FIVE_CARD_21') f |= F_T521;
        else f |= F_WILD;
      }
      flags[i] = f;
      points[i] = ev.busted ? 0 : ev.points;
      if (ev.clears) {
        next[i] = 0;
      } else if (ev.busted) {
        // bustClearsColumn = false: the column stays (dead) on the board.
        next[i] = DEAD_CODE;
        if (!valid[DEAD_CODE]) {
          valid[DEAD_CODE] = 1;
          total[DEAD_CODE] = 21;
          hard[DEAD_CODE] = 31;
          count[DEAD_CODE] = 7;
          for (let r2 = 0; r2 < nr; r2++) {
            const j = DEAD_CODE * RANK_STRIDE + r2;
            next[j] = DEAD_CODE;
            flags[j] = F_BUST;
            points[j] = 0;
          }
        }
      } else {
        const nc = packSummary(ns);
        next[i] = nc;
        if (!valid[nc]) {
          valid[nc] = 1;
          reachable.push(nc);
          queue.push(ns);
        }
      }
    }
  }
  return { rules, nr, next, points, flags, total, hard, count, soft, hasAce, allSevens, valid, reachable };
}

/** Convenience used by tests: code after adding a Rank to a code. */
export function codeAfter(table: ColumnTable, code: number, rank: Rank): number {
  return table.next[code * RANK_STRIDE + rankIndex(rank)]!;
}
