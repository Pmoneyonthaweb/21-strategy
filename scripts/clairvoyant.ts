/**
 * CLAIRVOYANT UPPER BOUND: the best score achievable on a deck if the whole
 * order were known in advance – an exact forward dynamic programme over the
 * known sequence (one layer of states at a time). No real strategy can beat
 * it, so it bounds how much room is left above any policy.
 *
 * Holds (STAYs) are allowed. Deliberate busts are NOT explored by default (a
 * perfect-information player who can see the future never needs to lose a
 * life; the only busts that could ever help would be replaced by a Hold or by
 * avoiding the position). This keeps the state space tractable. `--busts`
 * switches the bust-allowed variant on (busts become part of the state; 10–16×
 * the peak layer and ~30× the time on the decks tried) to measure how much that
 * assumption costs.
 *
 * STATE = sorted lane codes + STAYs left + streak (+ busts with --busts).
 * VALUE = a packed number: score first, then a documented tie-break (see
 * PACKING below) so that among all maximum-score lines ONE canonical line is
 * described by its statistics (chains of 4/3/2, five-card 21s, STAYs, cards
 * left in lanes at the end). The DP maximises the packed value; because the
 * secondary part can never reach the weight of one 50-point score step the
 * argmax on score is unchanged (proof in PACKING).
 *
 *   npx tsx scripts/clairvoyant.ts --set validation --start 470000 --games 40 --out sim-results/dream/clairvoyant-470000.json --max-minutes 35 [--resume]
 *   npx tsx scripts/clairvoyant.ts --set validation --games 100 --policy v1|v2 [--model score-v2 --nodes 8000]   # old behaviour (policy comparison)
 *   npx tsx scripts/clairvoyant.ts --out sim-results/dream/clairvoyant-470000.json --compare sim-results/tournament/final-1000.json [--engines p4open,optimal]
 *
 * Options: --holds 1|3 (STAY enumeration mode, default 1 = exhaustive; see STAY MODES), --busts (allow deliberate
 *          busts), --max-minutes M (stop starting new decks after M minutes), --resume (skip decks already in
 *          --out), --policy none (default) | v1 | v2.
 *
 * STAY MODES. `enumerateMoves` mode 1 enumerates every STAY (STAY lane h and play into h, or into any other
 * non-empty lane, whether or not an empty lane exists). Mode 3 drops "STAY h, play elsewhere" and every STAY
 * while an empty lane exists. Those moves can be mirrored by "play now, STAY h later", so mode 3 never changes
 * the maximum SCORE nor the chain / five-card statistics of the canonical line — but "later" may never come:
 * at the last cards the dropped moves can throw away cards that would otherwise be LEFT in a lane, so the
 * cards-left / STAYs fields of the tie-break are only exact in mode 1 (on VALIDATION deck 470,070 mode 3
 * reports 3 cards left / 1 STAY where the true tie-break optimum is 1 card left / 2 STAYs, same score and
 * chains). Mode 1 is therefore the default; mode 3 is ~1.1–1.5× faster and fine when only the score matters.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createRng, deriveSeed, shuffledDeckIndices } from '../src/engine/cards';
import { GAME_RULES } from '../src/config/gameRules';
import { STRATEGY_WEIGHTS } from '../src/config/strategyWeights';
import { makeEvalContext } from '../src/engine/boardEvaluator';
import { F_BUST, F_T5, F_T521, RANK_STRIDE } from '../src/engine/columnTable';
import { compactApply, createCompactState, enumerateMoves, getCompactRules, moveHold, moveTarget, STEP, type CompactState } from '../src/engine/compactGame';
import { simulateGame, makeChooser } from '../src/engine/simulator';
import { loadValueModel } from '../src/engine/valueModel';
import { createSearchV2, DEFAULT_SIM_SEARCH } from '../src/engine/strategyEngineV2';
import { STRATEGY_MODELS } from '../src/strategies/index';
import { deckSetByName } from '../src/training/seeds';
import { arg } from './simulate';

function flag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

const set = deckSetByName(arg('set', 'validation')!);
const start = Number(arg('start', '0'));
const games = Number(arg('games', '100'));
const policyName = arg('policy', 'none')!;
const modelName = arg('model');
const nodes = Number(arg('nodes', '8000'));
const outPath = arg('out');
const maxMinutes = Number(arg('max-minutes', '0'));
const resume = flag('resume');
const holdMode = Number(arg('holds', '1')) as 1 | 3;
const allowBusts = flag('busts');
const comparePath = arg('compare');
const compareEngines = arg('engines', 'p4open,optimal')!.split(',');
const cr = getCompactRules(GAME_RULES);
const LANES = GAME_RULES.columnCount;
if (LANES !== 4) throw new Error('clairvoyant.ts assumes 4 lanes');
if (holdMode !== 1 && holdMode !== 3) throw new Error('--holds must be 1 or 3');

const ctx = makeEvalContext(STRATEGY_WEIGHTS, GAME_RULES);
const chooser =
  policyName === 'none'
    ? null
    : policyName === 'v2'
      ? (() => {
          const m = STRATEGY_MODELS[modelName ?? '']!;
          const s = createSearchV2(loadValueModel(m), cr, { ...DEFAULT_SIM_SEARCH, nodeBudget: nodes });
          return (st: CompactState, r: number) => s.chooseForSimulation(st, r);
        })()
      : makeChooser('expectimax-live', ctx, 2);

// ---------------------------------------------------------------------------
// PACKING of the DP value (all integers, exact in a double below 2^53):
//
//   value = (score / 50) · 1e13
//         + chains4       · 1e11     (completed runs of exactly 4 consecutive clears)
//         + n521          · 1e9      (five-card 21s)
//         + chains3       · 1e7
//         + chains2       · 1e5
//         + n5            · 1e3      (five-card hands that are not 21)
//         + (20 − cardsLeftInLanes) · 10   (set once, when the game ends)
//         + (maxHolds − STAYs used)         (one digit)
//
// Tie-break among equal-score lines (lexicographic): more 4-chains, more five-card 21s, more 3-chains, more
// 2-chains, more five-card hands, fewer cards left in lanes, fewer STAYs.
//
// Why the argmax on score can never change: every score step is a multiple of 50 (all table points, streak
// bonuses and the perfect bonus are – checked at start-up), so two different scores differ by ≥ 1e13 in the
// value. Every counter is incremented at most once per placed card (a run closes at most once per card, a
// five-card hand is one card, ≤ 52 cards), so each two-digit field stays ≤ 52 < 100, cards left in lanes
// ≤ 16 < 20, STAYs ≤ maxHolds ≤ 9: the secondary part is < 1e13 by construction. Largest value:
// 15,400 / 50 · 1e13 + 1e13 ≈ 3.1e15 < 2^53 ≈ 9.0e15, and run-time checks guard both bounds.
// ---------------------------------------------------------------------------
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
if (GAME_RULES.maxHolds > 9) throw new Error('packing assumes maxHolds ≤ 9');
{
  const t = cr.table;
  for (let i = 0; i < t.points.length; i++) if (t.points[i]! % 50 !== 0) throw new Error(`table points ${t.points[i]} not a multiple of 50`);
  for (let s = 1; s <= 8; s++) if (cr.streakBonusAt(s, 0) % 50 !== 0) throw new Error('streak bonus not a multiple of 50');
  if (cr.perfectBonus % 50 !== 0) throw new Error('perfect bonus not a multiple of 50');
}

export interface LineStats {
  score: number;
  chains4: number;
  chains3: number;
  chains2: number;
  n521: number;
  n5: number;
  stays: number;
  /** Cards still lying in lanes when the game ended (0 = every card was scored or thrown away by a STAY/bust). */
  cardsLeft: number;
}

function unpack(v: number): LineStats {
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
  const st: LineStats = { score: q * 50, chains4, n521, chains3, chains2, n5, stays: GAME_RULES.maxHolds - staysLeft, cardsLeft: LEFT_BASE - leftC };
  // Bounds that the packing relies on (each field inside its digit width) plus the game-theoretic maxima.
  if (chains4 > 4 || chains3 > 6 || chains2 > 9 || n521 > 10 || n5 > 10 || st.cardsLeft < 0 || st.cardsLeft > 16 || st.stays < 0 || st.stays > GAME_RULES.maxHolds)
    throw new Error(`packed statistics out of range: ${JSON.stringify(st)}`);
  return st;
}

/** Lower bound on the score implied by the line statistics alone (every clear ≥ 400, streak bonuses, extras). */
export function impliedMinScore(s: LineStats, perfect: boolean): number {
  const b = GAME_RULES.streakBonusTable;
  const bonus = (len: number) => {
    let x = 0;
    for (let k = 2; k <= len; k++) x += b[k - 1]!;
    return x;
  };
  return (
    s.chains4 * (4 * GAME_RULES.score21 + bonus(4)) +
    s.chains3 * (3 * GAME_RULES.score21 + bonus(3)) +
    s.chains2 * (2 * GAME_RULES.score21 + bonus(2)) +
    s.n521 * (GAME_RULES.scoreFiveCard21 - GAME_RULES.score21) +
    s.n5 * (GAME_RULES.scoreFiveCard - GAME_RULES.score21) +
    (perfect ? GAME_RULES.perfectDeckBonus : 0)
  );
}

// ---------------------------------------------------------------------------
// State key: sorted dense lane-code indices, STAYs left, streak, busts.
// ---------------------------------------------------------------------------
const codeIndex = new Int32Array(1024).fill(-1);
codeIndex[0] = 0;
let ci = 1;
for (const c of cr.table.reachable) codeIndex[c] = ci++;
const indexCode = new Int32Array(ci);
for (let c = 0; c < 1024; c++) if (codeIndex[c]! >= 0) indexCode[codeIndex[c]!] = c;
const R = ci; // 99 under the real rules
if (R ** 4 * 4 * 8 * 4 >= MAX_SAFE) throw new Error('state key does not fit in a double');

function encode(st: CompactState): number {
  let a = codeIndex[st.cols[0]!]!,
    b = codeIndex[st.cols[1]!]!,
    c = codeIndex[st.cols[2]!]!,
    d = codeIndex[st.cols[3]!]!;
  let t: number;
  if (a > b) { t = a; a = b; b = t; }
  if (c > d) { t = c; c = d; d = t; }
  if (a > c) { t = a; a = c; c = t; }
  if (b > d) { t = b; b = d; d = t; }
  if (b > c) { t = b; b = c; c = t; }
  if (st.streak > 7 || st.holds > 3 || st.busts > 3) throw new Error(`state out of key range: streak ${st.streak} holds ${st.holds} busts ${st.busts}`);
  return (((((a * R + b) * R + c) * R + d) * 4 + st.holds) * 8 + st.streak) * 4 + st.busts;
}
function decode(k: number, st: CompactState): void {
  st.busts = k % 4;
  k = (k - st.busts) / 4;
  st.streak = k % 8;
  k = (k - st.streak) / 8;
  st.holds = k % 4;
  k = (k - st.holds) / 4;
  let x = k % R;
  st.cols[3] = indexCode[x]!;
  k = (k - x) / R;
  x = k % R;
  st.cols[2] = indexCode[x]!;
  k = (k - x) / R;
  x = k % R;
  st.cols[1] = indexCode[x]!;
  k = (k - x) / R;
  st.cols[0] = indexCode[k]!;
  st.holdsUsed = GAME_RULES.maxHolds - st.holds;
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

export interface SolveResult {
  /** Packed best value (see PACKING); -1 when no line survives (no bust-free way through the deck). */
  best: number;
  maxLayer: number;
  /** Sum of layer sizes (states expanded). */
  states: number;
  ms: number;
}

/**
 * Exact maximum of the packed value for a known order. Without `busts` every explored line places all cards
 * without a bust; a state with no bust-free move simply dies (it is not a bust-free line).
 */
export function solveDeck(order: Uint8Array, opts: { holds: 1 | 3; busts: boolean }): SolveResult {
  const t0 = performance.now();
  const st = createCompactState(LANES);
  let n = order.length;
  let cur = new Layer(16);
  let next = new Layer(16);
  st.cols.fill(0);
  st.holds = GAME_RULES.maxHolds;
  st.holdsUsed = 0;
  st.busts = 0;
  st.streak = 0;
  cur.upsertMax(encode(st), GAME_RULES.maxHolds);
  const buf = new Int32Array(64);
  const flagsT = cr.table.flags;
  const countT = cr.table.count;
  let maxLayer = 1;
  let states = 1;
  let best = -1;
  for (let i = 0; i < order.length; i++) {
    const r = order[i]!;
    n--;
    next.clear();
    const keys = cur.keys,
      vals = cur.vals;
    for (let slot = 0; slot < keys.length; slot++) {
      const k = keys[slot]!;
      if (k < 0) continue;
      const v = vals[slot]!;
      decode(k, st);
      st.n = n;
      const mcount = enumerateMoves(st, r, opts.holds, cr, buf);
      for (let j = 0; j < mcount; j++) {
        const m = buf[j]!;
        const hold = moveHold(m);
        const target = moveTarget(m);
        const laneCode = hold === target ? 0 : st.cols[target]!;
        if (!opts.busts && flagsT[laneCode * RANK_STRIDE + r]! & F_BUST) continue; // no deliberate busts
        const savedHold = hold >= 0 ? st.cols[hold]! : 0;
        const savedTarget = st.cols[target]!;
        const holds = st.holds;
        const holdsUsed = st.holdsUsed;
        const streak = st.streak;
        const busts = st.busts;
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
          dv += CHAIN_INC[runBefore]!; // a non-scoring placement (or bust) ends the run
        }
        if (STEP.gameOver) {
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
          next.upsertMax(encode(st), v + dv);
        }
        if (hold >= 0) st.cols[hold] = savedHold;
        st.cols[target] = savedTarget;
        st.holds = holds;
        st.holdsUsed = holdsUsed;
        st.streak = streak;
        st.busts = busts;
      }
    }
    const tmp = cur;
    cur = next;
    next = tmp;
    if (cur.size > maxLayer) maxLayer = cur.size;
    states += cur.size;
    if (cur.size === 0) break;
  }
  return { best, maxLayer, states, ms: performance.now() - t0 };
}

// ---------------------------------------------------------------------------
// Per-deck rows, JSON output, resume.
// ---------------------------------------------------------------------------
export interface DeckRow extends LineStats {
  deck: number;
  /** -1 when no bust-free line exists (only possible without --busts). */
  packed: number;
  impliedMin: number;
  maxLayer: number;
  states: number;
  ms: number;
  policy?: number;
}

interface OutFile {
  generatedAt: string;
  set: string;
  seed: number;
  start: number;
  holdsMode: number;
  bustsAllowed: boolean;
  tieBreak: string;
  policy: string | null;
  rows: DeckRow[];
  summary: Record<string, number>;
}

function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;
}
function median(xs: number[]): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}
/** P-th percentile as the value at index floor(p·n) of the ascending list (the convention of the old script). */
function pct(xs: number[], p: number): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * p))]!;
}
const r1 = (x: number) => Math.round(x * 10) / 10;
const r3 = (x: number) => Math.round(x * 1000) / 1000;

function summarize(rows: DeckRow[], seconds: number): Record<string, number> {
  const ok = rows.filter((r) => r.packed >= 0);
  const scores = ok.map((r) => r.score);
  return {
    decks: rows.length,
    solved: ok.length,
    meanScore: r1(mean(scores)),
    medianScore: median(scores),
    maxScore: Math.max(...scores),
    minScore: Math.min(...scores),
    meanChains4: r3(mean(ok.map((r) => r.chains4))),
    meanChains3: r3(mean(ok.map((r) => r.chains3))),
    meanChains2: r3(mean(ok.map((r) => r.chains2))),
    meanN521: r3(mean(ok.map((r) => r.n521))),
    meanN5: r3(mean(ok.map((r) => r.n5))),
    meanStays: r3(mean(ok.map((r) => r.stays))),
    meanCardsLeft: r3(mean(ok.map((r) => r.cardsLeft))),
    /** Lines that end with no card left in a lane (cards thrown away by a STAY are not "left"). */
    fullClears: ok.filter((r) => r.cardsLeft === 0).length,
    /** Lines that SCORED all 52 cards: nothing left, no STAY (and no bust, which the no-bust DP guarantees). */
    allScored: ok.filter((r) => r.cardsLeft === 0 && r.stays === 0).length,
    /** Lines whose score equals impliedMin: every clear (incl. five-card hands) sits inside a chain of ≥ 2 and no 7-7-7. */
    scoreEqualsImpliedMin: ok.filter((r) => r.score === r.impliedMin).length,
    bothStays: ok.filter((r) => r.stays === GAME_RULES.maxHolds).length,
    largestLayer: Math.max(...rows.map((r) => r.maxLayer)),
    meanMs: Math.round(mean(rows.map((r) => r.ms))),
    totalSeconds: Math.round(seconds),
  };
}

function loadOut(path: string): OutFile | null {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, 'utf8')) as OutFile;
}

function runSolve(): void {
  const t0 = performance.now();
  const previous = outPath && resume ? loadOut(outPath) : null;
  const rows = new Map<number, DeckRow>();
  if (previous) {
    if (previous.set !== set.name || previous.seed !== set.seed || previous.holdsMode !== holdMode || previous.bustsAllowed !== allowBusts)
      throw new Error(`--resume: ${outPath} was produced with different settings (${previous.set} seed ${previous.seed} holds ${previous.holdsMode} busts ${previous.bustsAllowed})`);
    for (const r of previous.rows) rows.set(r.deck, r);
    console.log(`Resuming ${outPath}: ${rows.size} decks already solved`);
  }
  const deck = new Uint8Array(cr.deckSize);
  const ps = createCompactState(LANES);
  const save = () => {
    if (!outPath) return;
    const sorted = [...rows.values()].sort((a, b) => a.deck - b.deck);
    const out: OutFile = {
      generatedAt: new Date().toISOString(),
      set: set.name,
      seed: set.seed,
      start,
      holdsMode: holdMode,
      bustsAllowed: allowBusts,
      tieBreak: 'score, then more chains4, more n521, more chains3, more chains2, more n5, fewer cardsLeft, fewer stays',
      policy: chooser ? `${policyName}${modelName ? `(${modelName})` : ''}` : null,
      rows: sorted,
      summary: summarize(sorted, (performance.now() - t0) / 1000 + (previous?.summary.totalSeconds ?? 0)),
    };
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, JSON.stringify(out, null, 1) + '\n');
  };
  let done = 0;
  let stoppedByTime = false;
  for (let g = 0; g < games; g++) {
    const index = start + g;
    if (rows.has(index)) continue;
    if (maxMinutes > 0 && (performance.now() - t0) / 60000 >= maxMinutes) {
      stoppedByTime = true;
      break;
    }
    shuffledDeckIndices(createRng(deriveSeed(set.seed, index)), GAME_RULES, deck); // identical to engines.deckOf(set.seed, index)
    const res = solveDeck(deck, { holds: holdMode, busts: allowBusts });
    let row: DeckRow;
    if (res.best < 0) {
      row = { deck: index, packed: -1, score: 0, chains4: 0, chains3: 0, chains2: 0, n521: 0, n5: 0, stays: 0, cardsLeft: 0, impliedMin: 0, maxLayer: res.maxLayer, states: res.states, ms: Math.round(res.ms) };
      console.log(`  deck ${index}: NO bust-free line exists (${Math.round(res.ms)} ms)`);
    } else {
      const stats = unpack(res.best);
      const implied = impliedMinScore(stats, !allowBusts);
      if (stats.score < implied) throw new Error(`deck ${index}: score ${stats.score} below what its statistics imply (${implied}): ${JSON.stringify(stats)}`);
      row = { deck: index, packed: res.best, ...stats, impliedMin: implied, maxLayer: res.maxLayer, states: res.states, ms: Math.round(res.ms) };
      if (chooser) row.policy = simulateGame(deck, chooser, ctx, ps).score;
      console.log(
        `  deck ${index}: ${stats.score}${row.policy !== undefined ? ` · ${policyName} ${row.policy}` : ''} · chains 4/3/2 = ${stats.chains4}/${stats.chains3}/${stats.chains2} · 5c21 ${stats.n521} · 5c ${stats.n5} · STAYs ${stats.stays} · left ${stats.cardsLeft} · layer ${res.maxLayer.toLocaleString()} · ${(res.ms / 1000).toFixed(1)}s`,
      );
    }
    rows.set(index, row);
    done++;
    save();
  }
  if (done === 0) save(); // refresh the summary of an already complete file
  const all = [...rows.values()].sort((a, b) => a.deck - b.deck);
  const sum = summarize(all, (performance.now() - t0) / 1000);
  console.log(`\n${done} decks solved this run${stoppedByTime ? ' (stopped by --max-minutes)' : ''} · ${((performance.now() - t0) / 1000).toFixed(0)}s`);
  console.log(`Clairvoyant upper bound on ${all.length} ${set.name} decks ${all[0]?.deck}…${all[all.length - 1]?.deck}${allowBusts ? ' (busts allowed)' : ' (no busts)'}: mean ${sum.meanScore} · median ${sum.medianScore} · max ${sum.maxScore} · min ${sum.minScore}`);
  console.log(`  chains 4/3/2 per deck ${sum.meanChains4}/${sum.meanChains3}/${sum.meanChains2} · five-card 21s ${sum.meanN521} · five-card ${sum.meanN5} · STAYs ${sum.meanStays} · cards left ${sum.meanCardsLeft} · nothing left ${sum.fullClears}/${sum.solved} · all 52 scored ${sum.allScored}/${sum.solved} · score = impliedMin ${sum.scoreEqualsImpliedMin}/${sum.solved} · largest layer ${sum.largestLayer.toLocaleString()} states`);
  if (holdMode === 3) console.log('  NOTE: STAY mode 3 – the cards-left / STAYs fields are those of the mode-3 line space, not the exact tie-break optimum (use --holds 1 for that); scores and chain statistics are exact.');
  if (chooser) {
    const paired = all.filter((r) => r.policy !== undefined && r.packed >= 0);
    const gaps = paired.map((r) => r.score - r.policy!);
    console.log(`${policyName}${modelName ? `(${modelName})` : ''} on the same ${paired.length} decks: mean ${r1(mean(paired.map((r) => r.policy!)))}`);
    console.log(`Gap to perfect information: mean ${r1(mean(gaps))} · median ${median(gaps)} · p90 ${pct(gaps, 0.9)}`);
  }
  if (outPath) console.log(`Saved ${outPath}`);
}

// ---------------------------------------------------------------------------
// --compare: pair the solved decks with the engines' scores of a tournament JSON.
// ---------------------------------------------------------------------------
interface Tournament {
  set: string;
  seed: number;
  startIndex: number;
  games: number;
  recordFields: string[];
  engines: { name: string; label?: string; scores: number[]; records: number[] }[];
}

function runCompare(): void {
  if (!outPath) throw new Error('--compare needs --out <clairvoyant json>');
  const clair = loadOut(outPath);
  if (!clair) throw new Error(`${outPath} not found`);
  const tour = JSON.parse(readFileSync(comparePath!, 'utf8')) as Tournament;
  if (tour.set !== clair.set || tour.seed !== clair.seed) throw new Error(`deck sets differ: ${tour.set}/${tour.seed} vs ${clair.set}/${clair.seed}`);
  const rows = clair.rows.filter((r) => r.packed >= 0 && r.deck >= tour.startIndex && r.deck < tour.startIndex + tour.games);
  const nf = tour.recordFields.length;
  const fi = (name: string) => {
    const i = tour.recordFields.indexOf(name);
    if (i < 0) throw new Error(`record field ${name} missing`);
    return i;
  };
  const F = { score: fi('score'), busts: fi('busts'), holds: fi('holds'), n521: fi('n521'), n5: fi('n5'), chains2: fi('chains2'), chains3: fi('chains3'), chains4: fi('chains4'), perfect: fi('perfect'), cardsStranded: fi('cardsStranded'), cardsScored: fi('cardsScored') };
  console.log(`Clairvoyant (${clair.bustsAllowed ? 'busts allowed' : 'no busts'}, holds mode ${clair.holdsMode}) vs ${comparePath}: ${rows.length} paired decks ${rows[0]?.deck}…${rows[rows.length - 1]?.deck}`);
  if (clair.holdsMode === 3) console.log('  NOTE: STAY mode 3 – the cards-left / STAYs fields are those of the mode-3 line space, not the exact tie-break optimum (use --holds 1 for that).');
  const cs = rows.map((r) => r.score);
  console.log(`  clairvoyant: mean ${r1(mean(cs))} · median ${median(cs)} · max ${Math.max(...cs)} · min ${Math.min(...cs)}`);
  console.log(`  clairvoyant line: chains4 ${r3(mean(rows.map((r) => r.chains4)))} · chains3 ${r3(mean(rows.map((r) => r.chains3)))} · chains2 ${r3(mean(rows.map((r) => r.chains2)))} · n521 ${r3(mean(rows.map((r) => r.n521)))} · n5 ${r3(mean(rows.map((r) => r.n5)))} · STAYs ${r3(mean(rows.map((r) => r.stays)))} · cards left ${r3(mean(rows.map((r) => r.cardsLeft)))} · nothing left ${rows.filter((r) => r.cardsLeft === 0).length}/${rows.length} · all 52 scored ${rows.filter((r) => r.cardsLeft === 0 && r.stays === 0).length}/${rows.length} · score = impliedMin ${rows.filter((r) => r.score === r.impliedMin).length}/${rows.length}`);
  {
    const c4 = rows.map((r) => r.chains4);
    const hist = [0, 1, 2, 3, 4].map((k) => `${k}:${c4.filter((x) => x === k).length}`).join(' ');
    console.log(`  clairvoyant chains4 histogram (#4-chains: decks) ${hist} · score histogram ${[...new Set(cs)].sort((a, b) => a - b).map((s) => `${s}:${cs.filter((x) => x === s).length}`).join(' ')}`);
  }
  for (const name of compareEngines) {
    const e = tour.engines.find((x) => x.name === name);
    if (!e) {
      console.log(`  engine ${name}: not in the tournament file (${tour.engines.map((x) => x.name).join(', ')})`);
      continue;
    }
    const es: number[] = [];
    const gaps: number[] = [];
    const rec = (g: number, f: number) => e.records[g * nf + f]!;
    let reach = 0;
    const violations: string[] = [];
    const agg = { chains4: 0, chains3: 0, chains2: 0, n521: 0, n5: 0, holds: 0, busts: 0, perfect: 0, stranded: 0, all52: 0 };
    for (const r of rows) {
      const g = r.deck - tour.startIndex;
      const sc = e.scores[g]!;
      if (rec(g, F.score) !== sc) throw new Error(`${name} game ${g}: records score ${rec(g, F.score)} ≠ scores ${sc}`);
      es.push(sc);
      gaps.push(r.score - sc);
      if (sc === r.score) reach++;
      if (sc > r.score) violations.push(`deck ${r.deck}: ${name} ${sc} > clairvoyant ${r.score}`);
      agg.chains4 += rec(g, F.chains4);
      agg.chains3 += rec(g, F.chains3);
      agg.chains2 += rec(g, F.chains2);
      agg.n521 += rec(g, F.n521);
      agg.n5 += rec(g, F.n5);
      agg.holds += rec(g, F.holds);
      agg.busts += rec(g, F.busts);
      agg.perfect += rec(g, F.perfect);
      agg.stranded += rec(g, F.cardsStranded);
      if (rec(g, F.cardsScored) === cr.deckSize) agg.all52++;
    }
    const n = rows.length;
    console.log(`  ${name}${e.label ? ` (${e.label})` : ''}: mean ${r1(mean(es))} · median ${median(es)} · max ${Math.max(...es)} · min ${Math.min(...es)}`);
    console.log(`    gap clairvoyant − ${name}: mean ${r1(mean(gaps))} · median ${median(gaps)} · P90 ${pct(gaps, 0.9)} · max ${Math.max(...gaps)} · min ${Math.min(...gaps)} · engine reaches the clairvoyant score on ${reach}/${n} decks · ratio ${(mean(es) / mean(cs)).toFixed(3)}`);
    console.log(`    ${name} line: chains4 ${r3(agg.chains4 / n)} · chains3 ${r3(agg.chains3 / n)} · chains2 ${r3(agg.chains2 / n)} · n521 ${r3(agg.n521 / n)} · n5 ${r3(agg.n5 / n)} · STAYs ${r3(agg.holds / n)} · busts ${r3(agg.busts / n)} · perfect ${agg.perfect}/${n} · cards stranded ${r3(agg.stranded / n)} · all 52 scored ${agg.all52}/${n}`);
    console.log(`    sanity (clairvoyant ≥ ${name} on every deck): ${violations.length === 0 ? 'OK' : `VIOLATED on ${violations.length} decks – ${violations.join('; ')}`}`);
  }
  // Per-deck table (markdown) for the write-up.
  const names = compareEngines.filter((nm) => tour.engines.some((x) => x.name === nm));
  console.log(`\n| deck | clairvoyant | ${names.join(' | ')} | c4/c3/c2 | 5c21 | STAYs | left | layer | s |`);
  console.log(`|---|---|${names.map(() => '---').join('|')}|---|---|---|---|---|---|`);
  for (const r of rows) {
    const g = r.deck - tour.startIndex;
    const ev = names.map((nm) => tour.engines.find((x) => x.name === nm)!.scores[g]!);
    console.log(`| ${r.deck} | ${r.score} | ${ev.join(' | ')} | ${r.chains4}/${r.chains3}/${r.chains2} | ${r.n521} | ${r.stays} | ${r.cardsLeft} | ${r.maxLayer.toLocaleString()} | ${(r.ms / 1000).toFixed(1)} |`);
  }
}

if (comparePath) runCompare();
else runSolve();
