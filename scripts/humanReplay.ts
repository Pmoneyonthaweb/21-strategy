/**
 * The recorded 11,000-point human game (regressions/human/human-11000.json): validates the deck, replays the
 * HUMAN's moves through the real game engine and prints the score after every card, the checkpoints and the
 * final score – under the configured rules and, for comparison, under any rule variant.
 *
 *   npx tsx scripts/humanReplay.ts [--rules old4th]
 */
import { readFileSync } from 'node:fs';
import type { CardMove, GameState, Rank } from '../src/types/game';
import { GAME_RULES, withRules, type GameRules } from '../src/config/gameRules';
import { applyCard, createInitialState } from '../src/engine/gameEngine';
import { arg } from './simulate';

export interface HumanFixture {
  readonly id: string;
  readonly finalScore: number;
  readonly stay: { readonly beforeCard: number; readonly column: number };
  readonly tokens: readonly string[];
  readonly checkpointsBeforePerfect: Readonly<Record<string, number>>;
}

export interface ParsedCard { readonly card: string; readonly rank: Rank; readonly suit: string; readonly column: number }

export function loadHumanFixture(path = 'regressions/human/human-11000.json'): HumanFixture {
  return JSON.parse(readFileSync(path, 'utf8')) as HumanFixture;
}

export function parseToken(token: string): ParsedCard {
  const m = /^(10|[2-9]|[AJQK])([SHDC]):([1-4])$/.exec(token);
  if (!m) throw new Error(`bad token "${token}"`);
  const face = m[1]!;
  const rank: Rank = face === 'A' ? 'A' : face === '10' || face === 'J' || face === 'Q' || face === 'K' ? 'T' : (face as Rank);
  return { card: `${face}${m[2]}`, rank, suit: m[2]!, column: Number(m[3]) - 1 };
}

/** One complete standard deck: 52 distinct cards, 13 faces × 4 suits. */
export function validateDeck(cards: readonly ParsedCard[]): string[] {
  const problems: string[] = [];
  if (cards.length !== 52) problems.push(`${cards.length} cards, expected 52`);
  const seen = new Set<string>();
  for (const c of cards) {
    if (seen.has(c.card)) problems.push(`duplicate ${c.card}`);
    seen.add(c.card);
  }
  for (const face of ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']) for (const suit of 'SHDC') if (!seen.has(`${face}${suit}`)) problems.push(`missing ${face}${suit}`);
  return problems;
}

/** Replay the human's moves; returns the state after every card (index i = after card i + 1). */
export function replayHuman(fx: HumanFixture, rules: GameRules = GAME_RULES): GameState[] {
  const cards = fx.tokens.map(parseToken);
  let s = createInitialState(rules);
  const states: GameState[] = [];
  cards.forEach((c, i) => {
    const move: CardMove = i + 1 === fx.stay.beforeCard ? { type: 'HOLD_AND_PLAY', holdColumn: fx.stay.column - 1, column: c.column } : { type: 'PLAY', column: c.column };
    const r = applyCard(s, c.rank, move, {}, rules);
    if (!r.ok) throw new Error(`card ${i + 1} (${c.card} → C${c.column + 1}): ${r.error.message}`);
    s = r.state;
    states.push(s);
  });
  return states;
}

if (process.argv[1]?.endsWith('humanReplay.ts')) {
  const fx = loadHumanFixture();
  const variant = arg('rules');
  const rules = variant === 'old4th' ? withRules({ streakBonusTable: [0, 250, 500] }) : GAME_RULES;
  const cards = fx.tokens.map(parseToken);
  const problems = validateDeck(cards);
  console.log(`deck: ${problems.length === 0 ? '52 distinct cards, complete' : problems.join(', ')}`);
  const states = replayHuman(fx, rules);
  let prev = 0;
  states.forEach((st, i) => {
    const pts = st.currentScore - prev;
    prev = st.currentScore;
    const cp = fx.checkpointsBeforePerfect[String(i + 1)];
    const ev = st.actionHistory[st.actionHistory.length - 1]!.events.filter((e) => e.type === 'SCORE' || e.type === 'BUST' || e.type === 'PERFECT_BONUS' || e.type === 'HOLD');
    console.log(`${String(i + 1).padStart(2)} ${cards[i]!.card.padEnd(3)}→C${cards[i]!.column + 1}  +${String(pts).padEnd(5)} total ${String(st.currentScore).padStart(6)} streak ${st.currentStreak}  cols [${st.columns.map((c) => c.join('')).join(' | ')}] ${ev.map((e) => e.type + (e.type === 'SCORE' ? `(${e.points}+${e.streakBonus})` : '')).join(' ')}${cp !== undefined ? `   checkpoint ${cp}` : ''}`);
  });
  const last = states[states.length - 1]!;
  console.log(`\nfinal ${last.currentScore} (expected ${fx.finalScore}) · busts ${last.bustsUsed} · STAYs ${last.holdsUsed} · perfect ${last.perfectRunStillPossible} · rules streak table ${JSON.stringify(rules.streakBonusTable)}`);
}
