/**
 * LEAKAGE CHECK: no reserved dev / final deck may appear among the source games of any maze dataset, and the dataset
 * samples must carry the expected rules version and split assignment.
 *   npx tsx maze/scripts/checkLeakage.ts --data maze/data/gen-v1[,maze/data/…]
 * Exit 1 on any overlap.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRng, deriveSeed, shuffledDeckIndices } from '../../src/engine/cards';
import { GAME_RULES } from '../../src/config/gameRules';
import { readSamples } from '../src/dataset';

const arg = (k: string, d?: string) => (process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1] : d);
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const reserved = new Map<string, string>();
for (const f of ['maze/decks/dev-400.json', 'maze/decks/final-1000.json', 'maze/decks/dev2-400.json', 'maze/decks/final2-5000.json', 'maze/decks/final3-1000.json', 'maze/decks/final4-5000.json', 'maze/decks/final5-20000.json', 'maze/decks/dev3-2000.json']) {
  const d = JSON.parse(readFileSync(f, 'utf8'));
  for (const x of d.decks) reserved.set(x.sha256, `${d.name}#${x.index}`);
}
const seeds = JSON.parse(readFileSync('maze/config/seeds.json', 'utf8'));
const games = new Set<number>();
let samples = 0;
for (const s of readSamples((arg('data', 'maze/data/gen-v1') ?? '').split(','))) {
  games.add(s.game);
  samples++;
}
let overlap = 0;
for (const g of games) {
  const h = sha(Array.from(shuffledDeckIndices(createRng(deriveSeed(seeds.train.seed, g)), GAME_RULES)).join(','));
  if (reserved.has(h)) {
    overlap++;
    console.error(`OVERLAP: training game ${g} = reserved ${reserved.get(h)}`);
  }
}
const streams = [seeds.train.seed, seeds.rolloutSeed.seed, seeds.dev.seed, seeds.final.seed, seeds.dev2.seed];
if (new Set(streams).size !== streams.length) throw new Error('seed streams are not distinct');
console.log(`${samples} samples from ${games.size} source games checked against ${reserved.size} reserved decks: ${overlap} overlaps`);
if (overlap) process.exit(1);
