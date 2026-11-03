/**
 * NOISE PROBE: full-length rollout labels vs TRUNCATED rollouts (h cards of π_c, then the value of the reached position:
 * exact when ≤ exactN cards remain and the solve finishes, else the production model's estimate). Same states, same
 * futures (CRN), same K. Reports the paired standard error of the top-2 move difference.
 *   npx tsx maze/scripts/probeTruncated.ts --data maze/data/gen-v2 --samples 40 --h 6 --K 12
 */
import { createRng } from '../../src/engine/cards';
import { compactApply, copyCompact, createCompactState, getCompactRules, moveHold, moveTarget, STEP, type CompactState } from '../../src/engine/compactGame';
import { loadValueModel, modelFuture } from '../../src/engine/valueModel';
import { GAME_RULES } from '../../src/config/gameRules';
import { MODEL } from '../../src/strategies/generated/streak-full-v2';
import { makeContPolicy, sampleFuture } from '../src/labels';
import { primaryTargets, readSamples } from '../src/dataset';

const arg = (k: string, d: string) => (process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1]! : d);
const cr = getCompactRules(GAME_RULES);
const vm = loadValueModel(MODEL);
const cont = makeContPolicy(vm, cr, 800);
const H = Number(arg('h', '6'));
const K = Number(arg('K', '12'));

export function truncatedReturns(s: CompactState, r: number, moves: number[], K: number, H: number, seed: number): number[][] {
  const rng = createRng(seed);
  const futures = Array.from({ length: K }, () => sampleFuture(s.deck, rng));
  const w = createCompactState(4);
  return moves.map((m) => {
    const row: number[] = [];
    for (let k = 0; k < K; k++) {
      cont.reset();
      copyCompact(s, w);
      const start = w.score;
      compactApply(w, r, moveHold(m), moveTarget(m), cr);
      let over = STEP.gameOver;
      for (let j = 0; j < H && !over; j++) {
        const c = futures[k]![j]!;
        w.deck[c]!--;
        w.n--;
        const mv = cont.search.chooseForSimulation(w, c);
        compactApply(w, c, moveHold(mv), moveTarget(mv), cr);
        over = STEP.gameOver;
      }
      const tail = over ? 0 : modelFuture(vm, w.cols, w.deck, w.n, w.holds, w.busts, w.streak, w.score, cr);
      row.push(w.score - start + tail);
    }
    return row;
  });
}

const stats = (rows: number[][], a: number, b: number) => {
  const d = rows[a]!.map((x, k) => x - rows[b]![k]!);
  const m = d.reduce((p, q) => p + q, 0) / d.length;
  return Math.sqrt(d.reduce((p, q) => p + (q - m) ** 2, 0) / (d.length - 1) / d.length);
};
const full: number[] = [];
const trunc: number[] = [];
let n = 0;
const want = Number(arg('samples', '40'));
for (const smp of readSamples(arg('data', 'maze/data/gen-v2').split(','))) {
  const t = primaryTargets(smp);
  if (!t || t.kind !== 'rollout' || smp.actions.length < 2 || smp.state.n < 14) continue;
  const s = createCompactState(4);
  s.cols.set(smp.state.cols);
  for (let i = 0; i < 10; i++) s.deck[i] = smp.state.deck[i]!;
  s.n = smp.state.n;
  s.holds = smp.state.holds;
  s.holdsUsed = smp.state.holdsUsed;
  s.busts = smp.state.busts;
  s.streak = smp.state.streak;
  s.score = smp.state.score;
  const idx = t.q.map((_, i) => i).sort((x, y) => t.q[y]! - t.q[x]!);
  const moves = [smp.actions[idx[0]!]!.move, smp.actions[idx[1]!]!.move];
  const rows = truncatedReturns(s, smp.state.card, moves, K, H, 1234 + n);
  full.push(Math.sqrt(t.pairedVar![idx[0]!]![idx[1]!]!));
  trunc.push(stats(rows, 0, 1));
  if (++n >= want) break;
}
const med = (x: number[]) => [...x].sort((p, q) => p - q)[Math.floor(x.length / 2)]!;
console.log(`${n} decisions (≥ 14 cards left), K ${K}: paired SE of the top-2 difference – full rollouts median ${med(full).toFixed(0)} · truncated h=${H} + model tail median ${med(trunc).toFixed(0)}`);
