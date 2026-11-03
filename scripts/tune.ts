/**
 * Strategy weight tuner (coordinate descent with paired decks).
 *
 *   npm run tune -- --games 20000 --rounds 3 --policy fast --out tuned.json
 *   npm run tune -- --policy expectimax --depth 1 --games 4000
 *
 * Every candidate is evaluated on EXACTLY the same decks (same seed), so the
 * comparison is paired and low-noise. The final weights are re-validated on a
 * fresh seed to detect overfitting. Objective:
 *     mean final score + perfectWeight × 1000 × perfect-run rate
 */
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { runParallel } from './simulate';
import { finalizeStats, rateAtLeast, type PolicyId, type SimStats } from '../src/engine/simulator';
import { cloneWeights, parseWeights, STRATEGY_WEIGHTS, type StrategyWeights } from '../src/config/strategyWeights';
import { getParam, paramLabel as label, setParam as set, TUNABLE_PARAMS as PARAMS } from '../src/engine/tuning';
import { DECK_SETS } from '../src/training/seeds';

function arg(name: string, def?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}

const games = Number(arg('games', '20000'));
const rounds = Number(arg('rounds', '3'));
const policy = (arg('policy', 'fast') as PolicyId) ?? 'fast';
const depth = Number(arg('depth', '1'));
// Tuning happens on the TRAIN deck set only (validation / test decks are never touched here).
const seed = Number(arg('seed', String(DECK_SETS.TRAIN.seed + 17)));
const perfectWeight = Number(arg('perfect-weight', '0.25'));
const threads = Number(arg('threads', String(Math.max(1, availableParallelism() - 1))));
const out = arg('out', 'sim-results/tuned-weights.json')!;
const start = arg('weights');

const get = getParam;

/**
 * Objective (not the single highest score): average score + a premium for perfect completion +
 * a premium for clearing 9,000 + half the median, so strategies that occasionally spike but
 * regularly bust lose.
 */
const nineKWeight = Number(arg('ninek-weight', '600'));
const medianWeight = Number(arg('median-weight', '0.5'));
async function evaluate(w: StrategyWeights, s = seed, n = games): Promise<{ obj: number; stats: SimStats }> {
  const acc = await runParallel({ games: n, seed: s, policy, depth, weights: w }, threads);
  const stats = finalizeStats(acc);
  const obj = stats.meanScore + medianWeight * stats.medianScore + perfectWeight * 1000 * stats.perfectRate + nineKWeight * rateAtLeast(stats, 9000);
  return { obj, stats };
}

const fmt = (st: SimStats) =>
  `mean ${st.meanScore.toFixed(1)}  median ${st.medianScore}  ≥9k ${(rateAtLeast(st, 9000) * 100).toFixed(1)}%  perfect ${(st.perfectRate * 100).toFixed(2)}%  streak ${st.composition.streak.toFixed(0)}  busts ${st.avgBusts.toFixed(3)}  holds ${st.avgHoldsUsed.toFixed(2)}`;

let best = start ? parseWeights(JSON.parse(readFileSync(start, 'utf8'))) : cloneWeights(STRATEGY_WEIGHTS);
let bestEval = await evaluate(best);
console.log(`[start] obj ${bestEval.obj.toFixed(1)}  ${fmt(bestEval.stats)}`);
const steps = new Map<string, number>(PARAMS.map((p) => [label(p), p.step]));
mkdirSync('sim-results', { recursive: true });

for (let round = 1; round <= rounds; round++) {
  let improved = 0;
  for (const p of PARAMS) {
    const step = steps.get(label(p))!;
    const base = get(best, p);
    let accepted = false;
    for (const dir of [1, -1]) {
      const cand = set(best, p, base + dir * step);
      if (get(cand, p) === base) continue;
      const e = await evaluate(cand);
      if (e.obj > bestEval.obj + 0.5) {
        best = cand;
        bestEval = e;
        accepted = true;
        improved++;
        console.log(`[r${round}] ${label(p)} ${base} → ${get(cand, p)}   obj ${e.obj.toFixed(1)}  ${fmt(e.stats)}`);
        // Keep going in the same direction while it helps.
        for (let k = 0; k < 4; k++) {
          const cur = get(best, p);
          const c2 = set(best, p, cur + dir * step);
          if (get(c2, p) === cur) break;
          const e2 = await evaluate(c2);
          if (e2.obj > bestEval.obj + 0.5) {
            best = c2;
            bestEval = e2;
            console.log(`[r${round}]   ${label(p)} → ${get(c2, p)}   obj ${e2.obj.toFixed(1)}  ${fmt(e2.stats)}`);
          } else break;
        }
        break;
      }
    }
    if (!accepted) steps.set(label(p), step * 0.6);
    writeFileSync(out, JSON.stringify(best, null, 2));
  }
  console.log(`[round ${round} done] improvements ${improved}   obj ${bestEval.obj.toFixed(1)}  ${fmt(bestEval.stats)}`);
  if (improved === 0) break;
}

const baseVal = await evaluate(cloneWeights(STRATEGY_WEIGHTS), seed + 99991, games);
const tunedVal = await evaluate(best, seed + 99991, games);
console.log(`\n[validation on fresh decks] default: obj ${baseVal.obj.toFixed(1)}  ${fmt(baseVal.stats)}`);
console.log(`[validation on fresh decks] tuned:   obj ${tunedVal.obj.toFixed(1)}  ${fmt(tunedVal.stats)}`);
console.log(`\nSaved → ${out}`);
