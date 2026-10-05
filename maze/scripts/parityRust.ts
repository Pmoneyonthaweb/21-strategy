/**
 * PARITY: the Rust maze core vs the app's own exact endgame solver (src/engine/endgameSolver.ts, safe-only, plain
 * expected score – no 9,000 target) on reachable positions sampled from real engine games.
 *   npx tsx maze/scripts/parityRust.ts [--positions 200] [--maxCards 8]
 * Exit code 1 on any mismatch > 1e-6.
 */
import { createRng, deriveSeed, shuffledDeckIndices } from '../../src/engine/cards';
import { compactApply, copyCompact, createCompactState, enumerateMoves, getCompactRules, moveHold, moveTarget, STEP } from '../../src/engine/compactGame';
import { EndgameSolver } from '../../src/engine/endgameSolver';
import { resetCompactForNewGame } from '../../src/engine/simulator';
import { createSearchV2, OPTIMAL_SIM_SEARCH } from '../../src/engine/strategyEngineV2';
import { loadValueModel } from '../../src/engine/valueModel';
import { GAME_RULES } from '../../src/config/gameRules';
import { MODEL } from '../../src/strategies/generated/streak-full-v2';
import { RustMaze, toMazeState } from '../src/contract';

const arg = (k: string, d: string) => (process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1]! : d);
const positions = Number(arg('positions', '200'));
const maxCards = Number(arg('maxCards', '8'));
const cr = getCompactRules(GAME_RULES);
const policy = createSearchV2(loadValueModel(MODEL), cr, { ...OPTIMAL_SIM_SEARCH, nodeBudget: 800, endgameTarget: undefined, endgame: { maxCards: 9, maxExpanded: 20_000, ponderExpanded: 0 } });
const rust = new RustMaze();
const s = createCompactState(4);
const buf = new Int32Array(64);
let checked = 0;
let actionsChecked = 0;
let worst = 0;
let rustMs = 0;
let tsMs = 0;
for (let g = 0; checked < positions; g++) {
  const order = shuffledDeckIndices(createRng(deriveSeed(4242, g)), GAME_RULES);
  resetCompactForNewGame(s, GAME_RULES);
  for (const r of order) {
    s.deck[r]!--;
    s.n--;
    if (s.n + 1 <= maxCards && checked < positions) {
      // decision node: every legal move's exact value
      const ts = new EndgameSolver(cr, { memoSizeLog2: 18, safeOnly: true });
      const k = enumerateMoves(s, r, 1, cr, buf);
      const moves = Array.from(buf.subarray(0, k));
      const t0 = performance.now();
      const res = ts.solve(s, r, moves);
      tsMs += performance.now() - t0;
      const t1 = performance.now();
      const rr = await rust.decision(toMazeState(s), r);
      rustMs += performance.now() - t1;
      if (rr.status !== 'exact') throw new Error(`rust incomplete/error: ${JSON.stringify(rr)}`);
      // the TS solver values every listed move (safe-only applies inside the tree; the root list is unrestricted)
      for (let i = 0; i < k; i++) {
        const h = moveHold(moves[i]!);
        const t = moveTarget(moves[i]!);
        const match = rr.actions!.find((a) => (a.hold ?? -1) === h && a.target === t);
        if (!match) continue; // a busting root move that the safe-only Rust list excludes
        const d = Math.abs(match.value - res.values[i]!);
        worst = Math.max(worst, d);
        if (d > 1e-6) {
          console.error(`MISMATCH n=${s.n} card=${r} move h${h}→t${t}: rust ${match.value} ts ${res.values[i]}`, JSON.stringify(toMazeState(s)));
          process.exit(1);
        }
        actionsChecked++;
      }
      // chance node of the same position before the card (put the card back)
      const c = createCompactState(4);
      copyCompact(s, c);
      c.deck[r]!++;
      c.n++;
      const tv = new EndgameSolver(cr, { memoSizeLog2: 18, safeOnly: true }).stateValue(c);
      const rc = await rust.chance(toMazeState(c));
      const d = Math.abs((rc.value ?? NaN) - tv);
      if (!(d <= 1e-6)) {
        console.error(`CHANCE MISMATCH n=${c.n}: rust ${rc.value} ts ${tv}`);
        process.exit(1);
      }
      checked++;
    }
    const m = policy.chooseForSimulation(s, r);
    compactApply(s, r, moveHold(m), moveTarget(m), cr);
    if (STEP.gameOver) break;
  }
}
rust.close();
console.log(`parity OK: ${checked} positions (≤ ${maxCards} cards) · ${actionsChecked} action values · worst |Δ| ${worst.toExponential(2)} · solve time rust ${rustMs.toFixed(0)} ms vs ts ${tsMs.toFixed(0)} ms (cold solvers per position on the TS side)`);
