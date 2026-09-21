/**
 * EQUAL-COMPUTE CALIBRATION. Simulations budget the search in decision NODES, which is blind to the cost of
 * a leaf evaluation: a value model with a slower leaf gets more wall-clock for the same node budget. This
 * probe measures, single-threaded, what a node really costs for each engine on THIS machine, so that node
 * budgets can be converted to equal time:
 *
 *   npx tsx scripts/nodeCost.ts --engines p4,p4@m=optimal-net-v1 --games 12
 *
 * Only decisions outside the exact-endgame range are timed (the endgame solver does not use the value
 * model). All engines are timed on the SAME positions (from the first engine's games), interleaved. Run it on
 * an otherwise idle machine and say which one.
 */
import { createRng, deriveSeed, shuffledDeckIndices } from '../src/engine/cards';
import { compactApply, createCompactState, enumerateMoves, getCompactRules, moveHold, moveTarget, STEP } from '../src/engine/compactGame';
import { resetCompactForNewGame } from '../src/engine/simulator';
import { createSearchV2 } from '../src/engine/strategyEngineV2';
import { loadValueModel } from '../src/engine/valueModel';
import { GAME_RULES } from '../src/config/gameRules';
import { DECK_SETS } from '../src/training/seeds';
import { arg } from './simulate';
import { chooserFor, engineSpec } from './engines';

const names = (arg('engines', 'p4') ?? 'p4').split(',').filter(Boolean);
const games = Number(arg('games', '12'));
const start = Number(arg('start', '109000')); // inside the phase-5 selection range, away from the decks used for model selection
const rules = GAME_RULES;
const cr = getCompactRules(rules);

const q = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
/*
 * INTERLEAVED: positions come from the first engine's own games; on every position each engine searches once, in an
 * order that alternates from position to position (ABBA…), so a change of machine load or core type hits all
 * engines alike and the per-position ratios stay meaningful.
 */
const specs = names.map((name) => {
  const spec = engineSpec(name);
  if (!spec.model || !spec.search) throw new Error(`${name}: not a value-search engine`);
  return { name, spec, searcher: createSearchV2(loadValueModel(spec.model), cr, { ...spec.search, endgame: undefined, persistentTable: false, ponderModel: undefined }) };
});
const lead = chooserFor(specs[0]!.spec);
const egMax = specs[0]!.spec.search!.endgame?.maxCards ?? 10;
const acc = specs.map(() => ({ ms: [] as number[], nodes: 0, leaves: 0, totalMs: 0, depthSum: 0 }));
const s = createCompactState(rules.columnCount);
const deck = new Uint8Array(cr.deckSize);
const buf = new Int32Array(64);
let positions = 0;
for (let g = -1; g < games; g++) {
  // warm-up (JIT) on a deck outside the measured range
  shuffledDeckIndices(createRng(deriveSeed(DECK_SETS.VALIDATION.seed, g < 0 ? start - 1 : start + g)), rules, deck);
  resetCompactForNewGame(s, rules);
  for (let i = 0; i < deck.length; i++) {
    const r = deck[i]!;
    s.deck[r]!--;
    s.n--;
    const k = enumerateMoves(s, r, specs[0]!.searcher.allHolds, cr, buf);
    if (k > 1 && s.n + 1 > egMax) {
      const moves = buf.slice(0, k);
      const order = specs.map((_, j) => j);
      if (positions % 2 === 1) order.reverse();
      for (const j of order) {
        const res = specs[j]!.searcher.search(s, r, moves, Infinity, specs[j]!.spec.search!.nodeBudget);
        if (g >= 0) {
          const a = acc[j]!;
          a.ms.push(res.telemetry.timeMs);
          a.totalMs += res.telemetry.timeMs;
          a.nodes += res.telemetry.nodes;
          a.leaves += res.telemetry.leafEvals;
          a.depthSum += res.telemetry.depth;
        }
      }
      if (g >= 0) positions++;
    }
    const m = lead.choose(s, r);
    compactApply(s, r, moveHold(m), moveTarget(m), cr);
    if (STEP.gameOver) break;
  }
}
const rows = specs.map((sp, j) => {
  const a = acc[j]!;
  const ms = [...a.ms].sort((x, y) => x - y);
  const row = {
    engine: sp.name,
    positions,
    usPerNode: Number(((a.totalMs * 1000) / Math.max(1, a.nodes)).toFixed(3)),
    nodesPerMs: Math.round(a.nodes / Math.max(1e-9, a.totalMs)),
    leavesPerNode: Number((a.leaves / Math.max(1, a.nodes)).toFixed(2)),
    avgNodes: Math.round(a.nodes / Math.max(1, positions)),
    avgDepth: Number((a.depthSum / Math.max(1, positions)).toFixed(2)),
    meanMs: Number((a.totalMs / Math.max(1, positions)).toFixed(2)),
    p50Ms: Number(q(ms, 0.5).toFixed(2)),
    p95Ms: Number(q(ms, 0.95).toFixed(2)),
    p99Ms: Number(q(ms, 0.99).toFixed(2)),
    maxMs: Number(ms[ms.length - 1]!.toFixed(2)),
  };
  console.log(JSON.stringify(row));
  return row;
});
const ref = rows[0]!;
console.log(`\nequal-time node budgets relative to ${ref.engine} (same ${positions} positions, interleaved):`);
for (const r of rows) console.log(`  ${r.engine.padEnd(40)} × ${(ref.usPerNode / r.usPerNode).toFixed(3)}`);
