import { runDiagnosis } from '../research/diagnose';
import { BASELINE } from '../research/candidates';
const t0 = performance.now();
const r = runDiagnosis({ deckSet: { role: 'discovery', seed: 2111011, startIndex: 0, count: 6 }, candidate: BASELINE, rollouts: 24, every: 1, outDir: 'lab/scratch/diag-full' });
console.log('games', r.games, 'decisions', r.decisions, 'analysed', r.analysedDecisions, 'ms', (performance.now()-t0).toFixed(0));
console.log('base mean', r.baseStats.mean.toFixed(0), 'sd', r.baseStats.sd.toFixed(0));
for (const p of r.patterns) console.log(p.id, 'n', p.decisions, 'games', p.games, 'meanRegret', p.meanRegret.toFixed(0), 'impact/g', p.impactPerGame.toFixed(1), 'CI', p.impactLower.toFixed(1), p.impactUpper.toFixed(1), p.evidence);
console.log('observed', JSON.stringify(r.observed));
for (const e of r.all.slice(0,12)) console.log(e.index, e.turn, 'left', e.cardsLeft, 'rank', e.rank, 'score', e.score, 'streak', e.streak, 'regret', e.regret.toFixed(0), 'lower', e.regretLower.toFixed(0), '|', e.chosenLabel, '=>', e.bestLabel, '|', JSON.stringify(e.columns));
