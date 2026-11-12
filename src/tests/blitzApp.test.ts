/**
 * 21 Blitz P4: the session-level features of the Blitz preset – the observed next card, the game's own Undo, undo
 * recovery through enterCard – plus the preset table and replay schema v2 compatibility.
 */
import { describe, expect, it } from 'vitest';
import type { CardMove, GameState, Rank, RecommendContext, Recommendation } from '../types/game';
import { GAME_RULES, rulesVersion } from '../config/gameRules';
import { BLITZ_RULES } from '../config/blitzRules';
import { PRESETS, PRESET_IDS, presetForRulesVersion } from '../config/presets';
import { createOptimalRecommender } from '../engine/optimalRecommender';
import { acceptRecovery, createSession, deserializeSession, enterCard, gameUndo, gameUndoTarget, serializeSession, setKnownNext, undo, type Recommender } from '../engine/session';
import { keyToRankFor } from '../engine/cards';
import { normaliseReplay, REPLAY_SCHEMA_VERSION } from '../replay/schema';
import { parsePresetId } from '../hooks/presetStore';
import { cards, must, play, stateWithColumns } from './testUtils';

const blitzRecommender: Recommender = createOptimalRecommender({ model: PRESETS.blitz.model, rules: BLITZ_RULES, search: PRESETS.blitz.liveSearch, timeBudgetMs: 15 });

describe('presets', () => {
  it('two presets with distinct rules versions, session keys and client features; Triumph is untouched', () => {
    expect(PRESET_IDS).toEqual(['triumph-maze', 'blitz']);
    expect(PRESETS.triumph.rules).toBe(GAME_RULES);
    expect(PRESETS.triumph.rulesVersion).toBe('r130489e2');
    expect(PRESETS.triumph.sessionKey).toBe('twentyone.session.v1');
    expect(PRESETS.blitz.rules).toBe(BLITZ_RULES);
    expect(PRESETS.blitz.rulesVersion).not.toBe(PRESETS.triumph.rulesVersion);
    expect(PRESETS.blitz.sessionKey).not.toBe(PRESETS.triumph.sessionKey);
    expect(PRESETS.triumph.features).toEqual({ holds: true, wild: false, nextCard: false, gameUndo: false, timeAward: false });
    expect(PRESETS.blitz.features).toEqual({ holds: false, wild: true, nextCard: true, gameUndo: true, timeAward: true });
    expect(PRESETS.blitz.liveSearch.endgameTarget).toBeUndefined();
    expect(PRESETS.triumph.liveSearch.endgameTarget).toBeDefined();
    expect(presetForRulesVersion(rulesVersion(BLITZ_RULES))?.id).toBe('blitz');
    expect(presetForRulesVersion('nope')).toBeNull();
  });
  it('the stored preset id is read defensively', () => {
    expect(parsePresetId(null)).toBe('triumph-maze');
    expect(parsePresetId('"blitz"')).toBe('blitz');
    expect(parsePresetId('blitz')).toBe('blitz');
    expect(parsePresetId('"nonsense"')).toBe('triumph-maze');
    expect(parsePresetId('{')).toBe('triumph-maze');
  });
  it('keys: B = wild and J = ten only under the Blitz preset; a generic J never becomes a wild', () => {
    expect(keyToRankFor('b', true)).toBe('W');
    expect(keyToRankFor('J', true)).toBe('T');
    expect(keyToRankFor('b', false)).toBeNull();
    expect(keyToRankFor('j', false)).toBeNull();
    expect(keyToRankFor('0', true)).toBe('T');
    expect(keyToRankFor('a', true)).toBe('A');
  });
});

describe('observed next card (session)', () => {
  it('is information only, is passed to the recommender for the next card, and is consumed by it', () => {
    let seen: RecommendContext | undefined;
    const rec: Recommender = (state, card, ctx) => {
      seen = ctx;
      return blitzRecommender(state, card, ctx);
    };
    let s = createSession(BLITZ_RULES);
    s = setKnownNext(s, '7', BLITZ_RULES);
    expect(s.knownNext).toBe('7');
    expect(s.game.cardsProcessed).toBe(0);
    s = enterCard(s, '5', rec, { verify: true }, BLITZ_RULES);
    expect(seen?.knownNext).toBe('7');
    expect(s.lastRecommendation?.knownNext).toBe('7');
    expect(s.knownNext ?? null).toBeNull(); // consumed
    s = enterCard(s, '7', rec, { verify: true }, BLITZ_RULES);
    expect(seen?.knownNext ?? null).toBeNull();
  });
  it('refuses a next card that is not in the deck, and the Triumph preset refuses the feature', () => {
    let s = createSession(BLITZ_RULES);
    s = { ...s, game: must(must(s.game, 'W', play(0), BLITZ_RULES), 'W', play(1), BLITZ_RULES) };
    const bad = setKnownNext(s, 'W', BLITZ_RULES);
    expect(bad.lastError?.code).toBe('RANK_EXHAUSTED');
    const t = setKnownNext(createSession(GAME_RULES), '7', GAME_RULES);
    expect(t.lastError?.code).toBe('INVALID_STATE');
  });
  it('survives serialisation; an input correction (app undo) clears it', () => {
    let s = setKnownNext(createSession(BLITZ_RULES), '9', BLITZ_RULES);
    const back = deserializeSession(JSON.parse(JSON.stringify(serializeSession(s))), BLITZ_RULES);
    expect(back?.knownNext).toBe('9');
    s = enterCard(s, '4', blitzRecommender, {}, BLITZ_RULES);
    s = setKnownNext(s, '9', BLITZ_RULES);
    s = undo(s);
    expect(s.knownNext ?? null).toBeNull();
  });
});

describe("the game's Undo (session)", () => {
  it('takes back only the latest plain placement; not a clear, not a bust, not under Triumph; the observed card is kept', () => {
    let s = createSession(BLITZ_RULES);
    s = enterCard(s, '5', blitzRecommender, {}, BLITZ_RULES);
    expect(gameUndoTarget(s, BLITZ_RULES)).not.toBeNull();
    s = setKnownNext(s, '8', BLITZ_RULES);
    const before = s.past[s.past.length - 1]!;
    const u = gameUndo(s, BLITZ_RULES);
    expect(u.lastError).toBeNull();
    expect(u.game).toBe(before);
    expect(u.knownNext).toBe('8');
    expect(u.past.length).toBe(s.past.length - 1);
    // a clear cannot be undone
    let c = stateWithColumns(['T,5', '', '', ''], BLITZ_RULES);
    c = must(c, '6', play(0), BLITZ_RULES);
    const cs = { ...createSession(BLITZ_RULES), game: c, past: [stateWithColumns(['T,5', '', '', ''], BLITZ_RULES)] };
    expect(gameUndoTarget(cs, BLITZ_RULES)).toBeNull();
    expect(gameUndo(cs, BLITZ_RULES).lastError?.code).toBe('INVALID_STATE');
    // a bust cannot be undone
    let b = stateWithColumns(['T,9', '', '', ''], BLITZ_RULES);
    const bBefore = b;
    b = must(b, '5', play(0), BLITZ_RULES);
    expect(b.bustsUsed).toBe(1);
    expect(gameUndoTarget({ ...createSession(BLITZ_RULES), game: b, past: [bBefore] }, BLITZ_RULES)).toBeNull();
    // Triumph has no such thing
    const t = enterCard(createSession(GAME_RULES), '5', createOptimalRecommender({ timeBudgetMs: 10 }), {}, GAME_RULES);
    expect(gameUndoTarget(t, GAME_RULES)).toBeNull();
    expect(gameUndo(t, GAME_RULES).lastError?.message).toMatch(/NO UNDO/);
  });
});

describe('undo recovery through enterCard – offered, applied only on acceptRecovery', () => {
  /** A recommender whose answer for the ten is a forced bust (the real engine agrees on this board). */
  function forcedBustBoard(): GameState {
    // lanes 20 / 20 / 19 and a 12-lane; the previous card (a 2) went to the 12-lane → 14; a ten now busts everywhere
    let g = stateWithColumns(['T,T', '9,9,2', 'T,9', '5,7'], BLITZ_RULES);
    g = must(g, '2', play(3), BLITZ_RULES);
    return g;
  }
  it('enters the card as a bust and OFFERS the recovery; acceptRecovery then undoes the previous card, re-places it and re-enters the card', () => {
    const g = forcedBustBoard();
    const before = stateWithColumns(['T,T', '9,9,2', 'T,9', '5,7'], BLITZ_RULES);
    const session = { ...createSession(BLITZ_RULES), game: g, past: [before] };
    let recoveryCalls = 0;
    const recovery = (prevState: GameState, prevCard: Rank, prevMove: CardMove, rec: Recommendation): CardMove | null => {
      recoveryCalls++;
      expect(prevCard).toBe('2');
      expect(prevMove).toEqual({ type: 'PLAY', column: 3 });
      expect(prevState.columns[3]).toEqual(cards('5,7'));
      expect(rec.incomingCard).toBe('T');
      expect(rec.bustClass).toBe('locally_forced_bust');
      return { type: 'PLAY', column: 2 }; // 19 + 2 = 21: a clear, and the ten then lands on the emptied lane
    };
    const next = enterCard(session, 'T', blitzRecommender, { verify: true, recovery }, BLITZ_RULES);
    expect(recoveryCalls).toBe(1);
    expect(next.lastError).toBeNull();
    // the board follows the player: the ten busted, the 2 is still on the 12-lane, nothing was rewritten
    expect(next.game.bustsUsed).toBe(1);
    expect(next.game.columns[3]).toEqual(cards('5,7,2'));
    expect(next.past.length).toBe(2);
    expect(next.lastRecovery ?? null).toBeNull();
    const offer = next.recoveryOffer!;
    expect(offer).toMatchObject({ undoneCard: '2', undoneMove: { type: 'PLAY', column: 3 }, replaceMove: { type: 'PLAY', column: 2 }, card: 'T', thenMove: { type: 'PLAY', column: 2 }, stillBusts: false });
    expect(offer.before).toBe(before);
    // the player did the three actions in the game
    const applied = acceptRecovery(next, blitzRecommender, { verify: true }, BLITZ_RULES);
    expect(applied.lastError).toBeNull();
    expect(applied.lastRecovery).toEqual({ undoneCard: '2', undoneMove: { type: 'PLAY', column: 3 }, replaceMove: { type: 'PLAY', column: 2 }, card: 'T' });
    expect(applied.game.bustsUsed).toBe(0);
    expect(applied.game.columns[3]).toEqual(cards('5,7')); // the 2 is no longer there
    expect(applied.game.cardsSeen.slice(-2)).toEqual(['2', 'T']);
    expect(applied.past.length).toBe(2); // before the 2, and before the ten
    expect(applied.lastRecommendation?.reasons[0]).toMatch(/UNDO the 2/);
    expect(applied.recoveryOffer ?? null).toBeNull();
    // a second acceptance, or one after any other action, is refused
    expect(acceptRecovery(applied, blitzRecommender, {}, BLITZ_RULES).lastError?.message).toMatch(/NO UNDO RECOVERY/);
    expect(acceptRecovery(undo(next), blitzRecommender, {}, BLITZ_RULES).lastError?.message).toMatch(/NO UNDO RECOVERY/);
  });
  it('a recovery that still busts is offered as such (the recorded case: A on C1, then a ten) and the board keeps the A on C1 until accepted', () => {
    const before = stateWithColumns(['T,7', '7,T', '5,T', '3,T'], BLITZ_RULES);
    const g = must(before, 'A', play(0), BLITZ_RULES); // the engine's own choice for the A
    const session = { ...createSession(BLITZ_RULES), game: g, past: [before] };
    const next = enterCard(session, 'T', blitzRecommender, { verify: true, recovery: () => play(3) }, BLITZ_RULES);
    expect(next.lastError).toBeNull();
    expect(next.game.bustsUsed).toBe(1);
    expect(next.game.cardsSeen.slice(-2)).toEqual(['A', 'T']);
    expect(next.game.columns[3]).toEqual(cards('3,T')); // the A was NOT moved
    const offer = next.recoveryOffer!;
    expect(offer).toMatchObject({ undoneCard: 'A', undoneMove: play(0), replaceMove: play(3), card: 'T', stillBusts: true });
    const applied = acceptRecovery(next, blitzRecommender, { verify: true }, BLITZ_RULES);
    expect(applied.lastError).toBeNull();
    expect(applied.game.columns[3]).toEqual(cards('3,T,A'));
    expect(applied.game.bustsUsed).toBe(1);
    expect(applied.game.cardsSeen.slice(-2)).toEqual(['A', 'T']);
    expect(applied.lastRecovery?.replaceMove).toEqual(play(3));
  });
  it('no offer when the recovery declines, when the previous action is not undoable, or when the card has a safe column', () => {
    const g = forcedBustBoard();
    const before = stateWithColumns(['T,T', '9,9,2', 'T,9', '5,7'], BLITZ_RULES);
    const session = { ...createSession(BLITZ_RULES), game: g, past: [before] };
    const declined = enterCard(session, 'T', blitzRecommender, { verify: true, recovery: () => null }, BLITZ_RULES);
    expect(declined.game.bustsUsed).toBe(1);
    expect(declined.recoveryOffer ?? null).toBeNull();
    expect(declined.lastRecovery ?? null).toBeNull();
    let asked = 0;
    const noPast = enterCard({ ...createSession(BLITZ_RULES), game: g, past: [] }, 'T', blitzRecommender, { recovery: () => (asked++, null) }, BLITZ_RULES);
    expect(asked).toBe(0);
    expect(noPast.game.bustsUsed).toBe(1);
    const safe = enterCard(session, '2', blitzRecommender, { verify: true, recovery: () => (asked++, play(2)) }, BLITZ_RULES);
    expect(asked).toBe(0);
    expect(safe.recoveryOffer ?? null).toBeNull();
    expect(acceptRecovery(safe, blitzRecommender, {}, BLITZ_RULES).lastError?.message).toMatch(/NO UNDO RECOVERY/);
  });
});

describe('replay schema v2', () => {
  it('reads a v1 record unchanged and fills the v2 fields with null', () => {
    const v1 = {
      schemaVersion: 1,
      gameId: 'g1',
      moves: [],
      outcome: 'IN_PROGRESS',
      source: 'real',
      environment: { engineId: 'optimal-8', rulesVersion: 'r130489e2' },
      summary: { finalScore: 0 },
    };
    const rec = normaliseReplay(v1)!;
    expect(rec).not.toBeNull();
    expect(rec.schemaVersion).toBe(REPLAY_SCHEMA_VERSION);
    expect(REPLAY_SCHEMA_VERSION).toBe(2);
    expect(rec.environment.preset).toBeNull();
    expect(rec.summary.wildClears).toBeNull();
    expect(rec.summary.noBustBonusAwarded).toBeNull();
    expect(normaliseReplay({ ...v1, schemaVersion: 3 })).toBeNull();
    const v2 = normaliseReplay({ ...v1, schemaVersion: 2, environment: { ...v1.environment, preset: 'blitz' }, summary: { finalScore: 1, wildClears: 2, noBustBonusAwarded: true } })!;
    expect(v2.environment.preset).toBe('blitz');
    expect(v2.summary.wildClears).toBe(2);
    expect(v2.summary.noBustBonusAwarded).toBe(true);
  });
});
