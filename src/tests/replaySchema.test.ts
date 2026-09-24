/**
 * THE REPLAY SCHEMA IS A CONTRACT WITH FILES THAT ALREADY EXIST ON DISK.
 *
 * Reading must therefore be TOTAL (never throw), tolerant of records written by an older build, and
 * strict in one direction only: a record from a NEWER schema is rejected rather than misread. Missing
 * information must survive as null – never as a 0 that reads like a measurement.
 */
import { describe, expect, it } from 'vitest';
import { GAME_RULES } from '../config/gameRules';
import { OPTIMAL_ENGINE } from '../config/optimalEngine';
import { applyCard, createInitialState } from '../engine/gameEngine';
import { buildRecord, environmentSnapshot, journalEntry } from '../replay/recorder';
import { REPLAY_SCHEMA_VERSION, isEmptyGame, normaliseReplay, outcomeOf, summaryOf } from '../replay/schema';

function twoCardGame() {
  let state = createInitialState(GAME_RULES);
  for (const [i, card] of (['9', '5'] as const).entries()) {
    const res = applyCard(state, card, { type: 'PLAY', column: 0 }, { recommendedMove: { type: 'PLAY', column: 0 }, reason: 'test', decisionTimeMs: 2, timestamp: 1_700_000_000_000 + i }, GAME_RULES);
    if (!res.ok) throw new Error(res.error.message);
    state = res.state;
  }
  return state;
}

function record() {
  return buildRecord({
    gameId: 'abc-123',
    revision: 3,
    game: twoCardGame(),
    decisions: [null, null],
    journal: [journalEntry(1, { type: 'GAME_START', at: 1_700_000_000_000 })],
    source: 'real',
    outcome: 'IN_PROGRESS',
    startedAt: 1_700_000_000_000,
    endedAt: null,
    savedAt: 1_700_000_000_500,
    provenance: 'app · live play',
    corrections: 0,
    engineErrors: 0,
  });
}

describe('the replay record round-trips through JSON', () => {
  it('survives stringify/parse/normalise unchanged in every field that matters', () => {
    const original = record();
    const back = normaliseReplay(JSON.parse(JSON.stringify(original)));
    expect(back).not.toBeNull();
    expect(back!.gameId).toBe(original.gameId);
    expect(back!.revision).toBe(3);
    expect(back!.moves).toHaveLength(2);
    expect(back!.decisions).toHaveLength(2);
    expect(back!.summary.finalScore).toBe(original.summary.finalScore);
    expect(back!.environment.rulesVersion).toBe(original.environment.rulesVersion);
    expect(back!.environment.engineId).toBe(OPTIMAL_ENGINE.id); // follows the config: a literal breaks on every engine version bump
    expect(back!.journal[0]!.type).toBe('GAME_START');
  });

  it('keeps unavailable data unavailable – nulls do not become zeroes', () => {
    const base = record();
    const partial = { ...base, startedAt: null, endedAt: null, savedAt: null, summary: { ...base.summary, elapsedMs: null, deckSize: null } };
    const back = normaliseReplay(JSON.parse(JSON.stringify(partial)))!;
    expect(back.startedAt).toBeNull();
    expect(back.endedAt).toBeNull();
    expect(back.savedAt).toBeNull();
    expect(back.summary.elapsedMs).toBeNull();
    expect(back.summary.deckSize).toBeNull();
  });

  it('the environment snapshot carries the ACTUAL rules, not just their hash', () => {
    const env = environmentSnapshot(GAME_RULES);
    expect(env.rulesVersion).toMatch(/^r[0-9a-f]+$/);
    const rules = env.rules as typeof GAME_RULES;
    expect(rules.streakBonusTable).toEqual(GAME_RULES.streakBonusTable);
    expect(rules.perfectDeckBonus).toBe(GAME_RULES.perfectDeckBonus);
    expect(env.deck?.size).toBe(52);
  });
});

describe('reading never throws and never guesses', () => {
  it.each([
    ['not an object', 42],
    ['null', null],
    ['no gameId', { schemaVersion: 1, moves: [] }],
    ['no moves array', { schemaVersion: 1, gameId: 'x' }],
    ['a newer schema', { schemaVersion: REPLAY_SCHEMA_VERSION + 1, gameId: 'x', moves: [] }],
    ['garbage string', 'not json at all'],
  ])('rejects %s by returning null', (_label, raw) => {
    expect(normaliseReplay(raw)).toBeNull();
  });

  it('repairs what it can: a record with a missing summary still lists its moves and its score', () => {
    const base = record();
    const damaged = { schemaVersion: 1, gameId: base.gameId, moves: base.moves, decisions: undefined, journal: 'oops', summary: undefined, environment: undefined, initialState: undefined };
    const back = normaliseReplay(JSON.parse(JSON.stringify(damaged)))!;
    expect(back).not.toBeNull();
    expect(back.moves).toHaveLength(2);
    expect(back.decisions).toHaveLength(2);
    expect(back.journal).toEqual([]);
    expect(back.summary.finalScore).toBe(base.moves[base.moves.length - 1]!.scoreAfter);
    expect(back.outcome).toBe('IN_PROGRESS');
    expect(back.source).toBe('unknown');
  });

  it('drops move entries that are not moves instead of failing the whole record', () => {
    const base = record();
    const mixed = { ...base, moves: [base.moves[0], { nonsense: true }, base.moves[1]] };
    const back = normaliseReplay(JSON.parse(JSON.stringify(mixed)))!;
    expect(back.moves).toHaveLength(2);
    expect(back.decisions).toHaveLength(2);
  });
});

describe('summary and outcome derivation', () => {
  it('reads the numbers off the state instead of recomputing the rules', () => {
    const game = twoCardGame();
    const summary = summaryOf(game, { corrections: 1, engineErrors: 0, deckSize: 52 });
    expect(summary.finalScore).toBe(game.currentScore);
    expect(summary.cardsPlayed).toBe(2);
    expect(summary.busts).toBe(game.bustsUsed);
    expect(summary.corrections).toBe(1);
    expect(summary.elapsedMs).toBe(1);
    expect(outcomeOf(game)).toBe('IN_PROGRESS');
  });

  it('an untouched game is empty and is never worth saving', () => {
    expect(isEmptyGame(createInitialState(GAME_RULES))).toBe(true);
    expect(isEmptyGame(twoCardGame())).toBe(false);
  });
});
