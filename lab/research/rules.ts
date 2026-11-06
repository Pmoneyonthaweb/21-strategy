/**
 * Rule-level conformance checks.
 *
 * These are hand-calculated sequences through the immutable game engine, not a
 * restatement of the rule object. They are run before any strategy experiment:
 * if a scoring, bust, hold or streak rule disagrees with the documented table,
 * the lab stops rather than diagnosing decisions under the wrong objective.
 */
import { GAME_RULES, rulesVersion, type GameRules } from '../../src/config/gameRules';
import { applyCard, createInitialState } from '../../src/engine/gameEngine';
import type { Rank } from '../../src/types/game';

export interface RuleCheck {
  readonly id: string;
  readonly description: string;
  readonly expected: string;
  readonly observed: string;
  readonly pass: boolean;
  readonly classification: 'CONFIRMED' | 'ASSUMED';
}

export interface RuleTableRow {
  readonly rule: string;
  readonly value: string;
  readonly source: string;
}

const R = (n: number): Rank => (n === 1 ? 'A' : n === 10 ? 'T' : (String(n) as Rank));

interface Placed {
  readonly card: Rank;
  readonly column: number;
  readonly hold?: number;
}

function play(sequence: readonly Placed[], rules: GameRules = GAME_RULES) {
  let state = createInitialState(rules);
  const deltas: number[] = [];
  const events: string[] = [];
  for (const step of sequence) {
    const before = state.currentScore;
    const applied = applyCard(
      state,
      step.card,
      step.hold === undefined ? { type: 'PLAY', column: step.column } : { type: 'HOLD_AND_PLAY', column: step.column, holdColumn: step.hold },
      {},
      rules,
    );
    if (!applied.ok) throw new Error(`Rule-check sequence illegal: ${applied.error.message}`);
    state = applied.state;
    deltas.push(state.currentScore - before);
    events.push(applied.events.map((e) => e.type).join('+') || 'PLACE');
  }
  return { state, deltas, events };
}

function check(id: string, description: string, expected: string, observed: string, classification: 'CONFIRMED' | 'ASSUMED' = 'CONFIRMED'): RuleCheck {
  return { id, description, expected, observed, pass: expected === observed, classification };
}

/** The scoring table as implemented by src/config/gameRules.ts and scoringEngine.ts. */
export function ruleTable(): RuleTableRow[] {
  const streak = GAME_RULES.streakBonusTable;
  return [
    { rule: '21', value: `${GAME_RULES.score21} points; lane clears`, source: 'GAME_RULES.score21 + scoringEngine.resolveColumnSummary' },
    { rule: '3 consecutive sevens (7-7-7)', value: `${GAME_RULES.scoreThreeSevens} points; lane clears`, source: 'GAME_RULES.scoreThreeSevens' },
    { rule: 'five cards under 21', value: `${GAME_RULES.scoreFiveCard} points; lane clears`, source: 'GAME_RULES.scoreFiveCard' },
    { rule: 'five-card 21', value: `${GAME_RULES.scoreFiveCard21} points (highest only)`, source: 'GAME_RULES.scoreFiveCard21 + stacking.mode HIGHEST_ONLY' },
    { rule: 'combination stacking', value: `HIGHEST_ONLY (777+21 ${GAME_RULES.stacking.threeSevensPlus21}, five-card-21+five-card ${GAME_RULES.stacking.fiveCard21PlusFiveCard}, five-card-21+21 ${GAME_RULES.stacking.fiveCard21Plus21})`, source: 'GAME_RULES.stacking' },
    { rule: 'consecutive scoring clears', value: `${streak.join(' / ')} per consecutive clear (index 0..${streak.length - 1})`, source: 'GAME_RULES.streakBonusTable' },
    { rule: 'streak reset', value: `non-scoring card=${GAME_RULES.streak.resetOnNonScoringCard}, bust=${GAME_RULES.streak.resetOnBust}, hold=${GAME_RULES.streak.resetOnHold}`, source: 'GAME_RULES.streak' },
    { rule: 'bust', value: 'no points, one life, lane cleared', source: 'gameEngine.applyCard BUST branch' },
    { rule: 'lives / holds', value: `${GAME_RULES.maxLives} lives, ${GAME_RULES.maxHolds} holds`, source: 'GAME_RULES.maxLives / maxHolds' },
    { rule: 'Perfect deck', value: `${GAME_RULES.perfectDeckBonus} only when the deck is exhausted with zero busts`, source: 'gameEngine terminal scoring' },
    { rule: 'stranded cards', value: 'count nothing', source: 'compact simulator cardsStranded, gameEngine end-of-deck score' },
    { rule: 'deck', value: `A-9 four copies each, ten-value ${GAME_RULES.deckComposition[9]} copies (52 cards)`, source: 'GAME_RULES.deckComposition' },
    { rule: 'decision information', value: 'board, banked score, lives, holds, streak, current rank, unseen counts; never the shuffled suffix', source: 'lab observation copy + simulator chooser signature' },
  ];
}

/** Execute the hand-calculated checks. Throws on a failed check. */
export function runRuleChecks(): { checks: RuleCheck[]; table: RuleTableRow[]; rulesVersion: string } {
  const checks: RuleCheck[] = [];

  const three = play([{ card: R(10), column: 0 }, { card: R(6), column: 0 }, { card: R(5), column: 0 }]);
  checks.push(check('21', '10 + 6 + 5 scores 21', '400', String(three.deltas[2])));

  const sevens = play([{ card: R(7), column: 0 }, { card: R(7), column: 0 }, { card: R(7), column: 0 }]);
  checks.push(check('777', 'three sevens score their own award', '600', String(sevens.deltas[2])));

  const five = play([
    { card: R(2), column: 0 }, { card: R(3), column: 0 }, { card: R(4), column: 0 },
    { card: R(5), column: 0 }, { card: R(6), column: 0 },
  ]);
  checks.push(check('five-card', '2+3+4+5+6 (20) scores the five-card award', '800', String(five.deltas[4])));

  const five21 = play([
    { card: R(2), column: 0 }, { card: R(3), column: 0 }, { card: R(4), column: 0 },
    { card: R(5), column: 0 }, { card: R(7), column: 0 },
  ]);
  checks.push(
    check(
      'five-card-21-stacking',
      '2+3+4+5+7 (21 in five cards) pays the five-card-21 award only, not 1000+800',
      '1000',
      String(five21.deltas[4]),
    ),
  );

  // Consecutive clears must be consecutive CARDS: prepare four 10+6 lanes, then cash all four fives.
  const streak = play([
    { card: R(10), column: 0 }, { card: R(6), column: 0 },
    { card: R(10), column: 1 }, { card: R(6), column: 1 },
    { card: R(10), column: 2 }, { card: R(6), column: 2 },
    { card: R(10), column: 3 }, { card: R(6), column: 3 },
    { card: R(5), column: 0 }, { card: R(5), column: 1 }, { card: R(5), column: 2 }, { card: R(5), column: 3 },
  ]);
  checks.push(check('streak-1', 'first consecutive clear has no bonus', '400', String(streak.deltas[8])));
  checks.push(check('streak-2', 'second consecutive clear pays +250', '650', String(streak.deltas[9])));
  checks.push(check('streak-3', 'third consecutive clear pays +500', '900', String(streak.deltas[10])));
  checks.push(check('streak-4', 'fourth consecutive clear pays +1000', '1400', String(streak.deltas[11])));

  // A non-scoring placement resets the streak.
  const reset = play([
    { card: R(10), column: 0 }, { card: R(6), column: 0 }, { card: R(5), column: 0 },
    { card: R(2), column: 1 },
    { card: R(10), column: 2 }, { card: R(6), column: 2 }, { card: R(5), column: 2 },
  ]);
  checks.push(check('streak-reset-card', 'a non-scoring card resets the chain', '400', String(reset.deltas[6])));

  // A Hold does not reset the streak: hold a non-empty lane on the SAME card that scores 21 in another lane.
  const held = play([
    { card: R(10), column: 0 }, { card: R(6), column: 0 },
    { card: R(10), column: 1 }, { card: R(6), column: 1 },
    { card: R(2), column: 3 },
    { card: R(5), column: 0 },
    { card: R(5), column: 1, hold: 3 },
  ]);
  checks.push(check('streak-hold', 'a Hold does not reset the chain; the held lane is cleared', '650', String(held.deltas[6])));
  checks.push(check('hold-score', 'holding a lane awards no points itself', '0', String(held.deltas[6] - 650)));

  // A bust resets the streak and consumes one life.
  const bust = play([
    { card: R(10), column: 0 }, { card: R(6), column: 0 }, { card: R(5), column: 0 },
    { card: R(10), column: 1 }, { card: R(10), column: 1 }, { card: R(5), column: 1 },
  ]);
  checks.push(check('bust', 'a bust scores nothing', '0', String(bust.deltas[5])));
  checks.push(check('bust-life', 'a bust consumes one life', '2', String(bust.state.livesRemaining)));
  checks.push(check('bust-clears', 'a bust clears the lane', '0', String(bust.state.columns[1]!.length)));

  const resetBust = play([
    { card: R(10), column: 0 }, { card: R(6), column: 0 }, { card: R(5), column: 0 },
    { card: R(10), column: 1 }, { card: R(10), column: 1 }, { card: R(5), column: 1 },
    { card: R(10), column: 2 }, { card: R(6), column: 2 }, { card: R(5), column: 2 },
  ]);
  checks.push(check('streak-reset-bust', 'a bust resets the chain', '400', String(resetBust.deltas[8])));

  // Third bust terminates the game immediately and never pays Perfect.
  const dead = play([
    { card: R(10), column: 0 }, { card: R(10), column: 0 }, { card: R(5), column: 0 },
    { card: R(10), column: 1 }, { card: R(10), column: 1 }, { card: R(5), column: 1 },
    { card: R(10), column: 2 }, { card: R(10), column: 2 }, { card: R(5), column: 2 },
  ]);
  checks.push(check('third-bust-over', 'the third bust ends the game', 'true', String(dead.state.gameOver)));
  checks.push(check('third-bust-perfect', 'a busted deck never pays Perfect', 'false', String(dead.state.perfectBonusAwarded ?? false)));

  // The empty-lane Hold is illegal.
  const emptyHold = createInitialState(GAME_RULES);
  const illegal = applyCard(emptyHold, '5', { type: 'HOLD_AND_PLAY', column: 0, holdColumn: 0 });
  checks.push(check('empty-hold-illegal', 'a Hold needs a non-empty lane', 'false', String(illegal.ok)));

  // Deck composition.
  const deckTotal = GAME_RULES.deckComposition.reduce((a, b) => a + b, 0);
  checks.push(check('deck-size', 'the deck holds 52 cards', '52', String(deckTotal)));

  // A full no-bust game would pay Perfect; the rule object is the source of the value.
  checks.push(check('perfect-value', 'Perfect deck bonus is 1,000', '1000', String(GAME_RULES.perfectDeckBonus)));

  const failed = checks.filter((c) => !c.pass);
  if (failed.length) {
    throw new Error(
      `Rule checks failed: ${failed.map((c) => `${c.id} expected ${c.expected} observed ${c.observed}`).join('; ')}`,
    );
  }
  return { checks, table: ruleTable(), rulesVersion: rulesVersion() };
}
