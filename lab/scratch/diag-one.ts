import { playDeck } from '../research/play';
import { analyseDecision } from '../research/analysis';
import { BASELINE } from '../research/candidates';
const rec = playDeck(BASELINE, 2111011, 0, true);
console.log('game ms', rec.elapsedMs.toFixed(0), 'score', rec.result.score);
for (const d of rec.decisions) {
  const t = performance.now();
  const a = analyseDecision(d, rec.seed, rec.index, BASELINE, { rollouts: 8, sampleSeed: 1, hindsight: rec.cards.slice(d.turn) });
  console.log(d.turn, 'left', d.state.n, 'regret', a.regret.toFixed(0), 'lower', a.regretLower.toFixed(0), 'exact', a.exact, 'ms', (performance.now()-t).toFixed(0), 'best', a.best===a.chosen);
}
