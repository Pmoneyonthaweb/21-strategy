import { describe, expect, it } from 'vitest';
import type { CardMove, GameState, Rank, Recommendation } from '../types/game';
import { checkInvariants } from '../engine/gameEngine';
import {
  correctLastCard,
  correctionForTap,
  createSession,
  deserializeSession,
  enterCard,
  holdColumn,
  lastCardAction,
  newGame,
  serializeSession,
  undo,
  type SessionState,
} from '../engine/session';
import { rankIndex } from '../engine/cards';
import { play } from './testUtils';

/** Deterministic stub recommender: always the given move (or a function of state). */
function stub(pick: (s: GameState, c: Rank) => CardMove): (s: GameState, c: Rank) => Recommendation {
  return (s, c) => {
    const move = pick(s, c);
    const outcome = { points: 0, streakBonus: 0, scores: [], busts: false, usesHold: false, clearsColumn: false, gameOver: false };
    return {
      action: move.type === 'HOLD_AND_PLAY' ? 'HOLD_AND_PLAY' : 'PLAY',
      move,
      columnIndex: move.column,
      holdColumnIndex: move.type === 'HOLD_AND_PLAY' ? move.holdColumn : null,
      incomingCard: c,
      value: 0,
      confidence: 1,
      alternatives: [],
      reasons: ['stub'],
      outcome,
      engine: 'fast',
      depth: 0,
      decisionMs: 0.1,
      fellBack: false,
    };
  };
}

const firstEmpty = stub((s) => play(Math.max(0, s.columns.findIndex((c) => c.length === 0))));

function enterAll(session: SessionState, seq: Rank[], rec = firstEmpty): SessionState {
  let s = session;
  for (const c of seq) s = enterCard(s, c, rec, { verify: true, now: 1 });
  return s;
}

describe('session: enter card (auto-apply recommendation)', () => {
  it('one tap = record card + apply recommended move', () => {
    const s = enterCard(createSession(), '7', stub(() => play(1)), { now: 5 });
    expect(s.game.columns[1]).toEqual(['7']);
    expect(s.game.remainingDeck[rankIndex('7')]).toBe(3);
    expect(s.lastRecommendation?.move).toEqual(play(1));
    expect(s.past).toHaveLength(1);
    expect(s.game.actionHistory[0]).toMatchObject({ incomingCard: '7', actualMove: play(1), recommendedMove: play(1), timestamp: 5 });
  });

  it('exhausted rank shows an error and leaves state untouched', () => {
    const s = enterAll(createSession(), ['7', '7', '7', '7']);
    let called = false;
    const after = enterCard(s, '7', (st, c) => {
      called = true;
      return firstEmpty(st, c);
    });
    expect(called).toBe(false);
    expect(after.lastError?.message).toBe('NO 7s REMAINING');
    expect(after.game).toBe(s.game);
    expect(after.past).toBe(s.past);
  });
});

describe('session: correcting the most recent card', () => {
  it('moves the last card to another column without creating a new card', () => {
    let s = enterCard(createSession(), '7', stub(() => play(1)));
    s = correctLastCard(s, play(3), { verify: true });
    expect(s.game.columns).toEqual([[], [], [], ['7']]);
    expect(s.game.cardsProcessed).toBe(1);
    expect(s.game.remainingDeck[rankIndex('7')]).toBe(3);
    expect(s.past).toHaveLength(1);
    const rec = s.game.actionHistory.at(-1)!;
    expect(rec.actualMove).toEqual(play(3));
    expect(rec.recommendedMove).toEqual(play(1));
    expect(rec.followedRecommendation).toBe(false);
  });

  it('recomputes scoring when the correction changes the outcome', () => {
    // C1 = T, C2 = 9. Recommendation puts A on C1 → 21 (+400). Player actually used C2 → 20, no score.
    let s = enterAll(createSession(), ['T', '9']); // C1=T, C2=9
    s = enterCard(s, 'A', stub(() => play(0)));
    expect(s.game.currentScore).toBe(400);
    expect(s.game.currentStreak).toBe(1);
    s = correctLastCard(s, play(1), { verify: true });
    expect(s.game.currentScore).toBe(0);
    expect(s.game.currentStreak).toBe(0);
    expect(s.game.columns[0]).toEqual(['T']);
    expect(s.game.columns[1]).toEqual(['9', 'A']);
    expect(s.game.tally.twentyOnes).toBe(0);
  });

  it('correction can cause a bust (lives recomputed) and can be corrected back', () => {
    let s = enterAll(createSession(), ['T', 'T', '5']); // C1=T C2=T C3=5
    s = enterCard(s, 'T', stub(() => play(2))); // C3 = 15
    s = enterCard(s, 'T', stub(() => play(3))); // C4 = T
    // Player accidentally put the last T on C1 → 20; then fix again to C2 → 20. Now test a bust correction:
    s = enterCard(s, '9', stub(() => play(3))); // C4 = 19
    s = correctLastCard(s, play(2)); // C3 = 15 + 9 = 24 → bust
    expect(s.game.bustsUsed).toBe(1);
    expect(s.game.livesRemaining).toBe(2);
    expect(s.game.perfectRunStillPossible).toBe(false);
    s = correctLastCard(s, play(3)); // back to C4 = 19
    expect(s.game.bustsUsed).toBe(0);
    expect(s.game.livesRemaining).toBe(3);
    expect(s.game.perfectRunStillPossible).toBe(true);
    expect(checkInvariants(s.game)).toEqual([]);
  });

  it('only the most recent card can be corrected, and not after a standalone hold', () => {
    let s = enterAll(createSession(), ['T', '9']);
    s = holdColumn(s, 0);
    expect(lastCardAction(s)).toBeNull();
    const after = correctLastCard(s, play(2));
    expect(after.lastError?.message).toBe('NO CARD TO MOVE');
  });
});

describe('session: what a column tap means (correctionForTap)', () => {
  const holdRec = stub(() => ({ type: 'HOLD_AND_PLAY', holdColumn: 0, column: 0 }));

  it('plain PLAY: same column = nothing, other column = move', () => {
    const s = enterCard(createSession(), '7', stub(() => play(1)));
    expect(correctionForTap(s, 1)).toBeNull();
    expect(correctionForTap(s, 3)).toEqual(play(3));
  });

  it('nothing to correct on an empty game or after a standalone hold', () => {
    expect(correctionForTap(createSession(), 0)).toBeNull();
    let s = enterAll(createSession(), ['T', '9']);
    s = holdColumn(s, 0);
    expect(correctionForTap(s, 1)).toBeNull();
  });

  it('after HOLD C1 → PLAY C1, tapping C1 means "played there WITHOUT the Hold" (bust recomputed)', () => {
    let s = enterAll(createSession(), ['T', '5']); // C1 = T, C2 = 5
    s = enterCard(s, '9', stub(() => play(0))); // C1 = T,9
    s = enterCard(s, 'T', holdRec); // HOLD C1 → PLAY C1 : C1 = [T], holds 1
    expect(s.game.holdsRemaining).toBe(1);
    expect(correctionForTap(s, 0)).toEqual(play(0));
    s = correctLastCard(s, correctionForTap(s, 0)!, { verify: true });
    expect(s.lastError).toBeNull();
    expect(s.game.holdsRemaining).toBe(2); // the Hold was never spent
    expect(s.game.columns[0]).toEqual([]); // T,9 + T busted and cleared
    expect(s.game.livesRemaining).toBe(2);
    expect(s.game.actionHistory.at(-1)!.followedRecommendation).toBe(false);
    expect(s.game.actionHistory.at(-1)!.actualMove).toEqual(play(0));
  });

  it('after HOLD C1 → PLAY C1, tapping C2 keeps the Hold and moves the card (always legal)', () => {
    let s = enterAll(createSession(), ['T', '5']);
    s = enterCard(s, '9', stub(() => play(0))); // C1 = T,9
    s = enterCard(s, 'T', holdRec); // C1 = [T], holds 1
    const move = correctionForTap(s, 1);
    expect(move).toEqual({ type: 'HOLD_AND_PLAY', holdColumn: 0, column: 1 });
    s = correctLastCard(s, move!, { verify: true });
    expect(s.lastError).toBeNull();
    expect(s.game.holdsRemaining).toBe(1);
    expect(s.game.columns[0]).toEqual([]);
    expect(s.game.columns[1]).toEqual(['5', 'T']);
    expect(s.game.livesRemaining).toBe(3);
    // Now the last move is HOLD C1 → PLAY C2; tapping C1 = "held C1 and put the card there".
    expect(correctionForTap(s, 0)).toEqual({ type: 'HOLD_AND_PLAY', holdColumn: 0, column: 0 });
    // Tapping C2 again = "played C2 without holding".
    expect(correctionForTap(s, 1)).toEqual(play(1));
  });

  it('hold-preserving corrections are legal from every position where a Hold was recommended', () => {
    // Fuzz: random plays; whenever a hold is possible, recommend HOLD_AND_PLAY and check every tap target.
    let seedState = 7;
    const rnd = () => (seedState = (seedState * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    let checked = 0;
    for (let g = 0; g < 40; g++) {
      let s = createSession();
      for (let i = 0; i < 52 && !s.game.gameOver; i++) {
        const cards = (['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'] as const).filter((r, k) => s.game.remainingDeck[k]! > 0 && r);
        const card = cards[Math.floor(rnd() * cards.length)]!;
        const nonEmpty = s.game.columns.map((c, k) => (c.length ? k : -1)).filter((k) => k >= 0);
        const useHold = s.game.holdsRemaining > 0 && nonEmpty.length > 0 && rnd() < 0.3;
        const rec = useHold
          ? stub(() => ({ type: 'HOLD_AND_PLAY', holdColumn: nonEmpty[Math.floor(rnd() * nonEmpty.length)]!, column: Math.floor(rnd() * 4) }))
          : stub(() => play(Math.floor(rnd() * 4)));
        const next = enterCard(s, card, rec, { verify: true });
        if (next.lastError) break;
        s = next;
        if (useHold) {
          for (let col = 0; col < 4; col++) {
            const move = correctionForTap(s, col);
            expect(move).not.toBeNull();
            const corrected = correctLastCard(s, move!, { verify: true });
            expect(corrected.lastError).toBeNull();
            checked++;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(100);
  });
});

describe('session: persistence (serialize / deserialize)', () => {
  it('round-trips a game with plays, scores, a hold and a correction, storing the history once', () => {
    let s = enterAll(createSession(), ['T', '9', '7', '7']);
    s = enterCard(s, 'A', stub(() => play(0))); // 21
    s = enterCard(s, '7', stub(() => ({ type: 'HOLD_AND_PLAY', holdColumn: 1, column: 1 })));
    s = correctLastCard(s, play(3));
    s = holdColumn(s, 3);
    const ser = serializeSession(s);
    for (const p of ser.past) expect('actionHistory' in p).toBe(false);
    const json = JSON.stringify(ser);
    expect(json.length).toBeLessThan(JSON.stringify({ game: s.game, past: s.past }).length);
    const back = deserializeSession(JSON.parse(json));
    expect(back).not.toBeNull();
    expect(back!.game).toEqual(s.game);
    expect(back!.past).toEqual(s.past);
    expect(back!.past.length).toBe(s.past.length);
    // Undo works on the restored session exactly as on the original.
    expect(undo(back!).game).toEqual(undo(s).game);
  });

  it('rejects corrupt or inconsistent data instead of restoring it', () => {
    const s = enterAll(createSession(), ['T', '9', '7']);
    const ser = serializeSession(s);
    expect(deserializeSession(null)).toBeNull();
    expect(deserializeSession({})).toBeNull();
    expect(deserializeSession({ ...ser, v: 2 })).toBeNull();
    expect(deserializeSession({ ...ser, game: { ...ser.game, remainingDeck: [...ser.game.remainingDeck].map(() => 4) } })).toBeNull();
    expect(deserializeSession({ ...ser, past: [...ser.past, ...ser.past, ...ser.past] })).toBeNull(); // more snapshots than history
    expect(deserializeSession({ ...ser, past: ser.past.map((p) => ({ ...p, livesRemaining: 9 })) })).toBeNull();
    expect(deserializeSession(ser)).not.toBeNull();
  });
});

describe('session: undo', () => {
  it('restores the COMPLETE previous state', () => {
    let s = enterAll(createSession(), ['T', '7', '7']);
    s = enterCard(s, 'A', stub(() => play(0))); // T + A = 21 → +400, streak 1
    const before = s.past.at(-1)!;
    const u = undo(s);
    expect(u.game).toBe(before);
    expect(u.game.currentScore).toBe(0);
    expect(u.game.currentStreak).toBe(0);
    expect(u.game.columns[0]).toEqual(['T']);
    expect(u.game.remainingDeck[rankIndex('A')]).toBe(4);
    expect(u.game.cardsSeen).toEqual(['T', '7', '7']);
    expect(u.game.actionHistory).toHaveLength(3);
    expect(u.past).toHaveLength(3);
  });

  it('undo restores lives, holds, perfect-run flag', () => {
    let s = enterAll(createSession(), ['T', 'T', 'T', 'T']);
    s = enterCard(s, 'T', stub(() => play(0))); // C1 = 20
    s = enterCard(s, '5', stub(() => play(0))); // bust
    expect(s.game.livesRemaining).toBe(2);
    s = undo(s);
    expect(s.game.livesRemaining).toBe(3);
    expect(s.game.perfectRunStillPossible).toBe(true);
    s = enterCard(s, '5', stub(() => ({ type: 'HOLD_AND_PLAY', holdColumn: 0, column: 0 })));
    expect(s.game.holdsRemaining).toBe(1);
    s = undo(s);
    expect(s.game.holdsRemaining).toBe(2);
    expect(s.game.columns[0]).toEqual(['T', 'T']);
  });

  it('undo all the way back to an empty game, then nothing to undo', () => {
    let s = enterAll(createSession(), ['A', '2', '3']);
    s = undo(undo(undo(s)));
    expect(s.game.cardsProcessed).toBe(0);
    expect(s.game.remainingDeck).toEqual([4, 4, 4, 4, 4, 4, 4, 4, 4, 16]);
    const again = undo(s);
    expect(again.lastError?.message).toBe('NOTHING TO UNDO');
    expect(again.game).toBe(s.game);
  });

  it('undo of a game-over move re-opens the game', () => {
    let s = enterAll(createSession(), ['T', 'T', 'T', 'T', 'T', 'T', 'T', 'T']); // four 20s? first-empty fills C1..C4 then C1…
    // first-empty stub: after 4 cards all columns non-empty → index -1 → column 0. So C1 = T,T,T… busts happen.
    expect(s.game.bustsUsed).toBeGreaterThan(0);
    while (!s.game.gameOver) s = enterCard(s, 'T', stub(() => play(0)));
    expect(s.game.gameOverReason).toBe('OUT_OF_LIVES');
    s = undo(s);
    expect(s.game.gameOver).toBe(false);
    expect(s.game.livesRemaining).toBe(1);
  });
});

describe('session: new game', () => {
  it('resets everything', () => {
    let s = enterAll(createSession(), ['T', 'A', '7', '7', '5']);
    s = holdColumn(s, 1);
    const n = newGame(s);
    expect(n.game.columns).toEqual([[], [], [], []]);
    expect(n.game.remainingDeck).toEqual([4, 4, 4, 4, 4, 4, 4, 4, 4, 16]);
    expect(n.game.currentScore).toBe(0);
    expect(n.game.livesRemaining).toBe(3);
    expect(n.game.holdsRemaining).toBe(2);
    expect(n.game.currentStreak).toBe(0);
    expect(n.game.actionHistory).toEqual([]);
    expect(n.past).toEqual([]);
    expect(n.lastRecommendation).toBeNull();
    expect(n.revision).toBeGreaterThan(s.revision);
  });
});
