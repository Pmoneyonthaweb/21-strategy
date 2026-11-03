import type { CardMove, Column, GameState, Rank } from '../types/game';
import { GAME_RULES, type GameRules } from '../config/gameRules';
import { applyCard, createInitialState } from '../engine/gameEngine';
import { rankIndex } from '../engine/cards';

export const cards = (s: string): Rank[] => (s.trim() ? s.split(',').map((x) => x.trim() as Rank) : []);

export const play = (column: number): CardMove => ({ type: 'PLAY', column });
export const holdPlay = (holdColumn: number, column: number): CardMove => ({ type: 'HOLD_AND_PLAY', holdColumn, column });

/** Apply a card or throw with the engine's error message. */
export function must(state: GameState, card: Rank, move: CardMove, rules: GameRules = GAME_RULES): GameState {
  const r = applyCard(state, card, move, {}, rules);
  if (!r.ok) throw new Error(r.error.message);
  return r.state;
}

/**
 * Build a state with specific column contents by actually playing the cards
 * (so deck counts / history stay consistent). Columns must not score or bust.
 */
export function stateWithColumns(cols: string[], rules: GameRules = GAME_RULES, base?: GameState): GameState {
  let s = base ?? createInitialState(rules);
  cols.forEach((col, i) => {
    for (const c of cards(col)) s = must(s, c, play(i), rules);
  });
  return s;
}

/**
 * Directly construct a state with arbitrary columns + deck (bypasses history –
 * only for strategy scenarios where the path to the position does not matter).
 */
export function syntheticState(
  cols: string[],
  opts: { remaining?: Partial<Record<Rank, number>>; holds?: number; busts?: number; streak?: number } = {},
  rules: GameRules = GAME_RULES,
): GameState {
  const base = createInitialState(rules);
  const columns: Column[] = cols.map((c) => cards(c));
  while (columns.length < rules.columnCount) columns.push([]);
  const remaining = [...rules.deckComposition];
  for (const col of columns) for (const c of col) remaining[rankIndex(c)]!--;
  if (opts.remaining) {
    for (const [rank, n] of Object.entries(opts.remaining)) remaining[rankIndex(rank as Rank)] = n!;
  }
  const seen: Rank[] = [];
  for (let r = 0; r < remaining.length; r++) {
    const missing = rules.deckComposition[r]! - remaining[r]!;
    for (let i = 0; i < missing; i++) seen.push((['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'] as const)[r]);
  }
  const holdsUsed = rules.maxHolds - (opts.holds ?? rules.maxHolds);
  const busts = opts.busts ?? 0;
  return {
    ...base,
    columns,
    remainingDeck: remaining,
    cardsSeen: seen,
    cardsProcessed: seen.length,
    holdsUsed,
    holdsRemaining: rules.maxHolds - holdsUsed,
    bustsUsed: busts,
    livesRemaining: rules.maxLives - busts,
    perfectRunStillPossible: busts === 0,
    currentStreak: opts.streak ?? 0,
  };
}
