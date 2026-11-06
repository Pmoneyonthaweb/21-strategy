import { play, baseline, type Candidate } from '../engine';
const seed = 20261106;
for (const model of ['streak-full-v2','maze-lin-v1c','maze-lin-v2a']) {
  const cand: Candidate = { id: model, parent: model, model, knobs: {}, method: 'baseline', hypothesis: '' };
  const t0 = performance.now();
  let total = 0, decisions = 0;
  for (let i=0;i<5;i++) { const r = play(cand, seed, i); total += r.result.score; decisions += r.decisionMs.length; }
  const ms = performance.now() - t0;
  console.log(model, 'mean', (total/5).toFixed(0), 'games', 5, 'ms/game', (ms/5).toFixed(0), 'ms/decision', (ms/decisions).toFixed(1));
}
