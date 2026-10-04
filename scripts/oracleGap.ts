/**
 * ORACLE GAP (phase 4, part 29): how much does the live engine still leave on the table, and where?
 *
 *   npx tsx scripts/oracleGap.ts --engine p4 --games 60 --ref-nodes 250000 [--start 45000]
 *
 *  · last 10 cards  : the engine is exact there (its regret is measured exactly by scripts/regretP4.ts).
 *  · 11+ cards      : no exact oracle exists (the state space is too large), so the reference is the SAME
 *                     search with a ~30 × larger node budget, no root pruning and every STAY at the first two
 *                     plies. That is a LOWER BOUND on the true gap: the reference still shares the value
 *                     model's blind spots, it only removes the search-depth error.
 * Decisions are bucketed by game phase and by what the position is about.
 */
import { F_BUST, F_CLEARS, F_T5, F_T521, F_T777, RANK_STRIDE } from '../src/engine/columnTable';
import { compactApply, createCompactState, enumerateMoves, moveHold, moveTarget, STEP } from '../src/engine/compactGame';
import { stateVars } from '../src/engine/dynamicMode';
import { resetCompactForNewGame } from '../src/engine/simulator';
import { createSearchV2, type SearchConfig } from '../src/engine/strategyEngineV2';
import { loadValueModel } from '../src/engine/valueModel';
import { DECK_SETS } from '../src/training/seeds';
import { arg } from './simulate';
import { chooserFor, deckOf, engineSpec, REAL_RULES } from './engines';

const engineName = arg('engine', 'p4')!;
const games = Number(arg('games', '60'));
const refNodes = Number(arg('ref-nodes', '250000'));
const start = Number(arg('start', '45000'));

const spec = engineSpec(engineName);
const { choose, ctx } = chooserFor(spec);
const cr = ctx.cr;
const T = cr.table;
const refCfg: SearchConfig = { ...(spec.search as SearchConfig), nodeBudget: refNodes, tacticalBudgetFactor: 1, rootPruneKeep: 99, rootPruneMargin: 1e9, confidence: undefined, pruneDominatedStays: true, innerHoldsMaxPly: 2, endgame: undefined };
const ref = createSearchV2(loadValueModel(spec.model!), cr, refCfg);

interface Bucket {
  n: number;
  regret: number;
  mistakes: number;
}
const mk = (): Bucket => ({ n: 0, regret: 0, mistakes: 0 });
const phases: Record<string, Bucket> = { 'early  (37–52 cards left)': mk(), 'middle (21–36)': mk(), 'late   (11–20)': mk() };
const types: Record<string, Bucket> = { STAY: mk(), 'active streak': mk(), 'special hand': mk(), 'Perfect protection': mk(), 'chain firing (2+ armed)': mk(), 'building / flexibility': mk() };
const perGame: number[] = [];
const s = createCompactState(4);
const buf = new Int32Array(64);
const t0 = performance.now();
for (let g = 0; g < games; g++) {
  const order = deckOf(DECK_SETS.VALIDATION.seed, start + g);
  resetCompactForNewGame(s, REAL_RULES);
  let total = 0;
  for (let i = 0; i < order.length; i++) {
    const r = order[i]!;
    s.deck[r]!--;
    s.n--;
    const m = choose(s, r);
    if (s.n + 1 >= 11) {
      const k = enumerateMoves(s, r, 3, cr, buf); // without the provably dominated STAYs (the reference must not be credited for preferring one)
      if (k > 1) {
        const res = ref.search(s, r, buf.subarray(0, k), Infinity, refNodes);
        let bi = 0;
        let mi = -1;
        for (let j = 0; j < k; j++) {
          if (res.values[j]! > res.values[bi]!) bi = j;
          if (buf[j] === m) mi = j;
        }
        if (mi >= 0 && res.telemetry.depth >= 2) {
          const regret = Math.max(0, res.values[bi]! - res.values[mi]!);
          total += regret;
          const n1 = s.n + 1;
          const ph = phases[n1 >= 37 ? 'early  (37–52 cards left)' : n1 >= 21 ? 'middle (21–36)' : 'late   (11–20)']!;
          const v = stateVars(s, cr);
          let premium = false;
          let allBust = true;
          for (let c = 0; c < 4; c++) {
            const f = T.flags[s.cols[c]! * RANK_STRIDE + r]!;
            if (!(f & F_BUST)) allBust = false;
            if (!(f & F_BUST) && f & F_CLEARS && f & (F_T5 | F_T521 | F_T777)) premium = true;
          }
          const ty =
            moveHold(m) >= 0 || moveHold(buf[bi]!) >= 0
              ? types.STAY!
              : premium || v.premiumArmed > 0
                ? types['special hand']!
                : v.perfectAlive && (allBust || v.pStuck >= 0.08)
                  ? types['Perfect protection']!
                  : s.streak > 0
                    ? types['active streak']!
                    : v.armedLanes >= 2
                      ? types['chain firing (2+ armed)']!
                      : types['building / flexibility']!;
          for (const b of [ph, ty]) {
            b.n++;
            b.regret += regret;
            if (regret > 0.5) b.mistakes++;
          }
        }
      }
    }
    compactApply(s, r, moveHold(m), moveTarget(m), cr);
    if (STEP.gameOver) break;
  }
  perGame.push(total);
  if ((g + 1) % 10 === 0) console.log(`  … ${g + 1}/${games} games (${((performance.now() - t0) / 1000).toFixed(0)} s)`);
}
const mean = perGame.reduce((a, b) => a + b, 0) / perGame.length;
const sd = Math.sqrt(perGame.reduce((a, x) => a + (x - mean) ** 2, 0) / perGame.length);
console.log(`\nORACLE GAP (search-depth part, 11+ cards) · engine ${spec.label} · ${games} VALIDATION games · reference ${refNodes.toLocaleString('en-US')} nodes`);
console.log(`  per game: ${mean.toFixed(1)} ± ${((1.96 * sd) / Math.sqrt(perGame.length)).toFixed(1)} points (lower bound on the true gap – see header)\n`);
const row = (name: string, b: Bucket) =>
  `  ${name.padEnd(30)} decisions/game ${(b.n / games).toFixed(1).padStart(5)}  avg regret ${(b.regret / Math.max(1, b.n)).toFixed(1).padStart(6)}  mistakes ${((100 * b.mistakes) / Math.max(1, b.n)).toFixed(1).padStart(5)} %  points/game ${(b.regret / games).toFixed(1).padStart(6)}`;
console.log('  by game phase:');
for (const [k, b] of Object.entries(phases)) console.log(row(k, b));
console.log('  by decision type:');
for (const [k, b] of Object.entries(types)) console.log(row(k, b));
