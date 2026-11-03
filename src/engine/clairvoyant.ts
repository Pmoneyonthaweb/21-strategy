/**
 * CLAIRVOYANT (perfect-foresight) SCORE – the most any player could have scored on a deck knowing the whole order
 * in advance. An exact forward dynamic programme over the known sequence, one layer of states per card, ported
 * from scripts/clairvoyant.ts (the research script keeps its own copy: it has Node imports and top-level side
 * effects, so app code imports THIS module). Worker-safe: no DOM, no Node, no globals beyond `performance`.
 *
 * ASSUMPTIONS (identical to the script's default run, which produced sim-results/dream/clairvoyant-*.json):
 *  · STAYs are allowed – in the PRUNED mode (`enumerateMoves` mode 3): "STAY h and play elsewhere" and every STAY
 *    while an empty lane exists are dropped. Those moves can always be mirrored by "play now, STAY h when a card
 *    really goes to h", so mode 3 has exactly the same maximum SCORE and the same chain / five-card statistics of
 *    the canonical line as the exhaustive mode 1 (the script's default); only the cards-left / STAYs-used
 *    tie-break fields can differ (the script's header documents the one known case). The Coach needs the score
 *    and the chain structure, so mode 3 is used here (1.1–1.5× faster). `staysUsed` is therefore "STAYs of the
 *    canonical mode-3 line", not a tie-break optimum.
 *  · No deliberate busts: a player who sees the future never needs to lose a life. A state with no bust-free move
 *    dies (it is not a bust-free line).
 *
 * PARTIAL ORDERS. A recorded game that ended on the third bust knows only the cards it saw. The DP then runs over
 * that prefix and the final layer is scored as it stands (open chain closed, cards left counted). `s.n` counts the
 * cards not yet dealt from the FULL deck, exactly as the game does, so `compactApply`'s own end-of-deck logic pays
 * the Perfect bonus only when the order really has all cards of the deck – a prefix can never earn it.
 *
 * BUDGET. `solveForesight` stops when `statesExpanded` (the sum of layer sizes so far) exceeds `budget.maxStates`
 * or the elapsed time exceeds `budget.maxMs`. It then returns `complete: false` and `score` = the largest score
 * banked by any state of the LAST COMPLETED layer. That is a LOWER bound on the perfect-foresight score: a real
 * player could follow that line up to that card and the points are already banked (at worst the remaining cards
 * bust or are stranded, which never takes points away). It is NOT an upper bound and it is not the exact value.
 * Memory: two open-addressing typed-array layers (16 bytes per slot, load ≤ 1/2). The deepest layers of a hard
 * 52-card deck reach ≈ 5 million states (≈ 270 MB per layer at the doubled capacity) – the default `maxStates` of
 * 6,000,000 states in total keeps a phone well below that; a desktop caller may pass 100,000,000 and solve the
 * hardest decks exactly.
 *
 * PACKING of the DP value (all integers, exact in a double below 2^53):
 *
 *   value = (score / 50) · 1e13
 *         + chains4       · 1e11     (completed runs of exactly 4 consecutive clears)
 *         + n521          · 1e9      (five-card 21s)
 *         + chains3       · 1e7
 *         + chains2       · 1e5
 *         + n5            · 1e3      (five-card hands that are not 21)
 *         + (20 − cardsLeftInLanes) · 10   (set once, when the line ends)
 *         + (maxHolds − STAYs used)         (one digit)
 *
 * Tie-break among equal-score lines (lexicographic): more 4-chains, more five-card 21s, more 3-chains, more
 * 2-chains, more five-card hands, fewer cards left in lanes, fewer STAYs.
 *
 * WHY THE ARGMAX ON SCORE CAN NEVER CHANGE: every score step is a multiple of 50 (all table points, streak
 * bonuses and the Perfect bonus – checked when the codec for a rule set is built), so two different scores
 * differ by ≥ 1e13 in the value. Every counter is incremented at most once per placed card (a run closes at most
 * once per card, a five-card hand is one card, ≤ 52 cards), so each two-digit field stays ≤ 52 < 100, cards left
 * in lanes ≤ 16 < 20 (four lanes, at most four cards each without clearing), STAYs ≤ maxHolds ≤ 9: the secondary
 * part is < 1e13 by construction. Hence for two states/lines A and B with scoreA > scoreB, valueA − valueB ≥
 * 1e13 − (secondaryB − secondaryA) > 0: the maximum of the packed value is always attained by a maximum-score
 * line. Largest value: 15,400 / 50 · 1e13 + 1e13 ≈ 3.1e15 < 2^53 ≈ 9.0e15, and run-time checks guard both bounds.
 */
import { GAME_RULES, type GameRules } from '../config/gameRules';
import type { ForesightBudget, ForesightResult } from '../coach/types';
import { F_BUST, F_T5, F_T521, RANK_STRIDE } from './columnTable';
import { compactApply, createCompactState, enumerateMoves, getCompactRules, moveHold, moveTarget, STEP, type CompactRules, type CompactState } from './compactGame';

export const DEFAULT_FORESIGHT_BUDGET: ForesightBudget = { maxStates: 6_000_000, maxMs: 60_000 };

const W_SCORE = 1e13;
const W_C4 = 1e11;
const W_N521 = 1e9;
const W_C3 = 1e7;
const W_C2 = 1e5;
const W_N5 = 1e3;
const W_LEFT = 10;
const LEFT_BASE = 20;
const CHAIN_INC = [0, 0, W_C2, W_C3, W_C4]; // indexed by the length of the run that just ended
const MAX_SAFE = 2 ** 53;
const STAY_MODE = 3;

/** Statistics of the canonical best line, unpacked from the DP value. */
export interface ForesightLine {
  score: number;
  chains4: number;
  chains3: number;
  chains2: number;
  n521: number;
  n5: number;
  stays: number;
  cardsLeft: number;
}

/** Per-rule-set state codec: dense lane-code indices and the packing checks. */
interface Codec {
  readonly cr: CompactRules;
  readonly lanes: number;
  readonly codeIndex: Int32Array;
  readonly indexCode: Int32Array;
  readonly R: number;
}

const codecCache = new WeakMap<GameRules, Codec>();

function codecFor(rules: GameRules): Codec {
  const hit = codecCache.get(rules);
  if (hit) return hit;
  const cr = getCompactRules(rules);
  if (rules.columnCount !== 4) throw new Error('solveForesight assumes 4 lanes');
  if (rules.maxHolds > 3) throw new Error('solveForesight assumes maxHolds ≤ 3 (state key) – and ≤ 9 for the packing');
  {
    const t = cr.table;
    for (let i = 0; i < t.points.length; i++) if (t.points[i]! % 50 !== 0) throw new Error(`table points ${t.points[i]} not a multiple of 50`);
    for (let s = 1; s <= 8; s++) if (cr.streakBonusAt(s, 0) % 50 !== 0) throw new Error('streak bonus not a multiple of 50');
    if (cr.perfectBonus % 50 !== 0) throw new Error('perfect bonus not a multiple of 50');
  }
  const codeIndex = new Int32Array(1024).fill(-1);
  codeIndex[0] = 0;
  let ci = 1;
  for (const c of cr.table.reachable) codeIndex[c] = ci++;
  const indexCode = new Int32Array(ci);
  for (let c = 0; c < 1024; c++) if (codeIndex[c]! >= 0) indexCode[codeIndex[c]!] = c;
  const R = ci; // 99 under the real rules
  if (R ** 4 * 4 * 8 >= MAX_SAFE) throw new Error('state key does not fit in a double');
  const codec: Codec = { cr, lanes: 4, codeIndex, indexCode, R };
  codecCache.set(rules, codec);
  return codec;
}

/** State key: sorted dense lane-code indices, STAYs left, streak (no busts: the DP never busts). */
function encode(st: CompactState, cd: Codec): number {
  const ix = cd.codeIndex;
  let a = ix[st.cols[0]!]!,
    b = ix[st.cols[1]!]!,
    c = ix[st.cols[2]!]!,
    d = ix[st.cols[3]!]!;
  let t: number;
  if (a > b) { t = a; a = b; b = t; }
  if (c > d) { t = c; c = d; d = t; }
  if (a > c) { t = a; a = c; c = t; }
  if (b > d) { t = b; b = d; d = t; }
  if (b > c) { t = b; b = c; c = t; }
  if (st.streak > 7 || st.holds > 3) throw new Error(`state out of key range: streak ${st.streak} holds ${st.holds}`);
  const R = cd.R;
  return ((((a * R + b) * R + c) * R + d) * 4 + st.holds) * 8 + st.streak;
}

function decode(k: number, st: CompactState, cd: Codec): void {
  const R = cd.R;
  const codes = cd.indexCode;
  st.streak = k % 8;
  k = (k - st.streak) / 8;
  st.holds = k % 4;
  k = (k - st.holds) / 4;
  let x = k % R;
  st.cols[3] = codes[x]!;
  k = (k - x) / R;
  x = k % R;
  st.cols[2] = codes[x]!;
  k = (k - x) / R;
  x = k % R;
  st.cols[1] = codes[x]!;
  k = (k - x) / R;
  st.cols[0] = codes[k]!;
  st.holdsUsed = cd.cr.rules.maxHolds - st.holds;
  st.busts = 0;
}

/** Open-addressing hash map (key → max value) on typed arrays: one DP layer. */
class Layer {
  keys: Float64Array;
  vals: Float64Array;
  mask: number;
  size = 0;
  constructor(bits: number) {
    const cap = 1 << bits;
    this.keys = new Float64Array(cap).fill(-1);
    this.vals = new Float64Array(cap);
    this.mask = cap - 1;
  }
  clear(): void {
    this.keys.fill(-1);
    this.size = 0;
  }
  upsertMax(key: number, val: number): void {
    const keys = this.keys;
    let i = hashKey(key) & this.mask;
    for (;;) {
      const k = keys[i]!;
      if (k === key) {
        if (val > this.vals[i]!) this.vals[i] = val;
        return;
      }
      if (k < 0) {
        keys[i] = key;
        this.vals[i] = val;
        this.size++;
        if (this.size * 2 > keys.length) this.grow();
        return;
      }
      i = (i + 1) & this.mask;
    }
  }
  private grow(): void {
    const ok = this.keys,
      ov = this.vals;
    const cap = ok.length * 2;
    this.keys = new Float64Array(cap).fill(-1);
    this.vals = new Float64Array(cap);
    this.mask = cap - 1;
    this.size = 0;
    for (let i = 0; i < ok.length; i++) if (ok[i]! >= 0) this.upsertMax(ok[i]!, ov[i]!);
  }
}

function hashKey(k: number): number {
  const lo = k >>> 0;
  const hi = (k / 4294967296) >>> 0;
  let h = Math.imul(lo ^ Math.imul(hi, 0x85ebca6b), 0x9e3779b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return h >>> 0;
}

/** Unpack a DP value into the statistics of its canonical line (see PACKING). */
export function unpackForesight(v: number, rules: GameRules = GAME_RULES): ForesightLine {
  if (!(v >= 0 && v < MAX_SAFE) || v !== Math.floor(v)) throw new Error(`packed value ${v} is not an exact integer below 2^53`);
  const q = Math.floor(v / W_SCORE);
  let rem = v - q * W_SCORE;
  const chains4 = Math.floor(rem / W_C4);
  rem -= chains4 * W_C4;
  const n521 = Math.floor(rem / W_N521);
  rem -= n521 * W_N521;
  const chains3 = Math.floor(rem / W_C3);
  rem -= chains3 * W_C3;
  const chains2 = Math.floor(rem / W_C2);
  rem -= chains2 * W_C2;
  const n5 = Math.floor(rem / W_N5);
  rem -= n5 * W_N5;
  const leftC = Math.floor(rem / W_LEFT);
  rem -= leftC * W_LEFT;
  const staysLeft = rem;
  const line: ForesightLine = { score: q * 50, chains4, n521, chains3, chains2, n5, stays: rules.maxHolds - staysLeft, cardsLeft: LEFT_BASE - leftC };
  // each field inside its digit width (the packing's invariant), plus the game-theoretic maxima of the real rules
  if (chains4 > 13 || chains3 > 17 || chains2 > 26 || n521 > 10 || n5 > 10 || line.cardsLeft < 0 || line.cardsLeft > 16 || line.stays < 0 || line.stays > rules.maxHolds)
    throw new Error(`packed statistics out of range: ${JSON.stringify(line)}`);
  return line;
}

const nowMs: () => number = typeof performance !== 'undefined' && typeof performance.now === 'function' ? () => performance.now() : () => Date.now();

/**
 * Exact perfect-foresight maximum (see the file header) of a known order – the whole deck or a dealt prefix.
 * `order` holds rank indices (0 = A … 8 = 9, 9 = ten). Never returns a score above the true optimum; returns the
 * exact optimum when `complete`. A line that scores nothing (or no bust-free line at all) gives score 0.
 */
export function solveForesight(order: ArrayLike<number>, budget: ForesightBudget = DEFAULT_FORESIGHT_BUDGET, rules: GameRules = GAME_RULES): ForesightResult {
  const t0 = nowMs();
  const cd = codecFor(rules);
  const cr = cd.cr;
  const LANES = cd.lanes;
  const cardsKnown = order.length;
  if (cardsKnown > cr.deckSize) throw new Error(`order has ${cardsKnown} cards, the deck ${cr.deckSize}`);
  const maxStates = budget.maxStates;
  const maxMs = budget.maxMs;

  const st = createCompactState(LANES);
  let cur = new Layer(14);
  let next = new Layer(14);
  st.cols.fill(0);
  st.holds = rules.maxHolds;
  st.holdsUsed = 0;
  st.busts = 0;
  st.streak = 0;
  cur.upsertMax(encode(st, cd), rules.maxHolds);
  const buf = new Int32Array(64);
  const flagsT = cr.table.flags;
  const countT = cr.table.count;
  let n = cr.deckSize; // cards not yet dealt from the FULL deck (the game's own count)
  let states = 1;
  let best = -1; // best packed value of a finished line (game over: the whole deck placed)
  let complete = true;

  const finish = (score: number, line: ForesightLine | null): ForesightResult => ({
    score,
    complete,
    cardsKnown,
    statesExpanded: states,
    ms: nowMs() - t0,
    chains4: line?.chains4 ?? 0,
    chains3: line?.chains3 ?? 0,
    chains2: line?.chains2 ?? 0,
    fiveCard21s: line?.n521 ?? 0,
    staysUsed: line?.stays ?? 0,
  });
  /**
   * Score the surviving states of `layer` as they stand (the order – or the budget – ended before the deck did): an
   * open run of ≥ 2 clears counts as a chain (simulateGame closes the chain at the end of the game the same way) and
   * the cards left in lanes are counted. Returns the best packed value, −1 when the layer is empty.
   */
  const settle = (layer: Layer): number => {
    let top = -1;
    const keys = layer.keys,
      vals = layer.vals;
    for (let slot = 0; slot < keys.length; slot++) {
      const k = keys[slot]!;
      if (k < 0) continue;
      decode(k, st, cd);
      let dv = 0;
      if (st.streak >= 2) {
        if (st.streak > 4) throw new Error(`run of ${st.streak} clears`);
        dv += CHAIN_INC[st.streak]!;
      }
      let left = 0;
      for (let c = 0; c < LANES; c++) left += countT[st.cols[c]!]!;
      dv += (LEFT_BASE - left) * W_LEFT;
      const tv = vals[slot]! + dv;
      if (tv >= MAX_SAFE) throw new Error('packed value overflow');
      if (tv > top) top = tv;
    }
    return top;
  };
  /** Budget exhausted before layer `i` was completed: the best banked score of the last completed layer. */
  const partial = (): ForesightResult => {
    complete = false;
    const v = settle(cur);
    if (v < 0) return finish(0, null);
    const line = unpackForesight(v, rules);
    return finish(line.score, line);
  };

  for (let i = 0; i < cardsKnown; i++) {
    if (states > maxStates || nowMs() - t0 > maxMs) return partial();
    const r = order[i]!;
    if (!(r >= 0 && r < cr.nr)) throw new Error(`bad rank index ${r} at card ${i}`);
    n--;
    next.clear();
    const keys = cur.keys,
      vals = cur.vals;
    for (let slot = 0; slot < keys.length; slot++) {
      if ((slot & 8191) === 8191 && nowMs() - t0 > maxMs) return partial();
      const k = keys[slot]!;
      if (k < 0) continue;
      const v = vals[slot]!;
      decode(k, st, cd);
      st.n = n;
      const mcount = enumerateMoves(st, r, STAY_MODE, cr, buf);
      for (let j = 0; j < mcount; j++) {
        const m = buf[j]!;
        const hold = moveHold(m);
        const target = moveTarget(m);
        const laneCode = hold === target ? 0 : st.cols[target]!;
        if (flagsT[laneCode * RANK_STRIDE + r]! & F_BUST) continue; // no deliberate busts
        const savedHold = hold >= 0 ? st.cols[hold]! : 0;
        const savedTarget = st.cols[target]!;
        const holds = st.holds;
        const holdsUsed = st.holdsUsed;
        const streak = st.streak;
        compactApply(st, r, hold, target, cr);
        let dv = (STEP.points / 50) * W_SCORE;
        let runBefore = streak;
        if (hold >= 0) {
          dv -= 1; // one STAY used
          if (cr.resetOnHold) {
            if (streak >= 2) dv += CHAIN_INC[streak]!;
            runBefore = 0;
          }
        }
        if (STEP.scored) {
          if (STEP.flags & F_T521) dv += W_N521;
          else if (STEP.flags & F_T5) dv += W_N5;
        } else if (runBefore >= 2) {
          if (runBefore > 4) throw new Error(`run of ${runBefore} clears`);
          dv += CHAIN_INC[runBefore]!; // a non-scoring placement ends the run
        }
        if (STEP.gameOver) {
          // only reachable when the order holds the whole deck (no busts in this DP)
          if (STEP.scored && st.streak >= 2) {
            if (st.streak > 4) throw new Error(`run of ${st.streak} clears`);
            dv += CHAIN_INC[st.streak]!;
          }
          let left = 0;
          for (let c = 0; c < LANES; c++) left += countT[st.cols[c]!]!;
          dv += (LEFT_BASE - left) * W_LEFT;
          const tv = v + dv;
          if (tv >= MAX_SAFE) throw new Error('packed value overflow');
          if (tv > best) best = tv;
        } else {
          next.upsertMax(encode(st, cd), v + dv);
        }
        if (hold >= 0) st.cols[hold] = savedHold;
        st.cols[target] = savedTarget;
        st.holds = holds;
        st.holdsUsed = holdsUsed;
        st.streak = streak;
        st.busts = 0;
      }
    }
    const tmp = cur;
    cur = next;
    next = tmp;
    states += cur.size;
    if (cur.size === 0) break;
  }

  // The order ended before the deck did (a prefix): settle the surviving states. Under a full order `cur` is empty
  // here (every line finished through STEP.gameOver).
  if (cur.size > 0) {
    const tv = settle(cur);
    if (tv > best) best = tv;
  }
  if (best < 0) return finish(0, null); // no bust-free line exists (score 0 is what the DP can promise)
  const line = unpackForesight(best, rules);
  return finish(line.score, line);
}
