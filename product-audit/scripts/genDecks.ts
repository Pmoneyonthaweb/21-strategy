/**
 * FRESH EVALUATION DECKS for the product audit – a generator that shares nothing with the repo's seeded streams
 * (mulberry32 / deriveSeed, 32-bit seed space): Fisher–Yates over the 52 card IDENTITIES with indices drawn from
 * SHA-256 in counter mode (rejection sampling, no modulo bias), keyed by a 256-bit master seed from the OS CSPRNG.
 * The mode is part of the hash domain, so Bust and Undo decks are independent of each other (unlike the repo's
 * Triumph/Blitz streams, which share their shuffle).
 *
 * Card identity c = 0..51: rank r = floor(c / 4) (0 = A … 8 = 9, 9 = 10, 10 = J, 11 = Q, 12 = K), suit s = c % 4
 * (0 = ♠, 1 = ♥, 2 = ♦, 3 = ♣). Rank index for the engines:
 *   bust (Triumph 21, 16 tens):          A–9 → 0–8; 10, J, Q, K → 9
 *   undo (21 Blitz, 14 tens + 2 wilds):  A–9 → 0–8; black J (♠, ♣) → 10 (wild); 10, red J, Q, K → 9
 *
 *   npx tsx product-audit/scripts/genDecks.ts --new-master            # once: creates decks/MASTER_SEED.json
 *   npx tsx product-audit/scripts/genDecks.ts --set final --count 1000
 *   npx tsx product-audit/scripts/genDecks.ts --set smoke --count 25
 *
 * Output: product-audit/decks/<mode>-<set>-<count>.json = {name, mode, set, generator, masterCommitment, setHash,
 * decks:[{id, ranks, sha256}]} – the format scripts/pairedBenchmark.ts --decks reads. The master seed and the deck
 * files live under product-audit/decks/, which no engine reads: the runners hand engines one card at a time.
 */
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = 'product-audit/decks';
const GENERATOR = '21-eval/v1 sha256-ctr fisher-yates over 52 identities';
const argv = process.argv;
const arg = (k: string, d?: string) => {
  const i = argv.indexOf(`--${k}`);
  return i >= 0 ? argv[i + 1] : d;
};

export type Mode = 'bust' | 'undo';

export function rankOf(mode: Mode, card: number): number {
  const r = Math.floor(card / 4);
  const s = card % 4;
  if (r <= 8) return r;
  if (mode === 'undo' && r === 10 && (s === 0 || s === 3)) return 10; // black Jack = wild
  return 9;
}

/** Uniform integers from SHA-256 in counter mode, keyed by (domain). */
function drawer(domain: string): (n: number) => number {
  let counter = 0;
  let buf: number[] = [];
  const refill = () => {
    const h = createHash('sha256').update(`${domain}|${counter++}`).digest();
    buf = [];
    for (let i = 0; i < 32; i += 4) buf.push(h.readUInt32BE(i));
  };
  return (n: number) => {
    const limit = Math.floor(0x100000000 / n) * n;
    for (;;) {
      if (buf.length === 0) refill();
      const x = buf.shift()!;
      if (x < limit) return x % n;
    }
  };
}

export function deck(masterHex: string, mode: Mode, set: string, index: number): number[] {
  const ids = Array.from({ length: 52 }, (_, i) => i);
  const next = drawer(`21-eval/v1|${mode}|${set}|${masterHex}|${index}`);
  for (let i = 51; i > 0; i--) {
    const j = next(i + 1);
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
  }
  return ids.map((c) => rankOf(mode, c));
}

const sha = (x: string | Buffer) => createHash('sha256').update(x).digest('hex');

function main(): void {
  mkdirSync(DIR, { recursive: true });
  const masterFile = join(DIR, 'MASTER_SEED.json');
  if (argv.includes('--new-master')) {
    if (existsSync(masterFile)) throw new Error(`${masterFile} exists – never regenerate the master seed`);
    const master = randomBytes(32).toString('hex');
    writeFileSync(masterFile, JSON.stringify({ createdAt: new Date().toISOString(), source: 'node:crypto randomBytes(32)', master, commitment: sha(master) }, null, 2));
    console.log(`master seed created; commitment sha256 = ${sha(master)}`);
    return;
  }
  const { master, commitment } = JSON.parse(readFileSync(masterFile, 'utf8')) as { master: string; commitment: string };
  const set = arg('set')!;
  const count = Number(arg('count'));
  for (const mode of ['bust', 'undo'] as Mode[]) {
    const decks = Array.from({ length: count }, (_, i) => {
      const ranks = deck(master, mode, set, i);
      return { id: `${mode}-${set}-${String(i).padStart(4, '0')}`, ranks, sha256: sha(ranks.join(',')) };
    });
    // composition and distinctness checks
    const want = mode === 'bust' ? [4, 4, 4, 4, 4, 4, 4, 4, 4, 16] : [4, 4, 4, 4, 4, 4, 4, 4, 4, 14, 2];
    for (const d of decks) {
      const c = new Array(want.length).fill(0);
      for (const r of d.ranks) c[r]++;
      if (d.ranks.length !== 52 || c.join() !== want.join()) throw new Error(`${d.id}: bad composition ${c}`);
    }
    if (new Set(decks.map((d) => d.sha256)).size !== decks.length) throw new Error(`${mode}-${set}: duplicate decks`);
    const setHash = sha(decks.map((d) => d.sha256).join(''));
    const name = `${mode}-${set}-${count}`;
    writeFileSync(join(DIR, `${name}.json`), JSON.stringify({ name, mode, set, generator: GENERATOR, masterCommitment: commitment, setHash, decks }));
    console.log(`${name}: ${count} decks, set hash ${setHash}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('genDecks.ts')) main();
