/**
 * Timing / node-count probe for the V2 search: plays N games with the given
 * model under the live deadline (or a node budget) and reports per-decision
 * nodes, depth reached, TT hit rate and time, bucketed by cards remaining.
 *
 *   npx tsx scripts/probeSearch.ts --model score-v2 --games 40 --deadline 45
 */
import { createRng, shuffledDeckIndices } from '../src/engine/cards';
import { GAME_RULES } from '../src/config/gameRules';
import { compactApply, createCompactState, enumerateMoves, getCompactRules, moveHold, moveTarget, STEP } from '../src/engine/compactGame';
import { resetCompactForNewGame } from '../src/engine/simulator';
import { createSearchV2, DEFAULT_LIVE_SEARCH, type SearchConfig } from '../src/engine/strategyEngineV2';
import { loadValueModel } from '../src/engine/valueModel';
import { extractFeatures, NF } from '../src/engine/features';
import { STRATEGY_MODELS } from '../src/strategies/index';
import { DECK_SETS } from '../src/training/seeds';
import { arg } from './simulate';

const modelName = arg('model', 'score-v2')!;
const games = Number(arg('games', '40'));
const deadlineMs = Number(arg('deadline', '45'));
const nodeBudget = Number(arg('nodes', 'Infinity'));
const vm = loadValueModel(STRATEGY_MODELS[modelName]!);
const cr = getCompactRules(GAME_RULES);
const cfg: SearchConfig = { ...DEFAULT_LIVE_SEARCH, nodeBudget };
const searcher = createSearchV2(vm, cr, cfg);

// Leaf cost.
const s0 = createCompactState(4);
resetCompactForNewGame(s0, GAME_RULES);
const feat = new Float64Array(NF);
let t = performance.now();
for (let i = 0; i < 200000; i++) extractFeatures(s0.cols, s0.deck, s0.n, s0.holds, s0.busts, s0.streak, s0.score, false, cr, feat);
console.log(`extractFeatures: ${(((performance.now() - t) / 200000) * 1000).toFixed(2)} µs (empty board)`);

interface Bucket { n: number; count: number; nodes: number; depth: number; exact: number; ms: number; maxMs: number; hits: number; lookups: number; leaves: number }
const buckets = new Map<number, Bucket>();
const bucketOf = (n: number) => (n <= 6 ? 6 : n <= 10 ? 10 : n <= 16 ? 16 : n <= 24 ? 24 : n <= 36 ? 36 : 52);
const s = createCompactState(4);
const buf = new Int32Array(64);
const allMs: number[] = [];
const ponderMs = Number(arg('ponder-ms', '2000'));
let ponderTotal = 0;
let endgameDecisions = 0;
let endgameExact = 0;
for (let g = 0; g < games; g++) {
  const order = shuffledDeckIndices(createRng(DECK_SETS.VALIDATION.seed + 999 + g));
  resetCompactForNewGame(s, GAME_RULES);
  for (let i = 0; i < order.length; i++) {
    const r = order[i]!;
    s.deck[r]!--;
    s.n--;
    const k = enumerateMoves(s, r, searcher.allHolds, cr, buf);
    let m = buf[0]!;
    if (k > 1) {
      // Exactly the live decision path (strategyEngineV2Live.recommendMoveV2): tactical positions get
      // deadline × tacticalBudgetFactor; inside the endgame range the exact solver gets 60 % of the budget,
      // then the normal search the rest; a close decision may run up to the tactical ceiling.
      const t0 = performance.now();
      const budget = searcher.isTactical(s) ? deadlineMs * cfg.tacticalBudgetFactor : deadlineMs;
      const moves = buf.subarray(0, k);
      const exactValues = searcher.solveEndgame(s, r, moves, t0 + budget * 0.6);
      const res = exactValues ? null : searcher.search(s, r, moves, t0 + budget, nodeBudget, t0 + deadlineMs * cfg.tacticalBudgetFactor);
      const elapsed = performance.now() - t0;
      const values = exactValues ?? res!.values;
      let best = 0;
      for (let j = 1; j < k; j++) if (values[j]! > values[best]!) best = j;
      m = buf[best]!;
      if (s.n + 1 <= (cfg.endgame?.maxCards ?? 0)) {
        endgameDecisions++;
        if (exactValues) endgameExact++;
      }
      const b = bucketOf(s.n + 1);
      const tb = buckets.get(b) ?? { n: b, count: 0, nodes: 0, depth: 0, exact: 0, ms: 0, maxMs: 0, hits: 0, lookups: 0, leaves: 0 };
      const tl = res ? res.telemetry : { nodes: 0, depth: s.n + 1, exact: true, timeMs: elapsed, ttHits: 0, ttLookups: 0, leafEvals: 0 };
      tb.count++;
      tb.nodes += tl.nodes;
      tb.depth += tl.depth;
      tb.exact += tl.exact ? 1 : 0;
      tb.ms += elapsed;
      tb.maxMs = Math.max(tb.maxMs, elapsed);
      tb.hits += tl.ttHits;
      tb.lookups += tl.ttLookups;
      tb.leaves += tl.leafEvals;
      buckets.set(b, tb);
      allMs.push(elapsed);
    }
    compactApply(s, r, moveHold(m), moveTarget(m), cr);
    if (STEP.gameOver) break;
    // idle-time pondering between two cards (NOT part of the decision latency): what the app does in 8 ms slices
    if (ponderMs > 0) {
      const p0 = performance.now();
      searcher.ponderSlice(s, p0 + ponderMs);
      ponderTotal += performance.now() - p0;
    }
  }
}
console.log(`\nmodel ${modelName} · ${games} games · deadline ${deadlineMs}ms · node budget ${nodeBudget}`);
console.log('cards≤  decisions  avg depth  exact%  avg nodes  avg leaves  TT hit%  avg ms  max ms');
for (const b of [...buckets.values()].sort((a, c) => a.n - c.n)) {
  console.log(
    `${String(b.n).padStart(6)}  ${String(b.count).padStart(9)}  ${(b.depth / b.count).toFixed(2).padStart(9)}  ${((100 * b.exact) / b.count).toFixed(0).padStart(6)}  ${(b.nodes / b.count).toFixed(0).padStart(9)}  ${(b.leaves / b.count).toFixed(0).padStart(10)}  ${((100 * b.hits) / Math.max(1, b.lookups)).toFixed(0).padStart(7)}  ${(b.ms / b.count).toFixed(1).padStart(6)}  ${b.maxMs.toFixed(1).padStart(6)}`,
  );
}
console.log(`
endgame (≤ ${cfg.endgame?.maxCards ?? 0} cards): ${endgameExact}/${endgameDecisions} decisions answered EXACTLY inside the budget (${((100 * endgameExact) / Math.max(1, endgameDecisions)).toFixed(1)} %) · idle pondering used ${(ponderTotal / games / 1000).toFixed(2)} s per game (cap ${ponderMs} ms per card)`);
const sorted = allMs.sort((a, b) => a - b);
const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!.toFixed(1);
console.log(`\nall decisions: mean ${(sorted.reduce((a, b) => a + b, 0) / sorted.length).toFixed(1)}ms  median ${q(0.5)}  p90 ${q(0.9)}  p95 ${q(0.95)}  p99 ${q(0.99)}  max ${sorted[sorted.length - 1]!.toFixed(1)}`);
