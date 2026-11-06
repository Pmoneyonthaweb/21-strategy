import { BASELINE, HOLD_RESET } from '../research/candidates';
import { playDeck } from '../research/play';
const never = { ...HOLD_RESET, id: 'never', params: { epsilon: 0.001 } };
for (const spec of [BASELINE, never, HOLD_RESET]) {
  const rec = playDeck(spec, 2111010, 0, false);
  const ds = [...rec.decisionMs].sort((a,b)=>a-b);
  console.log(spec.id, 'score', rec.result.score, 'elapsed', rec.elapsedMs.toFixed(0), 'switches', rec.telemetry.switches, 'p50', ds[26]!.toFixed(1), 'p95', ds[49]!.toFixed(1), 'max', Math.max(...ds).toFixed(0), 'top5', ds.slice(-5).map(x=>x.toFixed(0)).join(','));
}
