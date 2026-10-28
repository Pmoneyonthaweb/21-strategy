/**
 * WORKER 5 — TIMING-ONLY probe (sizes the study; produces no selection evidence).
 *
 *   node --import tsx maze/scripts/worker5Probe.ts
 *
 * Seed 9900001 is excluded from every worker-5 study range. This script only measures:
 *  - cost of one deterministic B / 2x / 4x decision at early, middle and late card indices,
 *  - endgame states expanded per decision (from SearchV2.endgameStats),
 *  - cost of `rolloutReturns` (all legal moves, K shared futures) at the same stages.
 */
import { createRng, deriveSeed, shuffledDeckIndices } from '../../src/engine/cards';
import { compactApply, createCompactState, enumerateMoves, getCompactRules, moveHold, moveTarget, STEP } from '../../src/engine/compactGame';
import { createSearchV2, OPTIMAL_SIM_SEARCH } from '../../src/engine/strategyEngineV2';
import { loadValueModel } from '../../src/engine/valueModel';
import { GAME_RULES } from '../../src/config/gameRules';
import { STRATEGY_MODELS } from '../../src/strategies/index';
import { makeContPolicy, rolloutReturns } from '../src/labels';

const SEED = 9_900_001;
const IDX = [6, 22, 36] as const;
const GAMES = 3;
const ARMS = [
  ['B', 8000],
  ['2x', 16000],
  ['4x', 32000],
] as const;

const cr = getCompactRules(GAME_RULES);
const vm = loadValueModel(STRATEGY_MODELS['maze-lin-v1c']!);
const policy = makeContPolicy(vm, cr, 800);
const bufs: Record<string, Int32Array> = { B: new Int32Array(64), '2x': new Int32Array(64), '4x': new Int32Array(64) };

const t = (f: () => void) => {
  const a = performance.now();
  f();
  return performance.now() - a;
};

for (const cardIndex of IDX) {
  const order = shuffledDeckIndices(createRng(deriveSeed(SEED, 0)), GAME_RULES);
  const s = createCompactState(4);
  for (let r = 0; r < 10; r++) { s.deck[r] = GAME_RULES.deckComposition[r]!; s.n += s.deck[r]!; }
  s.holds = GAME_RULES.maxHolds;
  policy.reset();
  for (let i = 0; i < cardIndex; i++) {
    const card = order[i]!;
    s.deck[card]!--; s.n--;
    const mv = policy.search.chooseForSimulation(s, card);
    compactApply(s, card, moveHold(mv), moveTarget(mv), cr);
    if (STEP.gameOver) break;
  }
  const card = order[cardIndex]!;
  s.deck[card]!--; s.n--;
  const legal = enumerateMoves(s, card, 1, cr, bufs.B!);
  const moves = Array.from(bufs.B!.subarray(0, legal));
  console.log(`\ncard ${cardIndex} · n=${s.n} to come · score ${s.score} · legal moves ${legal}`);
  for (const [name, nodes] of ARMS) {
    const search = createSearchV2(vm, cr, { ...OPTIMAL_SIM_SEARCH, nodeBudget: nodes });
    const a = performance.now();
    const mv = search.chooseForSimulation(s, card);
    const ms = performance.now() - a;
    const values = search.rootValuesForSimulation(s, card, moves);
    const ms2 = performance.now() - a;
    console.log(`  ${name.padEnd(2)} nodes ${nodes}: choose ${ms.toFixed(1)} ms · choose+values ${ms2.toFixed(1)} ms · endgame states ${search.endgameStats.expanded} · value ${values ? 'yes' : 'no'} · move ${mv}`);
  }
  // rollout cost: all legal moves, K = 8 shared futures
  const K = 8;
  for (const k of [8]) {
    const a = performance.now();
    const rows = rolloutReturns(s, card, moves, k, 1234567 + cardIndex, policy, cr);
    const ms = performance.now() - a;
    const mean = rows.map((r) => r.reduce((x, y) => x + y, 0) / r.length);
    console.log(`  K=${k} × ${moves.length} moves: ${ms.toFixed(0)} ms (${(ms / (k * moves.length)).toFixed(1)} ms per trajectory) · row means ${mean.map((v) => v.toFixed(0)).join(',')}`);
  }
  void K;
}

// ---- effective node budget of the reallocation arm vs B, on 10 games × the same 3 indices --------------------------
const REALLOG = [8000, 4000] as const;
const stats = REALLOG.map(() => ({ nodes: [] as number[], expanded: [] as number[], ms: [] as number[] }));
for (let game = 0; game < 10; game++) {
  const order = shuffledDeckIndices(createRng(deriveSeed(SEED, game)), GAME_RULES);
  const s = createCompactState(4);
  for (let r = 0; r < 10; r++) { s.deck[r] = GAME_RULES.deckComposition[r]!; s.n += s.deck[r]!; }
  s.holds = GAME_RULES.maxHolds;
  policy.reset();
  for (let i = 0; i <= IDX[2]; i++) {
    const card = order[i]!;
    if (IDX.includes(i as (typeof IDX)[number])) {
      s.deck[card]!--; s.n--;
      const buf = new Int32Array(64);
      const legal = enumerateMoves(s, card, 1, cr, buf);
      const moves = Array.from(buf.subarray(0, legal));
      for (let a = 0; a < REALLOG.length; a++) {
        const cfg = a === 0 ? { ...OPTIMAL_SIM_SEARCH } : { ...OPTIMAL_SIM_SEARCH, nodeBudget: REALLOG[a]!, lateBoost: { cards: 18, factor: 4 } };
        const search = createSearchV2(vm, cr, cfg);
        const t0 = performance.now();
        const res = search.search(s, card, moves, Infinity);
        stats[a]!.nodes.push(res.telemetry.nodes);
        stats[a]!.expanded.push(res.telemetry.endgameExpanded ?? 0);
        stats[a]!.ms.push(performance.now() - t0);
      }
      s.deck[card]!++;
      s.n++;
    }
    s.deck[card]!--; s.n--;
    const mv = policy.search.chooseForSimulation(s, card);
    compactApply(s, card, moveHold(mv), moveTarget(mv), cr);
    if (STEP.gameOver) break;
  }
}
const avg = (xs: number[]) => xs.reduce((x, y) => x + y, 0) / xs.length;
for (let a = 0; a < REALLOG.length; a++) {
  const st = stats[a]!;
  console.log(`node accounting ${a === 0 ? 'B (8000)' : 'R (4000 + late 18×4)'}: ${st.nodes.length} decisions · mean nodes ${avg(st.nodes).toFixed(0)} · mean ${avg(st.ms).toFixed(1)} ms · p95 ${[...st.ms].sort((x, y) => x - y)[Math.floor(0.95 * (st.ms.length - 1))]!.toFixed(1)} ms`);
}
