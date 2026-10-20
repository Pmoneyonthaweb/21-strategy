/**
 * INDEPENDENCE CHECK of the audit decks: no audit deck may equal any deck the repo's training, tuning or earlier
 * evaluation could have used. Every known seeded stream is regenerated (both makeups, Triumph and Blitz) and every
 * explicit deck file is read; an Undo deck is also compared with its wilds folded to tens (the Triumph/Blitz coupling).
 *
 *   npx tsx product-audit/scripts/checkDecks.ts > product-audit/decks/INDEPENDENCE.txt
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { GAME_RULES } from '../../src/config/gameRules';
import { BLITZ_RULES } from '../../src/config/blitzRules';
import { createRng, deriveSeed, shuffledDeckIndices } from '../../src/engine/cards';

const key = (ranks: ArrayLike<number>): string => String.fromCharCode(...Array.from(ranks as ArrayLike<number>));
const fold = (ranks: number[]): number[] => ranks.map((r) => (r === 10 ? 9 : r));

// the audit decks
const audit = new Map<string, string>(); // key -> deck id
for (const f of readdirSync('product-audit/decks').filter((x) => /^(bust|undo)-.*\.json$/.test(x))) {
  const d = JSON.parse(readFileSync(join('product-audit/decks', f), 'utf8')) as { decks: { id: string; ranks: number[] }[] };
  for (const x of d.decks) {
    if (audit.has(key(x.ranks))) throw new Error(`duplicate inside the audit sets: ${x.id} = ${audit.get(key(x.ranks))}`);
    audit.set(key(x.ranks), x.id);
    if (x.ranks.includes(10)) audit.set(key(fold(x.ranks)) + '#folded', `${x.id} (wilds folded)`);
  }
}
const auditFolded = new Map([...audit].filter(([k]) => k.endsWith('#folded')).map(([k, v]) => [k.slice(0, -7), v]));
const hits: string[] = [];
let checked = 0;
function probe(ranks: ArrayLike<number>, source: string): void {
  checked++;
  const k = key(ranks);
  const a = audit.get(k);
  if (a) hits.push(`${a} == ${source}`);
  const f = auditFolded.get(k);
  if (f) hits.push(`${f} == ${source}`);
}

const tri = new Uint8Array(52);
const bli = new Uint8Array(52);
function stream(label: string, seedOf: (i: number) => number, n: number): void {
  const t0 = Date.now();
  for (let i = 0; i < n; i++) {
    const s = seedOf(i);
    shuffledDeckIndices(createRng(s), GAME_RULES, tri);
    probe(tri, `${label} #${i} (Triumph makeup)`);
    shuffledDeckIndices(createRng(s), BLITZ_RULES, bli);
    probe(bli, `${label} #${i} (Blitz makeup)`);
  }
  console.log(`${label}: ${n.toLocaleString('en-US')} indices × 2 makeups checked (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
}

stream('VALIDATION seed 2,000,001 indices 0–999,999', (i) => deriveSeed(2_000_001, i), 1_000_000);
stream('TEST seed 3,000,001 indices 0–299,999', (i) => deriveSeed(3_000_001, i), 300_000);
stream('TRAIN seed 1,000,001 indices 0–999,999', (i) => deriveSeed(1_000_001, i), 1_000_000);
stream('maze train seed 6,000,001 indices 0–299,999', (i) => deriveSeed(6_000_001, i), 300_000);
for (const s of [7_000_001, 7_100_001, 8_000_001, 8_100_001, 8_200_001, 8_300_001]) stream(`maze deck seed ${s.toLocaleString('en-US')} indices 0–9,999`, (i) => deriveSeed(s, i), 10_000);
// train.ts per-thread streams (iterations 1–4, threads 0–15, games < 20,000; thread counts were never recorded)
for (let it = 1; it <= 4; it++)
  for (let t = 0; t < 16; t++) {
    const threadSeed = deriveSeed(1_000_001 ^ Math.imul(it, 7919), t) ^ 0x51ed27;
    stream(`train.ts it${it} thread ${t} games 0–19,999`, (g) => deriveSeed(threadSeed, g), 20_000);
  }

// explicit deck files
function deckFile(path: string): void {
  if (!existsSync(path)) return;
  const d = JSON.parse(readFileSync(path, 'utf8')) as { decks?: { ranks: number[] }[] };
  (d.decks ?? []).forEach((x, i) => probe(x.ranks, `${path} #${i}`));
  console.log(`${path}: ${(d.decks ?? []).length} decks checked`);
}
for (const f of existsSync('maze/decks') ? readdirSync('maze/decks') : []) if (f.endsWith('.json')) deckFile(join('maze/decks', f));
deckFile('sim-results/winrate-study/real-decks.json');
for (const f of ['sim-results/safe1000/decks-final-1000.json']) deckFile(f);

console.log(`\naudit decks: ${[...audit.keys()].filter((k) => !k.endsWith('#folded')).length}; comparisons: ${checked.toLocaleString('en-US')}; matches: ${hits.length}`);
for (const h of hits) console.log(`MATCH ${h}`);
if (hits.length) process.exit(1);
