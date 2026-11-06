import { BASELINE, HOLD_RESET, PURE_MEAN_ENDGAME } from '../research/candidates';
import { playDeck } from '../research/play';
for (const spec of [BASELINE, HOLD_RESET, PURE_MEAN_ENDGAME]) {
  const t0 = performance.now();
  const rec = playDeck(spec, 2111010, 0, false);
  console.log(spec.id, 'score', rec.result.score, 'busts', rec.result.busts, 'holds', rec.result.holdsUsed, 'replay', rec.replayVerified, 'switches', rec.telemetry.switches, 'nearTies', rec.telemetry.nearTies, 'ms', (performance.now()-t0).toFixed(0));
}
