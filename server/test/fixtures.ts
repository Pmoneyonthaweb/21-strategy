/** Test fixtures shared by the server tests and the live verifier. */
import { GAME_RULES } from '../../src/config/gameRules';
import { applyCard, createInitialState } from '../../src/engine/gameEngine';
import { createRng, shuffledDeck } from '../../src/engine/cards';
import { buildRecord } from '../../src/replay/recorder';
import type { ReplayRecord } from '../../src/replay/schema';

/** A research-app record (with full telemetry) for a real game, to prove the server strips it. */
export function researchRecord(gameId: string, seed: number, cards = 8): ReplayRecord {
  const deck = shuffledDeck(createRng(seed), GAME_RULES);
  let state = createInitialState(GAME_RULES);
  for (const card of deck.slice(0, cards)) {
    if (state.gameOver) break;
    // the emptiest column: with 8 cards no column holds more than two, so nothing can bust and the game stays open
    const col = state.columns.reduce((best, c, i, all) => (c.length < all[best]!.length ? i : best), 0);
    const r = applyCard(state, card, { type: 'PLAY', column: col }, { timestamp: Date.now() }, GAME_RULES);
    if (!r.ok) break;
    state = r.state;
  }
  const rec = buildRecord({
    gameId,
    revision: 1,
    game: state,
    decisions: state.actionHistory.map((_, i) => ({
      moveIndex: i,
      engine: 'v2',
      engineLabel: 'Optimal · streak-full-v2',
      action: 'PLAY',
      recommendedMove: { type: 'PLAY', column: 0 },
      appliedMove: { type: 'PLAY', column: 0 },
      actionSource: 'engine-auto',
      value: 8123.4,
      valueUnits: 'score',
      confidence: 0.9,
      depth: 3,
      retrievalMs: 12,
      computeMs: 11,
      computeWasBackground: false,
      searchSource: 'search',
      exact: false,
      nodes: 8000,
      nodesMeaning: 'search-nodes',
      ttHitRate: 0.5,
      leafEvals: 100,
      extensions: 2,
      tacticalBudget: false,
      timedOut: false,
      searchIncomplete: false,
      engineThrew: false,
      alternatives: [{ move: { type: 'PLAY', column: 1 }, label: 'C2', value: 8000, busts: false, clearsColumn: false, usesHold: false, points: 0, streakBonus: 0 }],
      reasons: ['SECRET REASON: lane shape weights'],
      risk: null,
      endgame: null,
    })),
    journal: [{ id: 1, at: Date.now(), type: 'GAME_START', moveIndex: null, card: null, move: null, supersedes: null, note: null }],
    source: 'real',
    outcome: state.gameOver ? 'DECK_COMPLETE' : 'IN_PROGRESS',
    startedAt: Date.now() - 1000,
    endedAt: null,
    savedAt: Date.now(),
    provenance: 'test',
    corrections: 0,
    engineErrors: 0,
    rules: GAME_RULES,
  });
  return { ...rec, environment: { ...rec.environment, engineId: 'engine_a' } };
}

