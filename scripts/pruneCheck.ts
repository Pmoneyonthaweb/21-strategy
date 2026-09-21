/**
 * ROOT PRUNING AFTER A MODEL CHANGE. The phase-4 root confidence (keep 4 moves within 300 points, stop when
 * the lead exceeds 300, one larger budget for close decisions) was calibrated on the old value model. This
 * checks, decision by decision, whether it throws away good moves with a given engine:
 *
 *   A  the engine's own search (pruning + early stop), its node budget
 *   B  the same search WITHOUT pruning / early stop, the same node budget
 *   R  the reference: no pruning and no depth caps, --ref-factor × the budget (default 4 ×); a decision counts
 *      only when R completes a strictly deeper iteration than B (otherwise R would just repeat B's values)
 *
 * For every decision with more than one move and more than 10 cards left (the exact solver decides the rest)
 * it reports how often A and B choose differently, and the reference value each of their choices is worth.
 * If pruning hurts, B's choices are worth more than A's under R.
 *
 *   npx tsx scripts/pruneCheck.ts --engine p5@m=optimal-lin-v1 --games 20
 */
import { createRng, deriveSeed, shuffledDeckIndices } from '../src/engine/cards';
import { compactApply, createCompactState, enumerateMoves, moveHold, moveTarget, STEP } from '../src/engine/compactGame';
import { resetCompactForNewGame } from '../src/engine/simulator';
import { createSearchV2, type SearchConfig } from '../src/engine/strategyEngineV2';
import { loadValueModel } from '../src/engine/valueModel';
import { DECK_SETS } from '../src/training/seeds';
import { arg } from './simulate';
import { chooserFor, engineSpec, REAL_RULES } from './engines';

const name = arg('engine', 'p5@m=optimal-lin-v1')!;
const games = Number(arg('games', '20'));
const start = Number(arg('start', '108000')); // inside the phase-5 selection range, not used by the selection runs
const refFactor = Number(arg('ref-factor', '4'));
const spec = engineSpec(name);
if (!spec.model || !spec.search) throw new Error('needs a value-search engine');
const { choose, ctx } = chooserFor(spec);
const cr = ctx.cr;
const budget = spec.search.nodeBudget;
const unpruned: SearchConfig = { ...spec.search, rootPruneKeep: 99, rootPruneMargin: 1e9, confidence: undefined, endgame: undefined, persistentTable: false, ponderModel: undefined };
const pruned: SearchConfig = { ...spec.search, endgame: undefined, persistentTable: false, ponderModel: undefined };
const vm = loadValueModel(spec.model);
const A = createSearchV2(vm, cr, pruned);
const B = createSearchV2(vm, cr, unpruned);
// the reference has no depth caps, so a larger budget can really search deeper; decisions where it does not
// complete a deeper iteration than B are reported separately (there it would just repeat B's values)
const Rf = createSearchV2(vm, cr, { ...unpruned, depthSchedule: [[52, 99]] });

const s = createCompactState(4);
const deck = new Uint8Array(52);
const buf = new Int32Array(64);
let decisions = 0;
let differ = 0;
let lossSum = 0; // Σ R(B's choice) − R(A's choice)
let aWorse = 0;
let bWorse = 0;
let worst = 0;
let notDeeper = 0;
const argmax = (v: ArrayLike<number>) => {
  let b = 0;
  for (let i = 1; i < v.length; i++) if (v[i]! > v[b]!) b = i;
  return b;
};
for (let g = 0; g < games; g++) {
  shuffledDeckIndices(createRng(deriveSeed(DECK_SETS.VALIDATION.seed, start + g)), REAL_RULES, deck);
  resetCompactForNewGame(s, REAL_RULES);
  for (let i = 0; i < deck.length; i++) {
    const r = deck[i]!;
    s.deck[r]!--;
    s.n--;
    const k = enumerateMoves(s, r, A.allHolds, cr, buf);
    if (k > 1 && s.n + 1 > 10) {
      const moves = buf.slice(0, k);
      const a = argmax(A.search(s, r, moves, Infinity, budget).values);
      const rb = B.search(s, r, moves, Infinity, budget);
      const b = argmax(rb.values);
      decisions++;
      if (a !== b) {
        differ++;
        const rr = Rf.search(s, r, moves, Infinity, budget * refFactor);
        if (rr.telemetry.depth <= rb.telemetry.depth) {
          notDeeper++; // no deeper opinion available for this decision
        } else {
          const ref = rr.values;
          const d = ref[b]! - ref[a]!;
          lossSum += d;
          if (d > 0.5) aWorse++;
          if (d < -0.5) bWorse++;
          worst = Math.max(worst, d);
        }
      }
    }
    const m = choose(s, r); // the game continues with the engine's own move
    compactApply(s, r, moveHold(m), moveTarget(m), cr);
    if (STEP.gameOver) break;
  }
}
console.log(
  JSON.stringify(
    {
      engine: name,
      budget,
      referenceBudget: budget * refFactor,
      games,
      decisions,
      choicesDiffer: differ,
      differButReferenceNotDeeper: notDeeper,
      differRate: +(differ / Math.max(1, decisions)).toFixed(4),
      prunedWorseUnderReference: aWorse,
      unprunedWorseUnderReference: bWorse,
      meanReferenceGainOfUnprunedPerDecision: +(lossSum / Math.max(1, decisions)).toFixed(2),
      largestSingleLoss: +worst.toFixed(1),
    },
    null,
    1,
  ),
);
