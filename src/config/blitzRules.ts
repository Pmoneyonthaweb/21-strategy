/**
 * ============================================================================
 *  21 BLITZ RULES (Tether Studios / Skillz) – the ONLY place the Blitz preset's rule values live.
 * ============================================================================
 *
 * Source: the published rules page https://tetherstudios.com/game-rules/21-blitz as TRANSCRIBED in the user's brief
 * (checked by the author on 2026-10-04). The page, the App Store listing and the Skillz terms could NOT be fetched from
 * the environment this preset was built in (network egress blocked), so no rule here is independently verified against
 * the live game: evidence is TRANSCRIBED, INFERRED or PROVISIONAL (see BLITZ_RULE_EVIDENCE and the calibration
 * checklist). Observed traces of real games are the way to upgrade a field; import them with the replay tools.
 *
 * Source inconsistency, recorded: the published card-value sentence mentions the Ace twice (once as 1/11 and once in
 * the ten-value list). Normal Blackjack Ace handling (1 or 11) is used; the Ace is never a ten-point card.
 *
 * What is deliberately NOT carried over from Triumph: Holds/STAYs (maxHolds 0), the 7-7-7 award, the five-card-21 award
 * as a separate category (a five-card 21 pays 400 + 600 by additive stacking), the highest-award-only stacking, and the
 * 4-entry streak table. No two-card "natural blackjack" award exists in the source and none is added.
 */
import { GAME_RULES, rulesVersion, totalDeckSize, type BlitzExtension, type GameRules, type RuleEvidence } from './gameRules';

/** Rank index of the wild black Jack (the 11th rank of RANKS, after T). */
export const BLITZ_WILD_RANK = 10;

export const BLITZ_EXTENSION: BlitzExtension = {
  wildRank: BLITZ_WILD_RANK,
  scoreWildClear: 200,
  wildClearsEmptyColumn: true,
  wildCountsTowardsTotal: false,
  noBustBonus: 100,
  perfectRequiresEmptyBoard: true,
  perfectRequiresNoBusts: false,
  time: { limitSec: 180, pointsPerSecond: 10, earlyEndScaling: 'deck-progress' },
  undo: { depth: 1, afterClear: false, afterBust: false, afterTerminal: false },
};

export const BLITZ_RULES: GameRules = {
  // A..9 four each; 14 ordinary ten-value cards (four 10s, four Queens, four Kings, two RED Jacks); two WILD black Jacks.
  // 36 + 14 + 2 = 52. Never 16 tens plus two wilds.
  deckComposition: [4, 4, 4, 4, 4, 4, 4, 4, 4, 14, 2],
  columnCount: 4,

  score21: 400,
  scoreThreeSevens: 0, // no 7-7-7 award in Blitz (7-7-7 is simply a 21)
  scoreFiveCard: 600, // five cards totalling ≤ 21 clear and score
  scoreFiveCard21: 0, // a five-card 21 pays 400 (21) + 600 (five cards) by additive stacking, nothing extra
  perfectDeckBonus: 1000, // "Perfect: all cards cleared from board" (board-empty condition via blitz.perfectRequiresEmptyBoard)
  stacking: { mode: 'ADDITIVE', threeSevensPlus21: true, fiveCard21PlusFiveCard: true, fiveCard21Plus21: true },
  fiveCardCount: 5,

  maxLives: 3, // the third bust ends play
  maxHolds: 0, // no Hold / STAY in 21 Blitz
  bustClearsColumn: true, // PROVISIONAL (as Triumph)
  perfectBonusRequiresNoHolds: false, // inert (no Holds)

  streakFormula: 'ON_A_ROLL',
  // consecutive clear number 2 / 3 / 4 / 5 / 6 → +250 / +500 / +750 / +1000 / +1250 (TRANSCRIBED); a 7th is unreachable
  streakBonusTable: [0, 250, 500, 750, 1000, 1250],
  streakBeyondTable: 'REPEAT_LAST',
  streak: { resetOnNonScoringCard: true, resetOnBust: true, resetOnHold: false },

  blitz: BLITZ_EXTENSION,
};

/** The Blitz extension of a rule set, or null for a Triumph-style rule set. */
export function blitzOf(rules: GameRules): BlitzExtension | null {
  return rules.blitz ?? null;
}

export function isBlitzRules(rules: GameRules): boolean {
  return rules.blitz !== undefined;
}

export interface BlitzRuleOverrides extends Partial<Omit<GameRules, 'streak' | 'stacking' | 'blitz'>> {
  readonly streak?: Partial<GameRules['streak']>;
  readonly stacking?: Partial<GameRules['stacking']>;
  readonly blitz?: Partial<Omit<BlitzExtension, 'time' | 'undo'>> & { readonly time?: Partial<BlitzExtension['time']>; readonly undo?: Partial<BlitzExtension['undo']> };
}

/** A Blitz rules variant (calibration experiments, sensitivity tests). The result always carries the `blitz` key. */
export function withBlitzRules(overrides: BlitzRuleOverrides): GameRules {
  const b = overrides.blitz ?? {};
  return {
    ...BLITZ_RULES,
    ...overrides,
    streak: { ...BLITZ_RULES.streak, ...(overrides.streak ?? {}) },
    stacking: { ...BLITZ_RULES.stacking, ...(overrides.stacking ?? {}) },
    blitz: {
      ...BLITZ_EXTENSION,
      ...b,
      time: { ...BLITZ_EXTENSION.time, ...(b.time ?? {}) },
      undo: { ...BLITZ_EXTENSION.undo, ...(b.undo ?? {}) },
    },
  };
}

/**
 * Time award at the end of a game (rules.blitz.time): `secondsLeft` on the clock (clamped at 0), `cardsPlayed` of
 * `deckSize`. A completed deck pays the full remaining time; an early ending (third bust) is scaled by deck progress
 * under the PROVISIONAL 'deck-progress' formula. Rounded down to whole points (fractional seconds: PROVISIONAL).
 */
export function blitzTimeAward(rules: GameRules, secondsLeft: number, cardsPlayed: number, completed: boolean): number {
  const bz = rules.blitz;
  if (!bz) return 0;
  const left = Math.max(0, secondsLeft);
  const base = left * bz.time.pointsPerSecond;
  if (completed || bz.time.earlyEndScaling === 'none') return Math.floor(base);
  return Math.floor((base * Math.min(cardsPlayed, totalDeckSize(rules))) / totalDeckSize(rules));
}

/** Evidence class for Blitz rules (extends Triumph's VERIFIED/OBSERVED/ASSUMED with the source situation here). */
export type BlitzEvidence = RuleEvidence | 'TRANSCRIBED' | 'INFERRED' | 'PROVISIONAL';

export interface BlitzRuleRecord {
  readonly id: string;
  readonly evidence: BlitzEvidence;
  readonly setting: string;
  readonly text: string;
}

/** Every Blitz rule with its evidence status (shown in the app's rules sheet and in docs/blitz/DESIGN.md). */
export const BLITZ_RULE_EVIDENCE: readonly BlitzRuleRecord[] = [
  { id: 'deck', evidence: 'TRANSCRIBED', setting: 'deckComposition', text: 'One 52-card deck: four each of A–9, fourteen ordinary ten-value cards (10, Q, K, the two red Jacks) and two wild black Jacks.' },
  { id: 'ace', evidence: 'TRANSCRIBED', setting: '(hand evaluator)', text: 'Aces count 1 or 11. The source sentence lists the Ace twice; normal Ace handling is used and the inconsistency is recorded.' },
  { id: 'columns-lives', evidence: 'TRANSCRIBED', setting: 'columnCount / maxLives', text: 'Four columns; the third bust ends play.' },
  { id: 'no-holds', evidence: 'TRANSCRIBED', setting: 'maxHolds', text: 'There is no Hold/STAY action; Undo is the only reversal.' },
  { id: 'score-21', evidence: 'TRANSCRIBED', setting: 'score21', text: 'A column totalling 21 clears for 400.' },
  { id: 'score-wild', evidence: 'TRANSCRIBED', setting: 'blitz.scoreWildClear', text: 'A black Jack is wild: placing it clears the column for 200.' },
  { id: 'score-five', evidence: 'TRANSCRIBED', setting: 'scoreFiveCard', text: 'Five cards totalling 21 or less clear for 600.' },
  { id: 'stacking', evidence: 'TRANSCRIBED', setting: 'stacking.mode = ADDITIVE', text: 'Qualifying clear awards combine (a five-card 21 pays 400 + 600).' },
  { id: 'streak', evidence: 'TRANSCRIBED', setting: 'streakBonusTable', text: 'Consecutive clears: 2nd +250, 3rd +500, 4th +750, 5th +1000, 6th +1250. Streaks require consecutive clearing turns.' },
  { id: 'wild-empty', evidence: 'INFERRED', setting: 'blitz.wildClearsEmptyColumn', text: 'A wild on an EMPTY column counts as a clear: the published table pays a 5th and a 6th consecutive clear, which four columns can only reach through wild clears on empty columns.' },
  { id: 'wild-combine', evidence: 'PROVISIONAL', setting: 'blitz.wildCountsTowardsTotal', text: 'Whether a wild also pays the 21 (400) or five-card (600) award it would complete. Conservative default: it pays 200 only.' },
  { id: 'no-bust', evidence: 'TRANSCRIBED', setting: 'blitz.noBustBonus', text: 'Finishing with no busts pays 100.' },
  { id: 'perfect', evidence: 'TRANSCRIBED', setting: 'perfectDeckBonus / blitz.perfectRequiresEmptyBoard', text: 'Perfect: all cards cleared from the board at the end pays 1000.' },
  { id: 'perfect-busts', evidence: 'PROVISIONAL', setting: 'blitz.perfectRequiresNoBusts', text: 'Whether an earlier bust forfeits Perfect. Default: it does not (the published text names only the empty board).' },
  { id: 'bust-clears', evidence: 'PROVISIONAL', setting: 'bustClearsColumn', text: 'A busted column is emptied with the busting card; no explicit point deduction.' },
  { id: 'streak-reset', evidence: 'PROVISIONAL', setting: 'streak.resetOnNonScoringCard / resetOnBust', text: 'A non-clearing placement or a bust ends the streak.' },
  { id: 'time', evidence: 'TRANSCRIBED', setting: 'blitz.time.limitSec / pointsPerSecond', text: '180 seconds; 10 points per second left on the clock.' },
  { id: 'time-early', evidence: 'PROVISIONAL', setting: 'blitz.time.earlyEndScaling', text: 'An early ending scales the time award by deck progress; the exact formula, fractional seconds and rounding are unverified.' },
  { id: 'undo', evidence: 'TRANSCRIBED', setting: 'blitz.undo.depth', text: 'Undo is unlimited but reverses only the latest action; seeing the next card before undoing is permitted.' },
  { id: 'undo-limits', evidence: 'PROVISIONAL', setting: 'blitz.undo.afterClear / afterBust / afterTerminal', text: 'Whether a clearing, busting or game-ending action can be undone. The planner never relies on any of them (all false).' },
  { id: 'same-shuffle', evidence: 'TRANSCRIBED', setting: '(not modelled)', text: 'Both opponents receive the same shuffle. Not used by the planner.' },
];

/**
 * CALIBRATION CHECKLIST – unresolved behaviour, each tied to the rule field that encodes the current conservative
 * default. Resolve by importing observed traces (scripts/humanReplay.ts shape) and comparing per-move score deltas.
 */
export const BLITZ_CALIBRATION_CHECKLIST: readonly { readonly id: string; readonly question: string; readonly field: string }[] = [
  { id: 'wild-on-empty', question: 'Does a wild on an empty column clear for 200 and extend the streak?', field: 'blitz.wildClearsEmptyColumn (INFERRED true)' },
  { id: 'wild-numeric', question: 'Does a wild that completes 21 pay 400 + 200? A wild as the fifth card 600 + 200?', field: 'blitz.wildCountsTowardsTotal (PROVISIONAL false)' },
  { id: 'wild-over-limit', question: 'A wild on a stack that any numeric card would bust: clears for 200 (assumed) or something else?', field: 'blitz.scoreWildClear (wild never busts)' },
  { id: 'bust-column', question: 'Does a bust empty its column? Is there an explicit deduction? Does it end no-bust eligibility only?', field: 'bustClearsColumn / blitz.noBustBonus' },
  { id: 'perfect-definition', question: 'Does Perfect require the whole deck played? Can a game with a bust be Perfect?', field: 'blitz.perfectRequiresEmptyBoard / perfectRequiresNoBusts' },
  { id: 'undo-after-events', question: 'Is Undo available after a clear, an ordinary bust, the final card, the third bust?', field: 'blitz.undo.afterClear / afterBust / afterTerminal' },
  { id: 'undo-restores', question: 'Does Undo restore score, streak, bust count and bonus eligibility exactly? Does the clock keep running?', field: '(assumed exact restore; clock keeps running – time model)' },
  { id: 'time-formula', question: 'Exact early-finish / bust-out time award, fractional seconds, rounding, timeout behaviour.', field: 'blitz.time.earlyEndScaling' },
  { id: 'undo-boundary', question: 'One Undo reverses exactly the latest placement and never a multi-move rewind.', field: 'blitz.undo.depth' },
  { id: 'undo-consecutive', question: 'Can Undo be pressed twice in a row (rewinding two placements), or only once until another card is placed? The app refuses a second consecutive Undo (the written one-step model, enforced 2026-10-12) – PROVISIONAL until the real client is observed.', field: 'blitz.undo.depth (session.undoSpentAt)' },
  { id: 'streak-definition', question: 'Does a bust reset the streak? A non-clearing placement?', field: 'streak.resetOnBust / resetOnNonScoringCard' },
  { id: 'timing-model', question: 'Real seconds per card, per Undo and per re-placement with this app (replaces the ASSUMED simulation time model).', field: 'SimConfig.blitz timing (ASSUMED 2.0 / 0.5 / 0.8 s)' },
];

/** Rules version of the Blitz preset (tags models, replays, benchmark files). */
export function blitzRulesVersion(): string {
  return rulesVersion(BLITZ_RULES);
}

/** The Triumph production rules must not have gained the Blitz key (its version is pinned by tests). */
export function assertTriumphRulesUntouched(): void {
  if ('blitz' in GAME_RULES) throw new Error('GAME_RULES must not carry the blitz key');
}
