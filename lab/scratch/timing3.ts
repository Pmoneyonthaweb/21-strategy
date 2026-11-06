import { BASELINE, HOLD_RESET } from '../research/candidates';
import { playDeck } from '../research/play';
for (const spec of [BASELINE, HOLD_RESET, BASELINE, HOLD_RESET]) {
  const rec = playDeck(spec, 2111010, 0, false);
  console.log(spec.id, 'score', rec.result.score, 'elapsed', rec.elapsedMs.toFixed(0), 'policy', rec.policyMs.toFixed(0), 'decisions', rec.decisionMs.length, 'p50', [...rec.decisionMs].sort((a,b)=>a-b)[Math.floor(rec.decisionMs.length/2)]!.toFixed(1), 'max', Math.max(...rec.decisionMs).toFixed(0), 'exact', rec.result.decisionUs);
}
