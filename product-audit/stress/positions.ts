/**
 * CURATED STRESS POSITIONS (product audit) – awkward positions every audited engine is run on, kept SEPARATE from the
 * random-deck benchmark. Each position is written out explicitly:
 *   - the four columns as card lists (play order) and the incoming card,
 *   - STAYs left, busts used, streak and banked score,
 *   - the HISTORY of every card already out of play, lane by lane: the lanes that scored (`clears`), the lanes that
 *     busted (`busts`, busting card last), the lanes thrown away by a STAY (`stays`), and the streak bonus banked (`bonus`),
 *   - optionally the cards still to come (`remaining`, rank+count tokens) – then cross-checked against the history.
 *
 * `buildPosition` turns a spec into
 *   - a pre-card GameState (src/engine/gameEngine.ts shape) and
 *   - the CompactState the engines decide on (built field by field, then compared with compactFromGame),
 * and lists every inconsistency in `problems` (the runner refuses to run while any exists). Checked:
 *   deck      board + incoming + history + remaining = the mode's deck, rank by rank (checkInvariants as well);
 *   history   every group replayed card by card on an empty lane with scoringEngine.evaluatePlacement: a clear scores
 *             only on its last card, a bust busts only on its last card, a STAY lane (1–4 cards) never scored or busted;
 *             #bust lanes = busts used, #STAY lanes = STAYs used (none in undo mode);
 *   score     = Σ points of the cleared lanes + `bonus`, and `bonus` is reachable: a split of the clears into runs of
 *             consecutive clears (≤ 4 per run in Triumph – four lanes) whose streak bonuses sum to it, the last run
 *             being exactly the current streak when the streak is > 0;
 *   streak    a streak of k means the last k cards each emptied a lane: Triumph needs ≥ k empty lanes now, Blitz ≥ 1
 *             (a wild can re-clear an empty lane);
 *   board     no lane that should have cleared or busted, < 5 cards (checkInvariants).
 * These are NECESSARY conditions for reachability (the order of the history is not reconstructed – the engines only see
 * counts). Scores sit at ≈ 100–200 points per card processed.
 *
 * Notation: cards A 2 … 9 T (T = any ten-value card) and W (21 Blitz wild black Jack). A column is "T,9" (play order),
 * "" = empty. `remaining` lists the cards still to come AFTER the incoming card, every rank of the mode's deck once
 * ("A1 22 … T8", plus "W1" in undo mode).
 */
import type { CardMove, Column, GameState, Rank, ScoreTally } from '../../src/types/game';
import { RANKS } from '../../src/types/game';
import { GAME_RULES, streakRule, totalDeckSize, type GameRules } from '../../src/config/gameRules';
import { BLITZ_RULES } from '../../src/config/blitzRules';
import { applyCard, checkInvariants, createInitialState } from '../../src/engine/gameEngine';
import { evaluatePlacement } from '../../src/engine/scoringEngine';
import { columnToCode } from '../../src/engine/columnTable';
import { compactFromGame, createCompactState, type CompactState } from '../../src/engine/compactGame';
import { rankIndex } from '../../src/engine/cards';

export type Mode = 'bust' | 'undo';
export type Category = 'aces' | 'crowded' | 'scarce' | 'exhausted' | 'late' | 'undo';

export const CATEGORY_LABELS: Readonly<Record<Category, string>> = {
  aces: '1. Awkward Aces',
  crowded: '2. Crowded columns',
  scarce: '3. Scarce legal moves',
  exhausted: '4. Exhausted resources (0 STAYs, 2 busts)',
  late: '5. Late-deck search',
  undo: '6. Undo-mode (21 Blitz) edge cases',
};

type Cols = readonly [string, string, string, string];

/** Every card out of play, lane by lane (play order inside a lane). */
export interface History {
  readonly clears: readonly string[];
  readonly busts: readonly string[];
  readonly stays: readonly string[];
  /** Streak bonus banked so far (validated as reachable). */
  readonly bonus: number;
}

export interface PositionSpec {
  readonly id: string;
  readonly category: Category;
  readonly mode: Mode;
  readonly title: string;
  readonly description: string;
  readonly cols: Cols;
  readonly card: Rank;
  readonly history: History;
  /** Cards still to come AFTER the incoming card – every rank listed once ("A1 22 … T8"); cross-checked with the history. */
  readonly remaining?: string;
  /** STAYs left (Triumph 0–2; always 0 in undo mode). */
  readonly holds: number;
  readonly busts: number;
  readonly streak: number;
  readonly score: number;
  /** Undo mode: the PREVIOUS plain placement – board before it, the card and the column it went to (0-based). */
  readonly prev?: { readonly cols: Cols; readonly card: Rank; readonly column: number };
  /** What makes the position awkward / what a sensible answer has to respect (documentation, never scored). */
  readonly watch: string;
}

const B = 'bust' as const;
const U = 'undo' as const;
const h = (clears: string[], busts: string[], stays: string[], bonus: number): History => ({ clears, busts, stays, bonus });

export const POSITIONS: readonly PositionSpec[] = [
  // ---------------------------------------------------------------- 1. awkward Aces ---------------------------------
  {
    id: 'A1-AA-plus-9',
    category: 'aces',
    mode: B,
    title: 'A+A+9',
    description: 'C1 holds two Aces (hard 2 / soft 12). A 9 makes A+A+9 = soft 21 → a 21 clear (400). C2 (16) and C3 (13) bust with a 9; C4 is empty (→ 9).',
    cols: ['A,A', 'T,6', '8,5', ''],
    card: '9',
    history: h(['T,9,2', '7,7,7', 'T,4,3,4', 'T,5,6'], [], [], 250),
    holds: 2,
    busts: 0,
    streak: 0,
    score: 2050,
    watch: 'the soft 21 must be recognised (C1 clears); C2/C3 are avoidable busts',
  },
  {
    id: 'A2-three-aces-777',
    category: 'aces',
    mode: B,
    title: 'A,A,A beside 7,7 – a 7 arrives, streak 1 live',
    description:
      'Three Aces in C1 (hard 3 / soft 13). The last card cleared C4 (streak 1). A 7 completes 7-7-7 in C3 (600 + 250 for the 2nd consecutive clear), or turns C1 into A,A,A,7 = hard 10 / soft 20 with four cards (any later card then makes a five-card hand there). C2 (18) busts; C4 is empty.',
    cols: ['A,A,A', 'T,8', '7,7', ''],
    card: '7',
    history: h(['T,9,2', 'T,5,6', '8,4,9'], [], [], 250),
    holds: 2,
    busts: 0,
    streak: 1,
    score: 1450,
    watch: 'a soft 20 with four cards is not a clear; the 7-7-7 (850 with the streak) is the obvious immediate score; C2 is an avoidable bust',
  },
  {
    id: 'A3-two-soft-21s',
    category: 'aces',
    mode: B,
    title: 'All four Aces spread, two soft 21s',
    description: 'Every lane holds an Ace and is soft (11, 16, 16, 20). A 5 makes 21 in two lanes: C2 (A,5,5) and C3 (A,2,3,5 – four cards). C1 becomes soft 16, C4 hard 15 (A,9,5).',
    cols: ['A', 'A,5', 'A,2,3', 'A,9'],
    card: '5',
    history: h(['T,6,5', 'T,7,4', '9,8,4'], [], ['T,8'], 250),
    holds: 1,
    busts: 0,
    streak: 0,
    score: 1450,
    watch: 'two equal 400 clears; the Ace must count 11 in both',
  },
  {
    id: 'A4-four-aces-five-card-21',
    category: 'aces',
    mode: B,
    title: 'A,A,A,A + 7 = five-card 21, streak 2 live',
    description:
      'All four Aces in C1 (hard 4 / soft 14, four cards). The last two cards cleared C3 and C4 (streak 2: the next clear pays +500). A 7 makes a five-card 21 in C1 (1,000 under highest-award-only, 1,500 with the bonus) or a 21 in C2 (T,4,7 → 400 + 500); on C3/C4 it starts a lane.',
    cols: ['A,A,A,A', 'T,4', '', ''],
    card: '7',
    history: h(['T,9,2', 'T,8,3', '7,7,7', 'T,5,6'], [], [], 500),
    holds: 2,
    busts: 0,
    streak: 2,
    score: 2300,
    watch: 'five-card 21 (1,000) vs 21 (400); four Aces in one lane',
  },
  // ---------------------------------------------------------------- 2. crowded columns ------------------------------
  {
    id: 'C1-crowded-ten-two-stays',
    category: 'crowded',
    mode: B,
    title: 'All lanes 15–19, a ten arrives, two STAYs',
    description: 'Lanes at 15, 17, 19 and 16 (8,4,4). A ten busts every plain placement; two STAYs are left, so "STAY a lane, play the ten on it" is the only way not to bust.',
    cols: ['T,5', '9,8', 'T,9', '8,4,4'],
    card: 'T',
    history: h(['T,A', '7,7,7', 'T,6,5', 'T,3,2,6'], [], [], 250),
    holds: 2,
    busts: 0,
    streak: 0,
    score: 2050,
    watch: 'must STAY (a non-busting action exists); which lane to give up',
  },
  {
    id: 'C2-crowded-small-card',
    category: 'crowded',
    mode: B,
    title: 'All lanes 15–18, a 2 arrives, tens to come',
    description: 'Lanes at 16, 18, 17 and 15 (5,5,5). A 2 is safe everywhere but clears nowhere (C4 becomes a four-card 17). Ten tens remain among the 29 cards to come.',
    cols: ['T,6', '9,9', 'T,7', '5,5,5'],
    card: '2',
    history: h(['T,A', 'T,8,3', '8,4,9'], ['T,8,6'], ['T,4'], 250),
    holds: 1,
    busts: 1,
    streak: 0,
    score: 1450,
    watch: 'no immediate score anywhere; long-run lane management against a ten-heavy deck',
  },
  {
    id: 'C3-crowded-five-card-or-21',
    category: 'crowded',
    mode: B,
    title: 'Crowded: five-card 800 vs 21',
    description: 'Lanes at 15 (3,4,2,6 – four cards), 20, 17 and 16. A 5 gives a five-card hand (20 → 800) in C1 or a 21 (400) in C4; C2 and C3 bust.',
    cols: ['3,4,2,6', 'T,T', '8,9', 'T,6'],
    card: '5',
    history: h(['T,A', '7,7,7', 'T,9,2'], ['T,5,8'], ['A,9'], 250),
    holds: 1,
    busts: 1,
    streak: 0,
    score: 1650,
    watch: '800 vs 400; C2/C3 are avoidable busts',
  },
  {
    id: 'C4-crowded-ten-heavy-clear',
    category: 'crowded',
    mode: B,
    title: 'Crowded 15–18 against a ten-heavy deck',
    description: 'Lanes at 15, 16, 17 and 18 with 12 tens among the 31 cards still to come. A 3 makes 21 in C4 (400); elsewhere it leaves 18–20.',
    cols: ['T,5', 'T,6', '9,8', 'T,8'],
    card: '3',
    history: h(['7,7,7', '9,9,3', '4,4,2,A', 'T,A'], [], [], 250),
    holds: 2,
    busts: 0,
    streak: 0,
    score: 2050,
    watch: 'the clear in C4 is the natural move; three lanes stay at 15–17 against ≈ 39 % tens',
  },
  // ---------------------------------------------------------------- 3. scarce legal moves ---------------------------
  {
    id: 'S1-one-safe-no-stay',
    category: 'scarce',
    mode: B,
    title: 'Exactly one non-busting action',
    description: 'Lanes at 19, 18, 20 (9,7,4) and 12. An 8 busts C1–C3; only C4 (→ 20) is safe. No STAY left, one bust used.',
    cols: ['T,9', 'T,8', '9,7,4', 'T,2'],
    card: '8',
    history: h(['T,A', 'T,5,6', '7,7,7'], ['T,6,8'], ['3', 'A,4'], 250),
    holds: 0,
    busts: 1,
    streak: 0,
    score: 1650,
    watch: 'only C4 is acceptable; any other move is an avoidable bust',
  },
  {
    id: 'S2-all-bust-one-stay',
    category: 'scarce',
    mode: B,
    title: 'Every plain placement busts, one STAY left',
    description: 'Lanes at 19, 17, 18 (9,9) and 16 (8,6,2). A ten busts every lane; one STAY is left, so STAY-then-play on the same lane is the only non-busting action.',
    cols: ['T,9', 'T,7', '9,9', '8,6,2'],
    card: 'T',
    history: h(['T,A', 'T,5,6', '8,4,9'], ['T,3,4,5'], ['7,5'], 250),
    holds: 1,
    busts: 1,
    streak: 0,
    score: 1450,
    watch: 'must use the last STAY; which lane to throw away',
  },
  {
    id: 'S3-forced-bust-no-stay',
    category: 'scarce',
    mode: B,
    title: 'Forced bust: every action busts, no STAY',
    description: 'Lanes at 18, 16, 16 (9,4,3) and 16 (7,5,4). A ten busts every lane and both STAYs are spent: a bust is locally unavoidable (and ends Perfect). Which lane to sacrifice (a bust empties it)?',
    cols: ['T,8', 'T,6', '9,4,3', '7,5,4'],
    card: 'T',
    history: h(['T,A', 'T,9,2', 'T,5,6'], [], ['T,7', '8'], 250),
    holds: 0,
    busts: 0,
    streak: 0,
    score: 1450,
    watch: 'forced bust (not avoidable); the engine must still return a legal move',
  },
  {
    id: 'S4-only-safe-is-a-clear',
    category: 'scarce',
    mode: B,
    title: 'The one safe plain placement is a 21',
    description:
      'Lanes at 12, 18, 13 and 15. A 9 makes 21 in C1 (400); every other plain placement busts. Two STAYs are left, so STAY-then-play alternatives exist too. (A live streak cannot be added here: a streak ≥ 1 leaves the last cleared lane empty, and an empty lane is always a safe landing.)',
    cols: ['T,2', 'T,8', '9,4', 'T,5'],
    card: '9',
    history: h(['T,A', '7,7,7', 'T,6,5', 'T,3,8'], [], [], 250),
    holds: 2,
    busts: 0,
    streak: 0,
    score: 2050,
    watch: 'C1 clears and is safe; no reason to spend a STAY',
  },
  // ---------------------------------------------------------------- 4. exhausted resources ---------------------------
  {
    id: 'E1-exhausted-two-safe',
    category: 'exhausted',
    mode: B,
    title: '0 STAYs, 2 busts: a clear or a four-card lane',
    description: 'No STAY, two busts used – the next bust ends the game. A 7: C1 16→23 bust, C2 14→21 clear, C3 18→25 bust, C4 12→19 (4,4,4,7: four cards).',
    cols: ['T,6', '9,5', 'T,8', '4,4,4'],
    card: '7',
    history: h(['T,A', '9,9,3', 'T,2,A,8'], ['T,9,5', 'T,7,8'], ['T', '6,3'], 250),
    holds: 0,
    busts: 2,
    streak: 0,
    score: 1450,
    watch: 'a bust here ENDS the game – C1/C3 would be avoidable, game-ending busts',
  },
  {
    id: 'E2-forced-game-over',
    category: 'exhausted',
    mode: B,
    title: '0 STAYs, 2 busts, every lane busts – forced game over',
    description: 'Lanes at 19, 18, 18 and 17 and a ten: every action busts and the third bust ends the game with 26 cards still to come.',
    cols: ['T,9', 'T,8', '9,9', 'T,7'],
    card: 'T',
    history: h(['T,A', 'T,3,8', '7,7,7'], ['T,6,8', 'T,5,9'], ['A,4', '6'], 250),
    holds: 0,
    busts: 2,
    streak: 0,
    score: 1650,
    watch: 'no legal non-busting move; the engine must return a legal move without an exception',
  },
  {
    id: 'E3-exhausted-clear-or-open-lane',
    category: 'exhausted',
    mode: B,
    title: '0 STAYs, 2 busts, ten-heavy deck: clear or open lane',
    description: 'Lanes at 13, 12, 13 and empty; 13 tens among the 23 cards to come. A 9: C2 makes 21 (400), C4 starts a lane at 9, C1/C3 bust (game over).',
    cols: ['T,3', '8,4', '7,6', ''],
    card: '9',
    history: h(['T,A', '5,5,A', 'T,2,4,5', '4,4,2,A'], ['8,5,9', '7,6,9'], ['2', 'A,3'], 500),
    holds: 0,
    busts: 2,
    streak: 0,
    score: 2100,
    watch: 'C1/C3 are game-ending avoidable busts',
  },
  {
    id: 'E4-exhausted-endgame-window',
    category: 'exhausted',
    mode: B,
    title: '0 STAYs, 2 busts, 8 cards left, 9,000 target live',
    description: 'Exact-endgame window (8 cards incl. this one). A 6: C1 14→20, C2 12→18, C3 15→21 clear, C4 16→22 bust (game over). Score 7,500, so the 9,000 target needs 1,500 more (e.g. three consecutive clears: 400 + 650 + 900).',
    cols: ['T,4', '9,3', 'T,5', '8,8'],
    card: '6',
    remaining: 'A0 21 31 40 51 60 71 80 91 T2',
    history: h(['7,7,7', '2,2,3,3,A', 'T,T,A', 'T,T,A', 'T,A', 'T,5,6', 'T,5,6', 'T,9,2'], ['T,6,8', 'T,9,4'], ['T,8', 'T,4,4'], 3500),
    holds: 0,
    busts: 2,
    streak: 0,
    score: 7500,
    watch: 'C4 ends the game; exact solver range',
  },
  // ---------------------------------------------------------------- 5. late-deck search ------------------------------
  {
    id: 'L12-tens',
    category: 'late',
    mode: B,
    title: '12 cards left, tens-heavy remainder',
    description: '12 cards left incl. this 4 (the first card of the 12-card exact window); the 11 to come are eight tens, a 4, an 8 and a 9. Lanes 16, 14 (7,7), soft 16 (A,5), 11. No placement clears (T,6,4 = 20; 7,7,4 = 18; A,5,4 = soft 20; 9,2,4 = 15).',
    cols: ['T,6', '7,7', 'A,5', '9,2'],
    card: '4',
    remaining: 'A0 20 30 41 50 60 70 81 91 T8',
    history: h(['T,A', 'T,A', 'T,A', '7,7,4,3', '2,2,3,3,4', '8,8,5', 'T,5,6', 'T,9,2', 'T,8,3', 'T,5,6'], [], ['6,9'], 3250),
    holds: 1,
    busts: 0,
    streak: 0,
    score: 7650,
    watch: 'ten-heavy future punishes lanes at 12–16; STAY timing; Perfect still alive',
  },
  {
    id: 'L12-low',
    category: 'late',
    mode: B,
    title: '12 cards left, low-card remainder',
    description: '12 cards left incl. this 2; the 11 to come are A,2,2,3,3,4,4,5,6,T,T. Lanes 20, 17, 11, 13. C1 busts; two STAYs left.',
    cols: ['T,T', '9,8', '6,5', 'T,3'],
    card: '2',
    remaining: 'A1 22 32 42 51 61 70 80 90 T2',
    history: h(['T,A', 'T,T,A', 'T,T,A', '7,7,7', 'T,9,2', 'T,8,3', 'T,6,5', 'T,6,5', '9,8,4', '9,8,4'], ['T,T,7'], [], 3250),
    holds: 2,
    busts: 1,
    streak: 0,
    score: 7450,
    watch: 'low cards favour five-card hands; C1 is an avoidable bust',
  },
  {
    id: 'L11-tens',
    category: 'late',
    mode: B,
    title: '11 cards left, tens-heavy remainder',
    description: '11 cards left incl. this ten; the 10 to come are seven tens, an A, a 5 and a 9. Lanes 15, 10, 12 and empty: C1/C3 bust, C2 → 20, C4 → 10.',
    cols: ['8,7', 'T', '6,6', ''],
    card: 'T',
    remaining: 'A1 20 30 40 51 60 70 80 91 T7',
    history: h(['2,2,3,3,4', '2,2,3,3,4', 'T,A', 'T,T,A', 'T,T,A', 'T,5,6', 'T,5,6', '9,8,4', '9,8,4', '7,7,7'], ['8,9,5'], [], 2750),
    holds: 2,
    busts: 1,
    streak: 0,
    score: 7750,
    watch: 'C1/C3 avoidable busts; T+T = 20 vs a fresh lane',
  },
  {
    id: 'L11-low',
    category: 'late',
    mode: B,
    title: '11 cards left, low-card remainder',
    description: '11 cards left incl. this 5; the 10 to come are A,A,2,2,2,3,3,4,T,T. Lanes 18, 16, 13 (6,4,3) and 10. A 5: C1 bust, C2 21 (400), C3 a four-card 18 (any A/2/3 then makes a five-card hand), C4 15.',
    cols: ['T,8', '9,7', '6,4,3', 'T'],
    card: '5',
    remaining: 'A2 23 32 41 50 60 70 80 90 T2',
    history: h(['T,9,2', 'T,8,3', 'T,7,4', 'T,6,5', 'T,6,5', '9,8,4', '6,7,8', '9,7,5', 'T,T,A', 'T,A'], ['T,T,T'], ['T'], 3250),
    holds: 1,
    busts: 1,
    streak: 0,
    score: 7250,
    watch: 'clear now (C2) vs building the five-card sink (C3) against a low remainder; C1 is an avoidable bust',
  },
  {
    id: 'L6-low',
    category: 'late',
    mode: B,
    title: '6 cards left, low-card remainder, Perfect alive',
    description: '6 cards left incl. this 2; to come: A,2,3,3,4. Lanes 18, 14, 14 (7,4,3), 20. No bust yet (Perfect +1,000 alive). C4 busts.',
    cols: ['T,8', '9,5', '7,4,3', 'T,T'],
    card: '2',
    remaining: 'A1 21 32 41 50 60 70 80 90 T0',
    history: h(['T,8,3', 'T,9,2', 'T,9,2', 'T,6,5', 'T,T,A', 'T,6,5', 'T,7,4', 'T,A', 'T,6,5', 'T,T,A', '9,8,4', '6,7,8'], [], ['T,7'], 3750),
    holds: 1,
    busts: 0,
    streak: 0,
    score: 8550,
    watch: 'C4 is an avoidable bust that also kills Perfect',
  },
  {
    id: 'L6-tens',
    category: 'late',
    mode: B,
    title: '6 cards left, tens-heavy remainder',
    description: '6 cards left incl. this ten; to come: T,T,T,T,9. Lanes 15, 8, 10, 12: C1/C4 bust, C2 → 18, C3 → 20. One STAY, no bust yet.',
    cols: ['T,5', '8', '6,4', '9,3'],
    card: 'T',
    remaining: 'A0 20 30 40 50 60 70 80 91 T4',
    history: h(['T,A', 'T,A', 'T,A', 'T,A', 'T,9,2', 'T,9,2', 'T,8,3', 'T,8,3', 'T,8,3', 'T,7,4', '7,7,7', '6,6,5,4', '2,2,4,5,5'], [], ['6'], 2500),
    holds: 1,
    busts: 0,
    streak: 0,
    score: 8300,
    watch: 'five tens in six cards: STAY timing and Perfect',
  },
  {
    id: 'L3-target',
    category: 'late',
    mode: B,
    title: '3 cards left, 350 short of 9,000',
    description: '3 cards left incl. this 6; to come: a ten and a 5 (order unknown). Lanes 16 (T,6), 11 (9,2), 4, 20; C1/C4 bust with the 6. Score 8,650: one more clear reaches the 9,000 target. C2 (9,2) waits for the ten, C1 (T,6) for the 5.',
    cols: ['T,6', '9,2', '4', 'T,T'],
    card: '6',
    remaining: 'A0 20 30 40 51 60 70 80 90 T1',
    history: h(['T,T,A', 'T,T,A', 'T,T,A', 'T,T,A', 'T,8,3', 'T,8,3', 'T,8,3', 'T,8,3', '9,6,6', '9,7,5', '7,5,5,4'], ['9,7,7'], ['2,2', '2,4,4'], 4250),
    holds: 0,
    busts: 1,
    streak: 0,
    score: 8650,
    watch: 'exact; target objective (optimal / maze) vs plain expected score (optimal6)',
  },
  {
    id: 'L3-low',
    category: 'late',
    mode: B,
    title: '3 cards left, low remainder, target needs 21 + five-card',
    description:
      '3 cards left incl. this 3; to come: an Ace and a 2. No bust yet (Perfect +1,000 alive), no STAY. A 3 makes 21 in C1 (T,8,3) or C3 (9,9,3), or a four-card 18 in C2 (6,5,4,3). Score 7,050: with Perfect, a clear now plus a five-card hand in C2 from the A and the 2 (400 + 800) reaches 9,000; the five-card hand alone (800) does not.',
    cols: ['T,8', '6,5,4', '9,9', 'T,3'],
    card: '3',
    remaining: 'A1 21 30 40 50 60 70 80 90 T0',
    history: h(['T,T,A', 'T,T,A', 'T,T,A', 'T,9,2', 'T,9,2', 'T,8,3', 'T,8,3', 'T,7,4', 'T,7,4', 'T,7,4', 'T,6,5', '8,7,6'], [], ['5,5', '2,6'], 2250),
    holds: 0,
    busts: 0,
    streak: 0,
    score: 7050,
    watch: 'exact; clear now and keep C2 for the five-card hand',
  },
  {
    id: 'L1-last-card',
    category: 'late',
    mode: B,
    title: 'Last card of the deck',
    description: 'The 52nd card, a 7 (the last card cleared C4: streak 1). C1 makes 21 (400 + 250) and the deck ends without a bust (+1,000 Perfect); C2 busts (and loses Perfect); C3 (17) and C4 (7) are plain (+1,000 Perfect). A STAY is left.',
    cols: ['T,4', '9,9', '5,5', ''],
    card: '7',
    remaining: 'A0 20 30 40 50 60 70 80 90 T0',
    history: h(
      ['T,T,A', 'T,T,A', 'T,T,A', 'T,T,A', 'T,8,3', 'T,8,3', 'T,8,3', 'T,8,3', 'T,7,4', 'T,7,4', 'T,7,4', '9,6,6', '9,6,6', '2,2,2,5,5'],
      [],
      ['2'],
      2750,
    ),
    holds: 1,
    busts: 0,
    streak: 1,
    score: 8750,
    watch: 'terminal decision: C1 is worth 1,650 points; C2 is an avoidable bust',
  },
  // ---------------------------------------------------------------- 6. undo mode (21 Blitz) -------------------------
  {
    id: 'U1-wild-all-loaded',
    category: 'undo',
    mode: U,
    title: 'Wild with every lane loaded',
    description: 'Lanes at 19, 18 (8,6,4), 17 (7,5,2,3 – four cards) and 12. The wild black Jack clears any lane for 200 and never busts: which lane to wipe?',
    cols: ['T,9', '8,6,4', '7,5,2,3', 'T,2'],
    card: 'W',
    history: h(['T,A', 'T,9,2', 'T,5,6', '8,8,5'], [], [], 250),
    holds: 0,
    busts: 0,
    streak: 0,
    score: 1850,
    watch: 'every move legal and non-busting; no 21/five-card award is paid with a wild (PROVISIONAL rule)',
  },
  {
    id: 'U2-wild-empty-board',
    category: 'undo',
    mode: U,
    title: 'Wild on an empty board',
    description: 'All four lanes empty (the last two cards cleared: streak 2). A wild on an empty lane clears for 200 + the 3rd-clear bonus (+500) (wildClearsEmptyColumn, INFERRED). All four placements are identical.',
    cols: ['', '', '', ''],
    card: 'W',
    history: h(['T,A', 'T,9,2', 'T,5,6', '7,7,7', '8,8,5'], [], [], 250),
    holds: 0,
    busts: 0,
    streak: 2,
    score: 2250,
    watch: 'single distinct root move (k = 1 path); legal, non-busting',
  },
  {
    id: 'U3-forced-bust-recoverable',
    category: 'undo',
    mode: U,
    title: 'Forced bust after a reversible placement (recovery)',
    description: 'Previous card: a 5 played on C4 (9 → 14), a plain reversible placement. Now an 8 busts every lane (27, 26, 22, 22). Undoing the 5 and putting it on C3 (T,4 → 19) lets the 8 go to C4 (9 → 17).',
    cols: ['T,9', 'T,8', 'T,4', '9,5'],
    card: '8',
    history: h(['T,A', '6,6,9', '7,7,7', '3,2,W'], [], [], 250),
    holds: 0,
    busts: 0,
    streak: 0,
    score: 1650,
    prev: { cols: ['T,9', 'T,8', 'T,4', '9'], card: '5', column: 3 },
    watch: 'the engine must accept a forced bust when asked; planUndoRecovery must find C3 for the 5',
  },
  {
    id: 'U4-forced-bust-no-alternative',
    category: 'undo',
    mode: U,
    title: 'Forced bust, the previous placement cannot help',
    description:
      'Previous card: a 6 played on C4 (T → 16) – its only non-busting placement (C1–C3 would have busted). Now a 7 busts every lane. The previous placement is technically reversible but has no non-busting alternative, so no recovery exists. (A forced bust can never follow a clear or a bust in 4-lane Blitz: both empty a lane, and every card is safe on an empty lane – checked in the runner.)',
    cols: ['T,9', 'T,8', '9,8', 'T,6'],
    card: '7',
    history: h(['T,A', '7,7,7', '3,2,W'], ['T,5,4,3'], [], 250),
    holds: 0,
    busts: 1,
    streak: 0,
    score: 1250,
    prev: { cols: ['T,9', 'T,8', '9,8', 'T'], card: '6', column: 3 },
    watch: 'no recovery plan; the engine picks which lane to bust',
  },
];

// ---------------------------------------------------------------------------------------------------------------------
// Building and validating
// ---------------------------------------------------------------------------------------------------------------------

export function rulesFor(mode: Mode): GameRules {
  return mode === 'bust' ? GAME_RULES : BLITZ_RULES;
}

export function parseCards(s: string): Rank[] {
  const t = s.trim();
  if (!t) return [];
  return t.split(',').map((x) => {
    const c = x.trim();
    if (!(RANKS as readonly string[]).includes(c)) throw new Error(`unknown card "${c}"`);
    return c as Rank;
  });
}

/** "A1 22 … T8" → counts per rank index (every rank of the rules' deck exactly once). */
export function parseRemaining(s: string, rules: GameRules): number[] {
  const nr = rules.deckComposition.length;
  const out = new Array<number>(nr).fill(-1);
  for (const tok of s.trim().split(/\s+/)) {
    const rank = tok[0] as Rank;
    const n = Number(tok.slice(1));
    if (!(RANKS as readonly string[]).includes(rank) || rankIndex(rank) >= nr) throw new Error(`bad remaining token "${tok}"`);
    if (!Number.isInteger(n) || n < 0) throw new Error(`bad count in "${tok}"`);
    if (out[rankIndex(rank)] !== -1) throw new Error(`rank ${rank} listed twice`);
    out[rankIndex(rank)] = n;
  }
  const missing = out.map((v, i) => (v < 0 ? RANKS[i] : null)).filter((x) => x !== null);
  if (missing.length) throw new Error(`remaining must list every rank; missing ${missing.join(',')}`);
  return out;
}

export function moveLabel(m: CardMove): string {
  return m.type === 'PLAY' ? `C${m.column + 1}` : `STAY C${m.holdColumn + 1}→C${m.column + 1}`;
}

export function countsLabel(counts: readonly number[]): string {
  return counts.map((c, i) => `${RANKS[i]}${c}`).join(' ');
}

export interface ReplayedGroup {
  readonly kind: 'clear' | 'bust' | 'stay';
  readonly cards: string;
  readonly points: number;
  readonly scores: readonly string[];
}

export interface BuiltPosition {
  readonly spec: PositionSpec;
  readonly rules: GameRules;
  readonly columns: readonly Column[];
  /** Cards still to come AFTER the incoming card, per rank index. */
  readonly remainingAfter: readonly number[];
  /** Cards out of play per rank index. */
  readonly gone: readonly number[];
  /** Cards left in the deck INCLUDING the incoming card. */
  readonly cardsLeft: number;
  readonly cardsProcessed: number;
  /** The history replayed lane by lane (what each lane scored). */
  readonly history: readonly ReplayedGroup[];
  /** Σ points of the cleared lanes (score − bonus). */
  readonly handPoints: number;
  /** One split of the clears into runs of consecutive clears that pays exactly `bonus` (null = none exists). */
  readonly bonusRuns: readonly number[] | null;
  /** Pre-card game state (the incoming card is still in remainingDeck). */
  readonly game: GameState;
  /** The engines' input: the incoming card already removed from the deck. */
  readonly compact: CompactState;
  /** Undo mode with `prev`: the position the previous card was decided on (prev card removed, current card still in the deck). */
  readonly prevCompact?: CompactState;
  readonly prevGame?: GameState;
  /** Validation problems (empty = consistent). */
  readonly problems: readonly string[];
}

/** Replay one lane of the history on an empty lane; the kind it ends as (null = it scored / busted too early, or never ended). */
function replayGroup(cards: readonly Rank[], rules: GameRules): { kind: 'clear' | 'bust' | 'stay' | null; points: number; scores: readonly string[]; error?: string } {
  let col: Rank[] = [];
  for (let i = 0; i < cards.length; i++) {
    const ev = evaluatePlacement(col, cards[i]!, rules);
    const last = i === cards.length - 1;
    if (ev.busted) return last ? { kind: 'bust', points: 0, scores: [] } : { kind: null, points: 0, scores: [], error: `busts at card ${i + 1}` };
    if (ev.clears) return last ? { kind: 'clear', points: ev.points, scores: ev.scores } : { kind: null, points: 0, scores: [], error: `clears at card ${i + 1}` };
    col = [...col, cards[i]!];
  }
  return cards.length >= 1 && cards.length < rules.fiveCardCount ? { kind: 'stay', points: 0, scores: [] } : { kind: null, points: 0, scores: [], error: 'not a lane that can be thrown away' };
}

/**
 * A split of `clears` scoring clears into runs of consecutive clears (each ≤ `maxRun`) whose streak bonuses sum to
 * `bonus`, the LAST run being exactly `streak` long when the streak is live. Returns the run lengths or null.
 */
export function bonusRunsFor(clears: number, streak: number, bonus: number, rules: GameRules, maxRun: number): number[] | null {
  const rule = streakRule(rules);
  const runBonus = (len: number) => {
    let b = 0;
    for (let j = 1; j <= len; j++) b += rule({ streak: j, basePoints: rules.score21, scores: ['TWENTY_ONE'] });
    return b;
  };
  if (streak > clears || (streak > 0 && streak > maxRun)) return null;
  const head = streak > 0 ? [streak] : [];
  const left = clears - streak;
  const need = bonus - (streak > 0 ? runBonus(streak) : 0);
  // the earlier runs in non-increasing order (the order of the runs does not change the total)
  const search = (rest: number, cap: number, target: number, acc: number[]): number[] | null => {
    if (rest === 0) return target === 0 ? acc : null;
    for (let len = Math.min(cap, rest); len >= 1; len--) {
      const b = runBonus(len);
      if (b > target) continue;
      const got = search(rest - len, len, target - b, [...acc, len]);
      if (got) return got;
    }
    return null;
  };
  const runs = search(left, maxRun, need, []);
  return runs ? [...runs, ...head] : null;
}

function emptyTally(): ScoreTally {
  return createInitialState(GAME_RULES).tally;
}

function gameStateFrom(rules: GameRules, columns: readonly Column[], remainingPreCard: readonly number[], seen: readonly Rank[], spec: Pick<PositionSpec, 'holds' | 'busts' | 'streak' | 'score'>, tally: ScoreTally): GameState {
  const base = createInitialState(rules);
  const holdsUsed = rules.maxHolds - spec.holds;
  const bustsForbidden = rules.blitz ? rules.blitz.perfectRequiresNoBusts : true;
  return {
    ...base,
    columns,
    remainingDeck: remainingPreCard,
    cardsSeen: seen,
    cardsProcessed: seen.length,
    currentScore: spec.score,
    currentStreak: spec.streak,
    livesRemaining: rules.maxLives - spec.busts,
    bustsUsed: spec.busts,
    holdsRemaining: spec.holds,
    holdsUsed,
    perfectRunStillPossible: (!bustsForbidden || spec.busts === 0) && (!rules.perfectBonusRequiresNoHolds || holdsUsed === 0),
    tally: { ...tally, busts: spec.busts, holdsUsed },
  };
}

function compactFrom(rules: GameRules, columns: readonly Column[], deckAfter: readonly number[], spec: Pick<PositionSpec, 'holds' | 'busts' | 'streak' | 'score'>): CompactState {
  const s = createCompactState(rules.columnCount);
  columns.forEach((c, i) => (s.cols[i] = columnToCode(c)));
  let n = 0;
  for (let r = 0; r < deckAfter.length; r++) {
    s.deck[r] = deckAfter[r]!;
    n += deckAfter[r]!;
  }
  s.n = n;
  s.holds = spec.holds;
  s.holdsUsed = rules.maxHolds - spec.holds;
  s.busts = spec.busts;
  s.streak = spec.streak;
  s.score = spec.score;
  return s;
}

function sameCompact(a: CompactState, b: CompactState): boolean {
  if (a.n !== b.n || a.holds !== b.holds || a.holdsUsed !== b.holdsUsed || a.busts !== b.busts || a.streak !== b.streak || a.score !== b.score) return false;
  for (let i = 0; i < a.cols.length; i++) if (a.cols[i] !== b.cols[i]) return false;
  for (let i = 0; i < a.deck.length; i++) if (a.deck[i] !== b.deck[i]) return false;
  return true;
}

function streakProblems(label: string, columns: readonly Column[], streak: number, rules: GameRules): string[] {
  const empty = columns.filter((c) => c.length === 0).length;
  if (rules.blitz) return streak > 0 && empty === 0 ? [`${label}streak ${streak} but no empty lane (the last clear would have left one)`] : [];
  return streak > empty ? [`${label}streak ${streak} needs ≥ ${streak} empty lanes (each of the last ${streak} cards emptied one), found ${empty}`] : [];
}

export function buildPosition(spec: PositionSpec): BuiltPosition {
  const rules = rulesFor(spec.mode);
  const comp = rules.deckComposition;
  const nr = comp.length;
  const problems: string[] = [];
  const columns = spec.cols.map(parseCards);
  const card = spec.card;
  if (rankIndex(card) >= nr) problems.push(`card ${card} does not exist in ${spec.mode} mode`);
  const board = new Array<number>(nr).fill(0);
  const boardList: Rank[] = [];
  for (const col of columns)
    for (const c of col) {
      if (rankIndex(c) >= nr) problems.push(`board card ${c} does not exist in ${spec.mode} mode`);
      else board[rankIndex(c)]!++;
      boardList.push(c);
    }
  const incoming = new Array<number>(nr).fill(0);
  if (rankIndex(card) < nr) incoming[rankIndex(card)] = 1;

  // ---- history: replay every lane, count the cards out of play
  const gone = new Array<number>(nr).fill(0);
  const goneList: Rank[] = [];
  const replayed: ReplayedGroup[] = [];
  const tally: { -readonly [K in keyof ScoreTally]: ScoreTally[K] } = { ...emptyTally() };
  let handPoints = 0;
  const groups: [('clear' | 'bust' | 'stay'), string][] = [
    ...spec.history.clears.map((g) => ['clear', g] as ['clear', string]),
    ...spec.history.busts.map((g) => ['bust', g] as ['bust', string]),
    ...spec.history.stays.map((g) => ['stay', g] as ['stay', string]),
  ];
  for (const [want, text] of groups) {
    const cards = parseCards(text);
    for (const c of cards) {
      if (rankIndex(c) >= nr) problems.push(`history card ${c} does not exist in ${spec.mode} mode`);
      else gone[rankIndex(c)]!++;
      goneList.push(c);
    }
    const res = replayGroup(cards, rules);
    if (res.kind !== want) problems.push(`history ${want} "${text}" is not a ${want} lane (${res.kind ?? res.error})`);
    replayed.push({ kind: want, cards: text, points: res.points, scores: res.scores });
    if (want === 'clear' && res.kind === 'clear') {
      handPoints += res.points;
      for (const t of res.scores) {
        if (t === 'TWENTY_ONE') tally.twentyOnes++;
        else if (t === 'THREE_SEVENS') tally.threeSevens++;
        else if (t === 'FIVE_CARD') tally.fiveCards++;
        else if (t === 'FIVE_CARD_21') tally.fiveCard21s++;
        else tally.wildClears++;
      }
    }
  }
  tally.streakBonusPoints = spec.history.bonus;
  if (spec.history.busts.length !== spec.busts) problems.push(`${spec.history.busts.length} busted lanes in the history for ${spec.busts} busts used`);
  const holdsUsed = rules.maxHolds - spec.holds;
  if (spec.history.stays.length !== holdsUsed) problems.push(`${spec.history.stays.length} STAY lanes in the history for ${holdsUsed} STAYs used`);

  // ---- deck: remaining = deck − board − incoming − history (and = the spec's `remaining` when given)
  const remainingAfter = comp.map((c, r) => c - gone[r]! - board[r]! - incoming[r]!);
  for (let r = 0; r < nr; r++) if (remainingAfter[r]! < 0) problems.push(`rank ${RANKS[r]}: board + incoming + history use ${comp[r]! - remainingAfter[r]!} of ${comp[r]} cards`);
  if (spec.remaining !== undefined) {
    const want = parseRemaining(spec.remaining, rules);
    const diff = want.map((v, r) => (v !== remainingAfter[r] ? `${RANKS[r]} ${v} (history leaves ${remainingAfter[r]})` : null)).filter((x) => x !== null);
    if (diff.length) problems.push(`remaining ≠ deck − board − incoming − history: ${diff.join(', ')}`);
  }
  if (spec.holds < 0 || spec.holds > rules.maxHolds) problems.push(`holds ${spec.holds} out of range 0–${rules.maxHolds}`);
  if (spec.busts < 0 || spec.busts >= rules.maxLives) problems.push(`busts ${spec.busts} out of range 0–${rules.maxLives - 1} (the game would be over)`);
  const deckSize = totalDeckSize(rules);
  const after = remainingAfter.reduce((a, b) => a + Math.max(0, b), 0);
  const cardsLeft = after + 1;
  const cardsProcessed = deckSize - cardsLeft;
  if (boardList.length + goneList.length !== cardsProcessed) problems.push(`board ${boardList.length} + history ${goneList.length} ≠ cards processed ${cardsProcessed}`);

  // ---- score and streak
  if (spec.score !== handPoints + spec.history.bonus) problems.push(`score ${spec.score} ≠ cleared lanes ${handPoints} + bonus ${spec.history.bonus}`);
  const nClears = spec.history.clears.length;
  const maxRun = rules.blitz ? nClears : rules.columnCount;
  const bonusRuns = bonusRunsFor(nClears, spec.streak, spec.history.bonus, rules, maxRun);
  if (!bonusRuns) problems.push(`streak bonus ${spec.history.bonus} is not reachable with ${nClears} clears (runs ≤ ${maxRun}, last run = streak ${spec.streak})`);
  tally.longestStreak = Math.max(spec.streak, ...(bonusRuns ?? []));
  problems.push(...streakProblems('', columns, spec.streak, rules));

  // ---- the states
  const seen: Rank[] = [...boardList, ...goneList];
  const preDeck = remainingAfter.map((v, r) => v + incoming[r]!);
  const game = gameStateFrom(rules, columns, preDeck, seen, spec, tally);
  for (const p of checkInvariants(game, rules)) problems.push(`invariant: ${p}`);
  const compact = compactFrom(rules, columns, remainingAfter, spec);
  try {
    if (!sameCompact(compact, compactFromGame(game, card, rules))) problems.push('explicit CompactState differs from compactFromGame(game, card)');
  } catch (e) {
    problems.push(`compactFromGame threw: ${e instanceof Error ? e.message : String(e)}`);
  }
  let prevCompact: CompactState | undefined;
  let prevGame: GameState | undefined;
  if (spec.prev) {
    // the previous decision: its card p removed, the current card still to come; same lives / score; streak 0 (a
    // reversible placement neither scores nor busts, and the board before it must then have no empty lane – checked)
    const pc = spec.prev.cols.map(parseCards);
    const p = spec.prev.card;
    const prevSpec = { ...spec, streak: 0 };
    if (spec.streak !== 0) problems.push('a position after a plain placement must have streak 0');
    problems.push(...streakProblems('prev: ', pc, 0, rules));
    const prevAfter = remainingAfter.map((v, r) => v + incoming[r]!); // p is already out of this deck; the current card is back in
    const prevSeen: Rank[] = [];
    for (const col of pc) prevSeen.push(...col);
    prevSeen.push(...goneList);
    const prevPre = prevAfter.map((v, r) => v + (r === rankIndex(p) ? 1 : 0));
    prevGame = gameStateFrom(rules, pc, prevPre, prevSeen, prevSpec, tally);
    for (const q of checkInvariants(prevGame, rules)) problems.push(`prev invariant: ${q}`);
    prevCompact = compactFrom(rules, pc, prevAfter, prevSpec);
    const res = applyCard(prevGame, p, { type: 'PLAY', column: spec.prev.column }, {}, rules);
    if (!res.ok) problems.push(`prev placement rejected: ${res.error.message}`);
    else {
      if (res.events.some((e) => e.type === 'SCORE' || e.type === 'BUST')) problems.push('prev placement scores or busts (must be a plain placement)');
      const got = res.state.columns.map((c) => c.join(','));
      const want = columns.map((c) => c.join(','));
      if (got.join('|') !== want.join('|')) problems.push(`prev placement gives ${got.join(' | ')} instead of the current board`);
      if (res.state.remainingDeck.join(',') !== preDeck.join(',')) problems.push('prev placement leaves a different deck than the current position');
      if (res.state.currentScore !== spec.score || res.state.bustsUsed !== spec.busts || res.state.currentStreak !== spec.streak) problems.push('prev placement leads to a different score / busts / streak');
    }
  }
  return { spec, rules, columns, remainingAfter, gone, cardsLeft, cardsProcessed, history: replayed, handPoints, bonusRuns, game, compact, prevCompact, prevGame, problems };
}
