/**
 * PROFILE of the existing exact late-game solve (the generic V2 expectimax run to the end of the deck).
 *
 *   npx tsx scripts/profileExact.ts --make sim-results/prof/positions-10.json --cards 10 --states 24   (positions only)
 *   npx tsx scripts/profileExact.ts --load sim-results/prof/positions-10.json                            (timing + telemetry)
 *   node --cpu-prof --cpu-prof-dir=sim-results/prof --import tsx scripts/profileExact.ts --load sim-results/prof/positions-10.json
 *   npx tsx scripts/profSummary.ts sim-results/prof                                                     (self-time by function)
 *
 * Positions come from VALIDATION games played by the deployed SCORE engine, stopped when `--cards`
 * cards remain (incl. the incoming one). They are generated in a separate run so that the CPU profile
 * contains ONLY the exact solve. `--mode oracle` = every Hold at every ply, no root pruning (what
 * scripts/regret.ts uses); `--mode live` = the live engine's "exact" endgame (forced-only Holds below
 * the first reply, root pruning on).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { PHASE3_LIVE_SEARCH, createSearchV2, type SearchConfig } from '../src/engine/strategyEngineV2';
import { compactApply, createCompactState, enumerateMoves, moveHold, moveTarget, STEP } from '../src/engine/compactGame';
import { resetCompactForNewGame } from '../src/engine/simulator';
import { loadValueModel } from '../src/engine/valueModel';
import { NF, NUM_PHASES } from '../src/engine/features';
import { DECK_SETS } from '../src/training/seeds';
import { arg } from './simulate';
import { chooserFor, deckOf, engineSpec, REAL_RULES } from './engines';

export interface SavedPosition {
  cols: number[];
  deck: number[]; // AFTER removing the incoming card
  incoming: number;
  holds: number;
  busts: number;
  streak: number;
  score: number;
}

const make = arg('make');
const load = arg('load');
const mode = arg('mode', 'oracle')!;
const ttLog2 = Number(arg('tt', '20'));
/** Per-position cap: a solve that needs longer is recorded at the cap (so means are LOWER bounds). */
const capMs = Number(arg('cap-ms', '30000'));

if (make) {
  const cards = Number(arg('cards', '10'));
  const states = Number(arg('states', '24'));
  const { choose, ctx } = chooserFor(engineSpec('new'));
  const s = createCompactState(4);
  const out: SavedPosition[] = [];
  for (let g = 0; out.length < states; g++) {
    const order = deckOf(DECK_SETS.VALIDATION.seed, 50_000 + g);
    resetCompactForNewGame(s, REAL_RULES);
    for (let i = 0; i < order.length; i++) {
      const r = order[i]!;
      s.deck[r]!--;
      s.n--;
      if (s.n + 1 === cards) {
        out.push({ cols: Array.from(s.cols), deck: Array.from(s.deck), incoming: r, holds: s.holds, busts: s.busts, streak: s.streak, score: s.score });
        break;
      }
      const m = choose(s, r);
      compactApply(s, r, moveHold(m), moveTarget(m), ctx.cr);
      if (STEP.gameOver) break;
    }
  }
  mkdirSync(dirname(make), { recursive: true });
  writeFileSync(make, JSON.stringify(out));
  console.log(`saved ${out.length} positions with ${cards} cards remaining → ${make}`);
} else {
  if (!load) throw new Error('--make <file> or --load <file>');
  const positions = JSON.parse(readFileSync(load, 'utf8')) as SavedPosition[];
  const cards = positions[0]!.deck.reduce((a, b) => a + b, 0) + 1;
  const { ctx } = chooserFor(engineSpec('fast-new'));
  const cr = ctx.cr;
  const zero = loadValueModel({ name: 'zero', version: 0, profileId: 'SCORE', profileKey: 'SCORE', featureCount: NF, phases: NUM_PHASES, weights: new Array<number>(NF * NUM_PHASES).fill(0), provenance: { trainedAt: '', trainSet: '', states: 0, rolloutsPerState: 0, rolloutPolicy: '', iteration: 0, streakFormula: REAL_RULES.streakFormula, stackingMode: REAL_RULES.stacking.mode } });
  const cfg: SearchConfig =
    mode === 'live'
      ? { ...PHASE3_LIVE_SEARCH, depthSchedule: [[cards, 99]], endgameExactMaxCards: cards, nodeBudget: Infinity, ttSizeLog2: ttLog2 }
      : { ...PHASE3_LIVE_SEARCH, depthSchedule: [[cards, 99]], endgameExactMaxCards: 99, innerHolds: 'ALL', innerHoldsMaxPly: 99, nodeBudget: Infinity, ttSizeLog2: ttLog2, rootPruneKeep: 99 }; // the PHASE-3 solver, as profiled
  const solver = createSearchV2(zero, cr, cfg);
  const root = createCompactState(4);
  const buf = new Int32Array(64);
  let capped = 0;
  const rows: { ms: number; nodes: number; chance: number; lookups: number; hits: number; leaves: number; moves: number }[] = [];
  for (const p of positions) {
    root.cols.set(p.cols);
    root.deck.set(p.deck);
    root.n = p.deck.reduce((a, b) => a + b, 0);
    root.holds = p.holds;
    root.holdsUsed = REAL_RULES.maxHolds - p.holds;
    root.busts = p.busts;
    root.streak = p.streak;
    root.score = p.score;
    const k = enumerateMoves(root, p.incoming, 1, cr, buf);
    const res = solver.search(root, p.incoming, buf.subarray(0, k), performance.now() + capMs, Infinity);
    const t = res.telemetry;
    console.log(
      `  #${String(rows.length + 1).padStart(2)}  ${t.exact ? t.timeMs.toFixed(0).padStart(7) + ' ms' : `> ${capMs} ms (cap)`}  decision nodes ${t.nodes.toLocaleString('en-US').padStart(11)}  TT lookups ${t.ttLookups.toLocaleString('en-US').padStart(11)} hit ${((100 * t.ttHits) / Math.max(1, t.ttLookups)).toFixed(0)}%  leaf evals ${t.leafEvals.toLocaleString('en-US').padStart(10)}  root moves ${String(k).padStart(2)}  holds ${p.holds}`,
    );
    if (!t.exact) capped++;
    rows.push({ ms: t.exact ? t.timeMs : capMs, nodes: t.nodes, chance: t.chanceNodes, lookups: t.ttLookups, hits: t.ttHits, leaves: t.leafEvals, moves: k });
  }
  const sorted = (f: (x: (typeof rows)[number]) => number) => rows.map(f).sort((a, b) => a - b);
  const q = (xs: number[], pp: number) => xs[Math.min(xs.length - 1, Math.floor(pp * xs.length))]!;
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const ms = sorted((x) => x.ms);
  const nodes = sorted((x) => x.nodes);
  console.log(`\nexisting exact solve · mode ${mode} · ${cards} cards remaining · ${rows.length} positions · TT 2^${ttLog2} · ${capped} capped at ${capMs} ms (counted at the cap → means are lower bounds)`);
  console.log(`  time            mean ${mean(ms).toFixed(0)} ms · median ${q(ms, 0.5).toFixed(0)} · p90 ${q(ms, 0.9).toFixed(0)} · max ${ms[ms.length - 1]!.toFixed(0)}`);
  console.log(`  decision nodes  mean ${Math.round(mean(nodes)).toLocaleString('en-US')} · median ${q(nodes, 0.5).toLocaleString('en-US')} · max ${nodes[nodes.length - 1]!.toLocaleString('en-US')}`);
  console.log(`  leaf evals      mean ${Math.round(mean(rows.map((x) => x.leaves))).toLocaleString('en-US')}  (an exact solve should need none)`);
  console.log(`  TT hit rate ${((100 * rows.reduce((a, x) => a + x.hits, 0)) / rows.reduce((a, x) => a + x.lookups, 0)).toFixed(1)} % · root moves mean ${mean(rows.map((x) => x.moves)).toFixed(1)}`);
  console.log(`  time per decision node ${((1000 * mean(ms)) / mean(nodes)).toFixed(2)} µs`);
}
