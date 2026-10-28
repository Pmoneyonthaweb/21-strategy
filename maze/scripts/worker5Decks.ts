/**
 * WORKER 5 — reserve the study's five fresh deck sets and prove they are disjoint.
 *
 *   node --import tsx maze/scripts/worker5Decks.ts
 *
 * Writes:
 *   maze/decks/worker5-src-600.json      seed 9200001 · 600 source games (Stage 1)
 *   maze/decks/worker5-dev-500.json      seed 9300001 · 500 decks (Stage 2)
 *   maze/decks/worker5-select-1000.json  seed 9400001 · 1,000 decks (Stage 3)
 *   maze/decks/worker5-conf-5000.json    seed 9500001 · 5,000 decks (Stage 4)
 *   maze/decks/worker5-lat-40.json       seed 9600001 · 40 decks (latency probe only)
 *
 * Refuses to write on ANY hash collision: within/between the new sets, with any existing maze/decks/*.json
 * (PR #13's two files are checked even when this branch does not carry them), with PR #10's reserved confirmation
 * range [8640001, 8645001), or with PR #13's reserved ranges. Deterministic: re-running reproduces identical files.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRng, deriveSeed, shuffledDeckIndices } from '../../src/engine/cards';
import { GAME_RULES, rulesVersion } from '../../src/config/gameRules';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const SETS = [
  { name: 'worker5-src', seed: 9200001, count: 600 },
  { name: 'worker5-dev', seed: 9300001, count: 500 },
  { name: 'worker5-select', seed: 9400001, count: 1000 },
  { name: 'worker5-conf', seed: 9500001, count: 5000 },
  { name: 'worker5-lat', seed: 9600001, count: 40 },
] as const;
/** Ranges reserved by earlier studies. `count: 0` = a point-check is impossible; ranges are always checked. */
const RESERVED = [
  { name: "PR #10 confirmation", seed: 8_640_001, count: 5000 },
  { name: "PR #13 development", seed: 9_000_001, count: 300 },
  { name: "PR #13 confirmation", seed: 9_100_001, count: 5000 },
] as const;

const deckOf = (seed: number, i: number) => Array.from(shuffledDeckIndices(createRng(deriveSeed(seed, i)), GAME_RULES));
const hashOf = (seed: number, i: number) => sha(deckOf(seed, i).join(','));

const existing = new Map<string, string>();
if (existsSync('maze/decks')) {
  for (const f of readdirSync('maze/decks').filter((x) => x.endsWith('.json'))) {
    const d = JSON.parse(readFileSync(`maze/decks/${f}`, 'utf8')) as { decks?: { sha256: string; id: string }[] };
    for (const deck of d.decks ?? []) existing.set(deck.sha256, `${f}:${deck.id}`);
  }
}
const reserved = new Map<string, string>();
for (const r of RESERVED) for (let i = 0; i < r.count; i++) reserved.set(hashOf(r.seed, i), `${r.name}#${i}`);
// the new ranges must not overlap each other either
for (let a = 0; a < SETS.length; a++)
  for (let b = a + 1; b < SETS.length; b++) {
    const A = SETS[a]!, B = SETS[b]!;
    if (A.seed < B.seed + B.count && B.seed < A.seed + A.count) throw new Error(`new ranges overlap: ${A.name} / ${B.name}`);
  }

mkdirSync('maze/decks', { recursive: true });
const seen = new Map<string, string>();
for (const set of SETS) {
  const decks: { id: string; index: number; sha256: string; ranks: number[] }[] = [];
  for (let i = 0; i < set.count; i++) {
    const ranks = deckOf(set.seed, i);
    const h = sha(ranks.join(','));
    if (seen.has(h)) throw new Error(`duplicate deck ${set.name}#${i} = ${seen.get(h)}`);
    if (existing.has(h)) throw new Error(`collision with existing ${existing.get(h)} (${set.name}#${i})`);
    if (reserved.has(h)) throw new Error(`collision with ${reserved.get(h)} (${set.name}#${i})`);
    seen.set(h, `${set.name}#${i}`);
    decks.push({ id: `${set.name}-${String(i).padStart(4, '0')}`, index: i, sha256: h, ranks });
  }
  const setHash = sha(decks.map((d) => d.sha256).join('\n'));
  const file = `maze/decks/${set.name}-${set.count}.json`;
  writeFileSync(
    file,
    JSON.stringify({ name: `maze-${set.name}`, seed: set.seed, count: set.count, rulesVersion: rulesVersion(GAME_RULES), generator: 'shuffledDeckIndices(createRng(deriveSeed(seed,i))) – src/engine/cards.ts', setHash, decks }) + '\n',
  );
  console.log(`${set.name}: ${set.count} decks · seed ${set.seed} · indices [${set.seed}, ${set.seed + set.count}) · set sha256 ${setHash} · ${file}`);
}
console.log(`disjointness OK: ${seen.size} new decks, 0 collisions with ${existing.size} existing / ${reserved.size} reserved decks`);
