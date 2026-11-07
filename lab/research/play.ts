/**
 * One recorded game, played through the real compact simulator and independently
 * replayed through the immutable game engine.
 *
 * The policy sees only the visible state: the board, the current rank, the
 * observed remaining counts, holds, lives, streak and banked score. The deck
 * order is held by the evaluator and is not passed to the policy.
 */
import { performance } from 'node:perf_hooks';
import { makeEvalContext } from '../../src/engine/boardEvaluator';
import { GAME_RULES } from '../../src/config/gameRules';
import { STRATEGY_WEIGHTS } from '../../src/config/strategyWeights';
import { rankAt } from '../../src/engine/cards';
import {
  compactApply,
  compactFromGame,
  copyCompact,
  createCompactState,
  getCompactRules,
  moveHold,
  moveTarget,
  STEP,
  type CompactState,
} from '../../src/engine/compactGame';
import { applyCard, checkInvariants, createInitialState } from '../../src/engine/gameEngine';
import { evaluateColumn } from '../../src/engine/scoringEngine';
import { endgameSolverFor } from '../../src/engine/endgameSolver';
import { simulateGame, type GameResult } from '../../src/engine/simulator';
import type { CandidateSpec } from './candidates';
import { engineFor, makeLabPolicy, type PolicyTelemetry, type RootAnalysis } from './policy';
import { deckFor, deckHash } from './decks';

export interface Decision {
  /** 1-based card number in the game. */
  readonly turn: number;
  readonly rank: number;
  /** Visible state with the current card already removed from `deck`/`n`. */
  readonly state: CompactState;
  readonly move: number;
  readonly root: RootAnalysis | null;
  readonly decisionMs: number;
  /** Real column contents before the move, for human-readable replay. */
  readonly columns: ReadonlyArray<ReadonlyArray<string>>;
  readonly scoreBefore: number;
  readonly streakBefore: number;
  readonly livesBefore: number;
  readonly holdsBefore: number;
}

export interface GameRecord {
  readonly seed: number;
  readonly index: number;
  readonly deckHash: string;
  readonly label: string;
  readonly result: GameResult;
  readonly cards: readonly number[];
  readonly moves: readonly number[];
  readonly decisions: readonly Decision[];
  /** Wall-clock ms of every policy decision, in card order. */
  readonly decisionMs: readonly number[];
  readonly elapsedMs: number;
  readonly policyMs: number;
  /** Search nodes used by the policy; exact-endgame expansions excluded. */
  readonly policyNodes: number;
  readonly replayVerified: boolean;
  readonly telemetry: PolicyTelemetry;
  readonly avoidableBusts: number;
}

/**
 * Play one deck with `spec`.
 *
 * `capture: false` returns only the aggregate game result (benchmark path);
 * `capture: true` also keeps every decision and its root analysis (diagnosis
 * and replay path). Both paths run the same policy code.
 */
export function playDeck(spec: CandidateSpec, seed: number, index: number, capture = false): GameRecord {
  const order = deckFor(seed, index);
  const ctx = makeEvalContext(STRATEGY_WEIGHTS, GAME_RULES);
  // The repository endgame solver is a shared instance. Clear its exact memo at
  // the start of every deck so a run never depends on which deck ran before it
  // (the same protocol the archived lab used for every arm).
  const search = engineFor(spec).search;
  const solver = spec.engine.startsWith('optimal')
    ? endgameSolverFor(ctx.cr, 20, search.bustPenalty ?? 0, search.endgame?.reductions === true, {
        safeOnly: search.endgameSafeOnly ?? search.innerSafeMoves === true,
        target: search.endgameTarget,
      })
    : null;
  solver?.clearMemo();
  const policy = makeLabPolicy(spec, capture);
  const visible = createCompactState(GAME_RULES.columnCount);
  const cards: number[] = [];
  const moves: number[] = [];
  const decisions: Decision[] = [];
  const decisionMs: number[] = [];
  const started = performance.now();
  let live = createInitialState(GAME_RULES);

  const choose = (s: CompactState, r: number): number => {
    copyCompact(s, visible);
    const t0 = performance.now();
    const move = policy.choose(visible, r);
    const ms = performance.now() - t0;
    decisionMs.push(ms);
    if (capture) {
      decisions.push({
        turn: cards.length + 1,
        rank: r,
        state: cloneState(s),
        move,
        root: policy.last ? cloneRoot(policy.last) : null,
        decisionMs: ms,
        columns: live.columns.map((col) => [...col]),
        scoreBefore: live.currentScore,
        streakBefore: live.currentStreak,
        livesBefore: live.livesRemaining,
        holdsBefore: live.holdsRemaining,
      });
    }
    return move;
  };

  const result = simulateGame(
    order,
    choose,
    ctx,
    undefined,
    (r, m) => {
      cards.push(r);
      moves.push(m);
      const applied = applyCard(live, rankAt(r), moveToCardMove(m));
      if (!applied.ok) throw new Error(`Independent replay illegal: ${applied.error.message}`);
      live = applied.state;
    },
  );

  // Full independent replay from the start; the evaluator's own accounting must agree.
  let replay = createInitialState(GAME_RULES);
  let avoidable = 0;
  let unavoidable = 0;
  let firstBust = 0;
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i]!;
    const card = rankAt(cards[i]!);
    const hold = moveHold(m);
    const target = moveTarget(m);
    const busts = evaluateColumn([...(hold === target ? [] : replay.columns[target]!), card]).busted;
    if (busts) {
      if (firstBust === 0) firstBust = i + 1;
      const anySafe = replay.columns.some((col) => !evaluateColumn([...col, card]).busted);
      if (replay.holdsRemaining > 0 && replay.columns.some((col) => col.length > 0)) {
        // a Hold plus a placement always avoids a bust
        avoidable++;
      } else if (anySafe) avoidable++;
      else unavoidable++;
    }
    const applied = applyCard(replay, card, moveToCardMove(m));
    if (!applied.ok) throw new Error(`Independent replay illegal at card ${i + 1}: ${applied.error.message}`);
    replay = applied.state;
  }
  if (!replay.gameOver) throw new Error('Independent replay did not finish');
  if (
    replay.currentScore !== result.score ||
    replay.bustsUsed !== result.busts ||
    replay.holdsUsed !== result.holdsUsed ||
    avoidable !== result.avoidableBusts ||
    unavoidable !== result.unavoidableBusts ||
    (firstBust !== 0 && firstBust !== result.firstBustCard) ||
    checkInvariants(replay).length > 0
  ) {
    throw new Error('Independent replay disagreement');
  }

  return {
    seed,
    index,
    deckHash: deckHash(order),
    label: spec.label,
    result,
    cards,
    moves,
    decisions,
    decisionMs,
    elapsedMs: performance.now() - started,
    policyMs: decisionMs.reduce((a, b) => a + b, 0),
    policyNodes: policy.telemetry.nodes,
    replayVerified: true,
    telemetry: policy.telemetry,
    avoidableBusts: avoidable,
  };
}

function moveToCardMove(move: number) {
  const hold = moveHold(move);
  return hold < 0
    ? ({ type: 'PLAY', column: moveTarget(move) } as const)
    : ({ type: 'HOLD_AND_PLAY', column: moveTarget(move), holdColumn: hold } as const);
}

export function cloneState(s: CompactState): CompactState {
  const out = createCompactState(s.cols.length);
  copyCompact(s, out);
  return out;
}

function cloneRoot(root: RootAnalysis): RootAnalysis {
  return {
    ...root,
    moves: root.moves.map((m) => ({ ...m })),
    values: [...root.values],
    telemetry: root.telemetry ? { ...root.telemetry } : null,
  };
}

/** Deep equality for two compact states (deck, board, counters). */
export function sameState(a: CompactState, b: CompactState): boolean {
  if (
    a.n !== b.n ||
    a.score !== b.score ||
    a.streak !== b.streak ||
    a.holds !== b.holds ||
    a.holdsUsed !== b.holdsUsed ||
    a.busts !== b.busts
  ) return false;
  for (let i = 0; i < a.cols.length; i++) if (a.cols[i] !== b.cols[i]) return false;
  for (let i = 0; i < a.deck.length; i++) if (a.deck[i] !== b.deck[i]) return false;
  return true;
}

/** Rebuild the visible state at decision `turn` (1-based) from the recorded game. */
export function stateAtTurn(
  record: GameRecord,
  turn: number,
): { state: CompactState; columns: string[][]; live: ReturnType<typeof createInitialState> } {
  if (turn < 1 || turn > record.moves.length) throw new Error(`Turn ${turn} outside 1..${record.moves.length}`);
  let live = createInitialState(GAME_RULES);
  for (let i = 0; i < turn - 1; i++) {
    const applied = applyCard(live, rankAt(record.cards[i]!), moveToCardMove(record.moves[i]!));
    if (!applied.ok) throw new Error('Replay failed while reconstructing state');
    live = applied.state;
  }
  const state = compactFromGame(live, rankAt(record.cards[turn - 1]!));
  return { state, columns: live.columns.map((col) => [...col]), live };
}

/** Apply a move to a copy of a visible state and return the state plus the step flags. */
export function applyMove(state: CompactState, rank: number, move: number) {
  const out = cloneState(state);
  const reward = compactApply(out, rank, moveHold(move), moveTarget(move), getCompactRules());
  return { state: out, reward, flags: STEP.flags, gameOver: STEP.gameOver };
}
