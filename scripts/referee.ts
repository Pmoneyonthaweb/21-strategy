/**
 * Referee: compare the engine's choice with Monte-Carlo rollouts (real final
 * score, same shuffles for every candidate) on hand-picked positions.
 *
 *   npx tsx scripts/referee.ts [samples] [--weights file.json]
 */
import { readFileSync } from 'node:fs';
import type { Rank } from '../src/types/game';
import { recommendMove } from '../src/engine/strategyEngine';
import { rolloutEvaluate } from '../src/engine/simulator';
import { encodeMove } from '../src/engine/compactGame';
import { parseWeights, STRATEGY_WEIGHTS } from '../src/config/strategyWeights';
import { syntheticState } from '../src/tests/testUtils';

const samples = Number(process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 20000);
const wi = process.argv.indexOf('--weights');
const weights = wi > 0 ? parseWeights(JSON.parse(readFileSync(process.argv[wi + 1]!, 'utf8'))) : STRATEGY_WEIGHTS;

export const REFEREE_POSITIONS: { name: string; cols: string[]; card: Rank; remaining?: Partial<Record<Rank, number>> }[] = [
  { name: 'five-card now vs keep as insurance', cols: ['A,2,3,4'], card: '5' },
  { name: 'five-card now vs keep (busier board)', cols: ['A,2,3,4', 'T,6', '9'], card: '5' },
  { name: 'five-card 21 vs plain 21', cols: ['2,3,4,2', 'A'], card: 'T' },
  { name: 'three 7s', cols: ['7,7', 'T', '5'], card: '7' },
  { name: 'lone ace vs 9', cols: ['9', '6', '8'], card: 'A' },
  { name: 'T onto 10 or empty', cols: ['T', '5', '6'], card: 'T' },
  { name: 'locked board T', cols: ['T,T', 'T,9', 'T,8', 'T,7'], card: 'T' },
];

let agree = 0;
for (const p of REFEREE_POSITIONS) {
  const st = syntheticState(p.cols, { remaining: p.remaining });
  const rec = recommendMove(st, p.card, { weights });
  const cands = rec.alternatives;
  const moves = cands.map((a) => (a.move.type === 'HOLD_AND_PLAY' ? encodeMove(a.move.holdColumn, a.move.column) : encodeMove(-1, a.move.column)));
  const res = rolloutEvaluate(st, p.card, moves, samples, { weights });
  const bestMc = res.reduce((b, r, i) => (r.meanScore > res[b]!.meanScore ? i : b), 0);
  const ok = bestMc === 0 || res[0]!.meanScore >= res[bestMc]!.meanScore - res[bestMc]!.ci95;
  if (ok) agree++;
  console.log(`\n### ${p.name}: [${p.cols.join(' | ')}] + ${p.card}   ${ok ? 'AGREE' : 'DISAGREE'}`);
  cands.forEach((a, i) => {
    const r = res[i]!;
    console.log(
      `  ${(i === 0 ? '→ ' : '  ') + a.label.padEnd(22)} heuristic ${a.value.toFixed(0).padStart(6)}   rollout ${r.meanScore.toFixed(0).padStart(6)} ±${r.ci95.toFixed(0)}  perfect ${(r.perfectRate * 100).toFixed(1)}%${i === bestMc ? '  ← MC best' : ''}`,
    );
  });
}
console.log(`\nAgreement: ${agree}/${REFEREE_POSITIONS.length}`);
