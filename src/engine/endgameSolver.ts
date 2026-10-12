/**
 * EXACT ENDGAME SOLVER – a specialised, memoised expectimax for the last cards of the deck.
 *
 * It computes, for every legal move, the exact expected FUTURE points (this card's reward + every
 * later reward + the Perfect bonus) under the configured rules, with the remaining cards arriving
 * in uniformly random order. Nothing is approximated: score, streak bonuses (any configured
 * formula), lives, STAY/Holds, all columns, five-card hands, five-card 21, 7-7-7, clears, bust
 * behaviour and the Perfect bonus are taken from the same generated transition table and rule
 * object the live game uses.
 *
 * Why it is much faster than running the generic search to the end of the deck:
 *
 *  1. NO LEAVES. The generic search iterates depth 1…n and evaluates the learned value model at every
 *     horizon (55 % of its time in an "exact" solve). Here there is a single full-depth pass.
 *  2. RELATIVE VALUES. V(state) = expected future points, independent of the banked score, so one
 *     memo entry serves every path that reaches the state (and stays valid for later decisions).
 *  3. SMALLER STATE SPACE (all reductions are exact):
 *       · lanes are sorted (lane symmetry) and replaced by the representative of their
 *         FUTURE-EQUIVALENCE class: two column contents are merged when no sequence of the ranks
 *         still in the deck, of at most the remaining length, can tell them apart;
 *       · the streak is reduced to what the configured bonus formula can still distinguish
 *         (for the observed 0 / +250 / +500 / +1,000, repeat-last table: 0, 1, 2, "3 or more");
 *       · research options (phase 15, off by default, exact – scripts/p15VerifyReduction.ts): lane partitions per
 *         remaining deck MULTISET (`multisetPartition`) and streak → 0 when nothing left can score (`streakByBoard`);
 *         the engine switches both on together with SearchConfig.endgame.reductions (benchmark knob `@egred=1`),
 *         which gets its own shared solver (endgameSolverFor);
 *  4. FEWER MOVES (exact dominance, only when a Hold does not reset the streak):
 *       · "Hold lane h, play lane t ≠ h" is never better than playing t now and holding h at the
 *         moment a card is actually placed on it (a Hold has no effect until then);
 *       · with an empty lane on the board no Hold is ever needed (play the empty lane instead and
 *         keep the Hold);
 *       · lanes with the same representative are one move.
 *  5. A PERSISTENT MEMO. Entries are exact, so they are never invalidated: the solve at 10 cards
 *     already contains the answers for 9, 8, … cards, and an interrupted solve resumes where it stopped.
 *  6. Allocation-free inner loop on typed arrays with incremental keys.
 *
 * Only linear objectives (SCORE: utility(x) = x) can use relative values; other profiles keep using
 * the generic search.
 */
import { F_BUST, F_CLEARS, RANK_STRIDE, CODE_SPACE } from './columnTable';
import { moveHold, moveTarget, terminalAwards, type CompactRules, type CompactState } from './compactGame';

export interface EndgameTelemetry {
  /** True when every root value is exact (the solve was not interrupted). */
  complete: boolean;
  /** Chance-node states expanded in this call (memo misses). */
  expanded: number;
  /** Move evaluations in this call. */
  moveEvals: number;
  memoLookups: number;
  memoHits: number;
  timeMs: number;
  /** Column equivalence classes among reachable codes for this root (vs. all valid codes). */
  columnClasses: number;
  /** What interrupted the solve: the wall clock or the state budget; null when it completed. */
  stoppedBy?: 'deadline' | 'states' | null;
}

export interface EndgameResult {
  /** Exact expected FUTURE points per root move (same order as `moves`); add the banked score for the expected final score. */
  readonly values: Float64Array;
  readonly telemetry: EndgameTelemetry;
}

/** What to do for each possible next card (debug / "pondering" table). */
export interface NextCardPlan {
  readonly rank: number;
  readonly copies: number;
  readonly move: number;
  /** Exact expected future points after the best move for this rank (incl. its own reward). */
  readonly value: number;
  readonly reward: number;
  readonly scores: boolean;
  readonly busts: boolean;
}

const ABORT: unique symbol = Symbol('endgame-abort');
const now: () => number =
  typeof performance !== 'undefined' && typeof performance.now === 'function' ? () => performance.now() : () => Date.now();

/**
 * DECK KEY PACKING (per solver instance, see `deckPacking`). Two schemes:
 *  · LEGACY (every 10-rank composition with ≤ 7 copies of A…9 and ≤ 31 tens – Triumph): 3 bits per rank A…9, the rest for
 *    the ten-value rank (`pow[r] = 8^r`, the last rank unbounded). Byte-identical to the original solver, so its memo keys,
 *    probe order and state counts do not change.
 *  · MIXED RADIX (anything else, e.g. an 11-rank preset): radix_r = deckComposition[r] + 1, pow[0] = 1,
 *    pow[r+1] = pow[r] · radix_r. Injective for every deck the composition allows.
 * BUDGET of memo key b (see `chance`): b = (deckKey · 2048 + (streak·4 + busts)·4 + holds) · 256 + need must stay below 2^53,
 * i.e. the largest deckKey must be < 2^34. Legacy keys are < 2^32; mixed-radix keys are checked by `supports()`.
 */
interface DeckPacking {
  readonly legacy: boolean;
  /** Place value of rank r (length nr). */
  readonly pow: readonly number[];
  /** Modulus that extracts rank r's count from `floor(key / pow[r])` (Infinity = unbounded last rank, legacy only). */
  readonly radix: readonly number[];
  /** Largest key any deck of the composition can produce. */
  readonly maxKey: number;
}

/** True for the compositions the original (base-8) packing was built for: 10 ranks, A…9 ≤ 7 copies, tens ≤ 31. */
function legacyPackingApplies(comp: readonly number[]): boolean {
  if (comp.length !== 10) return false;
  for (let r = 0; r < 9; r++) if ((comp[r] ?? 0) > 7) return false;
  return (comp[9] ?? 0) <= 31;
}

function deckPacking(comp: readonly number[]): DeckPacking {
  const nr = comp.length;
  if (legacyPackingApplies(comp)) {
    const pow = Array.from({ length: nr }, (_, r) => 8 ** r);
    const radix = Array.from({ length: nr }, (_, r) => (r < nr - 1 ? 8 : Infinity));
    let maxKey = 0;
    for (let r = 0; r < nr; r++) maxKey += comp[r]! * pow[r]!;
    return { legacy: true, pow, radix, maxKey };
  }
  const pow: number[] = [1];
  const radix: number[] = [];
  for (let r = 0; r < nr; r++) {
    radix.push(comp[r]! + 1);
    pow.push(pow[r]! * radix[r]!);
  }
  return { legacy: false, pow: pow.slice(0, nr), radix, maxKey: pow[nr]! - 1 };
}

/** Largest deck key the memo key b can take (b < 2^53 ⇔ deckKey < 2^34; see DeckPacking). */
const MAX_DECK_KEY = 2 ** 53 / 2048 / 256;
const MAX_STREAK = 64;
/** Every award of the scoring rules is a multiple of 50 points (the target distance is kept in these steps). */
const TARGET_UNIT = 50;
const STRIDE = 3; // keyA, keyB, value
/** Solves may only be interrupted when entering a node with at least this many cards left (see `chance`). */
const INTERRUPT_MIN_CARDS = 4;
/** Multiset partitions kept per cache generation (research option `multisetPartition`, see EndgameSolver.msRep). */
export const MS_REPS_PER_GENERATION = 4096;

export class EndgameSolver {
  private readonly T;
  private readonly nc: number;
  private readonly maxLives: number;
  /**
   * SAFETY-FIRST objective (strategyEngineV2 SearchConfig.bustPenalty): every bust costs this many points on top of
   * its real consequences, so values are E[future points] − bustPenalty × E[future busts]. 0 = pure expected score.
   * A solver instance serves exactly one penalty (its memo holds values of that objective only).
   */
  readonly bustPenalty: number;
  /**
   * SAFE-ONLY policy (phase 14): inside the tree, a move that busts immediately is only considered when EVERY legal
   * move for that card busts (a locally forced bust). Values are then exact for the policy that never busts on
   * purpose – the policy the safety-first engine actually plays – instead of for the unrestricted game.
   * A solver instance serves one policy (its memo holds values of that policy only).
   */
  readonly safeOnly: boolean;
  /**
   * TARGET-AWARE objective (phase 14 research): a game whose FINAL score reaches `target` earns `targetBonus` extra
   * utility points, so values are E[future points] + targetBonus × P(final score ≥ target) (− the bust penalty term).
   * The distance to the target (in 50-point steps, capped at 255 = unreachable in practice) is part of the state and
   * of the memo key; once the target is reached it is 0 and the objective is plain expected score again.
   * targetBonus 0 = off (the distance is then always 0 and the memo is that of the plain solver).
   */
  readonly target: number;
  readonly targetBonus: number;
  /** Blitz: the terminal perfect needs an EMPTY board, so lane partitions must never merge empty with loaded lanes. */
  private readonly emptyMatters: boolean;
  private readonly maxHolds: number;
  private readonly resetOnBust: boolean;
  private readonly resetOnNonScoring: boolean;
  private readonly resetOnHold: boolean;
  /** streak → canonical streak (what the bonus formula can still distinguish over `horizon` cards). */
  private readonly streakCanon = new Int32Array(MAX_STREAK + 2);
  private readonly horizon: number;

  // memo (open addressing, entries persist for the lifetime of the solver)
  private readonly mask: number;
  private readonly table: Float64Array;
  private readonly entryN: Uint8Array;
  /**
   * Entries never become WRONG (they are exact values), but entries of finished games are dead weight:
   * every new endgame (the number of cards remaining went up) starts a new epoch, and entries of older
   * epochs are the first to be overwritten. Without this a long run clogs the table with old
   * high-card-count entries that the keep-the-expensive-ones policy would never evict.
   */
  private readonly entryEpoch: Uint8Array;
  private epoch = 1;
  private lastRootCards = 0;
  /**
   * The solver is MEMORY-bound (profile: ~70 % of the time is memo probing – random reads into a table
   * far larger than the CPU cache), and almost every probe is for a state with very few cards left.
   * Those states go to a small direct-mapped cache that stays cache-resident; they are cheap to
   * recompute when overwritten, and keeping them out of the big table leaves it to the expensive states.
   */
  private readonly smallMask: number;
  private readonly small: Float64Array;
  private readonly smallLevels: number;

  /** Number of ranks in the rules' alphabet (CompactRules.nr); every rank / deck loop of the solver runs to it. */
  private readonly nr: number;
  /** Deck key packing of this instance (legacy base-8 for Triumph-like compositions, mixed radix otherwise). */
  private readonly deckPow: readonly number[];
  private readonly deckRadix: readonly number[];
  // per-solve scratch
  private readonly cols: Int32Array;
  private readonly deck = new Int32Array(RANK_STRIDE);
  /** Partition of the root (its rank set, its length) – used for the upper levels of the tree. */
  private rep: Uint16Array = new Uint16Array(CODE_SPACE);
  private readonly repCache = new Map<number, { rep: Uint16Array; classes: number }>();
  /**
   * Partitions for the LAST `lowLevels` cards, indexed [rankMask * (lowLevels + 1) + n]. Almost every
   * state of the tree lives in these levels, and with only a few ranks / cards left far more column
   * contents become indistinguishable than at the root – so they get their own, coarser partition.
   * They depend on the rules only, so they are built once and shared by all solves.
   */
  private readonly lowLevels: number;
  private readonly lowReps: (Uint16Array | undefined)[];
  private deadline = Infinity;
  private budget = Infinity;
  private expanded = 0;
  private clockTick = 0;
  /**
   * STRICT budget (bounded recovery, opt-in per `solve` call): the state budget is an integer cap on states expanded –
   * the state that would exceed it is refused at every level, small subtrees included – and the clock is checked every
   * 8 expansions at every level. Off (the default) = the production behaviour: interruption only at nodes with
   * ≥ INTERRUPT_MIN_CARDS cards left, so the budgets of simulations and of the live path are untouched.
   */
  private strict = false;
  private moveEvals = 0;
  private lookups = 0;
  private hits = 0;
  /** Diagnostics (phase 15): states expanded per number of cards remaining, over the solver's lifetime. Counting only. */
  readonly expandedByLevel = new Float64Array(MAX_STREAK);
  /**
   * PHASE 15 RESEARCH OPTION (off by default, production never sets it): lane partitions per remaining deck MULTISET
   * instead of per (rank set, cards left) – see `msRep`. Exact; coarser than both the root and the low-level partitions.
   */
  private readonly multiset: boolean;
  /** Multiset partitions by deck key, two bounded generations (see `msRep`). */
  private msReps = new Map<number, Uint16Array>();
  private msRepsOld = new Map<number, Uint16Array>();
  private readonly validCodes: number[] = [];
  /** [code * RANK_STRIDE + rank] → dense id of the (flags, points) pair of that placement (multiset option only). */
  private readonly msCell: Uint16Array;
  private readonly msCellCount: number;
  /** buildMsRep scratch: class per valid code, first code per class, key → class id. */
  private readonly msCls: Int32Array;
  private readonly msFirst: Int32Array;
  private readonly msIds = new Map<number, number>();
  /**
   * PHASE 15 RESEARCH OPTION (off by default): the streak only pays on the NEXT card (a non-scoring card and a bust
   * reset it), so when no rank still in the deck can score on any lane, every streak is worth the same as streak 0.
   */
  private readonly streakByBoard: boolean;
  /** [code] → bitmask of the ranks whose placement on that content is a scoring clear (not a bust). */
  private readonly scoreMask = new Uint16Array(CODE_SPACE);

  constructor(
    readonly cr: CompactRules,
    opts: {
      memoSizeLog2?: number;
      maxCards?: number;
      lowLevels?: number;
      smallMemoLog2?: number;
      smallLevels?: number;
      bustPenalty?: number;
      multisetPartition?: boolean;
      streakByBoard?: boolean;
      safeOnly?: boolean;
      target?: number;
      targetBonus?: number;
    } = {},
  ) {
    this.multiset = opts.multisetPartition ?? false;
    this.streakByBoard = (opts.streakByBoard ?? false) && cr.resetOnNonScoring && cr.resetOnBust;
    this.nr = cr.nr;
    const packing = deckPacking(cr.rules.deckComposition);
    if (!(packing.maxKey < MAX_DECK_KEY)) throw new Error(`EndgameSolver: deck key ${packing.maxKey} exceeds the memo key budget (max ${MAX_DECK_KEY}) for this deck composition`);
    this.deckPow = packing.pow;
    this.deckRadix = packing.radix;
    for (let c = 0; c < CODE_SPACE; c++) {
      if (!cr.table.valid[c]) continue;
      this.validCodes.push(c);
      for (let r = 0; r < this.nr; r++) {
        const f = cr.table.flags[c * RANK_STRIDE + r]!;
        if (f & F_CLEARS && !(f & F_BUST)) this.scoreMask[c] |= 1 << r;
      }
    }
    // multiset option: dense ids of the (flags, points) pairs, so partitions are refined on integers (buildMsRep)
    const cellIds = new Map<string, number>();
    this.msCell = new Uint16Array(this.multiset ? CODE_SPACE * RANK_STRIDE : 0);
    if (this.multiset) {
      for (let i = 0; i < CODE_SPACE * RANK_STRIDE; i++) {
        const pair = `${cr.table.flags[i]}:${cr.table.points[i]}`;
        let id = cellIds.get(pair);
        if (id === undefined) {
          id = cellIds.size;
          cellIds.set(pair, id);
        }
        this.msCell[i] = id;
      }
    }
    this.msCellCount = Math.max(1, cellIds.size);
    if (this.msCellCount > 0xffff) throw new Error(`EndgameSolver: ${this.msCellCount} distinct (flags, points) pairs do not fit the multiset cell ids`);
    this.msCls = new Int32Array(this.multiset ? this.validCodes.length : 0);
    this.msFirst = new Int32Array(this.multiset ? this.validCodes.length : 0);
    this.bustPenalty = opts.bustPenalty ?? 0;
    this.safeOnly = opts.safeOnly === true;
    this.targetBonus = opts.targetBonus ?? 0;
    this.target = this.targetBonus > 0 ? (opts.target ?? 9000) : 0;
    this.smallLevels = opts.smallLevels ?? 3;
    const smallSize = 1 << (opts.smallMemoLog2 ?? 18);
    this.smallMask = smallSize - 1;
    this.small = new Float64Array(smallSize * STRIDE).fill(-1);
    this.lowLevels = opts.lowLevels ?? 5;
    this.lowReps = new Array<Uint16Array | undefined>((1 << RANK_STRIDE) * (this.lowLevels + 1));
    this.T = cr.table;
    const rules = cr.rules;
    this.nc = rules.columnCount;
    this.maxLives = cr.maxLives;
    this.emptyMatters = cr.blitz?.perfectRequiresEmptyBoard === true;
    this.maxHolds = rules.maxHolds;
    this.resetOnBust = cr.resetOnBust;
    this.resetOnNonScoring = cr.resetOnNonScoring;
    this.resetOnHold = cr.resetOnHold;
    this.horizon = opts.maxCards ?? 24;
    this.cols = new Int32Array(this.nc);
    const size = 1 << (opts.memoSizeLog2 ?? 20);
    this.mask = size - 1;
    this.table = new Float64Array(size * STRIDE).fill(-1);
    this.entryN = new Uint8Array(size);
    this.entryEpoch = new Uint8Array(size);
    this.buildStreakCanon();
  }

  /** Distance to the target in 50-point steps (0 = reached or no target; capped at 255). */
  private needFor(banked: number): number {
    if (this.targetBonus <= 0) return 0;
    return Math.min(255, Math.max(0, Math.ceil((this.target - banked) / TARGET_UNIT)));
  }

  /**
   * The solver packs the sorted lanes into one 53-bit key and the deck into the memo key b (see DeckPacking): a 10-rank
   * composition with ≤ 7 copies of A…9 and ≤ 31 tens uses the original base-8 packing (always supported – the Triumph
   * answer is unchanged); any other composition is supported when its mixed-radix deck key keeps b below 2^53.
   */
  static supports(cr: CompactRules): boolean {
    const rules = cr.rules;
    if (rules.columnCount > 5 || rules.maxHolds > 3 || cr.maxLives > 4) return false;
    return deckPacking(rules.deckComposition).maxKey < MAX_DECK_KEY;
  }

  get memoCapacity(): number {
    return this.mask + 1;
  }
  memoBytes(): number {
    return this.table.byteLength + this.entryN.byteLength + this.entryEpoch.byteLength + this.small.byteLength;
  }
  memoFilled(): number {
    let k = 0;
    for (let i = 0; i <= this.mask; i++) if (this.table[i * STRIDE]! >= 0) k++;
    return k;
  }
  clearMemo(): void {
    this.table.fill(-1);
    this.entryN.fill(0);
    this.entryEpoch.fill(0);
    this.small.fill(-1);
  }

  /**
   * Two streak lengths are merged when every bonus that can still be paid (over `horizon` further
   * scoring cards, for every distinct hand value) is identical. Works for any configured formula.
   */
  private buildStreakCanon(): void {
    const T = this.T;
    // one table index per distinct base-point value
    const probes: number[] = [];
    const seen = new Set<number>();
    for (let i = 0; i < T.points.length; i++) {
      const p = T.points[i]!;
      if (p > 0 && !seen.has(p)) {
        seen.add(p);
        probes.push(i);
      }
    }
    const sigs = new Map<string, number>();
    for (let s = 0; s <= MAX_STREAK + 1; s++) {
      let sig = '';
      for (let j = 1; j <= this.horizon; j++) for (const i of probes) sig += this.cr.streakBonusAt(s + j, i) + ',';
      const first = sigs.get(sig);
      if (first === undefined) {
        sigs.set(sig, s);
        this.streakCanon[s] = s;
      } else this.streakCanon[s] = first;
    }
  }

  /**
   * Future-equivalence classes of column codes for the ranks in `rankMask` over at most `k` cards
   * (partition refinement; each class is represented by its smallest code). Cached per (mask, k).
   */
  private repsFor(rankMask: number, k: number): { rep: Uint16Array; classes: number } {
    const cacheKey = rankMask * 64 + k;
    const hit = this.repCache.get(cacheKey);
    if (hit) return hit;
    const T = this.T;
    const codes: number[] = [];
    for (let c = 0; c < CODE_SPACE; c++) if (T.valid[c]) codes.push(c);
    const ranks: number[] = [];
    for (let r = 0; r < this.nr; r++) if (rankMask & (1 << r)) ranks.push(r);
    // horizon 0: nothing can happen – all contents are equivalent, EXCEPT that an empty lane stays distinct from a
    // loaded one when the terminal perfect award asks for an empty board (Blitz).
    let cls = new Int32Array(CODE_SPACE);
    let classes = 1;
    if (this.emptyMatters) {
      for (const c of codes) cls[c] = c === 0 ? 0 : 1;
      classes = 2;
    }
    for (let iter = 0; iter < k; iter++) {
      const next = new Int32Array(CODE_SPACE);
      const ids = new Map<string, number>();
      for (const c of codes) {
        // the emptiness seed is not implied by the transitions (a lane may receive no further card), so it is carried
        let sig = this.emptyMatters ? `${cls[c]}#` : '';
        const base = c * RANK_STRIDE;
        for (const r of ranks) sig += `${T.flags[base + r]}:${T.points[base + r]}:${cls[T.next[base + r]!]}|`;
        let id = ids.get(sig);
        if (id === undefined) {
          id = ids.size;
          ids.set(sig, id);
        }
        next[c] = id;
      }
      const stable = ids.size === classes;
      cls = next;
      classes = ids.size;
      if (stable) break; // refinement reached its fixed point
    }
    const rep = new Uint16Array(CODE_SPACE);
    const firstOf = new Map<number, number>();
    for (const c of codes) {
      const id = cls[c]!;
      let f = firstOf.get(id);
      if (f === undefined) {
        f = c;
        firstOf.set(id, c);
      }
      rep[c] = f;
    }
    // The empty lane must stay recognisable as empty (code 0 is the smallest code, so it represents its class;
    // a non-empty lane in the same class behaves exactly like an empty one for every remaining card).
    const out = { rep, classes };
    this.repCache.set(cacheKey, out);
    return out;
  }

  // ---- memo ---------------------------------------------------------------------------------

  private hash(a: number, b: number): number {
    const aLo = a >>> 0;
    const aHi = (a / 4294967296) | 0;
    const bLo = b >>> 0;
    const bHi = (b / 4294967296) | 0;
    let h = Math.imul(aLo, 0x9e3779b1) ^ Math.imul(aHi, 0x85ebca6b) ^ Math.imul(bLo, 0xc2b2ae35) ^ Math.imul(bHi, 0x27d4eb2f);
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    h ^= h >>> 12;
    return h >>> 0;
  }

  private memoGet(a: number, b: number, n: number): number {
    if (n <= this.smallLevels) {
      const o = (this.hash(a, b) & this.smallMask) * STRIDE;
      const sm = this.small;
      return sm[o] === a && sm[o + 1] === b ? sm[o + 2]! : NaN;
    }
    const t = this.table;
    let i = this.hash(a, b) & this.mask;
    for (let probe = 0; probe < 4; probe++) {
      const o = i * STRIDE;
      const ka = t[o]!;
      if (ka < 0) return NaN;
      if (ka === a && t[o + 1] === b) return t[o + 2]!;
      i = (i + 1) & this.mask;
    }
    return NaN;
  }

  /** Keeps the entries that are most expensive to recompute (more cards remaining) when a probe window is full. */
  private memoSet(a: number, b: number, v: number, n: number): void {
    if (n <= this.smallLevels) {
      const o = (this.hash(a, b) & this.smallMask) * STRIDE;
      const sm = this.small;
      sm[o] = a;
      sm[o + 1] = b;
      sm[o + 2] = v;
      return;
    }
    const t = this.table;
    let i = this.hash(a, b) & this.mask;
    const epoch = this.epoch;
    let victim = -1;
    let victimN = 256;
    for (let probe = 0; probe < 4; probe++) {
      const o = i * STRIDE;
      const ka = t[o]!;
      if (ka < 0 || (ka === a && t[o + 1] === b)) {
        t[o] = a;
        t[o + 1] = b;
        t[o + 2] = v;
        this.entryN[i] = n;
        this.entryEpoch[i] = epoch;
        return;
      }
      // an entry of an earlier endgame counts as the cheapest possible victim
      const weight = this.entryEpoch[i] === epoch ? this.entryN[i]! : -1;
      if (weight < victimN) {
        victimN = weight;
        victim = i;
      }
      i = (i + 1) & this.mask;
    }
    if (victimN <= n) {
      const o = victim * STRIDE;
      t[o] = a;
      t[o + 1] = b;
      t[o + 2] = v;
      this.entryN[victim] = n;
      this.entryEpoch[victim] = epoch;
    }
  }

  // ---- search -------------------------------------------------------------------------------

  /**
   * MULTISET partition (phase 15 research option): two column contents are merged when no sequence that can still be
   * DEALT from this exact deck (each rank at most as often as it is left) can tell them apart. Defined recursively:
   * c ≡_D c'  ⇔  for every rank r in D: same flags, same points, and next(c, r) ≡_(D−r) next(c', r); with an empty
   * deck every content is equivalent. A lane receives a sub-multiset of D in deal order, so this is exact, and it is
   * coarser than the (rank set, length) partition because impossible repeats (a second 7 when one is left) are ignored.
   * Depends on the rules and the deck only, so it can be rebuilt at any time and always comes out the same (every
   * class is represented by its smallest code): the cache is BOUNDED – two generations of MS_REPS_PER_GENERATION
   * partitions (2 KB each, ≤ 2 × 4,096 = 16 MB); when the current generation is full it becomes the old one and the
   * previous old one is dropped, a hit in the old generation is promoted. One 13-card root has at most a few thousand
   * sub-multisets (2,304 in the phase-15 sample), so a whole endgame stays cached while a long simulation – a new deck
   * every game – cannot grow memory without limit. Eviction never changes a value, a memo key or a state count.
   */
  private msRep(deckKey: number): Uint16Array {
    let rep = this.msReps.get(deckKey);
    if (rep !== undefined) return rep;
    rep = this.msRepsOld.get(deckKey) ?? this.buildMsRep(deckKey);
    if (this.msReps.size >= MS_REPS_PER_GENERATION) {
      this.msRepsOld = this.msReps;
      this.msReps = new Map();
    }
    this.msReps.set(deckKey, rep);
    return rep;
  }

  /**
   * c ≡_D c' by partition REFINEMENT on integers (phase 15; replaced per-code string signatures, ~10× slower): start
   * with one class, and for each rank r in D split every class by (flags, points) of placing r – one dense id per
   * distinct pair, `msCell` – and by the class of next(c, r) under D − r. After the last rank two codes share a class
   * exactly when they agree on every rank, i.e. the same relation as a signature over all ranks at once.
   */
  private buildMsRep(deckKey: number): Uint16Array {
    const rep = new Uint16Array(CODE_SPACE); // empty deck: every content is represented by code 0 …
    if (deckKey === 0) {
      // … unless emptiness decides the terminal perfect award (Blitz): loaded lanes share the smallest loaded code
      if (this.emptyMatters) for (const c of this.validCodes) if (c !== 0) rep[c] = this.validCodes[1]!;
      return rep;
    }
    const T = this.T;
    const ranks: number[] = [];
    const kids: Uint16Array[] = [];
    const pow = this.deckPow;
    const radix = this.deckRadix;
    for (let r = 0; r < this.nr; r++) {
      // decode mirrors the packing: count = floor(key / pow[r]) mod radix[r] (the legacy last rank is unbounded: radix ∞)
      const copies = Math.floor(deckKey / pow[r]!) % radix[r]!;
      if (copies === 0) continue;
      ranks.push(r);
      kids.push(this.msRep(deckKey - pow[r]!)); // recursion happens HERE, before the shared scratch below is used
    }
    const codes = this.validCodes;
    const nCodes = codes.length;
    const cls = this.msCls;
    cls.fill(0);
    if (this.emptyMatters) for (let j = 0; j < nCodes; j++) cls[j] = codes[j] === 0 ? 0 : 1;
    const ids = this.msIds;
    const cell = this.msCell;
    const stride = this.msCellCount * CODE_SPACE; // key = (class · cells + cell) · CODE_SPACE + child rep  < 2^53
    for (let k = 0; k < ranks.length; k++) {
      const r = ranks[k]!;
      const kid = kids[k]!;
      ids.clear();
      for (let j = 0; j < nCodes; j++) {
        const i = codes[j]! * RANK_STRIDE + r;
        const key = cls[j]! * stride + cell[i]! * CODE_SPACE + kid[T.next[i]!]!;
        let id = ids.get(key);
        if (id === undefined) {
          id = ids.size;
          ids.set(key, id);
        }
        cls[j] = id; // dense class ids 0 … classes − 1 (< nCodes)
      }
    }
    const first = this.msFirst;
    first.fill(-1);
    for (let j = 0; j < nCodes; j++) {
      const c = codes[j]!;
      const id = cls[j]!;
      if (first[id]! < 0) first[id] = c; // codes ascend, so every class is represented by its smallest code (code 0 stays "empty")
      rep[c] = first[id]!;
    }
    return rep;
  }

  /** Number of cached multiset partitions, both generations (research telemetry; ≤ 2 × MS_REPS_PER_GENERATION). */
  get multisetPartitions(): number {
    return this.msReps.size + this.msRepsOld.size;
  }

  /** The lane partition a chance node with `n` cards to come uses (multiset, low-level horizon, or the root's). */
  private repFor(n: number, rankMask: number, deckKey: number): Uint16Array {
    return this.multiset ? this.msRep(deckKey) : n <= this.lowLevels ? this.lowRep(rankMask, n) : this.rep;
  }

  private lowRep(rankMask: number, n: number): Uint16Array {
    const idx = rankMask * (this.lowLevels + 1) + n;
    let rep = this.lowReps[idx];
    if (rep === undefined) {
      rep = this.repsFor(rankMask, n).rep;
      this.lowReps[idx] = rep;
    }
    return rep;
  }

  private boardKey(rep: Uint16Array): number {
    const cols = this.cols;
    const nc = this.nc;
    if (nc === 4) {
      let a = rep[cols[0]!]!,
        b = rep[cols[1]!]!,
        c = rep[cols[2]!]!,
        d = rep[cols[3]!]!;
      let t: number;
      if (a > b) { t = a; a = b; b = t; }
      if (c > d) { t = c; c = d; d = t; }
      if (a > c) { t = a; a = c; c = t; }
      if (b > d) { t = b; b = d; d = t; }
      if (b > c) { t = b; b = c; c = t; }
      return ((a * 1024 + b) * 1024 + c) * 1024 + d;
    }
    const tmp: number[] = [];
    for (let c = 0; c < nc; c++) tmp.push(rep[cols[c]!]!);
    tmp.sort((x, y) => x - y);
    let key = 0;
    for (const x of tmp) key = key * 1024 + x;
    return key;
  }

  /**
   * Expected future points of a chance node (n ≥ 1 cards still to come; `deckKey` encodes this.deck).
   * `holds` = Holds remaining, `streak` = canonical streak.
   */
  private chance(n: number, rankMask: number, deckKey: number, holds: number, busts: number, streak: number, need: number): number {
    const deck = this.deck;
    const rep = this.repFor(n, rankMask, deckKey);
    if (this.streakByBoard && streak !== 0) {
      // exact: the streak only changes the reward of a scoring NEXT card (see the field); a Hold empties a lane, so
      // the empty content's own mask is included for Hold-then-play moves
      const cols = this.cols;
      let m = this.scoreMask[0]!;
      for (let c = 0; c < this.nc; c++) m |= this.scoreMask[cols[c]!]!;
      if ((m & rankMask) === 0) streak = 0;
    }
    if (n === 1) {
      // The last card: one rank, no future – cheaper to evaluate than to hash, probe and store.
      const r = 31 - Math.clz32(rankMask);
      deck[r] = 0;
      const v = this.best(r, 0, 0, deckKey - this.deckPow[r]!, holds, busts, streak, rep, need);
      deck[r] = 1;
      return v;
    }
    const a = this.boardKey(rep);
    // streak ≤ 65, busts ≤ 3, holds ≤ 3 → < 2048; deckKey < 2^34 (checked in the constructor; legacy keys < 2^32), so b < 2^53
    // with the 8-bit target distance
    const b = (deckKey * 2048 + ((streak * 4 + busts) * 4 + holds)) * 256 + need;
    this.lookups++;
    const cached = this.memoGet(a, b, n);
    if (cached === cached) {
      this.hits++;
      return cached;
    }
    // INTERRUPTION only at nodes with ≥ ${INTERRUPT_MIN_CARDS} cards left: a smaller subtree (≈ 1–2 ms of work) always runs to
    // completion and is memoised, so every slice of an interrupted / pondered solve makes progress –
    // checking everywhere could abort the same unfinished low-level subtree again and again (livelock).
    if (this.strict) {
      if (this.expanded >= this.budget) throw ABORT; // exact cap: refused before the state is expanded or counted
      this.expanded++;
      this.expandedByLevel[n]!++;
      if ((++this.clockTick & 7) === 0 && now() > this.deadline) throw ABORT;
    } else {
      this.expanded++;
      this.expandedByLevel[n]!++;
      if (n >= INTERRUPT_MIN_CARDS && (this.expanded > this.budget || ((++this.clockTick & 7) === 0 && now() > this.deadline))) throw ABORT;
    }
    let sum = 0;
    const pow = this.deckPow;
    for (let r = 0; r < this.nr; r++) {
      const c = deck[r]!;
      if (c === 0) continue;
      deck[r] = c - 1;
      sum += c * this.best(r, n - 1, c === 1 ? rankMask & ~(1 << r) : rankMask, deckKey - pow[r]!, holds, busts, streak, rep, need);
      deck[r] = c;
    }
    const v = sum / n;
    this.memoSet(a, b, v, n);
    return v;
  }

  /** Value of placing on lane `t` (after an optional Hold of the same lane) – reward + exact future. */
  private place(r: number, t: number, code: number, nAfter: number, maskAfter: number, deckKey: number, holds: number, busts: number, streak: number, need: number, known = -1): number {
    this.moveEvals++;
    const T = this.T;
    const i = code * RANK_STRIDE + r;
    const f = T.flags[i]!;
    const cols = this.cols;
    const saved = cols[t]!;
    let reward = 0;
    let st = streak;
    let bu = busts;
    let nd = need;
    if (f & F_BUST) {
      bu++;
      if (this.resetOnBust) st = 0;
      reward = -this.bustPenalty;
      if (bu >= this.maxLives) return nd === 0 ? reward + this.targetBonus : reward; // out of lives: the game ends, nothing more is scored
    } else if (f & F_CLEARS) {
      // `streak` is canonical; the bonus of canonical+1 equals the bonus of the real streak+1 by construction
      reward = T.points[i]! + this.cr.streakBonusAt(st + 1, i);
      st = this.streakCanon[st < MAX_STREAK ? st + 1 : MAX_STREAK + 1]!;
      if (nd > 0) nd = Math.max(0, nd - Math.floor(reward / TARGET_UNIT));
    } else if (this.resetOnNonScoring) st = 0;
    cols[t] = T.next[i]!;
    if (nAfter === 0) {
      // the board after the last card decides the terminal awards (Blitz perfect = every lane empty)
      const award = terminalAwards(this.cr, cols, bu, this.maxHolds - holds);
      cols[t] = saved;
      if (award > 0) {
        reward += award;
        if (nd > 0) nd = Math.max(0, nd - Math.floor(award / TARGET_UNIT));
      }
      return nd === 0 ? reward + this.targetBonus : reward;
    }
    let v: number;
    if (known >= 0) {
      // the next card is known (root only): branch on it directly, with the partition the chance node would have used
      const deck = this.deck;
      const c = deck[known]!;
      deck[known] = c - 1;
      const rep = this.repFor(nAfter, maskAfter, deckKey);
      v = reward + this.best(known, nAfter - 1, c === 1 ? maskAfter & ~(1 << known) : maskAfter, deckKey - this.deckPow[known]!, holds, bu, st, rep, nd);
      deck[known] = c;
    } else v = reward + this.chance(nAfter, maskAfter, deckKey, holds, bu, st, nd);
    cols[t] = saved;
    return v;
  }

  /**
   * Best exact value for card `r` (already removed from the deck; `nAfter` cards remain after it).
   * `rep` = the partition of the chance node that dealt `r` (valid for `r` and everything after it).
   */
  private best(r: number, nAfter: number, maskAfter: number, deckKey: number, holds: number, busts: number, streak: number, rep: Uint16Array, need: number): number {
    const cols = this.cols;
    const nc = this.nc;
    let best = -Infinity;
    let hasEmpty = false;
    // SAFE-ONLY: busting plays are skipped whenever a non-busting action exists. A STAY is always followed by a play
    // on the emptied lane, which never busts – so with a STAY left no bust is ever forced.
    let skipBusts = false;
    if (this.safeOnly) {
      skipBusts = holds > 0;
      for (let t = 0; t < nc && !skipBusts; t++) if (!(this.T.flags[cols[t]! * RANK_STRIDE + r]! & F_BUST)) skipBusts = true;
    }
    // plain plays (lanes with the same representative are the same move)
    for (let t = 0; t < nc; t++) {
      const code = cols[t]!;
      const rc = rep[code]!;
      if (rc === 0) hasEmpty = true;
      let dup = false;
      for (let p = 0; p < t; p++) if (rep[cols[p]!] === rc) { dup = true; break; }
      if (dup) continue;
      if (skipBusts && this.T.flags[code * RANK_STRIDE + r]! & F_BUST) continue;
      const v = this.place(r, t, code, nAfter, maskAfter, deckKey, holds, busts, streak, need);
      if (v > best) best = v;
    }
    if (holds <= 0) return best;
    if (!this.resetOnHold) {
      // Exact dominance (see header): only "Hold t, play t", and never when an empty lane exists.
      if (hasEmpty) return best;
      for (let t = 0; t < nc; t++) {
        const code = cols[t]!;
        const rc = rep[code]!;
        let dup = false;
        for (let p = 0; p < t; p++) if (rep[cols[p]!] === rc) { dup = true; break; }
        if (dup) continue;
        const saved = cols[t]!;
        cols[t] = 0;
        const v = this.place(r, t, 0, nAfter, maskAfter, deckKey, holds - 1, busts, streak, need);
        cols[t] = saved;
        if (v > best) best = v;
      }
      return best;
    }
    // A Hold resets the streak: its timing matters, so every Hold/target pair stays in the search.
    for (let h = 0; h < nc; h++) {
      const hcode = cols[h]!;
      if (hcode === 0) continue;
      const savedH = hcode;
      cols[h] = 0;
      for (let t = 0; t < nc; t++) {
        const v = this.place(r, t, cols[t]!, nAfter, maskAfter, deckKey, holds - 1, busts, 0, need);
        if (v > best) best = v;
      }
      cols[h] = savedH;
    }
    return best;
  }

  private load(root: CompactState): number {
    this.cols.set(root.cols);
    let rankMask = 0;
    let deckKey = 0;
    for (let r = 0; r < this.nr; r++) {
      const c = root.deck[r]!;
      this.deck[r] = c;
      if (c > 0) rankMask |= 1 << r;
      deckKey += c * this.deckPow[r]!;
    }
    const reps = this.repsFor(rankMask, Math.min(root.n, 63));
    this.rep = reps.rep;
    this.classes = reps.classes;
    this.rootMask = rankMask;
    // A position with MORE cards to come than the previous one = a new endgame (new game, or an undo).
    if (root.n > this.lastRootCards) {
      this.epoch++;
      if (this.epoch > 255) {
        this.epoch = 1;
        this.entryEpoch.fill(0);
      }
    }
    this.lastRootCards = root.n;
    return deckKey;
  }
  private classes = 0;
  private rootMask = 0;

  /** Exact value of one root move (any legal Hold/target pair, including the dominated ones the UI lists). */
  private rootMove(root: CompactState, r: number, m: number, deckKey: number, known = -1): number {
    const hold = moveHold(m);
    const target = moveTarget(m);
    const cols = this.cols;
    let holds = root.holds;
    let streak = this.streakCanon[Math.min(root.streak, MAX_STREAK)]!;
    let savedH = 0;
    if (hold >= 0) {
      savedH = cols[hold]!;
      cols[hold] = 0;
      holds--;
      if (this.resetOnHold) streak = 0;
    }
    const v = this.place(r, target, cols[target]!, root.n, this.rootMask, deckKey, holds, root.busts, streak, this.needFor(root.score), known);
    if (hold >= 0) cols[hold] = savedH;
    return v;
  }

  /**
   * Exact values of `moves` for card `r` (already removed from `root.deck`; `root.n` cards remain after it).
   * Stops at `deadlineMs` (absolute performance.now()) or after `maxExpanded` newly expanded states;
   * everything solved so far stays in the memo, so a later call resumes instead of restarting.
   */
  solve(root: CompactState, r: number, moves: ArrayLike<number>, deadlineMs = Infinity, maxExpanded = Infinity, known = -1, strict = false): EndgameResult {
    const t0 = now();
    this.strict = strict;
    // KNOWN NEXT CARD (Blitz): the root placement is followed by this rank for certain instead of a chance node. It is
    // consumed in the root's own place() call and never reaches the memo (every deeper node is an ordinary chance node).
    if (known >= 0 && !(root.deck[known]! > 0)) throw new Error(`EndgameSolver: the known next card (rank ${known}) is not in the remaining deck`);
    // The streak reduction is only guaranteed for `horizon` further cards.
    if (root.n + 1 > this.horizon) throw new Error(`EndgameSolver: ${root.n + 1} cards remaining exceeds the configured horizon (${this.horizon})`);
    this.deadline = deadlineMs;
    this.budget = maxExpanded;
    this.expanded = 0;
    this.moveEvals = 0;
    this.lookups = 0;
    this.hits = 0;
    const values = new Float64Array(moves.length);
    const deckKey = this.load(root);
    let complete = true;
    let stoppedBy: 'deadline' | 'states' | null = null;
    try {
      for (let i = 0; i < moves.length; i++) values[i] = this.rootMove(root, r, moves[i]!, deckKey, known);
    } catch (e) {
      if (e !== ABORT) throw e;
      complete = false;
      // the abort site tests the state budget first, so a count at / over the budget is what stopped it
      stoppedBy = (strict ? this.expanded >= this.budget : this.expanded > this.budget) ? 'states' : 'deadline';
      this.cols.set(root.cols);
      for (let k = 0; k < this.nr; k++) this.deck[k] = root.deck[k]!;
    } finally {
      this.strict = false;
    }
    return {
      values,
      telemetry: { complete, expanded: this.expanded, moveEvals: this.moveEvals, memoLookups: this.lookups, memoHits: this.hits, timeMs: now() - t0, columnClasses: this.classes, stoppedBy },
    };
  }

  /** Exact expected future points of a position BEFORE the next card is revealed (NaN if interrupted). */
  stateValue(s: CompactState, deadlineMs = Infinity, maxExpanded = Infinity): number {
    if (s.n <= 0) return 0;
    if (s.n > this.horizon) throw new Error(`EndgameSolver: ${s.n} cards remaining exceeds the configured horizon (${this.horizon})`);
    this.deadline = deadlineMs;
    this.budget = maxExpanded;
    this.expanded = 0;
    const deckKey = this.load(s);
    try {
      return this.chance(s.n, this.rootMask, deckKey, s.holds, s.busts, this.streakCanon[Math.min(s.streak, MAX_STREAK)]!, this.needFor(s.score));
    } catch (e) {
      if (e !== ABORT) throw e;
      this.cols.set(s.cols);
      for (let k = 0; k < this.nr; k++) this.deck[k] = s.deck[k]!;
      return NaN;
    }
  }

  /**
   * The exact plan for the NEXT card, whatever it is: best move and value per rank still in the deck.
   * This is what a background "ponder" pass prepares between two cards, and what the debug view shows.
   * `enumerate` lists the legal moves for a rank (the caller's move generator, so the UI sees its own moves).
   */
  planNextCard(s: CompactState, enumerate: (s: CompactState, r: number, out: Int32Array) => number, deadlineMs = Infinity): NextCardPlan[] | null {
    const out: NextCardPlan[] = [];
    const buf = new Int32Array(64);
    const T = this.T;
    const work: CompactState = { cols: Int32Array.from(s.cols), deck: Int32Array.from(s.deck), n: s.n, holds: s.holds, holdsUsed: s.holdsUsed, busts: s.busts, streak: s.streak, score: s.score };
    for (let r = 0; r < this.nr; r++) {
      const copies = s.deck[r]!;
      if (copies === 0) continue;
      work.deck[r] = copies - 1;
      work.n = s.n - 1;
      const k = enumerate(work, r, buf);
      const res = this.solve(work, r, buf.subarray(0, k), deadlineMs);
      work.deck[r] = copies;
      work.n = s.n;
      if (!res.telemetry.complete) return null;
      let bi = 0;
      for (let i = 1; i < k; i++) if (res.values[i]! > res.values[bi]!) bi = i;
      const m = buf[bi]!;
      const hold = moveHold(m);
      const target = moveTarget(m);
      const code = hold === target ? 0 : s.cols[target]!;
      const f = T.flags[code * RANK_STRIDE + r]!;
      const scores = !(f & F_BUST) && (f & F_CLEARS) !== 0;
      const reward = scores ? T.points[code * RANK_STRIDE + r]! + this.cr.streakBonusAt(s.streak + 1, code * RANK_STRIDE + r) : 0;
      out.push({ rank: r, copies, move: m, value: res.values[bi]!, reward, scores, busts: (f & F_BUST) !== 0 });
    }
    return out;
  }
}

const solvers = new WeakMap<CompactRules, Map<string, EndgameSolver>>();
/** Phase-15 research solvers (both exact reductions on) – a SEPARATE cache, so they never share a memo with production's. */
const reducedSolvers = new WeakMap<CompactRules, Map<string, EndgameSolver>>();

/**
 * One solver (and memo) per rule set AND objective/policy: a memo filled under one bust penalty, move policy
 * (`safeOnly`, phase 14) or target objective (phase 14) is wrong under another.
 * …and per solver configuration: `reductions` (phase 15, SearchConfig.endgame.reductions) = the research options
 * `multisetPartition` + `streakByBoard`. Their values are identical, but a memo is only ever filled by one configuration,
 * so production's memo contents and its per-decision state counts (the budgets) cannot change because a research
 * engine ran in the same process. `reductions` false (the default) returns exactly the solver production always got.
 */
export function endgameSolverFor(
  cr: CompactRules,
  memoSizeLog2 = 20,
  bustPenalty = 0,
  reductions = false,
  policy: { readonly safeOnly?: boolean; readonly target?: { readonly score: number; readonly bonus: number } } = {},
): EndgameSolver | null {
  const safeOnly = policy.safeOnly === true;
  const target = policy.target;
  if (!EndgameSolver.supports(cr)) return null;
  const cache = reductions ? reducedSolvers : solvers;
  let byPenalty = cache.get(cr);
  if (!byPenalty) {
    byPenalty = new Map();
    cache.set(cr, byPenalty);
  }
  const key = `${bustPenalty}:${safeOnly ? 'safe' : 'open'}:${target && target.bonus > 0 ? `${target.score}+${target.bonus}` : '-'}`;
  let s = byPenalty.get(key);
  if (!s) {
    const pol = { safeOnly, target: target?.score, targetBonus: target?.bonus };
    s = new EndgameSolver(cr, reductions ? { memoSizeLog2, bustPenalty, multisetPartition: true, streakByBoard: true, ...pol } : { memoSizeLog2, bustPenalty, ...pol });
    byPenalty.set(key, s);
  }
  return s;
}
