/**
 * ONE RECOMMENDATION, computed on the server (inside an engine worker thread, or inline in tests). The input is
 * the validated wire state; the output is the reduced, customer-safe answer – action, column, Hold – and nothing
 * about values, alternatives, depth or reasons. Runs the exact same recommender the app uses
 * (engine/optimalRecommender.ts: Optimal search + V1 fallback + the no-avoidable-bust rule on every answer).
 */
import type { CardMove, GameState, Rank, Recommendation } from '../../../src/types/game';
import { RANKS } from '../../../src/types/game';
import { totalDeckSize, type GameRules } from '../../../src/config/gameRules';
import { undoReplaceCostPoints } from '../../../src/config/blitzEngine';
import { rankIndex } from '../../../src/engine/cards';
import { columnToCode } from '../../../src/engine/columnTable';
import { applyCard, createInitialState } from '../../../src/engine/gameEngine';
import { createOptimalRecommender } from '../../../src/engine/optimalRecommender';
import { planUndoRecoveryLive } from '../../../src/engine/strategyEngineV2Live';
import type { Recommender } from '../../../src/engine/session';
import type { EngineId, GameStateDto } from '../../../shared/api';
import { engineDefinition, type EngineDefinition } from './registry';

export interface ComputeJob {
  readonly engine: EngineId;
  readonly state: GameStateDto;
  readonly card: Rank;
  readonly knownNext: Rank | null;
  readonly recovery: { readonly prevState: GameStateDto; readonly prevCard: Rank; readonly prevMove: CardMove } | null;
  /** Search time budget outside the exact-endgame window (ms; the live path may use up to the tactical factor × this). */
  readonly timeBudgetMs: number;
  /** Budget inside the exact-endgame window (≤ endgame.maxCards cards left incl. the incoming one). Default: timeBudgetMs. */
  readonly endgameBudgetMs?: number;
}

export interface ComputeResult {
  readonly action: 'PLAY' | 'HOLD_AND_PLAY';
  readonly column: number;
  readonly holdColumn: number | null;
  readonly busts: boolean;
  readonly recovery: null | { readonly replaceMove: CardMove; readonly thenMove: CardMove; readonly stillBusts: boolean };
  /** Operator telemetry only (logs / metrics) – never part of the customer response. */
  readonly telemetry: { readonly decisionMs: number; readonly fellBack: boolean; readonly source: string | null };
}

export class ComputeError extends Error {
  constructor(
    readonly code: 'INVALID_STATE' | 'ENGINE_UNAVAILABLE',
    message: string,
  ) {
    super(message);
  }
}

/** Rebuild a GameState the engine can read from the wire DTO, checking it is a legal position under the rules. */
export function stateFromDto(dto: GameStateDto, rules: GameRules): GameState {
  const nr = rules.deckComposition.length;
  if (dto.columns.length !== rules.columnCount) throw new ComputeError('INVALID_STATE', 'wrong number of columns');
  if (dto.remainingDeck.length !== nr) throw new ComputeError('INVALID_STATE', 'wrong deck length');
  let remaining = 0;
  for (let r = 0; r < nr; r++) {
    const c = dto.remainingDeck[r]!;
    if (!Number.isInteger(c) || c < 0 || c > rules.deckComposition[r]!) throw new ComputeError('INVALID_STATE', 'deck count out of range');
    remaining += c;
  }
  if (remaining + dto.cardsProcessed !== totalDeckSize(rules)) throw new ComputeError('INVALID_STATE', 'deck does not add up');
  let onBoard = 0;
  for (const col of dto.columns) {
    if (col.length >= rules.fiveCardCount) throw new ComputeError('INVALID_STATE', 'column too long');
    for (const c of col) {
      if (!(RANKS as readonly string[]).includes(c) || rankIndex(c) >= nr) throw new ComputeError('INVALID_STATE', 'unknown rank');
    }
    try {
      columnToCode(col);
    } catch {
      throw new ComputeError('INVALID_STATE', 'impossible column');
    }
    onBoard += col.length;
  }
  if (onBoard > dto.cardsProcessed) throw new ComputeError('INVALID_STATE', 'more cards on the board than processed');
  if (dto.bustsUsed < 0 || dto.bustsUsed > rules.maxLives || dto.livesRemaining !== rules.maxLives - dto.bustsUsed) throw new ComputeError('INVALID_STATE', 'lives out of range');
  if (dto.holdsUsed < 0 || dto.holdsUsed > rules.maxHolds || dto.holdsRemaining !== rules.maxHolds - dto.holdsUsed) throw new ComputeError('INVALID_STATE', 'holds out of range');
  if (dto.currentScore < 0 || dto.currentStreak < 0 || dto.currentStreak > 60) throw new ComputeError('INVALID_STATE', 'score / streak out of range');
  if (dto.gameOver) throw new ComputeError('INVALID_STATE', 'the game is over');
  const seen: Rank[] = [];
  for (let r = 0; r < nr; r++) for (let i = dto.remainingDeck[r]!; i < rules.deckComposition[r]!; i++) seen.push(RANKS[r]!);
  const base = createInitialState(rules);
  return {
    ...base,
    columns: dto.columns.map((c) => [...c]),
    remainingDeck: [...dto.remainingDeck],
    cardsSeen: seen,
    cardsProcessed: dto.cardsProcessed,
    currentScore: dto.currentScore,
    currentStreak: dto.currentStreak,
    livesRemaining: dto.livesRemaining,
    bustsUsed: dto.bustsUsed,
    holdsRemaining: dto.holdsRemaining,
    holdsUsed: dto.holdsUsed,
    perfectRunStillPossible: dto.perfectRunStillPossible && dto.bustsUsed === 0,
  };
}

/** One recommender per (engine, budget); they share the underlying searcher (cached per model + rules + config). */
const recommenders = new Map<string, Recommender>();

function recommenderFor(def: EngineDefinition, timeBudgetMs: number): Recommender {
  const key = `${def.id}|${timeBudgetMs}`;
  let r = recommenders.get(key);
  if (!r) {
    if (!def.available || !def.model) throw new ComputeError('ENGINE_UNAVAILABLE', def.unavailableReason ?? 'engine unavailable');
    r = createOptimalRecommender({
      model: def.model,
      rules: def.rules,
      search: def.search,
      timeBudgetMs,
      engineLabel: def.internalId,
      precomputed: () => null,
    });
    recommenders.set(key, r);
  }
  return r;
}

/** Cards left including the incoming one is within the exact-endgame window of the engine's configuration. */
function inEndgameWindow(def: EngineDefinition, cardsLeftBeforeCard: number): boolean {
  const max = def.search.endgame?.maxCards ?? 0;
  return cardsLeftBeforeCard <= max;
}

function reduce(rec: Recommendation): Pick<ComputeResult, 'action' | 'column' | 'holdColumn' | 'busts'> {
  const hold = rec.move.type === 'HOLD_AND_PLAY';
  return {
    action: hold ? 'HOLD_AND_PLAY' : 'PLAY',
    column: rec.move.column,
    holdColumn: hold && rec.move.type === 'HOLD_AND_PLAY' ? rec.move.holdColumn : null,
    busts: rec.outcome.busts,
  };
}

/** Compute one recommendation. Throws ComputeError on an impossible state or an unavailable engine. */
export function compute(job: ComputeJob): ComputeResult {
  const def = engineDefinition(job.engine);
  if (!def.available || !def.model) throw new ComputeError('ENGINE_UNAVAILABLE', def.unavailableReason ?? 'engine unavailable');
  const rules = def.rules;
  const state = stateFromDto(job.state, rules);
  if ((state.remainingDeck[rankIndex(job.card)] ?? 0) <= 0) throw new ComputeError('INVALID_STATE', 'that card is not in the deck');
  const cardsLeft = state.remainingDeck.reduce((a, b) => a + b, 0);
  const budget = inEndgameWindow(def, cardsLeft) ? (job.endgameBudgetMs ?? job.timeBudgetMs) : job.timeBudgetMs;
  const recommend = recommenderFor(def, budget);
  const known = job.knownNext !== null && rules.blitz ? job.knownNext : null;
  const knownUsable = known !== null && (state.remainingDeck[rankIndex(known)] ?? 0) - (known === job.card ? 1 : 0) > 0;
  const rec = recommend(state, job.card, { knownNext: knownUsable ? known : null });

  let recovery: ComputeResult['recovery'] = null;
  if (job.recovery && rules.blitz && rec.outcome.busts && rec.bustClass === 'locally_forced_bust') {
    try {
      const prevState = stateFromDto(job.recovery.prevState, rules);
      const plan = planUndoRecoveryLive(prevState, job.recovery.prevCard, job.recovery.prevMove, job.card, rec.value, undoReplaceCostPoints(), {
        model: def.model,
        rules,
        search: def.search,
      });
      if (plan) {
        const replaced = applyCard(prevState, job.recovery.prevCard, plan.replace, {}, rules);
        if (replaced.ok && !replaced.state.gameOver) {
          const rec2 = recommend(replaced.state, job.card, { knownNext: null });
          const then = applyCard(replaced.state, job.card, rec2.move, {}, rules);
          if (then.ok) recovery = { replaceMove: plan.replace, thenMove: rec2.move, stillBusts: rec2.outcome.busts };
        }
      }
    } catch {
      recovery = null; // a recovery is an optimisation: the forced bust stands
    }
  }

  return {
    ...reduce(rec),
    recovery,
    telemetry: { decisionMs: rec.decisionMs, fellBack: rec.fellBack, source: rec.search?.source ?? null },
  };
}
