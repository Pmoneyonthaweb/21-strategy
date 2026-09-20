/**
 * Fixed-size transposition table for the expectimax search.
 *
 * Entries are addressed by two numeric keys (canonical board / deck+resources)
 * and live in typed arrays: no per-entry objects, no GC churn, bounded memory
 * (2^17 entries ≈ 3 MB). A generation counter invalidates the whole table in
 * O(1) between decisions. Telemetry: lookups, hits, stores.
 */
export class TranspositionTable {
  private readonly mask: number;
  private readonly keyA: Float64Array;
  private readonly keyB: Float64Array;
  private readonly value: Float64Array;
  private readonly gen: Uint32Array;
  private generation = 1;
  lookups = 0;
  hits = 0;
  stores = 0;

  constructor(sizeLog2 = 17) {
    const size = 1 << sizeLog2;
    this.mask = size - 1;
    this.keyA = new Float64Array(size);
    this.keyB = new Float64Array(size);
    this.value = new Float64Array(size);
    this.gen = new Uint32Array(size);
  }

  get capacity(): number {
    return this.mask + 1;
  }

  /** Forget everything (O(1)). */
  clear(): void {
    this.generation = (this.generation + 1) >>> 0;
    if (this.generation === 0) {
      this.gen.fill(0);
      this.generation = 1;
    }
    this.lookups = 0;
    this.hits = 0;
    this.stores = 0;
  }

  /** Approximate number of live entries (for memory / fill telemetry). */
  filled(): number {
    let n = 0;
    for (let i = 0; i <= this.mask; i++) if (this.gen[i] === this.generation) n++;
    return n;
  }

  private index(a: number, b: number): number {
    const aLo = a >>> 0;
    const aHi = Math.floor(a / 4294967296) >>> 0;
    const bLo = b >>> 0;
    const bHi = Math.floor(b / 4294967296) >>> 0;
    let h = Math.imul(aLo, 0x9e3779b1) ^ Math.imul(aHi, 0x85ebca6b) ^ Math.imul(bLo, 0xc2b2ae35) ^ Math.imul(bHi, 0x27d4eb2f);
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    h ^= h >>> 12;
    return h & this.mask;
  }

  /** Returns the stored value or NaN when absent. */
  get(a: number, b: number): number {
    this.lookups++;
    let i = this.index(a, b);
    for (let probe = 0; probe < 4; probe++) {
      if (this.gen[i] !== this.generation) return NaN;
      if (this.keyA[i] === a && this.keyB[i] === b) {
        this.hits++;
        return this.value[i]!;
      }
      i = (i + 1) & this.mask;
    }
    return NaN;
  }

  set(a: number, b: number, v: number): void {
    this.stores++;
    let i = this.index(a, b);
    const first = i;
    for (let probe = 0; probe < 4; probe++) {
      if (this.gen[i] !== this.generation || (this.keyA[i] === a && this.keyB[i] === b)) {
        this.keyA[i] = a;
        this.keyB[i] = b;
        this.value[i] = v;
        this.gen[i] = this.generation;
        return;
      }
      i = (i + 1) & this.mask;
    }
    // All probe slots busy: replace the first one (always-replace policy).
    this.keyA[first] = a;
    this.keyB[first] = b;
    this.value[first] = v;
    this.gen[first] = this.generation;
  }
}
