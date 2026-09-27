/**
 * ENGINE LINES for the Coach: play an explicit deck order (the deck a recorded game was dealt, or a seeded practice
 * deck) with the production engine or a challenger, deterministically, and report the game in the shared
 * `EngineLine` shape. Also the paired PRACTICE runner (two engines on the same seeded decks) – the worker and the
 * tests run the same function, so the worker cannot drift from what the tests check.
 *
 * ONE SOURCE OF TRUTH for "how is a Coach engine built": `coachEngine(engine, rules)`. 'optimal' is the production
 * engine exactly as simulations run it (OPTIMAL_SIM_SEARCH + optimalModel(), i.e. benchmark engine `optimal` /
 * `p4open`); a challenger is defined in src/config/challengers.ts. Every game is SCORED with `rules`; a challenger
 * may DECIDE with other rules (policyRules).
 */
import type { CoachEngineId, EngineLine, PracticeJob, PracticeResult } from '../coach/types';
import { GAME_RULES, type GameRules } from '../config/gameRules';
import { STRATEGY_WEIGHTS } from '../config/strategyWeights';
import { optimalModel } from '../config/optimalEngine';
import { challengerConfig } from '../config/challengers';
import { makeEvalContext, type EvalContext } from './boardEvaluator';
import { createRng, deriveSeed, shuffledDeckIndices } from './cards';
import { createCompactState, type CompactState } from './compactGame';
import { OPTIMAL_SIM_SEARCH } from './strategyEngineV2';
import { makeChooser, simulateGame, type Chooser, type GameResult } from './simulator';

export interface CoachEngine {
  readonly id: CoachEngineId;
  readonly choose: Chooser;
  /** Scoring context (the real rules). */
  readonly ctx: EvalContext;
}

/** Build a Coach engine: its chooser (deterministic – node budgets, no clock) and the scoring context. */
export function coachEngine(engine: CoachEngineId, rules: GameRules = GAME_RULES): CoachEngine {
  const ctx = makeEvalContext(STRATEGY_WEIGHTS, rules);
  const cfg = engine === 'optimal' ? { search: OPTIMAL_SIM_SEARCH, policyRules: undefined } : challengerConfig(engine);
  const policyCtx = cfg.policyRules ? makeEvalContext(STRATEGY_WEIGHTS, cfg.policyRules) : ctx;
  const choose = makeChooser('value-search', policyCtx, 2, undefined, optimalModel(), cfg.search);
  return { id: engine, choose, ctx };
}

/** Play `deck` (rank indices, ≤ 52 cards – a prefix for a game that ended early) with a built engine. */
export function playDeckWith(eng: CoachEngine, deck: ArrayLike<number>, state: CompactState = createCompactState(eng.ctx.cr.rules.columnCount)): EngineLine {
  const order = deck instanceof Uint8Array ? deck : Uint8Array.from(deck as ArrayLike<number>);
  if (order.length > eng.ctx.cr.deckSize) throw new Error(`deck has ${order.length} cards, the game ${eng.ctx.cr.deckSize}`);
  const moves: number[] = [];
  const g = simulateGame(order, eng.choose, eng.ctx, state, (_r, move) => {
    moves.push(move);
  });
  return toLine(eng.id, order.length, g, moves);
}

function toLine(engine: CoachEngineId, cardsDealt: number, g: GameResult, moves: readonly number[]): EngineLine {
  return {
    engine,
    cardsDealt,
    score: g.score,
    busts: g.busts,
    holdsUsed: g.holdsUsed,
    cardsPlayed: g.cardsProcessed,
    completed: g.completed,
    // GameResult.perfect is "completed without a bust", which a placed PREFIX also satisfies; the Coach's `perfect`
    // is the real thing – the bonus was paid, which needs the whole deck.
    perfect: g.ptsPerfect > 0,
    chains4: g.chains4,
    chains3: g.chains3,
    chains2: g.chains2,
    streakPoints: g.ptsStreak,
    moves,
  };
}

/** One engine on one explicit deck order. Builds the engine each time – use `coachEngine` + `playDeckWith` for many decks. */
export function playDeck(engine: CoachEngineId, deck: readonly number[] | Uint8Array, rules: GameRules = GAME_RULES): EngineLine {
  return playDeckWith(coachEngine(engine, rules), deck);
}

/** Practice deck g of a job: identical to what the simulator deals for (seed, startIndex + g). */
export function practiceDeck(job: Pick<PracticeJob, 'seed' | 'startIndex'>, g: number, rules: GameRules = GAME_RULES, out?: Uint8Array): Uint8Array {
  return shuffledDeckIndices(createRng(deriveSeed(job.seed, job.startIndex + g)), rules, out);
}

/**
 * Paired practice: engineA and engineB play the same seeded decks, alternating per deck (deck g: A then B), so a
 * cancelled or progress-reported run is fair to both. `onProgress(decksDone)` after every deck. Deterministic.
 */
export function runPracticeJob(job: PracticeJob, onProgress?: (done: number, total: number) => void, rules: GameRules = GAME_RULES): PracticeResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const a = coachEngine(job.engineA, rules);
  const b = coachEngine(job.engineB, rules);
  const state = createCompactState(rules.columnCount);
  const deck = new Uint8Array(a.ctx.cr.deckSize);
  const scoresA: number[] = [];
  const scoresB: number[] = [];
  let perfectA = 0,
    perfectB = 0,
    bustsA = 0,
    bustsB = 0;
  for (let g = 0; g < job.games; g++) {
    practiceDeck(job, g, rules, deck);
    const la = playDeckWith(a, deck, state);
    const lb = playDeckWith(b, deck, state);
    scoresA.push(la.score);
    scoresB.push(lb.score);
    if (la.perfect) perfectA++;
    if (lb.perfect) perfectB++;
    bustsA += la.busts;
    bustsB += lb.busts;
    onProgress?.(g + 1, job.games);
  }
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return { job, scoresA, scoresB, perfectA, perfectB, bustsA, bustsB, ms: t1 - t0 };
}
