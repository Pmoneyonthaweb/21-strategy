import { BASELINE, HOLD_RESET, HOLD_ANY, PURE_MEAN_ENDGAME, DEEP_SEARCH } from '../research/candidates';
import { playDeck } from '../research/play';
for (const spec of [BASELINE, HOLD_RESET, HOLD_ANY, PURE_MEAN_ENDGAME, DEEP_SEARCH]) {
  const t0 = performance.now();
  const rec = playDeck(spec, 2111010, 1, false);
  console.log(spec.id, 'score', rec.result.score, 'busts', rec.result.busts, 'holds', rec.result.holdsUsed, 'switches', rec.telemetry.switches, 'ms', (performance.now()-t0).toFixed(0), 'replay', rec.replayVerified);
}
