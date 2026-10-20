/**
 * PROBE for luck-corrected rollouts (labels.ts rolloutReturnsCV): on N decisions from a dataset's VALIDATION games,
 * K shared futures per action, measure on the SAME trajectories: paired SE of the difference between the first two
 * actions (raw vs corrected), the mean correction per action (must be ≈ 0: unbiasedness check), and the cost.
 *   npx tsx maze/scripts/probeCV.ts --data maze/data/gen-v3 --n 30 --K 32 --model maze-lin-v1c [--H 6]
 */
import { performance } from 'node:perf_hooks';
import { createCompactState, getCompactRules } from '../../src/engine/compactGame';
import { loadValueModel } from '../../src/engine/valueModel';
import { GAME_RULES } from '../../src/config/gameRules';
import { STRATEGY_MODELS } from '../../src/strategies/index';
import { makeContPolicy, rolloutReturnsCV } from '../src/labels';
import { readSamples, splitOf } from '../src/dataset';

const arg = (k: string, d: string) => (process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1]! : d);
const cr = getCompactRules(GAME_RULES);
const vm = loadValueModel(STRATEGY_MODELS[arg('model', 'maze-lin-v1c')]!);
const policy = makeContPolicy(vm, cr, Number(arg('contNodes', '800')));
const N = Number(arg('n', '30'));
const K = Number(arg('K', '32'));
const H = Number(arg('H', 'Infinity'));
const minCards = Number(arg('minCards', '13'));
const picked = [];
for (const s of readSamples(arg('data', 'maze/data/gen-v3').split(','))) {
  if (splitOf(s.game) !== 'val' || s.state.n < minCards || s.actions.length < 2) continue;
  picked.push(s);
  if (picked.length >= N) break;
}
const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;
const sd = (x: number[]) => { const m = mean(x); return Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / (x.length - 1)); };
const ratios: number[] = [];
const corrZ: number[] = [];
let tRaw = 0;
for (const smp of picked) {
  const st = smp.state;
  const s = createCompactState(4);
  s.cols.set(st.cols); s.deck.fill(0); for (let r = 0; r < 10; r++) s.deck[r] = st.deck[r]!;
  s.n = st.n; s.holds = st.holds; s.holdsUsed = st.holdsUsed; s.busts = st.busts; s.streak = st.streak; s.score = st.score;
  const moves = smp.actions.slice(0, 2).map((a) => a.move);
  const t0 = performance.now();
  const { raw, cv } = rolloutReturnsCV(s, st.card, moves, K, 777 + smp.game * 31 + smp.cardIndex, policy, vm, cr, H, Number.isFinite(H) ? vm : undefined);
  tRaw += performance.now() - t0;
  const dRaw = raw[1]!.map((x, k) => x - raw[0]![k]!);
  const dCv = cv[1]!.map((x, k) => x - cv[0]![k]!);
  const seR = sd(dRaw) / Math.sqrt(K), seC = sd(dCv) / Math.sqrt(K);
  ratios.push((seR / Math.max(seC, 1e-9)) ** 2);
  for (let a = 0; a < 2; a++) { const corr = raw[a]!.map((x, k) => x - cv[a]![k]!); corrZ.push(mean(corr) / (sd(corr) / Math.sqrt(K))); }
  console.log(`${smp.id} n ${st.n}: paired SE raw ${seR.toFixed(0)} → corrected ${seC.toFixed(0)} · diff raw ${mean(dRaw).toFixed(0)} cv ${mean(dCv).toFixed(0)} · single-action SE raw ${(sd(raw[0]!) / Math.sqrt(K)).toFixed(0)} cv ${(sd(cv[0]!) / Math.sqrt(K)).toFixed(0)}`);
}
ratios.sort((a, b) => a - b);
console.log(`\n${picked.length} decisions, K ${K}${Number.isFinite(H) ? `, H ${H}` : ' (full rollouts)'}: variance ratio raw/corrected of the paired difference – median ${ratios[ratios.length >> 1]!.toFixed(2)}, mean ${mean(ratios).toFixed(2)} · `
  + `mean correction z-score ${mean(corrZ).toFixed(2)} (sd ${sd(corrZ).toFixed(2)}; ≈ N(0,1) if unbiased) · ${(tRaw / picked.length / 1000).toFixed(1)} s per decision`);
