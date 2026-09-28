/**
 * LIVE-PATH LATENCY on this machine: plays complete games through the SAME code the app runs on every
 * card (session.enterCard → the Optimal recommender with its fallback chain → recommendMoveV2 with
 * wall-clock deadlines), including what happens between two cards:
 *   · the main-thread exact-endgame pre-solve (ponderEndgame, ≤ 12 cards – as gameStore does it), and
 *   · with --ponder: the background pre-search of the next decision (ponderSteps with OPTIMAL_WORKER_SEARCH,
 *     exactly what the ponder worker runs – the exact solve inside the 12-card window included), timed
 *     separately as background cost.
 *
 *   npx tsx scripts/liveLatency.ts --engine optimal --games 30 --ponder        (the app)
 *   npx tsx scripts/liveLatency.ts --engine p4 --games 30                     (phase-4 live path, for comparison)
 *
 * PLAYER PACE (--think-ms, default 1500): the time between two cards. The background pre-search only counts for
 * the ranks it finished within that time (most copies first, as the worker does); a card whose rank was not
 * finished is a MISS and goes through the ordinary 28 / 49 ms search. The main-thread endgame pre-solve gets
 * the same window. --think-ms 0 = no idle time at all (every decision is searched on the input path).
 * Decks: VALIDATION 109,000+ (inside the phase-5 selection range, never used for selection); the warm-up game
 * uses a deck outside the measured range.
 * Reports decision latency (mean / p50 / p95 / p99 / max, by source), timeout and fallback rates,
 * background time per position, and memory. Run it on an otherwise idle machine and say which one.
 */
import { cpus, totalmem } from 'node:os';
import type { GameState, Rank } from '../src/types/game';
import { GAME_RULES } from '../src/config/gameRules';
import { OPTIMAL_ENGINE, optimalModel } from '../src/config/optimalEngine';
import { createRng, deriveSeed, rankAt, shuffledDeckIndices } from '../src/engine/cards';
import { compactFromGame, getCompactRules } from '../src/engine/compactGame';
import { endgameSolverFor } from '../src/engine/endgameSolver';
import { createOptimalRecommender } from '../src/engine/optimalRecommender';
import { ponderSteps, wantsPonder } from '../src/engine/ponderCore';
import { createSession, enterCard } from '../src/engine/session';
import { recommendMove } from '../src/engine/strategyEngine';
import { createSearchV2, DEFAULT_LIVE_SEARCH, OPTIMAL_LIVE_SEARCH, OPTIMAL_WORKER_SEARCH } from '../src/engine/strategyEngineV2';
import { ponderEndgame, type PrecomputedSearch } from '../src/engine/strategyEngineV2Live';
import { loadValueModel, type ValueModelData } from '../src/engine/valueModel';
import { STRATEGY_MODELS } from '../src/strategies/index';
import { DECK_SETS } from '../src/training/seeds';
import { arg } from './simulate';

const engine = arg('engine', 'optimal')!;
// only two code paths exist: the app's Optimal (whatever src/config + OPTIMAL_*_SEARCH ship) and the old p4 input path
if (engine !== 'optimal' && engine !== 'p4') throw new Error(`--engine must be 'optimal' (the shipped engine) or 'p4' – got '${engine}'`);
const games = Number(arg('games', '30'));
const start = Number(arg('start', '109000'));
const usePonder = process.argv.includes('--ponder');
const thinkMs = Number(arg('think-ms', '1500'));
// the app pre-solves the endgame in 8 ms slices with 4 ms gaps, at most 2,500 ms of compute, starting 80 ms after the move
const endgamePonderMs = Math.min(2500, Math.max(0, (thinkMs - 80) * (8 / 12)));
const modelName = arg('model');
const model: ValueModelData = modelName ? STRATEGY_MODELS[modelName]! : engine === 'p4' ? STRATEGY_MODELS['streak-full-v2']! : optimalModel();
if (!model) throw new Error(`unknown model ${modelName}`);
const liveSearch = engine === 'p4' ? DEFAULT_LIVE_SEARCH : OPTIMAL_LIVE_SEARCH;
const cr = getCompactRules(GAME_RULES);

// the ponder worker's searcher (its own heap in the app)
const ponderSearcher = usePonder ? createSearchV2(loadValueModel(model), cr, OPTIMAL_WORKER_SEARCH) : null;
let pending = new Map<string, PrecomputedSearch>();
let ponderHits = 0;
let ponderMisses = 0;
let pendingFor: GameState | null = null;

const recommend =
  engine === 'p4'
    ? (state: GameState, card: Rank) => recommendMove(state, card, { engine: 'v2', model, timeBudgetMs: 28, engineLabel: 'p4' })
    : createOptimalRecommender({
        model,
        primary: (state, card, pre) =>
          recommendMove(state, card, { engine: 'v2', model, timeBudgetMs: OPTIMAL_ENGINE.timeBudgetMs, engineLabel: 'Optimal', precomputed: pre, search: liveSearch }),
        precomputed: (state, card) => {
          if (pendingFor !== state) return null;
          const hit = pending.get(card) ?? null;
          if (hit) ponderHits++;
          else ponderMisses++;
          return hit;
        },
      });

interface Row { ms: number; wallMs: number; source: string; timedOut: boolean; fellBack: boolean; cards: number }
const rows: Row[] = [];
const ponderMs: number[] = [];
const endgameMs: number[] = [];
const deck = new Uint8Array(52);
const t0 = performance.now();
// warm-up (JIT, table construction) – one game, not measured
for (let g = -1; g < games; g++) {
  shuffledDeckIndices(createRng(deriveSeed(DECK_SETS.VALIDATION.seed, g < 0 ? start - 1 : start + g)), GAME_RULES, deck);
  let session = createSession();
  for (let i = 0; i < deck.length && !session.game.gameOver; i++) {
    const card = rankAt(deck[i]!);
    const cardsLeft = session.game.remainingDeck.reduce((a, b) => a + b, 0);
    const w0 = performance.now();
    session = enterCard(session, card, recommend, { verify: true });
    const wallMs = performance.now() - w0;
    const rec = session.lastRecommendation;
    if (!rec) throw new Error(session.lastError?.message ?? 'no recommendation');
    if (g >= 0) rows.push({ ms: rec.decisionMs, wallMs, source: rec.search?.source ?? (rec.fellBack ? 'fallback' : 'single'), timedOut: rec.search?.timedOut ?? false, fellBack: rec.fellBack, cards: cardsLeft });
    if (session.game.gameOver) break;
    // ---- between two cards ----
    const s = compactFromGame(session.game, null, GAME_RULES);
    if (s.n <= (liveSearch.endgame?.maxCards ?? 0) && endgamePonderMs > 0) {
      const p0 = performance.now();
      ponderEndgame(session.game, { model, search: liveSearch }, endgamePonderMs);
      if (g >= 0) endgameMs.push(performance.now() - p0);
    }
    pending = new Map();
    pendingFor = null;
    if (ponderSearcher && wantsPonder(s)) {
      // the worker's full job is timed (background cost); only what finished within the player's think time is usable
      const p0 = performance.now();
      for (const step of ponderSteps(ponderSearcher, s)) {
        if (performance.now() - p0 <= thinkMs) pending.set(rankAt(step.rank), step.precomputed);
      }
      pendingFor = session.game;
      if (g >= 0) ponderMs.push(performance.now() - p0);
    }
  }
}
const totalS = (performance.now() - t0) / 1000;

const q = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]! : NaN;
};
const summary = (xs: number[]) => ({ n: xs.length, mean: +(xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length)).toFixed(2), p50: +q(xs, 0.5).toFixed(2), p95: +q(xs, 0.95).toFixed(2), p99: +q(xs, 0.99).toFixed(2), max: +q(xs, 1).toFixed(2) });
const bySource: Record<string, ReturnType<typeof summary>> = {};
for (const src of [...new Set(rows.map((r) => r.source))]) bySource[src] = summary(rows.filter((r) => r.source === src).map((r) => r.ms));
// the exact-endgame window: which source decided there (the live-vs-simulation gap of phase 13 lives here)
const windowRows = rows.filter((r) => r.cards <= (liveSearch.endgame?.maxCards ?? 0));
const windowBySource: Record<string, number> = {};
for (const r of windowRows) windowBySource[r.source] = (windowBySource[r.source] ?? 0) + 1;
const solver = endgameSolverFor(cr);
const mem = process.memoryUsage();
const out = {
  machine: `${cpus()[0]?.model ?? '?'} · ${cpus().length} cores · ${Math.round(totalmem() / 2 ** 30)} GB · Node ${process.version} · ${process.platform}`,
  engine,
  model: model.name,
  ponder: usePonder,
  thinkMs,
  games,
  ponderHitRate: usePonder ? +(ponderHits / Math.max(1, ponderHits + ponderMisses)).toFixed(4) : null,
  decisions: rows.length,
  decisionMs: summary(rows.map((r) => r.ms)),
  enterCardWallMs: summary(rows.map((r) => r.wallMs)),
  bySource,
  endgameWindow: { decisions: windowRows.length, bySource: windowBySource, exactShare: +((windowBySource.endgame ?? 0) / Math.max(1, windowRows.length)).toFixed(3) },
  timeoutRate: +(rows.filter((r) => r.timedOut).length / Math.max(1, rows.length)).toFixed(4),
  fallbackRate: +(rows.filter((r) => r.fellBack).length / Math.max(1, rows.length)).toFixed(4),
  backgroundPonderMsPerPosition: summary(ponderMs),
  endgamePonderMsPerPosition: summary(endgameMs),
  memoryMB: {
    ponderTable: ponderSearcher ? +(2 ** (OPTIMAL_WORKER_SEARCH.ttSizeLog2) * 28 / 2 ** 20).toFixed(1) : 0,
    liveTable: +(2 ** liveSearch.ttSizeLog2 * 28 / 2 ** 20).toFixed(1),
    endgameMemo: solver ? +(solver.memoBytes() / 2 ** 20).toFixed(1) : 0,
    rss: +(mem.rss / 2 ** 20).toFixed(0),
    heapUsed: +(mem.heapUsed / 2 ** 20).toFixed(0),
  },
  seconds: +totalS.toFixed(1),
};
console.log(JSON.stringify(out, null, 1));
