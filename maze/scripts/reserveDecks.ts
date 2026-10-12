/**
 * Write the maze project's development and FINAL deck files (rank-index decks + per-deck and per-set SHA-256), and
 * check that no deck repeats within or across the two sets. Deterministic: re-running reproduces identical files.
 *   npx tsx maze/scripts/reserveDecks.ts
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRng, deriveSeed, shuffledDeckIndices } from '../../src/engine/cards';
import { GAME_RULES, rulesVersion } from '../../src/config/gameRules';

const seeds = JSON.parse(readFileSync('maze/config/seeds.json', 'utf8'));
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const seen = new Map<string, string>();
for (const name of ['dev', 'final', 'dev2', 'final2', 'final3', 'final4', 'final5', 'dev3'] as const) {
  const { seed, count } = seeds[name];
  const decks = [];
  for (let i = 0; i < count; i++) {
    const ranks = Array.from(shuffledDeckIndices(createRng(deriveSeed(seed, i)), GAME_RULES));
    const h = sha(ranks.join(','));
    if (seen.has(h)) throw new Error(`duplicate deck: ${name}#${i} = ${seen.get(h)}`);
    seen.set(h, `${name}#${i}`);
    decks.push({ id: `${name}-${String(i).padStart(4, '0')}`, index: i, sha256: h, ranks });
  }
  const setHash = sha(decks.map((d) => d.sha256).join('\n'));
  writeFileSync(
    `maze/decks/${name}-${count}.json`,
    JSON.stringify({ name: `maze-${name}`, seed, count, rulesVersion: rulesVersion(GAME_RULES), generator: 'shuffledDeckIndices(createRng(deriveSeed(seed,i))) – src/engine/cards.ts', setHash, decks }) + '\n',
  );
  console.log(`${name}: ${count} decks · set sha256 ${setHash}`);
}
