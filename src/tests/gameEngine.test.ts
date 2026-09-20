import { describe, expect, it } from 'vitest';
import type { GameState, Rank } from '../types/game';
import { RANKS } from '../types/game';
import { GAME_RULES, withRules } from '../config/gameRules';
import { applyCard, applyStandaloneHold, checkInvariants, createInitialState } from '../engine/gameEngine';
import { rankIndex } from '../engine/cards';
import { cards, holdPlay, must, play, stateWithColumns } from './testUtils';

describe('initial state & deck', () => {
  it('starts with a full 52-card deck, empty columns, 3 lives, 2 holds', () => {
    const s = createInitialState();
    expect(s.remainingDeck).toEqual([4, 4, 4, 4, 4, 4, 4, 4, 4, 16]);
    expect(s.remainingDeck.reduce((a, b) => a + b, 0)).toBe(52);
    expect(s.columns).toEqual([[], [], [], []]);
    expect(s.livesRemaining).toBe(3);
    expect(s.bustsUsed).toBe(0);
    expect(s.holdsRemaining).toBe(2);
    expect(s.currentScore).toBe(0);
    expect(s.currentStreak).toBe(0);
    expect(s.gameOver).toBe(false);
    expect(s.perfectRunStillPossible).toBe(true);
    expect(checkInvariants(s)).toEqual([]);
  });

  it('decrements the rank count and records the card', () => {
    const s = must(createInitialState(), '7', play(1));
    expect(s.remainingDeck[rankIndex('7')]).toBe(3);
    expect(s.cardsSeen).toEqual(['7']);
    expect(s.cardsProcessed).toBe(1);
    expect(s.columns[1]).toEqual(['7']);
    expect(checkInvariants(s)).toEqual([]);
  });

  it('rejects a fifth copy of a rank without corrupting state', () => {
    let s = createInitialState();
    for (let i = 0; i < 4; i++) s = must(s, '7', play(i));
    const r = applyCard(s, '7', play(0));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('RANK_EXHAUSTED');
      expect(r.error.message).toBe('NO 7s REMAINING');
    }
    expect(s.remainingDeck[rankIndex('7')]).toBe(0);
    expect(checkInvariants(s)).toEqual([]);
  });

  it('tracks ten-value cards against a count of 16', () => {
    let s = createInitialState();
    for (const c of [0, 1, 2, 3, 0, 1, 2, 3]) s = must(s, 'T', play(c)); // eight tens → four 20s
    expect(s.columns.map((c) => c.length)).toEqual([2, 2, 2, 2]);
    expect(s.remainingDeck[rankIndex('T')]).toBe(8);
  });

  it('accepts exactly 16 tens and rejects the 17th', () => {
    const rules = withRules({ maxLives: 99 }); // lives irrelevant here – we only test deck accounting
    let s = createInitialState(rules);
    for (let i = 0; i < 16; i++) s = must(s, 'T', play(0), rules); // T, T(20), T → bust … repeatedly
    expect(s.remainingDeck[rankIndex('T')]).toBe(0);
    const r = applyCard(s, 'T', play(1), {}, rules);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toBe('NO 10-VALUE CARDS REMAINING');
    expect(checkInvariants(s, rules)).toEqual([]);
  });

  it('rejects invalid columns', () => {
    const r = applyCard(createInitialState(), '5', play(4));
    expect(r.ok).toBe(false);
  });
});

describe('placing, scoring and clearing', () => {
  it('21 scores 400 and empties the column', () => {
    let s = must(createInitialState(), 'T', play(2));
    s = must(s, 'A', play(2));
    expect(s.columns[2]).toEqual([]);
    expect(s.currentScore).toBe(400);
    expect(s.tally.twentyOnes).toBe(1);
    expect(s.currentStreak).toBe(1);
    expect(s.actionHistory[1]!.events[0]).toMatchObject({ type: 'SCORE', column: 2, scores: ['TWENTY_ONE'], points: 400 });
  });

  it('three 7s scores 600', () => {
    let s = stateWithColumns(['7,7']);
    s = must(s, '7', play(0));
    expect(s.currentScore).toBe(600);
    expect(s.tally.threeSevens).toBe(1);
    expect(s.tally.twentyOnes).toBe(0);
    expect(s.columns[0]).toEqual([]);
  });

  it('five cards scores 800', () => {
    let s = stateWithColumns(['A,2,3,4']);
    expect(s.columns[0]).toEqual(cards('A,2,3,4'));
    s = must(s, '5', play(0));
    expect(s.currentScore).toBe(800);
    expect(s.tally.fiveCards).toBe(1);
    expect(s.columns[0]).toEqual([]);
  });

  it('five-card 21 scores 1000', () => {
    let s = stateWithColumns(['A,2,3,5']); // soft 21? A+2+3+5 = 11 hard → soft 21 would clear!
    // A,2,3,5 = 21 soft, so it already cleared as a 21 on the 4th card.
    expect(s.currentScore).toBe(400);
    s = stateWithColumns(['2,3,4,2']); // 11
    s = must(s, 'T', play(0)); // 21 with 5 cards
    expect(s.currentScore).toBe(1000);
    expect(s.tally.fiveCard21s).toBe(1);
    expect(s.tally.twentyOnes).toBe(0);
    expect(s.tally.fiveCards).toBe(0);
  });

  it('score accumulates across columns', () => {
    let s = stateWithColumns(['T', 'T', '7,7']);
    s = must(s, 'A', play(0));
    s = must(s, 'A', play(1));
    s = must(s, '7', play(2));
    // Three consecutive scoring cards: the 2nd is "ON A ROLL", the 3rd "ON FIRE" (GAME_RULES.streakBonusTable).
    const [b1, b2, b3] = GAME_RULES.streakBonusTable;
    expect(s.currentScore).toBe(400 + 400 + 600 + b1! + b2! + b3!);
    expect(s.tally.streakBonusPoints).toBe(b1! + b2! + b3!);
    expect(s.currentStreak).toBe(3);
    s = must(s, '2', play(3));
    expect(s.currentStreak).toBe(0);
  });
});

describe('busts and lives', () => {
  it('bust loses a life, clears the column, breaks perfect run', () => {
    let s = stateWithColumns(['T,T']);
    s = must(s, '5', play(0));
    expect(s.bustsUsed).toBe(1);
    expect(s.livesRemaining).toBe(2);
    expect(s.columns[0]).toEqual([]);
    expect(s.perfectRunStillPossible).toBe(false);
    expect(s.gameOver).toBe(false);
    expect(s.currentScore).toBe(0);
    expect(checkInvariants(s)).toEqual([]);
  });

  it('third bust ends the game', () => {
    let s = stateWithColumns(['T,T', 'T,T', 'T,T', 'T,9']);
    s = must(s, '2', play(0));
    expect(s.livesRemaining).toBe(2);
    s = must(s, '2', play(1));
    expect(s.livesRemaining).toBe(1);
    expect(s.gameOver).toBe(false);
    s = must(s, '2', play(2));
    expect(s.livesRemaining).toBe(0);
    expect(s.bustsUsed).toBe(3);
    expect(s.gameOver).toBe(true);
    expect(s.gameOverReason).toBe('OUT_OF_LIVES');
    const r = applyCard(s, '3', play(3));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('GAME_OVER');
  });
});

describe('holds', () => {
  it('hold clears a column without losing a life, then plays', () => {
    let s = stateWithColumns(['T,9', 'T,8', 'T,7', 'T,6']);
    s = must(s, 'T', holdPlay(0, 0));
    expect(s.columns[0]).toEqual(['T']);
    expect(s.holdsRemaining).toBe(1);
    expect(s.holdsUsed).toBe(1);
    expect(s.livesRemaining).toBe(3);
    expect(s.perfectRunStillPossible).toBe(true);
    expect(s.actionHistory.at(-1)!.events[0]).toMatchObject({ type: 'HOLD', column: 0, cleared: ['T', '9'] });
  });

  it('hold one column and play into another', () => {
    let s = stateWithColumns(['T,9', 'T']);
    s = must(s, 'A', holdPlay(0, 1));
    expect(s.columns[0]).toEqual([]);
    expect(s.columns[1]).toEqual([]);
    expect(s.currentScore).toBe(400);
  });

  it('only two holds per game', () => {
    let s = stateWithColumns(['T,9', 'T,8', 'T,7']);
    s = must(s, '5', holdPlay(0, 0));
    s = must(s, '5', holdPlay(1, 1));
    expect(s.holdsRemaining).toBe(0);
    const r = applyCard(s, '5', holdPlay(2, 2));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('NO_HOLDS');
    const r2 = applyStandaloneHold(s, 2);
    expect(r2.ok).toBe(false);
  });

  it('cannot hold an empty column', () => {
    const r = applyStandaloneHold(createInitialState(), 0);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('HOLD_EMPTY_COLUMN');
  });

  it('standalone hold does not consume a card', () => {
    let s = stateWithColumns(['T,9']);
    const r = applyStandaloneHold(s, 0);
    expect(r.ok).toBe(true);
    if (r.ok) s = r.state;
    expect(s.columns[0]).toEqual([]);
    expect(s.cardsProcessed).toBe(2);
    expect(s.holdsRemaining).toBe(1);
    expect(checkInvariants(s)).toEqual([]);
  });
});

describe('deck completion & perfect bonus', () => {
  /** A full 52-card order that can be played cleanly, with the column for each card. */
  function cleanDeck(): { order: Rank[]; columns: number[] } {
    const groups: Rank[][] = [
      ['T', 'A'], ['T', 'A'], ['T', 'A'], ['T', 'A'],
      ['T', '9', '2'], ['T', '9', '2'], ['T', '9', '2'], ['T', '9', '2'],
      ['T', '8', '3'], ['T', '8', '3'], ['T', '8', '3'], ['T', '8', '3'],
      ['T', '7', '4'], ['T', '7', '4'], ['T', '7', '4'], ['T', '7', '4'],
      ['5', '5', '5', '6'], // 21
    ];
    const order: Rank[] = groups.flat();
    const columns: number[] = order.map(() => 0);
    // Last four cards (6,6,6,5) are left sitting on the board: C1 = 6,6 ; C2 = 6,5.
    order.push('6', '6', '6', '5');
    columns.push(0, 0, 1, 1);
    return { order, columns };
  }

  it('the clean deck really is a full deck', () => {
    const { order } = cleanDeck();
    expect(order.length).toBe(52);
    const counts = new Array(10).fill(0);
    for (const c of order) counts[rankIndex(c)]++;
    expect(counts).toEqual([...GAME_RULES.deckComposition]);
  });

  it('awards +1000 for completing the deck with zero busts', () => {
    const { order, columns } = cleanDeck();
    let s = createInitialState();
    order.forEach((c, i) => {
      s = must(s, c, play(columns[i]!));
      if (i < 51) expect(s.gameOver).toBe(false);
    });
    expect(s.gameOver).toBe(true);
    expect(s.gameOverReason).toBe('DECK_COMPLETE');
    expect(s.bustsUsed).toBe(0);
    expect(s.perfectBonusAwarded).toBe(true);
    expect(s.columns[0]).toEqual(['6', '6']);
    expect(s.columns[1]).toEqual(['6', '5']);
    // 17 × 21 (400) + perfect 1000; cards left on the board score nothing
    expect(s.currentScore).toBe(17 * 400 + 1000);
    expect(s.actionHistory.at(-1)!.events.some((e) => e.type === 'PERFECT_BONUS')).toBe(true);
    expect(s.remainingDeck.every((n) => n === 0)).toBe(true);
    expect(checkInvariants(s)).toEqual([]);
  });

  it('holds do not forfeit the perfect bonus (default assumption)', () => {
    const { order, columns } = cleanDeck();
    let s = createInitialState();
    order.forEach((c, i) => {
      // Spend a hold on the second-to-last card by holding C1 (6) first.
      if (i === 50) s = must(s, c, holdPlay(0, 1));
      else s = must(s, c, play(columns[i]!));
    });
    expect(s.holdsUsed).toBe(1);
    expect(s.perfectBonusAwarded).toBe(true);
  });

  it('no perfect bonus after a bust', () => {
    const order: Rank[] = [];
    for (const r of RANKS) for (let i = 0; i < GAME_RULES.deckComposition[rankIndex(r)]!; i++) order.push(r);
    let s: GameState = createInitialState();
    for (const c of order.reverse()) {
      if (s.gameOver) break;
      s = must(s, c, play(0)); // everything into one column: busts quickly
    }
    expect(s.gameOver).toBe(true);
    expect(s.perfectBonusAwarded).toBe(false);
    expect(s.gameOverReason).toBe('OUT_OF_LIVES');
  });
});

describe('history records', () => {
  it('records before/after, move and reason for every action', () => {
    let s = createInitialState();
    const r = applyCard(s, 'T', play(3), { recommendedMove: play(3), reason: 'test', decisionTimeMs: 1.5, timestamp: 42 });
    expect(r.ok).toBe(true);
    if (r.ok) s = r.state;
    const rec = s.actionHistory[0]!;
    expect(rec).toMatchObject({
      kind: 'CARD',
      incomingCard: 'T',
      recommendedMove: play(3),
      actualMove: play(3),
      followedRecommendation: true,
      scoreBefore: 0,
      scoreAfter: 0,
      reason: 'test',
      decisionTimeMs: 1.5,
      timestamp: 42,
    });
    expect(rec.columnsBefore).toEqual([[], [], [], []]);
    expect(rec.columnsAfter).toEqual([[], [], [], ['T']]);
  });

  it('never mutates the previous state', () => {
    const s0 = stateWithColumns(['T,9']);
    const frozen = JSON.stringify(s0);
    must(s0, '2', play(0));
    must(s0, 'A', holdPlay(0, 1));
    expect(JSON.stringify(s0)).toBe(frozen);
  });
});
