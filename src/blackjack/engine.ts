/**
 * BLACKJACK ARENA – expected-value engine.
 *
 * Every number comes from exact enumeration over the UNSEEN POOL by value group (A, 2…9, T) with memoisation on the
 * pool composition. The pool contains the physical undealt cards AND the dealt-but-unidentified cards (the dealer's
 * hole card, a card never revealed). Under a uniform shuffle those are exchangeable, so:
 *
 *   • the next card off the shoe is uniform over the pool minus whatever the hole card is known to be;
 *   • the hole card is uniform over the pool, restricted to the ranks the dealer's check left possible (peek);
 *   • with the check applied (dealer showed A or T and had no natural), P(next draw = r) =
 *       Σ_h P(hole = h) · (g_r − [h = r]) / (n − 1)   with   P(hole = h) = allowed(h) · g_h / Σ allowed · g
 *     – exact, and the belief about the hole card stays of this form after every draw.
 *
 * The player's whole round is one recursion (`value` → `finish` → next split hand → dealer), so split hands share the
 * shoe and the dealer result exactly. Values are NET chips per unit of the original stake. A node budget guards the
 * enumeration; when it is exceeded the split is re-evaluated as two independent hands and labelled approximate.
 *
 * Nothing here looks at future cards: the input is the public state only (pool counts, visible hands, rules).
 */
import { GROUP_ACE, GROUP_COUNT, GROUP_TEN, GROUP_VALUE } from './cards';
import { totalOf } from './hand';
import type { BlackjackRules } from './rules';

export type Action = 'STAND' | 'HIT' | 'DOUBLE' | 'SPLIT';
export const ACTIONS: readonly Action[] = ['STAND', 'HIT', 'DOUBLE', 'SPLIT'];

/** Dealer outcome index: 4…21 = final total, 22 = bust, 23 = natural. */
const D_BUST = 22;
const D_NATURAL = 23;
const D_SIZE = 24;

export interface HandSpec {
  readonly hard: number;
  readonly hasAce: boolean;
  readonly ncards: number;
  /** The hand came from a split (no natural bonus, doubling only with DAS). */
  readonly split: boolean;
}

export interface FinishedHand {
  /** Final total, or 0 for a bust. */
  readonly total: number;
  /** Stake multiplier (2 after a double). */
  readonly mult: number;
}

export interface PoolInput {
  readonly rules: BlackjackRules;
  /** Unseen pool by value group (10 entries). */
  readonly groups: readonly number[];
  /** Members of the pool that are already dealt (hole card, hidden second card, never-revealed cards) – not drawable. */
  readonly reserved: number;
  /** Dealer upcard group. */
  readonly dealerUp: number;
  /** The dealer checked for a natural and had none (hole card conditioned). */
  readonly peekApplied: boolean;
  readonly nodeBudget: number;
}

export interface DecisionInput extends PoolInput {
  readonly hand: HandSpec;
  /** Can this two-card hand be split (pair under the configured rule, split count allows)? Its group when yes. */
  readonly pairGroup: number | null;
  /** First-card groups of split hands still waiting to be played after this one. */
  readonly queue: readonly number[];
  readonly finished: readonly FinishedHand[];
  /** Additional stakes, in units of the original, the bankroll can still cover. */
  readonly extraUnits: number;
}

/** exact – full enumeration (split hands played jointly); approximate – a split valued as two independent hands (joint enumeration over budget). */
export type Quality = 'exact' | 'approximate';

export interface ActionValue {
  readonly action: Action;
  /** Expected net chips for the WHOLE round (every hand), per unit of the original stake. */
  readonly ev: number;
  readonly quality: Quality;
  readonly note: string | null;
}

export interface DecisionResult {
  readonly actions: readonly ActionValue[];
  readonly best: Action;
  readonly nodes: number;
  readonly budgetHit: boolean;
}

class BudgetExceeded extends Error {}

// -- memo tables -----------------------------------------------------------------------------------------------
// Open-addressing hash tables on typed arrays: one combined numeric key (pool key × stride + sub-state) per entry,
// no per-composition Map objects. Used whenever the combined key fits a double exactly (< 2^53 – every one- and
// two-deck position); otherwise a string-keyed Map keeps the same contract.

interface Table {
  get(gkey: number, sub: number): number | undefined;
  set(gkey: number, sub: number, v: number): void;
}

const EMPTY = -1;

class FlatTable implements Table {
  private keys: Float64Array;
  private vals: Float64Array;
  private mask: number;
  private count = 0;

  constructor(
    private readonly stride: number,
    capacity = 1 << 12,
  ) {
    this.keys = new Float64Array(capacity).fill(EMPTY);
    this.vals = new Float64Array(capacity);
    this.mask = capacity - 1;
  }

  private static hash(k: number): number {
    return Math.imul((k % 2147483647) | 0, 0x9e3779b1) >>> 0;
  }

  get(gkey: number, sub: number): number | undefined {
    const k = gkey * this.stride + sub;
    const keys = this.keys;
    let i = FlatTable.hash(k) & this.mask;
    for (;;) {
      const at = keys[i]!;
      if (at === k) return this.vals[i];
      if (at === EMPTY) return undefined;
      i = (i + 1) & this.mask;
    }
  }

  set(gkey: number, sub: number, v: number): void {
    if ((this.count + 1) * 2 > this.keys.length) this.grow();
    const k = gkey * this.stride + sub;
    let i = FlatTable.hash(k) & this.mask;
    for (;;) {
      const at = this.keys[i]!;
      if (at === EMPTY) {
        this.keys[i] = k;
        this.vals[i] = v;
        this.count++;
        return;
      }
      if (at === k) {
        this.vals[i] = v;
        return;
      }
      i = (i + 1) & this.mask;
    }
  }

  private grow(): void {
    const oldK = this.keys;
    const oldV = this.vals;
    this.keys = new Float64Array(oldK.length * 2).fill(EMPTY);
    this.vals = new Float64Array(oldK.length * 2);
    this.mask = this.keys.length - 1;
    this.count = 0;
    for (let i = 0; i < oldK.length; i++) {
      const k = oldK[i]!;
      if (k === EMPTY) continue;
      let j = FlatTable.hash(k) & this.mask;
      while (this.keys[j] !== EMPTY) j = (j + 1) & this.mask;
      this.keys[j] = k;
      this.vals[j] = oldV[i]!;
      this.count++;
    }
  }
}

class StringTable implements Table {
  private readonly map = new Map<string, number>();
  get(gkey: number, sub: number): number | undefined {
    return this.map.get(`${gkey}:${sub}`);
  }
  set(gkey: number, sub: number, v: number): void {
    this.map.set(`${gkey}:${sub}`, v);
  }
}

function makeTable(gkeyRange: number, stride: number): Table {
  return gkeyRange * stride < 2 ** 53 ? new FlatTable(stride) : new StringTable();
}

const DEALER_STRIDE = 64;

/** Base-44 digit of a finished hand: total 0…21, +22 when doubled. */
function finishedCode(total: number, mult: number): number {
  return total + (mult > 1 ? 22 : 0);
}

export function payoff(total: number, d: number): number {
  if (total === 0) return -1;
  if (d === D_NATURAL) return -1;
  if (d === D_BUST) return 1;
  return total > d ? 1 : total < d ? -1 : 0;
}

function doubleAllowed(rules: BlackjackRules, total: number, soft: boolean, split: boolean): boolean {
  if (split && !rules.doubleAfterSplit) return false;
  if (rules.doubleOn === 'any2') return true;
  if (soft) return false;
  if (rules.doubleOn === '9-11') return total >= 9 && total <= 11;
  return total >= 10 && total <= 11;
}

/**
 * One evaluator = one public position (pool, dealer upcard, peek state, rules). It may be asked about several hands
 * (the bet integration removes each possible second card in turn); the memo tables are shared across those calls
 * because every key contains the pool composition.
 */
export class Evaluator {
  private readonly g: Int32Array;
  private n: number;
  private key = 0;
  private readonly mul: number[];
  private readonly peekActive: boolean;
  private readonly banned: number;
  nodes = 0;
  /** Dealer outcome distributions, referenced by index from the two dealer tables. */
  private readonly dists: Float64Array[] = [];
  private readonly startTab: Table;
  private readonly dealerTab: Table;
  private readonly valueTab: Table;
  private readonly probs: Float64Array[] = [];
  private depth = 0;

  constructor(
    private readonly rules: BlackjackRules,
    groups: readonly number[],
    private reserved: number,
    private readonly up: number,
    peekApplied: boolean,
    private readonly budget: number,
  ) {
    if (groups.length !== GROUP_COUNT) throw new Error('groups must have 10 entries');
    this.g = Int32Array.from(groups);
    this.n = 0;
    this.mul = new Array<number>(GROUP_COUNT);
    let m = 1;
    for (let i = 0; i < GROUP_COUNT; i++) {
      this.n += groups[i]!;
      this.mul[i] = m;
      this.key += groups[i]! * m;
      m *= groups[i]! + 1;
    }
    this.peekActive = peekApplied && (up === GROUP_ACE || up === GROUP_TEN);
    this.banned = up === GROUP_ACE ? GROUP_TEN : GROUP_ACE;
    // m = number of distinct pool keys; the value sub-state is finKey (< 44^(hands−1)) × 8192 (see stateKey)
    const finRange = Math.pow(44, Math.max(rules.maxHands, 2) - 1);
    this.startTab = makeTable(m, 1);
    this.dealerTab = makeTable(m, DEALER_STRIDE);
    this.valueTab = makeTable(m, finRange * 8192);
  }

  /** Remove one card of `group` from the pool (a card became visible). */
  remove(group: number): void {
    if (this.g[group]! <= 0) throw new Error('remove from empty group');
    this.g[group]!--;
    this.n--;
    this.key -= this.mul[group]!;
  }

  add(group: number): void {
    this.g[group]!++;
    this.n++;
    this.key += this.mul[group]!;
  }

  /** A reserved (dealt, unknown) card was identified: it leaves the pool and the reserved count. */
  revealReserved(group: number): void {
    this.remove(group);
    this.reserved--;
  }

  unrevealReserved(group: number): void {
    this.add(group);
    this.reserved++;
  }

  poolSize(): number {
    return this.n;
  }

  count(group: number): number {
    return this.g[group]!;
  }

  /** Node count at which the current split enumeration started, or -1 outside one (only splits are budgeted). */
  private splitStart = -1;

  private tick(): void {
    this.nodes++;
    if (this.splitStart >= 0 && this.nodes - this.splitStart > this.budget) throw new BudgetExceeded();
  }

  private scratch(): Float64Array {
    const p = this.probs[this.depth] ?? (this.probs[this.depth] = new Float64Array(GROUP_COUNT));
    return p;
  }

  /** P(next card off the shoe = group). False when nothing is drawable. */
  private drawProbs(out: Float64Array): boolean {
    const n = this.n;
    if (n - this.reserved <= 0) return false;
    const g = this.g;
    if (!this.peekActive) {
      for (let i = 0; i < GROUP_COUNT; i++) out[i] = g[i]! / n;
      return true;
    }
    const allowed = n - g[this.banned]!;
    if (allowed <= 0 || n < 2) {
      for (let i = 0; i < GROUP_COUNT; i++) out[i] = g[i]! / n;
      return true;
    }
    for (let i = 0; i < GROUP_COUNT; i++) {
      const ph = i === this.banned ? 0 : g[i]! / allowed;
      out[i] = (g[i]! - ph) / (n - 1);
    }
    return true;
  }

  /** The dealer's final-outcome distribution from the current pool, hole card unknown (conditioned when peeked). */
  dealerDist(): Float64Array {
    const hit = this.startTab.get(this.key, 0);
    if (hit !== undefined) return this.dists[hit]!;
    const out = new Float64Array(D_SIZE);
    const g = this.g;
    const n = this.n;
    const allowed = this.peekActive ? n - g[this.banned]! : n;
    const upV = GROUP_VALUE[this.up]!;
    for (let i = 0; i < GROUP_COUNT; i++) {
      if (g[i] === 0) continue;
      if (this.peekActive && i === this.banned && allowed > 0) continue;
      const p = g[i]! / (this.peekActive && allowed > 0 ? allowed : n);
      this.remove(i);
      this.reserved--;
      const hard = upV + GROUP_VALUE[i]!;
      const hasAce = this.up === GROUP_ACE || i === GROUP_ACE;
      if (hasAce && hard === 11) {
        out[D_NATURAL] += p;
      } else {
        const d = this.dealerRec(hard, hasAce);
        for (let k = 0; k < D_SIZE; k++) out[k] += p * d[k]!;
      }
      this.reserved++;
      this.add(i);
    }
    this.startTab.set(this.key, 0, this.dists.push(out) - 1);
    return out;
  }

  private dealerRec(hard: number, hasAce: boolean): Float64Array {
    const state = hard * 2 + (hasAce ? 1 : 0);
    const hit = this.dealerTab.get(this.key, state);
    if (hit !== undefined) return this.dists[hit]!;
    this.tick();
    const out = new Float64Array(D_SIZE);
    const { total, soft } = totalOf(hard, hasAce);
    if (total > 21) out[D_BUST] = 1;
    else if (total >= 17 && !(this.rules.dealerHitsSoft17 && soft && total === 17)) out[total] = 1;
    else if (this.n - this.reserved <= 0) out[total] = 1; // shoe exhausted: the dealer stands where it is (assumption)
    else {
      const n = this.n;
      const g = this.g;
      for (let i = 0; i < GROUP_COUNT; i++) {
        if (g[i] === 0) continue;
        const p = g[i]! / n;
        this.remove(i);
        const d = this.dealerRec(hard + GROUP_VALUE[i]!, hasAce || i === GROUP_ACE);
        for (let k = 0; k < D_SIZE; k++) out[k] += p * d[k]!;
        this.add(i);
      }
    }
    this.dealerTab.set(this.key, state, this.dists.push(out) - 1);
    return out;
  }

  /** Expected payoff of the finished hands against the dealer, from the current pool. */
  private settle(finished: readonly number[], finishedMult: readonly number[], finishedCount: number): number {
    let allBust = true;
    for (let h = 0; h < finishedCount; h++) if (finished[h] !== 0) allBust = false;
    if (allBust) {
      let s = 0;
      for (let h = 0; h < finishedCount; h++) s -= finishedMult[h]!;
      return s;
    }
    const dist = this.dealerDist();
    let ev = 0;
    for (let d = 4; d < D_SIZE; d++) {
      const p = dist[d]!;
      if (p === 0) continue;
      let pay = 0;
      for (let h = 0; h < finishedCount; h++) pay += payoff(finished[h]!, d) * finishedMult[h]!;
      ev += p * pay;
    }
    return ev;
  }

  // -- the round recursion -------------------------------------------------------------------------------------

  private readonly fin: number[] = [0, 0, 0, 0];
  private readonly finMult: number[] = [0, 0, 0, 0];
  private finCount = 0;
  private finKey = 0;
  private queue: readonly number[] = [];
  private qi = 0;
  private split = false;

  private stateKey(hard: number, hasAce: boolean, ncards: number, extra: number): number {
    // hard ≤ 31 (5) · hasAce (1) · ncards==2 (1) · extra 0…3 (2) · qi 0…3 (2) · split (1) · finKey < 44³ (17 bits)
    return ((((((this.finKey * 2 + (this.split ? 1 : 0)) * 4 + this.qi) * 4 + Math.min(extra, 3)) * 2 + (ncards === 2 ? 1 : 0)) * 2 + (hasAce ? 1 : 0)) * 32 + hard);
  }

  /** The current hand is finished with `total` (0 = bust) and `mult`: go on to the next split hand, or settle. */
  private finish(total: number, mult: number, extra: number): number {
    const h = this.finCount;
    this.fin[h] = total;
    this.finMult[h] = mult;
    this.finCount = h + 1;
    const savedKey = this.finKey;
    this.finKey = savedKey * 44 + finishedCode(total, mult);
    let v: number;
    if (this.qi < this.queue.length) {
      const first = this.queue[this.qi]!;
      this.qi++;
      v = this.startHand(first, extra);
      this.qi--;
    } else {
      v = this.settle(this.fin, this.finMult, this.finCount);
    }
    this.finKey = savedKey;
    this.finCount = h;
    return v;
  }

  /** A split hand with first card `first` receives its second card. */
  private startHand(first: number, extra: number): number {
    const p = this.scratch();
    if (!this.drawProbs(p)) {
      // nothing to draw: the hand stays a single card (shoe exhausted) – settle it as its own total
      const { total } = totalOf(GROUP_VALUE[first]!, first === GROUP_ACE);
      return this.finish(total, 1, extra);
    }
    this.depth++;
    let ev = 0;
    const acesLock = first === GROUP_ACE && this.rules.splitAcesOneCard;
    for (let i = 0; i < GROUP_COUNT; i++) {
      const pi = p[i]!;
      if (pi === 0) continue;
      this.remove(i);
      const hard = GROUP_VALUE[first]! + GROUP_VALUE[i]!;
      const hasAce = first === GROUP_ACE || i === GROUP_ACE;
      let v: number;
      if (acesLock) {
        const { total } = totalOf(hard, hasAce);
        v = this.finish(total, 1, extra);
      } else {
        v = this.value(hard, hasAce, 2, extra);
      }
      ev += pi * v;
      this.add(i);
    }
    this.depth--;
    return ev;
  }

  /** Best achievable round value from a hand in play. */
  private value(hard: number, hasAce: boolean, ncards: number, extra: number): number {
    const sk = this.stateKey(hard, hasAce, ncards, extra);
    const memo = this.valueTab.get(this.key, sk);
    if (memo !== undefined) return memo;
    this.tick();
    const { total, soft } = totalOf(hard, hasAce);
    let best = this.finish(total, 1, extra);
    const hit = this.hitValue(hard, hasAce, ncards, extra);
    if (hit !== null && hit > best) best = hit;
    if (ncards === 2 && extra >= 1 && doubleAllowed(this.rules, total, soft, this.split)) {
      const dbl = this.doubleValue(hard, hasAce, extra);
      if (dbl !== null && dbl > best) best = dbl;
    }
    this.valueTab.set(this.key, sk, best);
    return best;
  }

  private hitValue(hard: number, hasAce: boolean, ncards: number, extra: number): number | null {
    const p = this.scratch();
    if (!this.drawProbs(p)) return null;
    this.depth++;
    let ev = 0;
    for (let i = 0; i < GROUP_COUNT; i++) {
      const pi = p[i]!;
      if (pi === 0) continue;
      this.remove(i);
      const h2 = hard + GROUP_VALUE[i]!;
      const a2 = hasAce || i === GROUP_ACE;
      const v = h2 > 21 ? this.finish(0, 1, extra) : this.value(h2, a2, ncards + 1, extra);
      ev += pi * v;
      this.add(i);
    }
    this.depth--;
    return ev;
  }

  private doubleValue(hard: number, hasAce: boolean, extra: number): number | null {
    const p = this.scratch();
    if (!this.drawProbs(p)) return null;
    this.depth++;
    let ev = 0;
    for (let i = 0; i < GROUP_COUNT; i++) {
      const pi = p[i]!;
      if (pi === 0) continue;
      this.remove(i);
      const h2 = hard + GROUP_VALUE[i]!;
      const { total } = totalOf(h2, hasAce || i === GROUP_ACE);
      ev += pi * this.finish(total > 21 ? 0 : total, 2, extra - 1);
      this.add(i);
    }
    this.depth--;
    return ev;
  }

  private snapshot() {
    return { g: Int32Array.from(this.g), n: this.n, key: this.key, reserved: this.reserved, nodes: this.nodes, depth: this.depth, fin: this.fin.slice(), finMult: this.finMult.slice(), finCount: this.finCount, finKey: this.finKey, queue: this.queue, qi: this.qi, split: this.split };
  }

  private restore(s: ReturnType<Evaluator['snapshot']>): void {
    this.g.set(s.g);
    this.n = s.n;
    this.key = s.key;
    this.reserved = s.reserved;
    this.nodes = s.nodes;
    this.depth = s.depth;
    for (let i = 0; i < s.fin.length; i++) {
      this.fin[i] = s.fin[i]!;
      this.finMult[i] = s.finMult[i]!;
    }
    this.finCount = s.finCount;
    this.finKey = s.finKey;
    this.queue = s.queue;
    this.qi = s.qi;
    this.split = s.split;
  }

  private setRound(split: boolean, queue: readonly number[], finished: readonly FinishedHand[]): void {
    this.split = split;
    this.queue = queue;
    this.qi = 0;
    this.finCount = finished.length;
    this.finKey = 0;
    for (let h = 0; h < finished.length; h++) {
      this.fin[h] = finished[h]!.total;
      this.finMult[h] = finished[h]!.mult;
      this.finKey = this.finKey * 44 + finishedCode(finished[h]!.total, finished[h]!.mult);
    }
  }

  /**
   * Values of every legal action for `hand` in the current pool. Throws BudgetExceeded only from the split
   * enumeration (caught by `evaluateDecision`); stand / hit / double enumerations are small.
   */
  actionValues(hand: HandSpec, pairGroup: number | null, queue: readonly number[], finished: readonly FinishedHand[], extra: number): ActionValue[] {
    const out: ActionValue[] = [];
    this.setRound(hand.split, queue, finished);
    const { total, soft } = totalOf(hand.hard, hand.hasAce);
    out.push({ action: 'STAND', ev: this.finish(total, 1, extra), quality: 'exact', note: null });
    const hit = this.hitValue(hand.hard, hand.hasAce, hand.ncards, extra);
    if (hit !== null) out.push({ action: 'HIT', ev: hit, quality: 'exact', note: null });
    if (hand.ncards === 2 && extra >= 1 && doubleAllowed(this.rules, total, soft, hand.split)) {
      const dbl = this.doubleValue(hand.hard, hand.hasAce, extra);
      if (dbl !== null) out.push({ action: 'DOUBLE', ev: dbl, quality: 'exact', note: null });
    }
    if (pairGroup !== null && hand.ncards === 2 && extra >= 1 && this.n - this.reserved >= 1) {
      // both hands start with the pair card; the first one is dealt its second card now, the other waits in the queue
      this.setRound(true, [pairGroup, ...queue], finished);
      // the enumeration mutates the pool and the round registers as it recurses; a budget abort unwinds past the
      // restoring half of every remove/add pair, so the whole mutable state is snapshotted and put back
      const snap = this.snapshot();
      this.splitStart = this.nodes;
      try {
        const v = this.startHand(pairGroup, extra - 1);
        out.push({ action: 'SPLIT', ev: v, quality: 'exact', note: null });
      } catch (e) {
        if (!(e instanceof BudgetExceeded)) throw e;
        this.restore(snap);
        this.splitStart = -1; // the fallback is not budgeted
        out.push({ action: 'SPLIT', ev: this.approximateSplit(pairGroup, queue, finished, extra - 1), quality: 'approximate', note: 'independent-hands approximation (enumeration budget exceeded)' });
      } finally {
        this.splitStart = -1;
      }
      this.setRound(hand.split, queue, finished);
    }
    return out;
  }

  /** Two independent split hands (each played optimally on the current pool) plus the queued and finished hands. */
  private approximateSplit(pairGroup: number, queue: readonly number[], finished: readonly FinishedHand[], extra: number): number {
    const fresh = (): Evaluator => {
      const e = new Evaluator(this.rules, Array.from(this.g), this.reserved, this.up, this.peekActive, Number.POSITIVE_INFINITY);
      e.setRound(true, [], []);
      return e;
    };
    const one = fresh();
    const v1 = one.startHand(pairGroup, Math.max(extra - 1, 0));
    this.nodes += one.nodes;
    let rest = 0;
    for (const q of queue) {
      const e = fresh();
      rest += e.startHand(q, 0);
      this.nodes += e.nodes;
    }
    if (finished.length > 0) {
      const e = fresh();
      rest += e.settle(
        finished.map((f) => f.total),
        finished.map((f) => f.mult),
        finished.length,
      );
    }
    return 2 * v1 + rest;
  }
}

/** Every legal action valued; `best` is the maximum (ties → the earlier of STAND, HIT, DOUBLE, SPLIT). */
export function evaluateDecision(input: DecisionInput): DecisionResult {
  const ev = new Evaluator(input.rules, input.groups, input.reserved, input.dealerUp, input.peekApplied, input.nodeBudget);
  const actions = ev.actionValues(input.hand, input.pairGroup, input.queue, input.finished, input.extraUnits);
  let best = actions[0]!;
  for (const a of actions) if (a.ev > best.ev + 1e-12) best = a;
  return { actions, best: best.action, nodes: ev.nodes, budgetHit: actions.some((a) => a.quality !== 'exact') };
}

// -- betting ---------------------------------------------------------------------------------------------------

export interface BetInput {
  readonly rules: BlackjackRules;
  /** Unseen pool by group AFTER the dealer upcard and the player's first card were removed (hidden second card and hole card are still members). */
  readonly groups: readonly number[];
  /** 13-rank unseen counts (same pool) – needed only for the same-rank ten-split rule. */
  readonly unseen: readonly number[];
  readonly reserved: number;
  readonly dealerUp: number;
  readonly firstGroup: number;
  readonly firstRank: number;
  readonly bankroll: number;
  readonly nodeBudget: number;
}

export interface StakeValue {
  readonly stake: number;
  readonly legal: boolean;
  readonly extraUnits: number;
  /** Expected net chips of the whole hand at this stake. */
  readonly ev: number;
  readonly unitEv: number;
}

export interface BetResult {
  readonly stakes: readonly StakeValue[];
  readonly best: number | null;
  /** Expected net per unit with unlimited extra stakes (for display). */
  readonly unitEv: number;
  /** Probability of a player natural with this first card. */
  readonly pNatural: number;
  /** Unit EV under even-money naturals (same otherwise) – shows the natural-payout sensitivity. */
  readonly unitEvEvenMoney: number;
  /** Best stake under even-money naturals. */
  readonly bestEvenMoney: number | null;
  /** Unit EV under the OTHER peek rule (null when the upcard makes peek irrelevant). */
  readonly unitEvOtherPeek: number | null;
  readonly bestOtherPeek: number | null;
  readonly nodes: number;
  readonly budgetHit: boolean;
  /** Per possible second card: its probability and the hand's unit value (unlimited extra stakes). */
  readonly bySecond: readonly { group: number; p: number; value: number }[];
}

/** Expected net per unit for the hand after the second card `second` is known (pool already without it). */
function handValueGiven(ev: Evaluator, rules: BlackjackRules, up: number, first: number, second: number, extra: number, canSplit: boolean, naturalPayout: number): { v: number; natural: boolean; budgetHit: boolean } {
  const n = ev.poolSize();
  const natural = (first === GROUP_ACE && second === GROUP_TEN) || (first === GROUP_TEN && second === GROUP_ACE);
  let pBj = 0;
  if (up === GROUP_ACE) pBj = ev.count(GROUP_TEN) / n;
  else if (up === GROUP_TEN) pBj = ev.count(GROUP_ACE) / n;
  if (natural) return { v: (1 - pBj) * naturalPayout, natural: true, budgetHit: false };
  const hand: HandSpec = { hard: GROUP_VALUE[first]! + GROUP_VALUE[second]!, hasAce: first === GROUP_ACE || second === GROUP_ACE, ncards: 2, split: false };
  const acts = ev.actionValues(hand, canSplit && first === second ? first : null, [], [], extra);
  let best = -Infinity;
  for (const a of acts) if (a.ev > best) best = a.ev;
  const budgetHit = acts.some((a) => a.quality !== 'exact');
  if (rules.dealerPeek === 'peek') return { v: pBj * -1 + (1 - pBj) * best, natural: false, budgetHit };
  return { v: best, natural: false, budgetHit };
}

function unitValue(input: BetInput, rules: BlackjackRules, extra: number, naturalPayout: number): { unit: number; pNatural: number; nodes: number; budgetHit: boolean; bySecond: { group: number; p: number; value: number }[] } {
  const peek = rules.dealerPeek === 'peek';
  const ev = new Evaluator(rules, input.groups, input.reserved, input.dealerUp, peek, input.nodeBudget);
  const n = ev.poolSize();
  let unit = 0;
  let pNatural = 0;
  let budgetHit = false;
  const bySecond: { group: number; p: number; value: number }[] = [];
  for (let s = 0; s < GROUP_COUNT; s++) {
    const c = ev.count(s);
    if (c === 0) continue;
    const p = c / n;
    ev.revealReserved(s);
    let v: number;
    if (s === input.firstGroup && s === GROUP_TEN && rules.splitTens === 'same-rank') {
      // the pair is splittable only when the second ten has the SAME rank as the first
      const sameRank = (input.unseen[input.firstRank] ?? 0) / c;
      const withSplit = handValueGiven(ev, rules, input.dealerUp, input.firstGroup, s, extra, true, naturalPayout);
      const noSplit = handValueGiven(ev, rules, input.dealerUp, input.firstGroup, s, extra, false, naturalPayout);
      v = sameRank * withSplit.v + (1 - sameRank) * noSplit.v;
      budgetHit ||= withSplit.budgetHit || noSplit.budgetHit;
    } else {
      const r = handValueGiven(ev, rules, input.dealerUp, input.firstGroup, s, extra, true, naturalPayout);
      v = r.v;
      if (r.natural) pNatural += p;
      budgetHit ||= r.budgetHit;
    }
    ev.unrevealReserved(s);
    unit += p * v;
    bySecond.push({ group: s, p, value: v });
  }
  return { unit, pNatural, nodes: ev.nodes, budgetHit, bySecond };
}

function pickStake(rules: BlackjackRules, bankroll: number, unitFor: (extra: number) => number): { stakes: StakeValue[]; best: number | null } {
  const stakes: StakeValue[] = [];
  let best: StakeValue | null = null;
  for (const stake of rules.betOptions) {
    const legal = stake <= bankroll;
    const extraUnits = legal ? Math.min(Math.floor((bankroll - stake) / stake), 3) : 0;
    const unitEv = legal ? unitFor(extraUnits) : 0;
    const sv: StakeValue = { stake, legal, extraUnits, ev: legal ? unitEv * stake : 0, unitEv };
    stakes.push(sv);
    if (legal && (best === null || sv.ev > best.ev + 1e-9)) best = sv;
  }
  return { stakes, best: best ? best.stake : null };
}

/** The stake with the highest expected net chips for this hand (ties → the smaller stake), with sensitivity checks. */
export function evaluateBet(input: BetInput): BetResult {
  const rules = input.rules;
  const cache = new Map<number, ReturnType<typeof unitValue>>();
  const unitFor = (extra: number) => {
    let r = cache.get(extra);
    if (!r) {
      r = unitValue(input, rules, extra, rules.naturalPayout);
      cache.set(extra, r);
    }
    return r;
  };
  const main = pickStake(rules, input.bankroll, (e) => unitFor(e).unit);
  const full = unitFor(3);
  // natural payout sensitivity: the natural term is separable → no recomputation needed
  const evenShift = (extra: number) => unitFor(extra).unit - unitFor(extra).pNatural * (rules.naturalPayout - 1) * pBjFree(input);
  const even = pickStake(rules, input.bankroll, evenShift);
  let unitEvOtherPeek: number | null = null;
  let bestOtherPeek: number | null = null;
  let nodes = 0;
  let budgetHit = false;
  for (const r of cache.values()) {
    nodes += r.nodes;
    budgetHit ||= r.budgetHit;
  }
  if (input.dealerUp === GROUP_ACE || input.dealerUp === GROUP_TEN) {
    const other: BlackjackRules = { ...rules, dealerPeek: rules.dealerPeek === 'peek' ? 'none' : 'peek' };
    const otherCache = new Map<number, number>();
    const otherFor = (extra: number) => {
      let v = otherCache.get(extra);
      if (v === undefined) {
        const r = unitValue(input, other, extra, other.naturalPayout);
        nodes += r.nodes;
        v = r.unit;
        otherCache.set(extra, v);
      }
      return v;
    };
    const o = pickStake(rules, input.bankroll, otherFor);
    unitEvOtherPeek = otherFor(3);
    bestOtherPeek = o.best;
  }
  return {
    stakes: main.stakes,
    best: main.best,
    unitEv: full.unit,
    pNatural: full.pNatural,
    unitEvEvenMoney: evenShift(3),
    bestEvenMoney: even.best,
    unitEvOtherPeek,
    bestOtherPeek,
    nodes,
    budgetHit,
    bySecond: full.bySecond,
  };
}

/**
 * P(dealer has no natural | the player holds a natural), for the natural-payout sensitivity. The player's natural uses
 * the one second card that completes it; the dealer's natural card is then drawn from the rest of the pool.
 */
function pBjFree(input: BetInput): number {
  const up = input.dealerUp;
  if (up !== GROUP_ACE && up !== GROUP_TEN) return 1;
  const second = input.firstGroup === GROUP_ACE ? GROUP_TEN : input.firstGroup === GROUP_TEN ? GROUP_ACE : -1;
  if (second < 0) return 1;
  const n = input.groups.reduce((a, b) => a + b, 0);
  const need = up === GROUP_ACE ? GROUP_TEN : GROUP_ACE;
  const c = input.groups[need]! - (second === need ? 1 : 0);
  return n > 1 ? 1 - Math.max(c, 0) / (n - 1) : 1;
}

export const DEFAULT_NODE_BUDGET = 3_000_000;
