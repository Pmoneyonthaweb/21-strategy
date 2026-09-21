/**
 * ROOT-ACTION CONFIDENCE study (phase 4, parts 11–12).
 *
 * For positions from VALIDATION games, run a deep un-pruned search and record the root values after
 * EVERY completed depth. Then answer, from data:
 *   · if the search had stopped at depth d because the best move led the runner-up by more than G –
 *     how often would the deeper search have chosen another move, and how many points would that cost?
 *   · if only the moves within M of the best at depth d had been searched deeper – how often would the
 *     eventual best move have been thrown away?
 *
 *   npx tsx scripts/rootConfidence.ts --games 60 --nodes 150000 [--start 30000]
 */
import { compactApply, createCompactState, enumerateMoves, moveHold, moveTarget, STEP } from '../src/engine/compactGame';
import { resetCompactForNewGame } from '../src/engine/simulator';
import { createSearchV2, DEFAULT_SIM_SEARCH } from '../src/engine/strategyEngineV2';
import { loadValueModel } from '../src/engine/valueModel';
import { STRATEGY_MODELS } from '../src/strategies/index';
import { DECK_SETS } from '../src/training/seeds';
import { arg } from './simulate';
import { chooserFor, deckOf, engineSpec, MODEL_NAMES, REAL_RULES } from './engines';

const games = Number(arg('games', '60'));
const nodes = Number(arg('nodes', '150000'));
const start = Number(arg('start', '30000'));
const minCards = Number(arg('min-cards', '11')); // below this the exact endgame decides

const { choose, ctx } = chooserFor(engineSpec('p4a'));
const cr = ctx.cr;
const deep = createSearchV2(loadValueModel(STRATEGY_MODELS[MODEL_NAMES.full]!), cr, { ...DEFAULT_SIM_SEARCH, nodeBudget: nodes, tacticalBudgetFactor: 1, rootPruneKeep: 99, rootPruneMargin: 1e9, confidence: undefined, pruneDominatedStays: false, relativeValues: true, endgame: undefined });

interface Row {
  n: number;
  perDepth: Float64Array[]; // root values after depth 1, 2, …
  nodesAt: number[];
}
const rows: Row[] = [];
let cur: Row | null = null;
deep.depthListener = (_d, values, nodesSoFar) => {
  cur!.perDepth.push(Float64Array.from(values));
  cur!.nodesAt.push(nodesSoFar);
};

const s = createCompactState(4);
const buf = new Int32Array(64);
for (let g = 0; g < games; g++) {
  const order = deckOf(DECK_SETS.VALIDATION.seed, start + g);
  resetCompactForNewGame(s, REAL_RULES);
  for (let i = 0; i < order.length; i++) {
    const r = order[i]!;
    s.deck[r]!--;
    s.n--;
    if (s.n + 1 >= minCards) {
      const k = enumerateMoves(s, r, 1, cr, buf);
      if (k > 1) {
        cur = { n: s.n + 1, perDepth: [], nodesAt: [] };
        deep.search(s, r, buf.subarray(0, k), Infinity, nodes);
        if (cur.perDepth.length >= 2) rows.push(cur);
      }
    }
    const m = choose(s, r);
    compactApply(s, r, moveHold(m), moveTarget(m), cr);
    if (STEP.gameOver) break;
  }
}

const argmax = (v: Float64Array) => {
  let b = 0;
  for (let i = 1; i < v.length; i++) if (v[i]! > v[b]!) b = i;
  return b;
};
const second = (v: Float64Array, b: number) => {
  let x = -Infinity;
  for (let i = 0; i < v.length; i++) if (i !== b && v[i]! > x) x = v[i]!;
  return x;
};
console.log(`\nroot confidence · ${rows.length} decisions (≥ ${minCards} cards) from ${games} VALIDATION games · reference = deepest completed depth within ${nodes.toLocaleString('en-US')} nodes`);
const depthReached = rows.map((r) => r.perDepth.length);
console.log(`  reference depth: mean ${(depthReached.reduce((a, b) => a + b, 0) / rows.length).toFixed(2)} · share reaching depth ≥3: ${((100 * depthReached.filter((d) => d >= 3).length) / rows.length).toFixed(0)} %`);

for (const d of [1, 2]) {
  const usable = rows.filter((r) => r.perDepth.length > d);
  console.log(`\n  STOP EARLY after depth ${d} when the best move leads by more than G   (${usable.length} decisions with a deeper reference)`);
  console.log('      G     share of decisions stopped   move differs from deep search   avg loss per stopped decision   avg loss per decision overall');
  for (const G of [50, 100, 150, 200, 300, 400, 600, 800]) {
    let stopped = 0;
    let differs = 0;
    let loss = 0;
    for (const r of usable) {
      const v = r.perDepth[d - 1]!;
      const b = argmax(v);
      if (v[b]! - second(v, b) <= G) continue;
      stopped++;
      const ref = r.perDepth[r.perDepth.length - 1]!;
      const rb = argmax(ref);
      if (rb !== b) {
        differs++;
        loss += ref[rb]! - ref[b]!;
      }
    }
    console.log(`  ${String(G).padStart(5)}   ${((100 * stopped) / usable.length).toFixed(1).padStart(10)} %   ${((100 * differs) / Math.max(1, stopped)).toFixed(2).padStart(24)} %   ${(loss / Math.max(1, stopped)).toFixed(2).padStart(24)}   ${(loss / usable.length).toFixed(2).padStart(24)}`);
  }
  console.log(`\n  DEEPEN ONLY the moves within M of the best after depth ${d}`);
  console.log('      M     avg moves kept (of avg total)   deep best move thrown away   avg loss per decision');
  for (const M of [50, 100, 150, 200, 300, 500, 800, 1200]) {
    let kept = 0;
    let total = 0;
    let thrown = 0;
    let loss = 0;
    for (const r of usable) {
      const v = r.perDepth[d - 1]!;
      const b = argmax(v);
      const ref = r.perDepth[r.perDepth.length - 1]!;
      const rb = argmax(ref);
      let bestKeptRef = -Infinity;
      for (let i = 0; i < v.length; i++) {
        total++;
        if (v[i]! >= v[b]! - M) {
          kept++;
          if (ref[i]! > bestKeptRef) bestKeptRef = ref[i]!;
        }
      }
      if (v[rb]! < v[b]! - M) {
        thrown++;
        loss += ref[rb]! - bestKeptRef;
      }
    }
    console.log(`  ${String(M).padStart(5)}   ${(kept / usable.length).toFixed(2).padStart(10)} of ${(total / usable.length).toFixed(2)}   ${((100 * thrown) / usable.length).toFixed(2).padStart(22)} %   ${(loss / usable.length).toFixed(2).padStart(20)}`);
  }
}
