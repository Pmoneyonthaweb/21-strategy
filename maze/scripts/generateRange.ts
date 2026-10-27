import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { createRng, deriveSeed, shuffledDeckIndices } from '../../src/engine/cards';

const [seedText, startText, countText, out] = process.argv.slice(2);
const seed = Number(seedText), startIndex = Number(startText), count = Number(countText);
if (!out || !Number.isSafeInteger(seed) || !Number.isSafeInteger(startIndex) || !Number.isSafeInteger(count) || count < 1) {
  throw new Error('Usage: generateRange.ts SEED START COUNT OUTPUT');
}
const decks = Array.from({ length: count }, (_, i) => ({
  ranks: Array.from(shuffledDeckIndices(createRng(deriveSeed(seed, startIndex + i)))),
}));
const setHash = createHash('sha256').update(JSON.stringify(decks)).digest('hex');
writeFileSync(out, JSON.stringify({ name: `maze-development-${startIndex}`, seed, startIndex, count, setHash, decks }) + '\n');
