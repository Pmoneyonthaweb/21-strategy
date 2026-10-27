/** Paired diagnostic of H6 bootstrap bias versus complete continuation rollouts. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { deriveSeed } from '../../src/engine/cards';
import { createCompactState, getCompactRules } from '../../src/engine/compactGame';
import { GAME_RULES } from '../../src/config/gameRules';
import { STRATEGY_MODELS } from '../../src/strategies/index';
import { loadValueModel } from '../../src/engine/valueModel';
import { makeContPolicy, rolloutReturnsCV } from '../src/labels';

const file = process.argv[2]!;
const index = Number(process.argv[3] ?? 0);
const K = Number(process.argv[4] ?? 8);
const salt = Number(process.argv[5] ?? 0);
const lines = gunzipSync(readFileSync(file)).toString().trim().split('\n');
const x = JSON.parse(lines[index]!);
const cr = getCompactRules(GAME_RULES);
const s = createCompactState(4);
for (let i = 0; i < 4; i++) s.cols[i] = x.state.cols[i];
for (let i = 0; i < 10; i++) s.deck[i] = x.state.deck[i];
for (const f of ['n', 'holds', 'holdsUsed', 'busts', 'streak', 'score'] as const) s[f] = x.state[f];
const moves = Int32Array.from(x.actions.map((a: {move: number}) => a.move));
const vm = loadValueModel(STRATEGY_MODELS['maze-lin-v2a']!);
const cont = makeContPolicy(vm, cr, 800);
const seeds = JSON.parse(readFileSync('maze/config/seeds.json', 'utf8'));
const seed = deriveSeed(seeds.rolloutSeed.seed ^ salt, x.game * 64 + x.cardIndex);
const out: Record<string, unknown> = {id:x.id, n:s.n, actions:moves.length, K, salt};
for (const H of [6, 12, Infinity]) {
  const t = performance.now();
  const { cv } = rolloutReturnsCV(s, x.state.card, moves, K, seed, cont, vm, cr, H, Number.isFinite(H) ? vm : undefined);
  const means = cv.map((row) => row.reduce((a,b) => a+b,0)/K);
  const best = means.indexOf(Math.max(...means));
  out[Number.isFinite(H) ? `h${H}` : 'full'] = {ms:Math.round(performance.now()-t), means, best, returns:cv};
}
console.log(JSON.stringify(out));
