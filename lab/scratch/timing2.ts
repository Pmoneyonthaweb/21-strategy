import { BASELINE, PRODUCTION_A } from '../research/candidates';
import { playDeck } from '../research/play';
for (const spec of [BASELINE, PRODUCTION_A]) {
  const t0 = performance.now();
  const scores: number[] = [];
  for (let i = 0; i < 3; i++) { const r = playDeck(spec, 2111010, i, false); scores.push(r.result.score); }
  const ms = (performance.now() - t0) / 3;
  console.log(spec.id, scores.join(','), 'ms/game', ms.toFixed(0), 'games/hr', Math.round(3600000/ms));
}
