/**
 * SOLVED-POSITION LOOKUP: would a database of the exactly solved decisions in a maze dataset ever be hit on unseen
 * decks? Builds the set of canonical decision keys that carry an EXACT label, plays dev decks with the continuation
 * policy and counts, by cards remaining, how many decisions find their key in the database.
 *   npx tsx maze/scripts/lookupHitRate.ts --data maze/data/gen-v2 --decks maze/decks/dev-400.json --games 100
 */
import { readFileSync } from 'node:fs';
import { compactApply, createCompactState, getCompactRules, moveHold, moveTarget, STEP } from '../../src/engine/compactGame';
import { resetCompactForNewGame } from '../../src/engine/simulator';
import { loadValueModel } from '../../src/engine/valueModel';
import { GAME_RULES } from '../../src/config/gameRules';
import { MODEL } from '../../src/strategies/generated/streak-full-v2';
import { makeContPolicy } from '../src/labels';
import { readSamples } from '../src/dataset';

const arg = (k: string, d: string) => (process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1]! : d);
const db = new Set<string>();
let exactSamples = 0;
for (const s of readSamples(arg('data', 'maze/data/gen-v2').split(','))) {
  if (s.labels.some((l) => l.kind === 'exact')) {
    db.add(s.key);
    exactSamples++;
  }
}
const cr = getCompactRules(GAME_RULES);
const policy = makeContPolicy(loadValueModel(MODEL), cr, 800);
const decks = JSON.parse(readFileSync(arg('decks', 'maze/decks/dev-400.json'), 'utf8')).decks;
const games = Number(arg('games', '100'));
const seen = new Map<number, [number, number]>();
const s = createCompactState(4);
for (let g = 0; g < games; g++) {
  resetCompactForNewGame(s, GAME_RULES);
  for (const r of decks[g].ranks as number[]) {
    s.deck[r]!--;
    s.n--;
    if (s.n + 1 <= 12) {
      const key = `${Array.from(s.cols).sort((a, b) => a - b).join('.')}|${Array.from(s.deck.subarray(0, 10)).join('.')}|${s.holds}|${s.busts}|${Math.min(s.streak, 4)}|${r}`;
      const e = seen.get(s.n + 1) ?? [0, 0];
      e[0]++;
      if (db.has(key)) e[1]++;
      seen.set(s.n + 1, e);
    }
    const m = policy.search.chooseForSimulation(s, r);
    compactApply(s, r, moveHold(m), moveTarget(m), cr);
    if (STEP.gameOver) break;
  }
}
console.log(`database: ${db.size} distinct exactly-solved decisions (${exactSamples} exact samples)`);
for (const [n, [tot, hit]] of [...seen].sort((a, b) => a[0] - b[0])) console.log(`cards left ${String(n).padStart(2)}: ${hit}/${tot} decisions found in the database (${((100 * hit) / tot).toFixed(2)} %)`);
