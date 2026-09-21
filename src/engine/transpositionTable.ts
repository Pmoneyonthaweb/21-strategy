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

  /**
   * `depthPreferred` (persistent tables only): when all probe slots are taken, evict the entry with the
   * SMALLEST remaining search depth (the cheapest to recompute) instead of always the first slot, so that
   * the flood of leaf entries of a long-lived table does not push out expensive interior nodes. The depth
   * is read from the key itself (the search stores it in the low 4 bits of key A). Off by default: the
   * frozen benchmark engines must keep their exact replacement behaviour.
   */
  constructor(
    sizeLog2 = 17,
    private readonly depthPreferred = false,
  ) {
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

  /** Reset the telemetry counters but keep the entries (persistent table across decisions). */
  resetStats(): void {
    this.lookups = 0;
    this.hits = 0;
    this.stores = 0;
  }

  /** Bytes held by the table (keys, values, generations) – fixed at construction. */
  bytes(): number {
    return this.keyA.byteLength + this.keyB.byteLength + this.value.byteLength + this.gen.byteLength;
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
    // All probe slots busy: replace the first one (always-replace policy) – or the shallowest one.
    let victim = first;
    if (this.depthPreferred) {
      let shallowest = this.keyA[first]! % 16;
      let j = first;
      for (let probe = 1; probe < 4; probe++) {
        j = (j + 1) & this.mask;
        const d = this.keyA[j]! % 16;
        if (d < shallowest) {
          shallowest = d;
          victim = j;
        }
      }
    }
    this.replace(victim, a, b, v);
  }

  private replace(first: number, a: number, b: number, v: number): void {
    this.keyA[first] = a;
    this.keyB[first] = b;
    this.value[first] = v;
    this.gen[first] = this.generation;
  }
}
