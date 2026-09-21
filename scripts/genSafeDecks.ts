/**
 * FINAL TEST DECKS for phase 6: exactly 1,000 distinct, reproducible, uniformly shuffled 52-card decks.
 *
 *   npx tsx scripts/genSafeDecks.ts --out sim-results/safe1000/decks-final-1000.json
 *
 * Generator (independent of the simulator's own deck streams):
 *   · 52 card identities (A,2…10,J,Q,K × ♠♥♦♣), rank index 0–9 for the engine (10/J/Q/K share rank 9);
 *   · deck i is shuffled by Fisher–Yates driven by xoshiro128** seeded with splitmix32(MASTER_SEED + i);
 *   · every index j ∈ [0, k) is drawn WITHOUT modulo bias: 32-bit draws ≥ ⌊2³² / k⌋·k are rejected;
 *   · each deck gets a SHA-256 of its card sequence, the set a SHA-256 of all deck hashes in order.
 * Checks: 1,000 distinct decks; no deck equals (as a RANK sequence – all the engine sees) any deck of the known
 * streams: VALIDATION 0–120,000, TEST 0–210,000, the TRAIN base stream 0–200,000, the phase-2/3 training streams,
 * the phase-4 exact-label stream, the phase-5 training stream (0–20,000) and the recorded human game.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createRng, deriveSeed, shuffledDeckIndices } from '../src/engine/cards';
import { GAME_RULES } from '../src/config/gameRules';
import { DECK_SETS } from '../src/training/seeds';
import { arg } from './simulate';
import { loadHumanFixture, parseToken } from './humanReplay';

export const MASTER_SEED = 202_609_211;
const COUNT = 1000;

function splitmix32(x: number): number {
  let z = (x + 0x9e3779b9) >>> 0;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
  return (z ^ (z >>> 16)) >>> 0;
}

/** xoshiro128** – 32-bit outputs. */
function xoshiro128ss(seed: number): () => number {
  let a = splitmix32(seed), b = splitmix32(a), c = splitmix32(b), d = splitmix32(c);
  if ((a | b | c | d) === 0) a = 1;
  return () => {
    const result = Math.imul(((Math.imul(b, 5) << 7) | (Math.imul(b, 5) >>> 25)) >>> 0, 9) >>> 0;
    const t = (b << 9) >>> 0;
    c ^= a;
    d ^= b;
    b ^= c;
    a ^= d;
    c ^= t;
    d = ((d << 11) | (d >>> 21)) >>> 0;
    return result >>> 0;
  };
}

/** Uniform integer in [0, k) without modulo bias (rejection sampling). */
function unbiased(next: () => number, k: number): number {
  const limit = Math.floor(4294967296 / k) * k;
  for (;;) {
    const u = next();
    if (u < limit) return u % k;
  }
}

const FACES = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUITS = ['S', 'H', 'D', 'C'];
const rankOf = (face: string) => (face === 'A' ? 0 : face === '10' || face === 'J' || face === 'Q' || face === 'K' ? 9 : Number(face) - 1);

export function generateDeck(index: number): { cards: string[]; ranks: number[]; seed: number } {
  const seed = splitmix32((MASTER_SEED + index) >>> 0);
  const next = xoshiro128ss(seed);
  const cards: string[] = [];
  for (const f of FACES) for (const s of SUITS) cards.push(`${f}${s}`);
  for (let i = cards.length - 1; i > 0; i--) {
    const j = unbiased(next, i + 1);
    const t = cards[i]!;
    cards[i] = cards[j]!;
    cards[j] = t;
  }
  return { cards, ranks: cards.map((c) => rankOf(c.slice(0, -1))), seed };
}

const sha = (x: string) => createHash('sha256').update(x).digest('hex');
const rankKey = (ranks: ArrayLike<number>) => Array.from(ranks).join('');

if (process.argv[1]?.endsWith('genSafeDecks.ts')) {
  const out = arg('out', 'sim-results/safe1000/decks-final-1000.json')!;
  const t0 = performance.now();
  const decks = Array.from({ length: COUNT }, (_, i) => {
    const d = generateDeck(i);
    return { index: i, seed: d.seed, cards: d.cards, ranks: d.ranks, sha256: sha(d.cards.join(',')) };
  });
  // --- checks ---
  const problems: string[] = [];
  for (const d of decks) {
    if (new Set(d.cards).size !== 52) problems.push(`deck ${d.index}: not 52 distinct cards`);
    const counts = new Array(10).fill(0);
    for (const r of d.ranks) counts[r]++;
    if (counts.join() !== GAME_RULES.deckComposition.join()) problems.push(`deck ${d.index}: wrong rank counts`);
  }
  if (new Set(decks.map((d) => d.sha256)).size !== COUNT) problems.push('two decks share a card order');
  // rank-sequence fingerprints of every known stream
  const mine = new Map<string, number>();
  decks.forEach((d) => mine.set(rankKey(d.ranks), d.index));
  if (mine.size !== COUNT) problems.push('two final decks share a RANK order');
  const buf = new Uint8Array(52);
  let checked = 0;
  const overlaps: string[] = [];
  const check = (label: string, rngSeed: number) => {
    shuffledDeckIndices(createRng(rngSeed), GAME_RULES, buf);
    checked++;
    const hit = mine.get(rankKey(buf));
    if (hit !== undefined) overlaps.push(`${label} = final deck ${hit}`);
  };
  for (let i = 0; i <= 120_000; i++) check(`VALIDATION ${i}`, deriveSeed(DECK_SETS.VALIDATION.seed, i));
  for (let i = 0; i <= 210_000; i++) check(`TEST ${i}`, deriveSeed(DECK_SETS.TEST.seed, i));
  for (let i = 0; i <= 200_000; i++) check(`TRAIN ${i}`, deriveSeed(DECK_SETS.TRAIN.seed, i));
  // phase-2/3 training (scripts/train.ts): worker seed deriveSeed(TRAIN ^ it·7919, t), decks deriveSeed(seed ^ 0x51ed27, g)
  for (let it = 1; it <= 4; it++) for (let t = 0; t < 16; t++) {
    const ws = deriveSeed(DECK_SETS.TRAIN.seed ^ (it * 7919), t);
    for (let g = 0; g < 6000; g++) check(`train.ts it${it} t${t} g${g}`, deriveSeed(ws ^ 0x51ed27, g));
  }
  // phase-4 exact labels (scripts/trainExact.ts)
  for (let t = 0; t < 16; t++) {
    const ws = deriveSeed(DECK_SETS.TRAIN.seed ^ 0x51a7e, t);
    for (let g = 0; g < 1000; g++) check(`trainExact t${t} g${g}`, deriveSeed(ws ^ 0x3c6ef372, g));
  }
  // phase-5 training data (scripts/genReturns.ts)
  const genSeed = (DECK_SETS.TRAIN.seed ^ 0x05a1c3d7) >>> 0;
  for (let g = 0; g <= 20_000; g++) check(`genReturns g${g}`, deriveSeed(genSeed, g));
  // the recorded human game
  const human = loadHumanFixture().tokens.map((t) => rankOf(parseToken(t).card.slice(0, -1)));
  const hh = mine.get(rankKey(human));
  checked++;
  if (hh !== undefined) overlaps.push(`human fixture = final deck ${hh}`);
  problems.push(...overlaps);

  const setHash = sha(decks.map((d) => d.sha256).join(''));
  const payload = {
    name: 'SAFE1000-FINAL',
    generator: 'scripts/genSafeDecks.ts · xoshiro128** seeded splitmix32(MASTER_SEED + i) · Fisher–Yates with rejection sampling (no modulo bias) · 52 card identities',
    masterSeed: MASTER_SEED,
    count: COUNT,
    setHash,
    checks: { knownDecksCompared: checked, overlaps: overlaps.length, problems },
    generatedAt: new Date().toISOString(),
    decks,
  };
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(payload));
  console.log(`${COUNT} decks · set hash ${setHash} · compared with ${checked.toLocaleString('en-US')} known decks · overlaps ${overlaps.length} · problems ${problems.length ? problems.join('; ') : 'none'} · ${((performance.now() - t0) / 1000).toFixed(1)} s → ${out}`);
  if (problems.length) process.exit(1);
}
