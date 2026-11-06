import { runDiagnosis } from '../research/diagnose';
import { BASELINE } from '../research/candidates';
const t0 = performance.now();
const r = runDiagnosis({ deckSet: { role: 'discovery', seed: 2111011, startIndex: 0, count: 4 }, candidate: BASELINE, rollouts: 16, every: 2, maxDecisionsPerGame: 18, outDir: 'lab/scratch/diag-quick' });
console.log('games', r.games, 'decisions', r.decisions, 'analysed', r.analysedDecisions, 'ms', (performance.now()-t0).toFixed(0));
console.log('base mean', r.baseStats.mean.toFixed(0), 'sd', r.baseStats.sd.toFixed(0));
for (const p of r.patterns) console.log(p.id, 'n', p.decisions, 'games', p.games, 'meanRegret', p.meanRegret.toFixed(0), 'impact/g', p.impactPerGame.toFixed(1), 'CI', p.impactLower.toFixed(1), p.impactUpper.toFixed(1), p.evidence);
console.log('observed', JSON.stringify(r.observed));
