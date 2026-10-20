/**
 * Export training rows (one per (sample, non-terminal action)) for offline diagnostics in Python:
 *   <out>.f32  – Float32 rows of [sample, game, split(0 train / 1 val), kind(0 exact, 1 rollout, 2 trunc, 3 trunc-cv, 4 rollout-cv), phase,
 *                cardsLeftAfter, action, y = label future value (q − reward), varQ, pred base model, pred model 2,
 *                lanesInputs…(4×12 canonical lane slots, valueNet layout), features…(nf)]
 *   <out>.json – column names, models, counts
 *   npx tsx maze/scripts/exportRows.ts --data maze/data/gen-v2,maze/data/gen-v3 --models streak-full-v2,maze-lin-v1c --out <scratch>/rows
 * Predictions use the app's own `modelFuture` (the value the search sees at a leaf).
 */
import { writeFileSync } from 'node:fs';
import { getCompactRules } from '../../src/engine/compactGame';
import { loadValueModel, modelFuture } from '../../src/engine/valueModel';
import { canonicalLanes, laneInputs, NET_BASE_FEATURES, NET_INPUTS, NET_MAX_LANES, NET_SLOT_FEATURES } from '../../src/engine/valueNet';
import { GAME_RULES } from '../../src/config/gameRules';
import { STRATEGY_MODELS } from '../../src/strategies/index';
import { phaseOf } from '../../src/engine/features';
import { postFeatures, primaryTargets, readSamples, splitOf } from '../src/dataset';

const arg = (k: string, d?: string) => (process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1] : d);
const cr = getCompactRules(GAME_RULES);
const nf = Number(arg('nf', '103'));
const models = arg('models', 'streak-full-v2,maze-lin-v1c')!.split(',').map((n) => ({ n, m: loadValueModel(STRATEGY_MODELS[n]!) }));
const NL = NET_MAX_LANES * NET_SLOT_FEATURES;
const head = ['sample', 'game', 'split', 'kind', 'phase', 'n', 'action', 'y', 'varQ', ...models.map((x) => `pred:${x.n}`)];
const width = head.length + NL + nf;
const rows: number[] = [];
const cols = new Int32Array(4);
const deck = new Int32Array(16);
const netIn = new Float64Array(NET_INPUTS);
const canon = new Int32Array(4);
let si = 0;
for (const s of readSamples(arg('data')!.split(','))) {
  const t = primaryTargets(s);
  if (!t) continue;
  const kind = ({ exact: 0, rollout: 1, trunc: 2, 'trunc-cv': 3, 'rollout-cv': 4 } as Record<string, number>)[t.kind] ?? 9;
  s.actions.forEach((a, i) => {
    if (a.gameOver) return;
    const p = a.post;
    for (let c = 0; c < 4; c++) cols[c] = p.cols[c]!;
    deck.fill(0);
    for (let r = 0; r < 10; r++) deck[r] = p.deck[r]!;
    const preds = models.map((x) => modelFuture(x.m, cols, deck, p.n, p.holds, p.busts, p.streak, p.score, cr));
    canonicalLanes(cols, cr.table, canon);
    laneInputs(canon, deck, p.n, p.streak, cr, netIn);
    const lanes = Array.from(netIn.subarray(NET_BASE_FEATURES, NET_BASE_FEATURES + NL));
    rows.push(si, s.game, splitOf(s.game) === 'val' ? 1 : 0, kind, phaseOf(p.n), p.n, i, t.q[i]! - a.reward, t.varQ[i]!, ...preds, ...lanes, ...postFeatures(p, nf));
  });
  si++;
}
const out = arg('out')!;
writeFileSync(`${out}.f32`, Buffer.from(new Float32Array(rows).buffer));
writeFileSync(`${out}.json`, JSON.stringify({ columns: [...head, ...Array.from({ length: NL }, (_, k) => `lane${k}`), ...Array.from({ length: nf }, (_, k) => `f${k}`)], width, rows: rows.length / width, samples: si }, null, 1));
console.log(`${rows.length / width} rows from ${si} samples → ${out}.f32 (width ${width})`);
