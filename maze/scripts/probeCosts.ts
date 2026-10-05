/** Cost probe: seconds per game for the baseline and cheaper continuation policies; exact-solver cost by cards left. */
import { createRng, deriveSeed, shuffledDeckIndices } from '../../src/engine/cards';
import { getCompactRules, createCompactState, copyCompact, compactApply, moveHold, moveTarget, STEP } from '../../src/engine/compactGame';
import { EndgameSolver } from '../../src/engine/endgameSolver';
import { createSearchV2, OPTIMAL_SIM_SEARCH, type SearchConfig } from '../../src/engine/strategyEngineV2';
import { loadValueModel } from '../../src/engine/valueModel';
import { GAME_RULES } from '../../src/config/gameRules';
import { resetCompactForNewGame } from '../../src/engine/simulator';
import { MODEL } from '../../src/strategies/generated/streak-full-v2';

const cr = getCompactRules(GAME_RULES);
const vm = loadValueModel(MODEL);
const cfgs: Record<string, SearchConfig> = {
  optimal8: OPTIMAL_SIM_SEARCH,
  cont2000: { ...OPTIMAL_SIM_SEARCH, nodeBudget: 2000, endgameTarget: undefined, endgame: { maxCards: 10, maxExpanded: 40_000, ponderExpanded: 0 } },
  cont800: { ...OPTIMAL_SIM_SEARCH, nodeBudget: 800, endgameTarget: undefined, endgame: { maxCards: 9, maxExpanded: 20_000, ponderExpanded: 0 } },
};
const snaps: { s: ReturnType<typeof createCompactState>; n: number }[] = [];
for (const [name, cfg] of Object.entries(cfgs)) {
  const search = createSearchV2(vm, cr, cfg);
  const s = createCompactState(4);
  let total = 0;
  const t0 = performance.now();
  const G = name === 'optimal8' ? 6 : 12;
  for (let g = 0; g < G; g++) {
    const order = shuffledDeckIndices(createRng(deriveSeed(777, g)), GAME_RULES);
    resetCompactForNewGame(s, GAME_RULES);
    for (const r of order) {
      s.deck[r]!--; s.n--;
      if (name === 'optimal8' && s.n >= 9 && s.n <= 14 && snaps.length < 60) { const c = createCompactState(4); copyCompact(s, c); c.deck[r]!++; c.n++; snaps.push({ s: c, n: c.n }); }
      const m = search.chooseForSimulation(s, r);
      compactApply(s, r, moveHold(m), moveTarget(m), cr);
      if (STEP.gameOver) break;
    }
    total += s.score;
  }
  console.log(`${name}: ${((performance.now() - t0) / 1000 / G).toFixed(2)} s/game, mean ${(total / G).toFixed(0)} over ${G}`);
}
// exact chance-node value cost by cards left (fresh solver per position = cold cost)
const byN = new Map<number, number[]>();
for (const { s, n } of snaps) {
  const solver = new EndgameSolver(cr, { memoSizeLog2: 22, maxCards: 24 });
  const t0 = performance.now();
  const v = solver.stateValue(s, performance.now() + 20000);
  const ms = performance.now() - t0;
  if (!byN.has(n)) byN.set(n, []);
  byN.get(n)!.push(v === v ? ms : Infinity);
}
for (const [n, xs] of [...byN].sort((a, b) => a[0] - b[0])) {
  xs.sort((a, b) => a - b);
  console.log(`exact n=${n}: count ${xs.length} · median ${xs[Math.floor(xs.length / 2)]!.toFixed(0)} ms · max ${xs[xs.length - 1]!.toFixed(0)} ms (Infinity = not solved in 20 s)`);
}
