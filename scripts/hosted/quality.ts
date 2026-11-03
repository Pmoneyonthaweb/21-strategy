/**
 * EFFECT OF THE MISSING BACKGROUND PRE-SEARCH – the same decks played three ways, engine A (or --model):
 *   app     the browser app's live path exactly as scripts/liveLatency.ts models it: 28 ms budget + the ponder
 *           worker's pre-search (OPTIMAL_WORKER_SEARCH) + the main-thread exact-endgame pre-solve, with --think ms
 *           of player time between cards;
 *   hosted  the server path (server/src/engine/compute.ts) at the production budgets (ENGINE_TIME_BUDGET_MS /
 *           ENGINE_ENDGAME_BUDGET_MS, defaults 80 / 400), no pre-search;
 *   deep    the server path with a 1,500 ms budget everywhere (the "equal settings" reference of the tests).
 * Reports the mean final score of each arm, the paired differences with a 95 % normal interval, how often the hosted
 * arm chose the same move as the app arm on the app arm's positions, and decision times.
 *
 *   npx tsx scripts/hosted/quality.ts --games 40 --think 1500 [--model maze-lin-v1c] [--budget 80 --endgame 400]
 */
import { cpus } from 'node:os';
import { GAME_RULES } from '../../src/config/gameRules';
import { OPTIMAL_ENGINE, optimalModel } from '../../src/config/optimalEngine';
import { createRng, deriveSeed, rankAt, shuffledDeckIndices } from '../../src/engine/cards';
import { compactFromGame, getCompactRules } from '../../src/engine/compactGame';
import { createOptimalRecommender } from '../../src/engine/optimalRecommender';
import { ponderSteps, wantsPonder } from '../../src/engine/ponderCore';
import { createSession, enterCard, type Recommender } from '../../src/engine/session';
import { recommendMove } from '../../src/engine/strategyEngine';
import { createSearchV2, OPTIMAL_LIVE_SEARCH, OPTIMAL_WORKER_SEARCH } from '../../src/engine/strategyEngineV2';
import { ponderEndgame, type PrecomputedSearch } from '../../src/engine/strategyEngineV2Live';
import { loadValueModel, type ValueModelData } from '../../src/engine/valueModel';
import { MODEL as V1C } from '../../src/strategies/generated/maze-lin-v1c';
import { MODEL as V2A } from '../../src/strategies/generated/maze-lin-v2a';
import { DECK_SETS } from '../../src/training/seeds';
import type { GameState, Rank, Recommendation } from '../../src/types/game';

function arg(name: string, def: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? def) : def;
}
const games = Number(arg('games', '40'));
const start = Number(arg('start', '700000'));
const thinkMs = Number(arg('think', '1500'));
const budget = Number(arg('budget', '80'));
const endgameBudget = Number(arg('endgame', '400'));
const modelName = arg('model', 'streak-full-v2');
const model: ValueModelData = modelName === 'maze-lin-v1c' ? V1C : modelName === 'maze-lin-v2a' ? V2A : optimalModel();
const cr = getCompactRules(GAME_RULES);
const endgamePonderMs = Math.min(2500, Math.max(0, (thinkMs - 80) * (8 / 12)));

// ---- arm "app": the pondered live path (as scripts/liveLatency.ts) -------------------------------------------------
const ponderSearcher = createSearchV2(loadValueModel(model), cr, OPTIMAL_WORKER_SEARCH);
let pending = new Map<string, PrecomputedSearch>();
let pendingFor: GameState | null = null;
let hits = 0;
let misses = 0;
const appRecommend: Recommender = createOptimalRecommender({
  model,
  primary: (state, card, pre) => recommendMove(state, card, { engine: 'v2', model, timeBudgetMs: OPTIMAL_ENGINE.timeBudgetMs, engineLabel: 'app', precomputed: pre, search: OPTIMAL_LIVE_SEARCH }),
  precomputed: (state, card) => {
    if (pendingFor !== state) return null;
    const hit = pending.get(card) ?? null;
    if (hit) hits++;
    else misses++;
    return hit;
  },
});

// ---- arms "hosted" / "deep": the server path (no pre-search), two budgets --------------------------------------------
function hostedRecommender(searchMs: number, endgameMs: number): Recommender {
  const outer = createOptimalRecommender({ model, rules: GAME_RULES, search: OPTIMAL_LIVE_SEARCH, timeBudgetMs: searchMs, engineLabel: 'hosted', precomputed: () => null });
  const inner = createOptimalRecommender({ model, rules: GAME_RULES, search: OPTIMAL_LIVE_SEARCH, timeBudgetMs: endgameMs, engineLabel: 'hosted-endgame', precomputed: () => null });
  const maxCards = OPTIMAL_LIVE_SEARCH.endgame?.maxCards ?? 0;
  return (state, card, ctx) => ((state.remainingDeck.reduce((a, b) => a + b, 0) <= maxCards ? inner : outer)(state, card, ctx));
}
const hosted = hostedRecommender(budget, endgameBudget);
const deep = hostedRecommender(1500, 1500);

interface ArmResult {
  scores: number[];
  ms: number[];
  perfect: number;
  busts: number;
}
const arms: Record<'app' | 'hosted' | 'deep', ArmResult> = { app: { scores: [], ms: [], perfect: 0, busts: 0 }, hosted: { scores: [], ms: [], perfect: 0, busts: 0 }, deep: { scores: [], ms: [], perfect: 0, busts: 0 } };
let agreeHosted = 0;
let agreeDeep = 0;
let compared = 0;
const deck = new Uint8Array(52);
const sameMove = (a: Recommendation, b: Recommendation) => a.move.type === b.move.type && a.move.column === b.move.column && (a.move.type !== 'HOLD_AND_PLAY' || b.move.type !== 'HOLD_AND_PLAY' || a.move.holdColumn === b.move.holdColumn);

function playHosted(rec: Recommender, cards: Rank[], arm: ArmResult): void {
  let session = createSession();
  for (const card of cards) {
    if (session.game.gameOver) break;
    const t0 = performance.now();
    session = enterCard(session, card, rec, { verify: true });
    arm.ms.push(performance.now() - t0);
    if (session.lastError) throw new Error(session.lastError.message);
  }
  arm.scores.push(session.game.currentScore);
  arm.perfect += session.game.perfectBonusAwarded ? 1 : 0;
  arm.busts += session.game.bustsUsed;
}

const t0 = performance.now();
for (let g = -1; g < games; g++) {
  shuffledDeckIndices(createRng(deriveSeed(DECK_SETS.VALIDATION.seed, g < 0 ? start - 1 : start + g)), GAME_RULES, deck);
  const cards = Array.from(deck, (i) => rankAt(i));
  // app arm, with the hosted arms consulted on the app arm's positions for the agreement rate
  let session = createSession();
  pending = new Map();
  pendingFor = null;
  for (const card of cards) {
    if (session.game.gameOver) break;
    if (g >= 0) {
      const h = hosted(session.game, card);
      const d = deep(session.game, card);
      const a0 = performance.now();
      session = enterCard(session, card, appRecommend, { verify: true });
      arms.app.ms.push(performance.now() - a0);
      const a = session.lastRecommendation!;
      compared++;
      if (sameMove(a, h)) agreeHosted++;
      if (sameMove(a, d)) agreeDeep++;
    } else {
      session = enterCard(session, card, appRecommend, { verify: true });
    }
    if (session.lastError) throw new Error(session.lastError.message);
    if (session.game.gameOver) break;
    const s = compactFromGame(session.game, null, GAME_RULES);
    if (s.n <= (OPTIMAL_LIVE_SEARCH.endgame?.maxCards ?? 0) && endgamePonderMs > 0) ponderEndgame(session.game, { model, search: OPTIMAL_LIVE_SEARCH }, endgamePonderMs);
    pending = new Map();
    pendingFor = null;
    if (wantsPonder(s)) {
      const p0 = performance.now();
      for (const step of ponderSteps(ponderSearcher, s)) if (performance.now() - p0 <= thinkMs) pending.set(rankAt(step.rank), step.precomputed);
      pendingFor = session.game;
    }
  }
  if (g < 0) continue;
  arms.app.scores.push(session.game.currentScore);
  arms.app.perfect += session.game.perfectBonusAwarded ? 1 : 0;
  arms.app.busts += session.game.bustsUsed;
  playHosted(hosted, cards, arms.hosted);
  playHosted(deep, cards, arms.deep);
  process.stderr.write(`deck ${g + 1}/${games} app ${session.game.currentScore} hosted ${arms.hosted.scores[g]} deep ${arms.deep.scores[g]}\n`);
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const paired = (a: number[], b: number[]) => {
  const d = a.map((x, i) => x - b[i]!);
  const m = mean(d);
  const sd = Math.sqrt(d.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, d.length - 1));
  const se = sd / Math.sqrt(d.length);
  return { mean: +m.toFixed(1), ci95: [+(m - 1.96 * se).toFixed(1), +(m + 1.96 * se).toFixed(1)], wins: d.filter((x) => x > 0).length, losses: d.filter((x) => x < 0).length, ties: d.filter((x) => x === 0).length };
};
const q = (xs: number[], p: number) => {
  const s = [...xs].sort((x, y) => x - y);
  return s.length ? +s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]!.toFixed(1) : NaN;
};
const armOut = (r: ArmResult) => ({ meanScore: +mean(r.scores).toFixed(1), perfectRate: +(r.perfect / r.scores.length).toFixed(3), bustsPerGame: +(r.busts / r.scores.length).toFixed(3), decisionMs: { mean: +mean(r.ms).toFixed(1), p50: q(r.ms, 0.5), p95: q(r.ms, 0.95), max: q(r.ms, 1) } });
console.log(
  JSON.stringify(
    {
      machine: `${cpus()[0]?.model ?? '?'} · ${cpus().length} cores · Node ${process.version}`,
      model: model.name,
      games,
      decks: `VALIDATION ${start}–${start + games - 1}`,
      thinkMs,
      budgets: { hosted: { searchMs: budget, endgameMs: endgameBudget }, deep: { searchMs: 1500, endgameMs: 1500 } },
      ponderHitRate: +(hits / Math.max(1, hits + misses)).toFixed(3),
      arms: { app: armOut(arms.app), hosted: armOut(arms.hosted), deep: armOut(arms.deep) },
      pairedScore: { hostedMinusApp: paired(arms.hosted.scores, arms.app.scores), deepMinusApp: paired(arms.deep.scores, arms.app.scores), hostedMinusDeep: paired(arms.hosted.scores, arms.deep.scores) },
      moveAgreementOnAppPositions: { decisions: compared, hosted: +(agreeHosted / compared).toFixed(3), deep: +(agreeDeep / compared).toFixed(3) },
      seconds: +((performance.now() - t0) / 1000).toFixed(0),
    },
    null,
    1,
  ),
);
