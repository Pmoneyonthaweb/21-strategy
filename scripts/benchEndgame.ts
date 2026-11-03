/**
 * Latency / memory benchmark of the exact endgame solver on saved real positions
 * (made by `scripts/profileExact.ts --make …`).
 *
 *   npx tsx scripts/benchEndgame.ts --load sim-results/prof/positions-10.json [--memo 20] [--cap-ms 20000]
 *
 * COLD  = first decision of the endgame with an empty memo (a fresh solver per position).
 * WARM  = the following decisions of the same endgame (the memo already holds the sub-positions):
 *         the best move is played, a random next card is drawn, and the position is solved again.
 */
import { readFileSync } from 'node:fs';
import { createRng } from '../src/engine/cards';
import { compactApply, createCompactState, enumerateMoves, getCompactRules, moveHold, moveTarget, STEP } from '../src/engine/compactGame';
import { EndgameSolver } from '../src/engine/endgameSolver';
import { arg } from './simulate';
import { REAL_RULES } from './engines';
import type { SavedPosition } from './profileExact';
import { GAME_RULES as NR_RULES } from '../src/config/gameRules';
const NR = NR_RULES.deckComposition.length;

const load = arg('load');
if (!load) throw new Error('--load <positions.json>');
const memoLog2 = Number(arg('memo', '20'));
const capMs = Number(arg('cap-ms', '20000'));
const positions = JSON.parse(readFileSync(load, 'utf8')) as SavedPosition[];
const cr = getCompactRules(REAL_RULES);
const cards = positions[0]!.deck.reduce((a, b) => a + b, 0) + 1;
const rng = createRng(20260920);
const buf = new Int32Array(64);

const cold: number[] = [];
const coldExpanded: number[] = [];
const warm: number[] = [];
const fill: number[] = [];
let capped = 0;
let classesSum = 0;
let hits = 0;
let lookups = 0;
// One solver for the whole run, memo cleared per position: the column-equivalence partitions depend on
// the rules only and are shared (as in the app), the memo is cold for every first endgame decision.
const solverOpts = { memoSizeLog2: memoLog2, smallLevels: Number(arg('small-levels', '3')), smallMemoLog2: Number(arg('small-log2', '18')), lowLevels: Number(arg('low-levels', '5')) };
const solver = new EndgameSolver(cr, solverOpts);
const keepMemo = process.argv.includes('--keep-memo');
const passes = Number(arg('passes', '2')); // pass 1 also pays for building partitions; the last pass is reported
for (let pass = 1; pass <= passes; pass++) {
  cold.length = coldExpanded.length = warm.length = fill.length = 0;
  capped = classesSum = hits = lookups = 0;
  const passStart = performance.now();
for (const p of positions) {
  if (!keepMemo) solver.clearMemo(); // --keep-memo = a long session: the memo still holds earlier games
  const s = createCompactState(4);
  s.cols.set(p.cols);
  s.deck.set(p.deck);
  s.n = p.deck.reduce((a, b) => a + b, 0);
  s.holds = p.holds;
  s.holdsUsed = REAL_RULES.maxHolds - p.holds;
  s.busts = p.busts;
  s.streak = p.streak;
  s.score = p.score;
  let r = p.incoming;
  let first = true;
  for (;;) {
    const k = enumerateMoves(s, r, 1, cr, buf);
    const res = solver.solve(s, r, buf.subarray(0, k), performance.now() + capMs);
    const t = res.telemetry;
    if (first) {
      if (!t.complete) capped++;
      cold.push(t.complete ? t.timeMs : capMs);
      coldExpanded.push(t.expanded);
      classesSum += t.columnClasses;
      hits += t.memoHits;
      lookups += t.memoLookups;
      fill.push(solver.memoFilled());
      if (!t.complete) break;
      first = false;
    } else {
      warm.push(t.timeMs);
    }
    let bi = 0;
    for (let i = 1; i < k; i++) if (res.values[i]! > res.values[bi]!) bi = i;
    compactApply(s, r, moveHold(buf[bi]!), moveTarget(buf[bi]!), cr);
    if (STEP.gameOver || s.n === 0) break;
    // draw the next card uniformly from the remaining deck
    let pick = Math.floor(rng() * s.n);
    r = 0;
    for (let q = 0; q < NR; q++) {
      if (pick < s.deck[q]!) {
        r = q;
        break;
      }
      pick -= s.deck[q]!;
    }
    s.deck[r]!--;
    s.n--;
  }
}
  console.log(`  pass ${pass}: ${(performance.now() - passStart).toFixed(0)} ms for ${positions.length} endgames`);
}
const stat = (xs: number[]) => {
  const v = [...xs].sort((a, b) => a - b);
  const q = (pp: number) => v[Math.min(v.length - 1, Math.floor(pp * v.length))]!;
  return { mean: v.reduce((a, b) => a + b, 0) / Math.max(1, v.length), median: q(0.5), p90: q(0.9), p95: q(0.95), p99: q(0.99), max: v[v.length - 1] ?? 0 };
};
const f = (x: number) => (x < 10 ? x.toFixed(2) : x.toFixed(0));
const c = stat(cold);
const w = stat(warm);
const e = stat(coldExpanded);
const fl = stat(fill);
const solver0 = new EndgameSolver(cr, { memoSizeLog2: memoLog2 });
console.log(`\nexact endgame solver · ${cards} cards remaining · ${positions.length} real positions · memo 2^${memoLog2} entries = ${(solver0.memoBytes() / 1048576).toFixed(0)} MB`);
console.log(`  COLD solve (first endgame decision)   mean ${f(c.mean)} ms · median ${f(c.median)} · p90 ${f(c.p90)} · p95 ${f(c.p95)} · max ${f(c.max)}${capped ? ` · ${capped} hit the ${capMs} ms cap` : ''}`);
console.log(`  WARM solve (later endgame decisions)  mean ${f(w.mean)} ms · median ${f(w.median)} · p90 ${f(w.p90)} · p99 ${f(w.p99)} · max ${f(w.max)}   (${warm.length} decisions)`);
console.log(`  states expanded (cold)  mean ${Math.round(e.mean).toLocaleString('en-US')} · median ${e.median.toLocaleString('en-US')} · max ${e.max.toLocaleString('en-US')}`);
console.log(`  memo entries used       mean ${Math.round(fl.mean).toLocaleString('en-US')} · max ${fl.max.toLocaleString('en-US')} of ${solver0.memoCapacity.toLocaleString('en-US')}`);
console.log(`  memo hit rate (cold) ${((100 * hits) / Math.max(1, lookups)).toFixed(1)} % · column equivalence classes ≈ ${(classesSum / positions.length).toFixed(0)}`);
console.log(`  share of cold solves ≤ 10 / 25 / 50 / 100 / 250 ms: ${[10, 25, 50, 100, 250].map((t) => `${((100 * cold.filter((x) => x <= t).length) / cold.length).toFixed(0)}%`).join(' / ')}`);
