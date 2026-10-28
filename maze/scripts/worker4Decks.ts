/**
 * WORKER 4 — reserve the study's two fresh deck sets and prove they are disjoint.
 *
 *   node --import tsx maze/scripts/worker4Decks.ts
 *
 * Writes maze/decks/worker4-dev-300.json (seed 9000001, 300 decks) and
 * maze/decks/worker4-conf-5000.json (seed 9100001, 5,000 decks). Refuses to write if any deck repeats
 * within/between the two new sets, collides with any existing maze/decks/*.json deck hash, or falls inside
 * PR #10's reserved confirmation range [8640001, 8645001).
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRng, deriveSeed, shuffledDeckIndices } from '../../src/engine/cards';
import { GAME_RULES, rulesVersion } from '../../src/config/gameRules';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const SETS = [
  { name: 'worker4-dev', seed: 9000001, count: 300 },
  { name: 'worker4-conf', seed: 9100001, count: 5000 },
] as const;
/** PR #10's reserved 5,000-deck confirmation range — never played here. */
const PR10 = { seed: 8640001, count: 5000 } as const;

const deckOf = (seed: number, i: number) => Array.from(shuffledDeckIndices(createRng(deriveSeed(seed, i)), GAME_RULES));
const hashOf = (seed: number, i: number) => sha(deckOf(seed, i).join(','));
const inRange = (seed: number) => seed >= PR10.seed && seed < PR10.seed + PR10.count;

const existing = new Map<string, string>();
if (existsSync('maze/decks')) {
  for (const f of readdirSync('maze/decks').filter((x) => x.endsWith('.json'))) {
    const d = JSON.parse(readFileSync(`maze/decks/${f}`, 'utf8')) as { decks?: { sha256: string; id: string }[] };
    for (const deck of d.decks ?? []) existing.set(deck.sha256, `${f}:${deck.id}`);
  }
}
// PR #10's reserved decks are also excluded explicitly, even though that file is not in this branch.
const reserved = new Set<string>();
for (let i = 0; i < PR10.count; i++) reserved.add(hashOf(PR10.seed, i));

const seen = new Map<string, string>();
for (const set of SETS) {
  if (inRange(set.seed)) throw new Error(`${set.name}: seed collides with PR #10's reserved range`);
  const decks = [];
  for (let i = 0; i < set.count; i++) {
    const ranks = deckOf(set.seed, i);
    const h = sha(ranks.join(','));
    if (seen.has(h)) throw new Error(`duplicate deck ${set.name}#${i} = ${seen.get(h)}`);
    if (existing.has(h)) throw new Error(`collision with existing ${existing.get(h)} (${set.name}#${i})`);
    if (reserved.has(h)) throw new Error(`collision with PR #10 reserved deck (${set.name}#${i})`);
    seen.set(h, `${set.name}#${i}`);
    decks.push({ id: `${set.name}-${String(i).padStart(4, '0')}`, index: i, sha256: h, ranks });
  }
  const setHash = sha(decks.map((d) => d.sha256).join('\n'));
  const file = `maze/decks/${set.name}-${set.count}.json`;
  writeFileSync(
    file,
    JSON.stringify({ name: `maze-${set.name}`, seed: set.seed, count: set.count, rulesVersion: rulesVersion(GAME_RULES), generator: 'shuffledDeckIndices(createRng(deriveSeed(seed,i))) – src/engine/cards.ts', setHash, decks }) + '\n',
  );
  console.log(`${set.name}: ${set.count} decks, seed ${set.seed}, indices [${set.seed}, ${set.seed + set.count}) · set sha256 ${setHash} · ${file}`);
}
console.log(`disjointness OK: ${seen.size} new decks, 0 collisions with ${existing.size} existing / ${reserved.size} PR #10 reserved decks`);
