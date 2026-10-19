/**
 * BLACKJACK ARENA – the rule profile, every field tagged with how well it is known.
 *
 *   observed  – seen in the recorded practice match (or printed on the table);
 *   tutorial  – stated by the game's tutorial, not yet confirmed in play;
 *   assumed   – NOT confirmed; a common blackjack default, editable in the app. Where an assumed rule changes a
 *               recommendation, the engine says so (see the sensitivity check in engine.ts).
 *
 * This is a PROVISIONAL profile of the Blackjack Arena table, not a verified clone of it.
 */
export type RuleStatus = 'observed' | 'tutorial' | 'assumed';

export type DealerPeek =
  /** The dealer checks for a natural when showing an Ace or a ten-value card; a dealer natural ends the hand before any decision, costing the original stake only. */
  | 'peek'
  /** No check: the hole card is only revealed at the end; a dealer natural then beats every hand and takes doubles and split stakes too (European style). */
  | 'none';

export type DoubleOn = 'any2' | '9-11' | '10-11';
export type SplitTens = 'any-ten' | 'same-rank';

export interface BlackjackRules {
  readonly decks: number;
  readonly startingBankroll: number;
  readonly betOptions: readonly number[];
  readonly dealerHitsSoft17: boolean;
  /** Net payout of a player natural per unit stake (1.5 = 3:2, 1.2 = 6:5, 1 = even money). */
  readonly naturalPayout: number;
  /** A two-card 21 after a split pays a normal win, never the natural bonus (false = observed behaviour). */
  readonly splitTwentyOneIsNatural: boolean;
  readonly dealerPeek: DealerPeek;
  readonly doubleOn: DoubleOn;
  readonly doubleAfterSplit: boolean;
  /** Split aces receive exactly one card each and lock. */
  readonly splitAcesOneCard: boolean;
  /** Maximum number of player hands in one round (2 = no resplit). */
  readonly maxHands: number;
  readonly splitTens: SplitTens;
  readonly insurance: boolean;
  readonly surrender: boolean;
  /** The "last hand" indicator appeared with about this many undealt cards (used for a warning only; the control is manual). */
  readonly lastHandWarningCards: number;
  /** End penalty: penaltyPerCard × max(undealt − penaltyFreeCards, 0). */
  readonly penaltyPerCard: number;
  readonly penaltyFreeCards: number;
  /** Match clock in seconds, or null when unknown (the app then only shows elapsed time). */
  readonly timerSeconds: number | null;
}

export const ARENA_RULES: BlackjackRules = {
  decks: 1,
  startingBankroll: 3000,
  betOptions: [200, 350, 500],
  dealerHitsSoft17: false,
  naturalPayout: 1.5,
  splitTwentyOneIsNatural: false,
  dealerPeek: 'peek',
  doubleOn: 'any2',
  doubleAfterSplit: true,
  splitAcesOneCard: true,
  maxHands: 2,
  splitTens: 'any-ten',
  insurance: false,
  surrender: false,
  lastHandWarningCards: 12,
  penaltyPerCard: 100,
  penaltyFreeCards: 20,
  timerSeconds: null,
};

export interface RuleField {
  readonly key: keyof BlackjackRules;
  readonly label: string;
  readonly status: RuleStatus;
  readonly evidence: string;
  /** What the engine does with the assumption and what changes if it is wrong. */
  readonly impact: string;
}

export const RULE_FIELDS: readonly RuleField[] = [
  { key: 'decks', label: 'One 52-card deck, no reshuffle', status: 'observed', evidence: 'Recorded match: 52 cards, counters never reset.', impact: 'Every probability is computed from the remaining single deck.' },
  { key: 'startingBankroll', label: 'Starting bankroll 3,000', status: 'observed', evidence: 'Recorded match.', impact: 'Ledger start value.' },
  { key: 'betOptions', label: 'Stakes 200 / 350 / 500', status: 'observed', evidence: 'Recorded match.', impact: 'The legal bet amounts.' },
  { key: 'dealerHitsSoft17', label: 'Dealer stands on soft 17', status: 'observed', evidence: 'Printed on the table.', impact: 'Dealer draw rule in every calculation.' },
  { key: 'naturalPayout', label: 'Natural blackjack pays 3:2', status: 'assumed', evidence: 'No natural occurred in the recorded match. Only a split A+10 was seen, and it paid a normal win.', impact: 'Affects bet sizing when a natural is possible (first card A or ten). The bet panel shows whether even money would change the stake.' },
  { key: 'splitTwentyOneIsNatural', label: 'A+10 after a split is a normal 21', status: 'observed', evidence: 'Round 4 of the recorded match: A+10 after splitting aces paid +500 on 500.', impact: 'Split hands never receive the natural bonus.' },
  { key: 'dealerPeek', label: 'Dealer checks for blackjack (peek)', status: 'assumed', evidence: 'No Ace or ten upcard occurred in the recorded match.', impact: 'With peek, decisions are conditioned on "the hole card does not complete a natural" and a dealer natural costs the original stake only. Without peek a dealer natural also takes doubles and split stakes.' },
  { key: 'doubleOn', label: 'Double on any two cards', status: 'assumed', evidence: 'Only a 6+5 double was observed.', impact: 'Which two-card hands may double.' },
  { key: 'doubleAfterSplit', label: 'Double after split allowed', status: 'observed', evidence: 'Offered after the 8-8 split in round 7.', impact: 'Split evaluation includes doubling.' },
  { key: 'splitAcesOneCard', label: 'Split aces get one card and lock', status: 'observed', evidence: 'Round 4.', impact: 'Split-ace hands are not played further.' },
  { key: 'maxHands', label: 'No resplit (2 hands at most)', status: 'assumed', evidence: 'No resplit situation occurred.', impact: 'A second pair after a split is played, not resplit. If resplits exist their value is small and is not evaluated.' },
  { key: 'splitTens', label: 'Any two ten-value cards may be split', status: 'assumed', evidence: 'No ten pair occurred.', impact: 'Only affects the bet calculation when the first card is a ten (splitting tens is almost never chosen anyway).' },
  { key: 'insurance', label: 'No insurance', status: 'assumed', evidence: 'Not offered in the recorded match (no Ace upcard occurred).', impact: 'Insurance is not evaluated or offered.' },
  { key: 'surrender', label: 'No surrender', status: 'assumed', evidence: 'Never seen.', impact: 'Surrender is not evaluated or offered.' },
  { key: 'lastHandWarningCards', label: 'Last-hand indicator at about 12 undealt cards', status: 'observed', evidence: 'Recorded match: indicator with ~12 cards left; the match ended with 6 undealt.', impact: 'Shown as a warning only; the Last Hand / Finish controls are manual because the exact cut rule is unconfirmed.' },
  { key: 'penaltyPerCard', label: 'End penalty 100 per undealt card above 20', status: 'tutorial', evidence: 'Tutorial text: 100 × max(undealt − 20, 0).', impact: 'Applied at Finish Match; the final score is bankroll minus penalty.' },
  { key: 'timerSeconds', label: 'Match clock length unknown', status: 'assumed', evidence: 'The live match had more than three minutes and finished with 1:39 left; the tutorial’s 1:30 is illustrative.', impact: 'Only elapsed time is shown unless a duration is entered.' },
];

export const RULES_STORAGE_KEY = 'twentyone.blackjack.rules.v1';

/** Stable text of the rule profile (saved with every match so a replay knows what it was settled under). */
export function rulesFingerprint(r: BlackjackRules): string {
  return JSON.stringify(r);
}

/** Total: `{...ARENA_RULES, ...patch}` with every field validated; anything unusable falls back to the default. */
export function normaliseRules(x: unknown): BlackjackRules {
  const o = typeof x === 'object' && x !== null ? (x as Record<string, unknown>) : {};
  const num = (k: keyof BlackjackRules, min: number, max: number): number => {
    const v = o[k];
    return typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : (ARENA_RULES[k] as number);
  };
  const bool = (k: keyof BlackjackRules): boolean => (typeof o[k] === 'boolean' ? (o[k] as boolean) : (ARENA_RULES[k] as boolean));
  const bets = Array.isArray(o.betOptions) ? (o.betOptions as unknown[]).filter((b): b is number => typeof b === 'number' && Number.isInteger(b) && b > 0) : [];
  const timer = o.timerSeconds;
  return {
    decks: Math.round(num('decks', 1, 8)),
    startingBankroll: Math.round(num('startingBankroll', 1, 1e9)),
    betOptions: bets.length > 0 ? [...new Set(bets)].sort((a, b) => a - b) : ARENA_RULES.betOptions,
    dealerHitsSoft17: bool('dealerHitsSoft17'),
    naturalPayout: num('naturalPayout', 0, 3),
    splitTwentyOneIsNatural: bool('splitTwentyOneIsNatural'),
    dealerPeek: o.dealerPeek === 'none' ? 'none' : 'peek',
    doubleOn: o.doubleOn === '9-11' || o.doubleOn === '10-11' ? o.doubleOn : 'any2',
    doubleAfterSplit: bool('doubleAfterSplit'),
    splitAcesOneCard: bool('splitAcesOneCard'),
    maxHands: Math.round(num('maxHands', 2, 4)),
    splitTens: o.splitTens === 'same-rank' ? 'same-rank' : 'any-ten',
    insurance: false, // not implemented: never evaluated, never offered
    surrender: false, // not implemented
    lastHandWarningCards: Math.round(num('lastHandWarningCards', 0, 400)),
    penaltyPerCard: num('penaltyPerCard', 0, 1e6),
    penaltyFreeCards: Math.round(num('penaltyFreeCards', 0, 400)),
    timerSeconds: typeof timer === 'number' && Number.isFinite(timer) && timer > 0 ? Math.round(timer) : null,
  };
}

/** The end-of-match penalty for `undealt` cards left in the shoe. */
export function endPenalty(rules: BlackjackRules, undealt: number): number {
  return rules.penaltyPerCard * Math.max(undealt - rules.penaltyFreeCards, 0);
}
