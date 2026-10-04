/**
 * THE MATHEMATICS OF "GREAT SETUPS" – which boards produce the streak points, how likely they are to fire, and what the
 * production engine actually does with them. Everything in part 1 is EXACT (derived from the generated column table,
 * src/engine/columnTable.ts, i.e. from the rules – nothing is typed in by hand); part 2 is MEASURED on the production
 * engine's own games. Single-threaded. Results: sim-results/dream/setups.json + setups.md.
 *
 *   npx tsx scripts/setupStats.ts exact
 *       Part 1: for every lane content a lane can hold without having cleared (513 multisets of ≤ 4 cards, enumerated
 *       through the column table) the probability that the NEXT card clears it with a fresh deck minus the lane's own
 *       cards; the fire probability of a board as a function of its coverage; the exact chain-of-4 distribution and the
 *       expected streak points of canonical four-armed boards (next 4 cards without replacement, best lane choice per
 *       card, a miss ends the chain). Prints the tables.
 *
 *   npx tsx scripts/setupStats.ts play --start 470000 --count 80 --budget 600 --out <partial.json>
 *       Part 2: plays the production engine (benchmark name p4open = the tournament build, production for one evening as optimal-7) on VALIDATION decks
 *       start, start+1, … (deckOf(2,000,001, i)) through a LOGGING WRAPPER that records, before every decision,
 *       computeChainStats on the true chance node (the dealt card put back into the deck) and after the move the
 *       outcome (STEP). The wrapper never changes a decision: every game's score is asserted equal to the saved p4open
 *       score in sim-results/tournament/final-1000.json. Stops starting new decks once --budget seconds have elapsed.
 *
 *   npx tsx scripts/setupStats.ts report --partials a.json,b.json[,…] [--json sim-results/dream/setups.json] [--md <tables.md>]
 *       Merges the partial logs, aggregates the measurements, re-runs part 1 and writes the JSON (+ the markdown tables).
 *
 * Exported (no top-level side effects unless run as a script) so src/tests/setupStats.test.ts can check the wrapper
 * against the saved scores and the exact probabilities against an independent brute force.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GAME_RULES } from '../src/config/gameRules';
import { CHAIN_POLICY, computeChainStats } from '../src/engine/chainReadiness';
import { F_BUST, F_CLEARS, F_T21, F_T5, F_T521, F_T777, getColumnTable, type ColumnTable, RANK_STRIDE } from '../src/engine/columnTable';
import { getCompactRules, moveHold, moveTarget, STEP, type CompactRules } from '../src/engine/compactGame';
import { simulateGame, type Chooser } from '../src/engine/simulator';
import type { EvalContext } from '../src/engine/boardEvaluator';
import { chooserFor, deckOf, engineSpec } from './engines';
/** Triumph's rank count (the tests/scripts in this file are Triumph-only); RANK_STRIDE is the table stride. */
const NR = GAME_RULES.deckComposition.length;

// ---------------------------------------------------------------------------------------------------------------
// setup
// ---------------------------------------------------------------------------------------------------------------

export const RULES = GAME_RULES;
export const CR: CompactRules = getCompactRules(RULES);
const T: ColumnTable = getColumnTable(RULES);
export const FULL: readonly number[] = RULES.deckComposition;
const PIP = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
export const RANK = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'];
const ACE = 0;
const TEN = 9;
const LANES = RULES.columnCount;

/** The production engine under its benchmark name in this worktree. */
export const PRODUCTION_ENGINE = 'p4open';
export const PRODUCTION_LABEL = 'production (optimal-7)';
export const VALIDATION_SEED = 2_000_001;
export const VALIDATION_START = 470_000;
const TOURNAMENT_FILE = 'sim-results/tournament/final-1000.json';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const pct = (x: number, d = 1) => `${(100 * x).toFixed(d)} %`;
const fmt = (x: number, d = 0) => x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

// ---------------------------------------------------------------------------------------------------------------
// PART 1 · lane contents and their outs
// ---------------------------------------------------------------------------------------------------------------

export interface LaneContent {
  /** Copies per rank in the lane. */
  readonly counts: readonly number[];
  readonly key: string;
  /** Column-table code of the lane. */
  readonly code: number;
  readonly size: number;
  readonly hard: number;
  readonly hasAce: boolean;
  readonly allSevens: boolean;
  /** One order (rank indices) that reaches this content without clearing or busting. */
  readonly order: readonly number[];
}

/** Rank counts of a lane written as rank characters ("T5", "2234", "AA44"). */
export function parseLane(str: string): number[] {
  const counts = new Array<number>(NR).fill(0);
  for (const ch of str.trim()) {
    const r = RANK.indexOf(ch.toUpperCase());
    if (r < 0) throw new Error(`Bad rank "${ch}" in lane "${str}"`);
    counts[r]!++;
  }
  return counts;
}

export function laneString(counts: readonly number[]): string {
  let s = '';
  for (let r = NR - 1; r >= 0; r--) for (let i = 0; i < counts[r]!; i++) s += RANK[r]!;
  return s === '' ? '–' : s;
}

/** Deal `order` into an empty lane through the column table; throws if the lane clears or busts on the way. */
export function codeOfOrder(order: readonly number[]): number {
  let code = 0;
  for (const r of order) {
    const i = code * RANK_STRIDE + r;
    if (T.flags[i]! & (F_BUST | F_CLEARS)) throw new Error(`Lane ${order.map((x) => RANK[x]).join('')} clears or busts before it is complete`);
    code = T.next[i]!;
  }
  return code;
}

/** Lane content of a rank string: the cards are dealt in the written order (so "T5" is a ten then a five). */
export function laneOf(str: string): LaneContent {
  const order: number[] = [];
  for (const ch of str.trim()) order.push(RANK.indexOf(ch.toUpperCase()));
  const counts = parseLane(str);
  const code = codeOfOrder(order);
  return {
    counts,
    key: counts.join(','),
    code,
    size: order.length,
    hard: counts.reduce((a, c, r) => a + c * PIP[r]!, 0),
    hasAce: counts[ACE]! > 0,
    allSevens: order.length > 0 && order.every((r) => r === 6),
    order,
  };
}

/**
 * Every multiset of ≤ 4 cards a lane can hold without having cleared or busted (the non-clearing lane contents;
 * the empty lane is not included). Same DFS as scripts/deckMath.ts / dreamDeck.ts, kept local on purpose.
 */
export function enumerateLaneContents(): LaneContent[] {
  const out = new Map<string, LaneContent>();
  const seq: number[] = [];
  const cnt = new Array<number>(NR).fill(0);
  const dfs = (code: number) => {
    for (let r = 0; r < NR; r++) {
      if (cnt[r]! >= FULL[r]!) continue;
      const i = code * RANK_STRIDE + r;
      const f = T.flags[i]!;
      if (f & (F_BUST | F_CLEARS)) continue;
      const nc = T.next[i]!;
      seq.push(r);
      cnt[r]!++;
      const key = cnt.join(',');
      if (!out.has(key)) {
        out.set(key, {
          counts: [...cnt],
          key,
          code: nc,
          size: seq.length,
          hard: cnt.reduce((a, c, q) => a + c * PIP[q]!, 0),
          hasAce: cnt[ACE]! > 0,
          allSevens: T.allSevens[nc] === 1,
          order: [...seq],
        });
      }
      if (seq.length < 5) dfs(nc);
      seq.pop();
      cnt[r]!--;
    }
  };
  dfs(0);
  return [...out.values()];
}

export interface LaneOut {
  readonly rank: number;
  readonly copies: number;
  readonly points: number;
  readonly flags: number;
}
export interface LaneOuts {
  readonly outs: readonly LaneOut[];
  /** Cards remaining in the deck the probabilities refer to. */
  readonly n: number;
  readonly pClear: number;
  readonly pBust: number;
  /** Placed without clearing or busting. */
  readonly pBuild: number;
}

/** Fresh deck minus the given cards. */
export function deckMinus(...contents: readonly (readonly number[])[]): Int32Array {
  const d = new Int32Array(NR);
  for (let r = 0; r < NR; r++) d[r] = FULL[r]!;
  for (const c of contents) for (let r = 0; r < NR; r++) d[r]! -= c[r]!;
  for (let r = 0; r < NR; r++) if (d[r]! < 0) throw new Error(`More ${RANK[r]}s on the board than the deck holds`);
  return d;
}
const sum = (d: ArrayLike<number>) => {
  let n = 0;
  for (let i = 0; i < d.length; i++) n += d[i]!;
  return n;
};

/** Outs of a lane code against a deck (default: a fresh deck minus the lane's own cards). */
export function laneOuts(lane: LaneContent, deck: Int32Array = deckMinus(lane.counts)): LaneOuts {
  const n = sum(deck);
  const outs: LaneOut[] = [];
  let clear = 0;
  let bust = 0;
  for (let r = 0; r < NR; r++) {
    const k = deck[r]!;
    if (k === 0) continue;
    const i = lane.code * RANK_STRIDE + r;
    const f = T.flags[i]!;
    if (f & F_BUST) bust += k;
    else if (f & F_CLEARS) {
      clear += k;
      outs.push({ rank: r, copies: k, points: T.points[i]!, flags: f });
    }
  }
  return { outs, n, pClear: n > 0 ? clear / n : 0, pBust: n > 0 ? bust / n : 0, pBuild: n > 0 ? (n - clear - bust) / n : 0 };
}

/** Human type of an armed / unarmed lane, read off the column table. */
export function laneType(lane: LaneContent, deck: Int32Array = deckMinus(lane.counts)): string {
  const outRanks: number[] = [];
  let liveRanks = 0;
  for (let r = 0; r < NR; r++) {
    if (deck[r]! === 0) continue;
    liveRanks++;
    const f = T.flags[lane.code * RANK_STRIDE + r]!;
    if (!(f & F_BUST) && f & F_CLEARS) outRanks.push(r);
  }
  const soft = T.soft[lane.code] === 1;
  if (lane.size === 4) {
    if (outRanks.length === liveRanks) return 'flexible finisher (4 cards, every card clears)';
    return `partial finisher (4 cards, hard ${lane.hard}: pips ≤ ${21 - lane.hard} clear)`;
  }
  if (outRanks.length === 0) return lane.hard >= 12 && !soft ? 'dead (no single card clears)' : 'building (no single card clears)';
  if (outRanks.length > 1) return `multi-out (${outRanks.map((r) => RANK[r]).join(',')})`;
  const o = outRanks[0]!;
  if (lane.allSevens && lane.size === 2) return '7-7 waiting for the third 7';
  if (o === TEN) return 'needs a ten';
  if (o === ACE) return 'needs an Ace';
  if (soft) return `soft lane (Ace) needs the ${RANK[o]} (hard ${lane.hard} → 11)`;
  return `hard ${lane.hard} needs the ${RANK[o]}`;
}

export interface LaneTypeRow {
  readonly type: string;
  readonly size: number;
  readonly hard: number;
  readonly soft: boolean;
  readonly outs: string;
  readonly contents: number;
  readonly pMin: number;
  readonly pMax: number;
  readonly examples: { lane: string; copies: number; n: number; p: number }[];
}

/** Part 1, table 1: every non-empty lane content grouped by (type, size, hard), P(next card clears) with a fresh deck minus its own cards. */
export function laneTypeTable(): LaneTypeRow[] {
  const groups = new Map<string, LaneTypeRow & { examples: { lane: string; copies: number; n: number; p: number }[] }>();
  for (const lane of enumerateLaneContents()) {
    const lo = laneOuts(lane);
    const type = laneType(lane);
    const key = `${type}|${lane.size}|${lane.hard}`;
    const copies = lo.outs.reduce((a, o) => a + o.copies, 0);
    const ex = { lane: laneString(lane.counts), copies, n: lo.n, p: lo.pClear };
    const outs = lo.outs.map((o) => RANK[o.rank]!).join('');
    const g = groups.get(key);
    if (!g) {
      groups.set(key, { type, size: lane.size, hard: lane.hard, soft: T.soft[lane.code] === 1, outs, contents: 1, pMin: lo.pClear, pMax: lo.pClear, examples: [ex] });
    } else {
      (g as { contents: number }).contents++;
      (g as { pMin: number }).pMin = Math.min(g.pMin, lo.pClear);
      (g as { pMax: number }).pMax = Math.max(g.pMax, lo.pClear);
      g.examples.push(ex);
    }
  }
  const rows = [...groups.values()];
  for (const g of rows) {
    // keep the extremes and up to 3 examples, most likely first
    g.examples.sort((a, b) => b.p - a.p || a.lane.localeCompare(b.lane));
    const keep = [g.examples[0]!];
    const last = g.examples[g.examples.length - 1]!;
    if (g.examples.length > 2) keep.push(g.examples[Math.floor(g.examples.length / 2)]!);
    if (last !== keep[0]) keep.push(last);
    g.examples = keep;
  }
  rows.sort((a, b) => b.pMax - a.pMax || a.size - b.size || a.hard - b.hard || a.type.localeCompare(b.type));
  return rows;
}

// ---------------------------------------------------------------------------------------------------------------
// PART 1 · boards: fire probability, chain distribution
// ---------------------------------------------------------------------------------------------------------------

export interface Board {
  readonly name: string;
  /** Lane rank strings ('' = empty lane), dealt in the written order. */
  readonly lanes: readonly string[];
}

export interface BoardSetup {
  readonly codes: Int32Array;
  readonly deck: Int32Array;
  readonly n: number;
}

export function setupBoard(board: Board): BoardSetup {
  if (board.lanes.length !== LANES) throw new Error(`Board "${board.name}" needs ${LANES} lanes`);
  const codes = new Int32Array(LANES);
  const contents: number[][] = [];
  board.lanes.forEach((s, c) => {
    if (s === '') return;
    const lane = laneOf(s);
    codes[c] = lane.code;
    contents.push([...lane.counts]);
  });
  const deck = deckMinus(...contents);
  return { codes, deck, n: sum(deck) };
}

export interface FireStats {
  readonly armed: number;
  readonly coverageRanks: number;
  readonly coverageCards: number;
  readonly n: number;
  /** P(the next card clears some lane) = coverageCards / n. */
  readonly p: number;
  /** Σ over lanes of their out ranks − distinct out ranks (lanes waiting for the same rank). */
  readonly redundancy: number;
}

/** The exact next-card fire probability of a board: distinct clearing ranks weighted by their remaining copies. */
export function fireProbability(codes: Int32Array, deck: Int32Array): FireStats {
  const n = sum(deck);
  const covered = new Uint8Array(NR);
  let armed = 0;
  let laneRanks = 0;
  for (let c = 0; c < codes.length; c++) {
    const code = codes[c]!;
    if (code === 0) continue;
    let any = false;
    for (let r = 0; r < NR; r++) {
      if (deck[r]! === 0) continue;
      const f = T.flags[code * RANK_STRIDE + r]!;
      if (!(f & F_BUST) && f & F_CLEARS) {
        covered[r] = 1;
        any = true;
        laneRanks++;
      }
    }
    if (any) armed++;
  }
  let ranks = 0;
  let cards = 0;
  for (let r = 0; r < NR; r++) {
    if (covered[r]) {
      ranks++;
      cards += deck[r]!;
    }
  }
  return { armed, coverageRanks: ranks, coverageCards: cards, n, p: n > 0 ? cards / n : 0, redundancy: laneRanks - ranks };
}

export type LanePolicy = 'optimal' | 'greedy' | 'maxP4';

export interface ChainDistribution {
  readonly policy: LanePolicy;
  /** P(chain length is exactly j), j = 0 … horizon. */
  readonly pExact: readonly number[];
  /** P(chain length ≥ j), j = 0 … horizon. */
  readonly pReach: readonly number[];
  /** Expected streak bonus / base points / total collected before the chain ends (within the horizon). */
  readonly eStreak: number;
  readonly eBase: number;
  readonly eTotal: number;
}

/**
 * Exact distribution of the scoring chain over the next `horizon` cards drawn WITHOUT replacement from `deck`, starting
 * at streak `streak`. A card that clears no standing lane ends the chain (a non-clearing placement resets the streak);
 * a card that can clear a lane is always fired. Lane choice per card:
 *   optimal – maximises the expected total (base + streak bonus) collected within the horizon,
 *   maxP4   – maximises the probability of completing the whole horizon (ties → expected total),
 *   greedy  – the lane that pays most right now (chainReadiness's "fire" policy; ties → lowest lane index).
 */
export function chainDistribution(codes: Int32Array, deck: Int32Array, streak: number, policy: LanePolicy, horizon = 4): ChainDistribution {
  const d = Int32Array.from(deck);
  const n = sum(d);
  const nl = codes.length;
  interface R {
    value: number;
    reach: number; // P(complete the horizon)
    eStreak: number;
    eBase: number;
    exact: number[];
  }
  const rec = (mask: number, pos: number): R => {
    const exact = new Array<number>(horizon + 1).fill(0);
    if (pos === horizon) {
      exact[horizon] = 1;
      return { value: 0, reach: 1, eStreak: 0, eBase: 0, exact };
    }
    const left = n - pos;
    if (left <= 0) {
      exact[pos] = 1;
      return { value: 0, reach: 0, eStreak: 0, eBase: 0, exact };
    }
    let value = 0;
    let reach = 0;
    let eStreak = 0;
    let eBase = 0;
    for (let r = 0; r < NR; r++) {
      const k = d[r]!;
      if (k === 0) continue;
      const pr = k / left;
      let best: { total: number; reach: number; sub: R; base: number; bonus: number } | null = null;
      let bestNow = -1;
      for (let c = 0; c < nl; c++) {
        if (!(mask & (1 << c))) continue;
        const i = codes[c]! * RANK_STRIDE + r;
        const f = T.flags[i]!;
        if (f & F_BUST || !(f & F_CLEARS)) continue;
        const base = T.points[i]!;
        const bonus = CR.streakBonusAt(streak + pos + 1, i);
        d[r]!--;
        const sub = rec(mask & ~(1 << c), pos + 1);
        d[r]!++;
        const total = base + bonus + sub.value;
        let better: boolean;
        if (best === null) better = true;
        else if (policy === 'optimal') better = total > best.total + 1e-12;
        else if (policy === 'maxP4') better = sub.reach > best.reach + 1e-12 || (Math.abs(sub.reach - best.reach) <= 1e-12 && total > best.total + 1e-12);
        else better = base > bestNow;
        if (better) {
          best = { total, reach: sub.reach, sub, base, bonus };
          bestNow = base;
        }
      }
      if (best === null) {
        exact[pos]! += pr; // the chain ends on this card
        continue;
      }
      value += pr * best.total;
      reach += pr * best.reach;
      eStreak += pr * (best.bonus + best.sub.eStreak);
      eBase += pr * (best.base + best.sub.eBase);
      for (let j = 0; j <= horizon; j++) exact[j]! += pr * best.sub.exact[j]!;
    }
    return { value, reach, eStreak, eBase, exact };
  };
  const res = rec((1 << nl) - 1, 0);
  const pReach: number[] = [];
  let acc = 0;
  for (let j = horizon; j >= 0; j--) {
    acc += res.exact[j]!;
    pReach[j] = acc;
  }
  return { policy, pExact: res.exact, pReach, eStreak: res.eStreak, eBase: res.eBase, eTotal: res.eStreak + res.eBase };
}

/** Canonical boards for the exact tables (lane strings are dealt in the written order). */
export function canonicalBoards(): Board[] {
  return [
    { name: 'one narrow lane (T+5 needs a 6)', lanes: ['T5', '', '', ''] },
    { name: 'one ten-lane (5+6 needs a ten)', lanes: ['56', '', '', ''] },
    { name: 'one lone Ace (needs a ten)', lanes: ['A', '', '', ''] },
    { name: 'one lone ten (needs an Ace)', lanes: ['T', '', '', ''] },
    { name: '7-7 alone (needs the third 7)', lanes: ['77', '', '', ''] },
    { name: 'one flexible finisher (2+2+3+4)', lanes: ['2234', '', '', ''] },
    { name: 'two narrow lanes, distinct outs (6, 7)', lanes: ['T5', 'T4', '', ''] },
    { name: 'two narrow lanes, SAME out (T+5 and 8+7 both need a 6)', lanes: ['T5', '87', '', ''] },
    { name: 'ten-lane + narrow lane', lanes: ['56', 'T4', '', ''] },
    { name: 'three narrow lanes (6, 7, 8)', lanes: ['T5', 'T4', 'T3', ''] },
    { name: 'ten-lane + two narrow lanes', lanes: ['56', 'T4', 'T3', ''] },
    { name: 'flexible finisher + two narrow lanes', lanes: ['2234', 'T5', 'T4', ''] },
    { name: 'four narrow lanes (6, 7, 8, 9)', lanes: ['T5', 'T4', 'T3', 'T2'] },
    { name: 'ten-lane + three narrow lanes', lanes: ['56', 'T4', 'T3', 'T2'] },
    { name: 'two ten-lanes (redundant) + two narrow lanes', lanes: ['56', '47', 'T3', 'T2'] },
    { name: '7-7 + three narrow lanes', lanes: ['77', 'T4', 'T3', 'T2'] },
    { name: 'flexible finisher + three narrow lanes', lanes: ['2234', 'T5', 'T4', 'T3'] },
    { name: 'flexible finisher + ten-lane + two narrow lanes', lanes: ['2234', '56', 'T4', 'T3'] },
    { name: 'two flexible finishers + two narrow lanes', lanes: ['2234', '3332', 'T5', 'T4'] },
    { name: 'two flexible finishers + ten-lane + narrow lane', lanes: ['2234', '3332', '56', 'T4'] },
    { name: 'three flexible finishers + narrow lane', lanes: ['2234', '3332', 'AA44', 'T5'] },
    { name: 'four flexible finishers', lanes: ['2333', '2225', 'AA44', 'AA35'] },
    // partial finishers (4-card lanes at hard 12–20): the finisher type the engine actually builds (M7)
    { name: 'one partial finisher, hard 12 (3+3+3+3: every card but a ten clears)', lanes: ['3333', '', '', ''] },
    { name: 'partial finisher (hard 12) + three narrow lanes', lanes: ['3333', 'T5', 'T4', 'T2'] },
    { name: 'partial finisher (hard 16, 4+4+4+4) + three narrow lanes', lanes: ['4444', 'T5', 'T3', 'T2'] },
    { name: 'partial finisher (hard 12) + ten-lane + two narrow lanes', lanes: ['3333', '56', 'T4', 'T5'] },
    { name: 'two partial finishers (hard 12) + two narrow lanes', lanes: ['3333', '6222', 'T5', 'T4'] },
    { name: 'three partial finishers (hard 12) + ten-lane', lanes: ['3333', '6222', 'AA55', '47'] },
    { name: 'four partial finishers (hard 12)', lanes: ['3333', '6222', 'AA55', 'AA46'] },
  ];
}

export interface BoardResult {
  readonly name: string;
  readonly lanes: readonly string[];
  readonly laneTypes: readonly string[];
  readonly n: number;
  readonly fire: FireStats;
  readonly chains: Readonly<Record<LanePolicy, ChainDistribution>>;
  /** chainReadiness on the same board (fire policy) – must agree with `fire.p` and `chains.greedy`. */
  readonly chainStats: { p1: number; p2: number; p3: number; eBonus1: number; eBonus2: number; eBonus3: number; armedLanes: number };
}

export function analyseBoard(board: Board, streak = 0): BoardResult {
  const { codes, deck, n } = setupBoard(board);
  const fire = fireProbability(codes, deck);
  const saved = CHAIN_POLICY.choice;
  CHAIN_POLICY.choice = false;
  const C = computeChainStats(codes, deck, n, streak, CR, 3);
  const chainStats = { p1: C.p1, p2: C.p2, p3: C.p3, eBonus1: C.eBonus1, eBonus2: C.eBonus2, eBonus3: C.eBonus3, armedLanes: C.armedLanes };
  CHAIN_POLICY.choice = saved;
  const laneTypes = board.lanes.map((s) => (s === '' ? 'empty' : laneType(laneOf(s), deck)));
  return {
    name: board.name,
    lanes: board.lanes,
    laneTypes,
    n,
    fire,
    chains: {
      optimal: chainDistribution(codes, deck, streak, 'optimal'),
      greedy: chainDistribution(codes, deck, streak, 'greedy'),
      maxP4: chainDistribution(codes, deck, streak, 'maxP4'),
    },
    chainStats,
  };
}

export interface ExactResults {
  readonly deck: readonly number[];
  readonly laneContents: number;
  readonly laneTypes: LaneTypeRow[];
  readonly headline: { lane: string; type: string; outs: string; copies: number; n: number; p: number }[];
  readonly coverageFormula: string;
  readonly boards: BoardResult[];
}

const HEADLINE_LANES = ['A', 'T', '56', '47', '236', 'T5', 'T4', '69', '78', 'T8', 'TT', '99', '77', 'A5', 'AA', 'A2', 'A9', '6A2', '2234', 'A234', '2244', '3355', '4444', '2288', '55T'];

export function exactSection(): ExactResults {
  const laneTypes = laneTypeTable();
  const headline = HEADLINE_LANES.map((s) => {
    const lane = laneOf(s);
    const lo = laneOuts(lane);
    return { lane: s, type: laneType(lane), outs: lo.outs.map((o) => RANK[o.rank]!).join(''), copies: lo.outs.reduce((a, o) => a + o.copies, 0), n: lo.n, p: lo.pClear };
  });
  return {
    deck: FULL,
    laneContents: enumerateLaneContents().length,
    laneTypes,
    headline,
    coverageFormula: 'P(next card fires) = (Σ over distinct clearing ranks of their remaining copies) / cards remaining; a second lane waiting for the SAME rank adds nothing to this probability.',
    boards: canonicalBoards().map((b) => analyseBoard(b)),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// PART 2 · the logging wrapper
// ---------------------------------------------------------------------------------------------------------------

/** Column layout of one decision row (flat numbers, so a partial file stays small). */
export const COL = {
  deck: 0,
  card: 1, // 1 … 52
  rank: 2,
  streak: 3, // streak BEFORE the card
  left: 4, // cards remaining INCLUDING this card
  holds: 5,
  busts: 6,
  armed: 7,
  premium: 8,
  dead: 9,
  ranks: 10, // distinct scoring ranks (coverage in ranks)
  outs: 11, // scoring out cards (coverage in cards)
  p1: 12,
  p2: 13,
  p3: 14,
  eb1: 15,
  eb2: 16,
  eb3: 17,
  canScore: 18, // the dealt card can clear some lane
  bestNow: 19, // most points it could clear for
  flex: 20, // flexible finishers on the board (4 cards, every remaining rank clears)
  c0: 21, // lane codes before the move
  c1: 22,
  c2: 23,
  c3: 24,
  hold: 25, // -1 = none
  target: 26,
  scored: 27,
  bust: 28,
  base: 29,
  bonus: 30,
  flags: 31,
  streakAfter: 32,
  over: 33,
  us: 34, // decision time, microseconds
  firedCount: 35, // cards in the target lane before the move (0 when not scored)
  firedFlex: 36, // the cleared lane was a flexible finisher
} as const;
export const ROW_SIZE = 37;

export interface DeckLog {
  readonly index: number;
  readonly score: number;
  readonly savedScore: number;
  readonly seconds: number;
  readonly rows: number[][];
}

/** Is lane `code` a flexible finisher against `deck` (4 cards and every remaining rank clears it)? */
export function isFlexibleFinisher(code: number, deck: Int32Array): boolean {
  if (code === 0 || T.count[code] !== 4) return false;
  for (let r = 0; r < NR; r++) {
    if (deck[r]! === 0) continue;
    const f = T.flags[code * RANK_STRIDE + r]!;
    if (f & F_BUST || !(f & F_CLEARS)) return false;
  }
  return true;
}

/**
 * Play one deck with the engine's chooser wrapped: before every decision the chain statistics of the TRUE chance node
 * (the dealt card put back into the deck: P(this card scores) is what the board was worth) are recorded, after the move
 * the outcome. The wrapper restores the state before the engine sees it, so decisions are unchanged (the caller
 * asserts the score against the saved benchmark).
 */
export function playLogged(index: number, choose: Chooser, ctx: EvalContext, deck: Uint8Array = deckOf(VALIDATION_SEED, index)): { score: number; rows: number[][]; seconds: number } {
  const cr = ctx.cr;
  const rows: number[][] = [];
  let pending: number[] | null = null;
  let card = 0;
  const t0 = performance.now();
  const wrapped: Chooser = (s, r) => {
    card++;
    const row = new Array<number>(ROW_SIZE).fill(0);
    row[COL.deck] = index;
    row[COL.card] = card;
    row[COL.rank] = r;
    row[COL.streak] = s.streak;
    row[COL.left] = s.n + 1;
    row[COL.holds] = s.holds;
    row[COL.busts] = s.busts;
    // chance-node view: the dealt card back in the deck
    s.deck[r]!++;
    s.n++;
    const savedPolicy = CHAIN_POLICY.choice;
    CHAIN_POLICY.choice = false;
    const C = computeChainStats(s.cols, s.deck, s.n, s.streak, cr, 3);
    CHAIN_POLICY.choice = savedPolicy;
    row[COL.armed] = C.armedLanes;
    row[COL.premium] = C.premiumArmed;
    row[COL.dead] = C.deadLanes;
    row[COL.ranks] = C.scoringRanks;
    row[COL.outs] = C.scoringOutCards;
    row[COL.p1] = C.p1;
    row[COL.p2] = C.p2;
    row[COL.p3] = C.p3;
    row[COL.eb1] = C.eBonus1;
    row[COL.eb2] = C.eBonus2;
    row[COL.eb3] = C.eBonus3;
    let flex = 0;
    for (let c = 0; c < s.cols.length; c++) if (isFlexibleFinisher(s.cols[c]!, s.deck)) flex++;
    row[COL.flex] = flex;
    s.deck[r]!--;
    s.n--;
    let best = 0;
    let can = 0;
    for (let c = 0; c < s.cols.length; c++) {
      const i = s.cols[c]! * RANK_STRIDE + r;
      const f = T.flags[i]!;
      if (!(f & F_BUST) && f & F_CLEARS) {
        can = 1;
        if (T.points[i]! > best) best = T.points[i]!;
      }
      row[COL.c0 + c] = s.cols[c]!;
    }
    row[COL.canScore] = can;
    row[COL.bestNow] = best;
    const t1 = performance.now();
    const m = choose(s, r);
    row[COL.us] = Math.round((performance.now() - t1) * 1000);
    row[COL.hold] = moveHold(m);
    row[COL.target] = moveTarget(m);
    pending = row;
    return m;
  };
  const onStep = (r: number, m: number, s: { streak: number; deck: Int32Array }) => {
    const row = pending!;
    pending = null;
    if (row[COL.rank] !== r || moveTarget(m) !== row[COL.target]) throw new Error('logging wrapper out of sync');
    row[COL.scored] = STEP.scored ? 1 : 0;
    row[COL.bust] = STEP.bust ? 1 : 0;
    row[COL.base] = STEP.basePoints;
    row[COL.bonus] = STEP.streakBonus;
    row[COL.flags] = STEP.flags;
    row[COL.streakAfter] = s.streak;
    row[COL.over] = STEP.gameOver ? 1 : 0;
    if (STEP.scored) {
      const hold = row[COL.hold]!;
      const tgt = row[COL.target]!;
      const pre = hold === tgt ? 0 : row[COL.c0 + tgt]!;
      row[COL.firedCount] = T.count[pre]!;
      // the deck at decision time = s.deck (after the card) + the card itself
      s.deck[r]!++;
      row[COL.firedFlex] = isFlexibleFinisher(pre, s.deck) ? 1 : 0;
      s.deck[r]!--;
    }
    rows.push(row);
  };
  const res = simulateGame(deck, wrapped, ctx, undefined, onStep);
  return { score: res.score, rows, seconds: (performance.now() - t0) / 1000 };
}

/** Saved per-deck scores of an engine in the tournament file (deck index → score). */
export function savedScores(engine = PRODUCTION_ENGINE, file = TOURNAMENT_FILE): { start: number; scores: number[]; mean: number } {
  const j = JSON.parse(readFileSync(resolve(ROOT, file), 'utf8')) as { startIndex: number; engines: { name: string; scores: number[]; stats: { meanScore: number } }[] };
  const e = j.engines.find((x) => x.name === engine);
  if (!e) throw new Error(`${file} has no engine "${engine}"`);
  return { start: j.startIndex, scores: e.scores, mean: e.stats.meanScore };
}

export function productionChooser(): { choose: Chooser; ctx: EvalContext } {
  return chooserFor(engineSpec(PRODUCTION_ENGINE));
}

// ---------------------------------------------------------------------------------------------------------------
// PART 2 · aggregation
// ---------------------------------------------------------------------------------------------------------------

export interface ChainRecord {
  readonly deck: number;
  readonly startCard: number;
  readonly length: number;
  readonly streakPts: number;
  readonly basePts: number;
  /** How it ended: placement (non-scoring card), stay (STAY + non-scoring placement), bust, deckEnd (alive when the game ended). */
  readonly end: 'placement' | 'stay' | 'bust' | 'deckEnd';
  /** Board at the breaking decision (undefined for deckEnd). */
  readonly breakArmed?: number;
  readonly breakP1?: number;
  readonly breakCanScore?: number;
  readonly breakFlex?: number;
  /** Non-scoring cards before the chain's first card (since the previous chain ended or the game began). */
  readonly gap: number;
}

/**
 * p1 buckets. p1 = 1 is split by whether a flexible finisher is on the board: p1 = 1 also happens WITHOUT one, late in
 * the deck, when the few ranks still in the deck are all outs of ordinary lanes (or the last card is the one out).
 * Bucket edges carry a tolerance so that a k/n sum landing a hair off an edge (0.35000000000000003) and its rounded copy
 * in the JSON fall into the same bucket.
 */
export const P1_EPS = 1e-9;
export const P1_BUCKETS = [
  { label: '0', lo: -1, hi: 0 },
  { label: '(0, 0.1]', lo: 0, hi: 0.1 },
  { label: '(0.1, 0.2]', lo: 0.1, hi: 0.2 },
  { label: '(0.2, 0.35]', lo: 0.2, hi: 0.35 },
  { label: '(0.35, 0.5]', lo: 0.35, hi: 0.5 },
  { label: '(0.5, 0.7]', lo: 0.5, hi: 0.7 },
  { label: '(0.7, 1)', lo: 0.7, hi: 1 },
  { label: '1 · a flexible finisher on the board', lo: 1, hi: 1 },
  { label: '1 · no finisher (every rank left in the deck is an out of some lane)', lo: 1, hi: 1 },
] as const;
export const P1_ONE_FLEX = 7;
export const P1_ONE_NOFLEX = 8;
export function p1Bucket(p: number, flex: number): number {
  if (p >= 1 - P1_EPS) return flex > 0 ? P1_ONE_FLEX : P1_ONE_NOFLEX;
  for (let i = 0; i < P1_ONE_FLEX; i++) {
    const b = P1_BUCKETS[i]!;
    if (p > b.lo + P1_EPS && p <= b.hi + P1_EPS) return i;
  }
  return 0;
}

/**
 * What the one lane that can still hold cards at streak 3 actually is, read off its lane code (deck-independent: a lane
 * of 1–3 cards has exactly one clearing rank; whether that rank is still in the deck is the `armed` column).
 */
export const LAST_LANE = [
  'all four lanes empty',
  'a lane holds cards but nothing left in the deck clears it (p1 = 0)',
  'a narrow lane (1–3 cards waiting for a small rank or an Ace)',
  'a ten-lane (1–3 cards waiting for a ten)',
  'a partial finisher (4 cards; some remaining ranks bust it)',
  'a flexible finisher (4 cards; every remaining rank clears it)',
  'more than one lane holds cards',
] as const;
export function lastLaneKind(r: readonly number[]): number {
  let nonEmpty = 0;
  let code = 0;
  for (let c = 0; c < LANES; c++) {
    const k = r[COL.c0 + c]!;
    if (k !== 0) {
      nonEmpty++;
      code = k;
    }
  }
  if (nonEmpty === 0) return 0;
  if (nonEmpty > 1) return 6;
  if (r[COL.armed]! === 0) return 1;
  if (T.count[code] === 4) return r[COL.flex]! > 0 ? 5 : 4;
  for (let q = 0; q < NR; q++) {
    const f = T.flags[code * RANK_STRIDE + q]!;
    if (!(f & F_BUST) && f & F_CLEARS) return q === TEN ? 3 : 2;
  }
  return 1;
}

/** Decimals kept for the non-integer columns when the rows are written to the JSON (enough to re-aggregate exactly). */
export const ROW_DECIMALS = 6;
export function roundRow(r: readonly number[]): number[] {
  return r.map((x) => (Number.isInteger(x) ? x : Number(x.toFixed(ROW_DECIMALS))));
}

export interface Measured {
  readonly engine: string;
  readonly label: string;
  readonly deckSet: string;
  readonly decks: number;
  readonly firstDeck: number;
  readonly lastDeck: number;
  readonly decisions: number;
  readonly meanScore: number;
  readonly savedMeanOfSameDecks: number;
  readonly allScoresMatchSaved: boolean;
  readonly playSeconds: number;
  readonly meanDecisionMs: number;
  readonly armedDistribution: { armed: number; decisions: number; share: number; meanP1: number; realised: number }[];
  /** By the exact streak before the card, 0 … 4 (streak 4 = the card after a completed chain of 4: the board is empty). */
  readonly byStreak: { streak: number; decisions: number; meanP1: number; realisedScored: number; realisedCouldScore: number; declined: number; declinedShare: number; meanArmed: number }[];
  /** At streak 3 (at most one lane still holds cards): what that lane was (LAST_LANE, by lane content), whether it fired. */
  readonly lastLane: { lane: string; decisions: number; share: number; meanP1: number; realised: number; meanLeft: number; p1One: number }[];
  readonly calibration: { bucket: string; decisions: number; meanP1: number; realised: number; meanLeft: number }[];
  readonly chains: {
    total: number;
    byLength: number[]; // index = length 1..4
    perGame: number[];
    ends: Record<'placement' | 'stay' | 'bust' | 'deckEnd', number[]>; // by length
    pReach: number[]; // P(reach j | reach 1) j = 1..4
    pReach4Given: { given1: number; given2: number; given3: number };
    stepwise: { from: number; to: number; p: number; pExcludingDeckEnd: number }[];
    breaks: { length: number; n: number; armedDist: number[]; meanP1: number; declinedShare: number; bustShare: number; stayShare: number; flexOnBoardShare: number }[];
  };
  readonly fourArmed: {
    decisions: number;
    perGame: number;
    gamesWithAny: number;
    meanP1: number;
    realisedNext: number;
    fireCountDist: number[]; // how many of the next 4 cards fired before a miss (0..4)
    allFourFire: number;
    allFourShare: number;
    meanStreakPtsNext4: number;
  };
  readonly clears: {
    total: number;
    perGame: number;
    byKind: { kind: string; count: number; share: number; streakPts: number }[];
    flexibleFinisherShare: number;
    fiveCardShare: number;
    byCardCount: { cards: number; count: number; share: number }[];
    declinedFires: number;
    declinedByStreak: number[]; // by exact streak 0 … 4
  };
  readonly build: { meanGap: number; medianGap: number; histogram: { gap: string; chains: number; share: number }[] };
  readonly streakPoints: { total: number; perGame: number; byLength: { length: number; chains: number; points: number; share: number }[]; shareOfScore: number };
  readonly scorecard: { armed: number; p1Bucket: string; decisions: number; meanLeft: number; fired: number; meanStreakPts: number; meanChainLen: number; pChain2: number; pChain4: number; meanBasePts: number }[];
  readonly stays: { total: number; perGame: number; whileStreakAlive: number; meanCardsLeft: number };
}

export function aggregate(logs: readonly DeckLog[]): Measured {
  const decks = [...logs].sort((a, b) => a.index - b.index);
  const rows: number[][] = [];
  for (const d of decks) for (const r of d.rows) rows.push(r);
  const N = rows.length;

  // ---- armed distribution & calibration -------------------------------------------------------------------------
  const armedCount = new Array<number>(5).fill(0);
  const armedP1 = new Array<number>(5).fill(0);
  const armedReal = new Array<number>(5).fill(0);
  const calN = new Array<number>(P1_BUCKETS.length).fill(0);
  const calP = new Array<number>(P1_BUCKETS.length).fill(0);
  const calR = new Array<number>(P1_BUCKETS.length).fill(0);
  const calLeft = new Array<number>(P1_BUCKETS.length).fill(0);
  const STREAKS = 5; // exact streak before the card, 0 … 4 (a streak can never exceed 4)
  const stN = new Array<number>(STREAKS).fill(0);
  const stP1 = new Array<number>(STREAKS).fill(0);
  const stScored = new Array<number>(STREAKS).fill(0);
  const stCan = new Array<number>(STREAKS).fill(0);
  const stArmed = new Array<number>(STREAKS).fill(0);
  let usSum = 0;
  for (const r of rows) {
    const a = Math.min(4, r[COL.armed]!);
    armedCount[a]!++;
    armedP1[a]! += r[COL.p1]!;
    armedReal[a]! += r[COL.scored]!;
    const b = p1Bucket(r[COL.p1]!, r[COL.flex]!);
    calN[b]!++;
    calP[b]! += r[COL.p1]!;
    calR[b]! += r[COL.scored]!;
    calLeft[b]! += r[COL.left]!;
    const s = Math.min(STREAKS - 1, r[COL.streak]!);
    stN[s]!++;
    stP1[s]! += r[COL.p1]!;
    stScored[s]! += r[COL.scored]!;
    stCan[s]! += r[COL.canScore]!;
    stArmed[s]! += r[COL.armed]!;
    usSum += r[COL.us]!;
  }

  // ---- the last lane of a chain (streak 3 exactly), classified by its lane code ------------------------------------
  const lastN = new Array<number>(LAST_LANE.length).fill(0);
  const lastP = new Array<number>(LAST_LANE.length).fill(0);
  const lastR = new Array<number>(LAST_LANE.length).fill(0);
  const lastLeft = new Array<number>(LAST_LANE.length).fill(0);
  const lastOne = new Array<number>(LAST_LANE.length).fill(0);
  let last3 = 0;
  for (const r of rows) {
    if (r[COL.streak]! !== 3) continue;
    last3++;
    const b = lastLaneKind(r);
    lastN[b]!++;
    lastP[b]! += r[COL.p1]!;
    lastR[b]! += r[COL.scored]!;
    lastLeft[b]! += r[COL.left]!;
    if (r[COL.p1]! >= 1 - P1_EPS) lastOne[b]!++;
  }

  // ---- chains ------------------------------------------------------------------------------------------------------
  const chains: ChainRecord[] = [];
  let stays = 0;
  let staysAlive = 0;
  let stayCardsLeft = 0;
  for (const d of decks) {
    let gap = 0;
    let cur: { start: number; len: number; streakPts: number; basePts: number } | null = null;
    for (let i = 0; i < d.rows.length; i++) {
      const r = d.rows[i]!;
      if (r[COL.hold]! >= 0) {
        stays++;
        stayCardsLeft += r[COL.left]!;
        if (r[COL.streak]! > 0) staysAlive++;
      }
      if (r[COL.scored]) {
        if (!cur) cur = { start: r[COL.card]!, len: 0, streakPts: 0, basePts: 0 };
        cur.len++;
        cur.streakPts += r[COL.bonus]!;
        cur.basePts += r[COL.base]!;
        if (r[COL.over]) {
          chains.push({ deck: d.index, startCard: cur.start, length: cur.len, streakPts: cur.streakPts, basePts: cur.basePts, end: 'deckEnd', gap });
          cur = null;
          gap = 0;
        }
      } else {
        if (cur) {
          chains.push({
            deck: d.index,
            startCard: cur.start,
            length: cur.len,
            streakPts: cur.streakPts,
            basePts: cur.basePts,
            end: r[COL.bust] ? 'bust' : r[COL.hold]! >= 0 ? 'stay' : 'placement',
            breakArmed: r[COL.armed]!,
            breakP1: r[COL.p1]!,
            breakCanScore: r[COL.canScore]!,
            breakFlex: r[COL.flex]!,
            gap,
          });
          cur = null;
          gap = 0;
        }
        gap++;
      }
    }
    if (cur) chains.push({ deck: d.index, startCard: cur.start, length: cur.len, streakPts: cur.streakPts, basePts: cur.basePts, end: 'deckEnd', gap });
  }
  const byLength = new Array<number>(6).fill(0);
  const ends: Record<'placement' | 'stay' | 'bust' | 'deckEnd', number[]> = { placement: new Array<number>(6).fill(0), stay: new Array<number>(6).fill(0), bust: new Array<number>(6).fill(0), deckEnd: new Array<number>(6).fill(0) };
  for (const c of chains) {
    const L = Math.min(5, c.length);
    byLength[L]!++;
    ends[c.end][L]!++;
  }
  const reach = (j: number) => chains.filter((c) => c.length >= j).length;
  const stepwise = [1, 2, 3].map((j) => {
    const at = chains.filter((c) => c.length >= j);
    const cont = at.filter((c) => c.length >= j + 1).length;
    const censored = at.filter((c) => c.length === j && c.end === 'deckEnd').length;
    return { from: j, to: j + 1, p: at.length ? cont / at.length : 0, pExcludingDeckEnd: at.length - censored > 0 ? cont / (at.length - censored) : 0 };
  });
  const breaks = [2, 3].map((L) => {
    const b = chains.filter((c) => c.length === L && c.end !== 'deckEnd');
    const armedDist = new Array<number>(5).fill(0);
    let p1 = 0;
    let declined = 0;
    let bust = 0;
    let stay = 0;
    let flex = 0;
    for (const c of b) {
      armedDist[Math.min(4, c.breakArmed!)]!++;
      p1 += c.breakP1!;
      if (c.breakCanScore) declined++;
      if (c.end === 'bust') bust++;
      if (c.end === 'stay') stay++;
      if (c.breakFlex! > 0) flex++;
    }
    const n = b.length || 1;
    return { length: L, n: b.length, armedDist, meanP1: p1 / n, declinedShare: declined / n, bustShare: bust / n, stayShare: stay / n, flexOnBoardShare: flex / n };
  });

  // ---- four armed lanes ----------------------------------------------------------------------------------------------
  let fa = 0;
  let faP1 = 0;
  let faNext = 0;
  const faDist = new Array<number>(5).fill(0);
  let faStreakPts = 0;
  const gamesWithFour = new Set<number>();
  for (const d of decks) {
    for (let i = 0; i < d.rows.length; i++) {
      const r = d.rows[i]!;
      if (r[COL.armed]! < 4) continue;
      fa++;
      faP1 += r[COL.p1]!;
      faNext += r[COL.scored]!;
      gamesWithFour.add(d.index);
      let fired = 0;
      let pts = 0;
      for (let j = 0; j < 4 && i + j < d.rows.length; j++) {
        const q = d.rows[i + j]!;
        if (!q[COL.scored]) break;
        fired++;
        pts += q[COL.bonus]!;
      }
      faDist[fired]!++;
      faStreakPts += pts;
    }
  }

  // ---- clears -----------------------------------------------------------------------------------------------------
  const kinds: Record<string, { count: number; streakPts: number }> = {};
  const addKind = (k: string, bonus: number) => {
    const e = (kinds[k] ??= { count: 0, streakPts: 0 });
    e.count++;
    e.streakPts += bonus;
  };
  let clears = 0;
  let flexClears = 0;
  let fiveClears = 0;
  const byCards = new Array<number>(6).fill(0);
  let declinedFires = 0;
  const declinedByStreak = new Array<number>(STREAKS).fill(0);
  for (const r of rows) {
    if (r[COL.canScore] && !r[COL.scored]) {
      declinedFires++;
      declinedByStreak[Math.min(STREAKS - 1, r[COL.streak]!)]!++;
    }
    if (!r[COL.scored]) continue;
    clears++;
    const f = r[COL.flags]!;
    const cards = r[COL.firedCount]! + 1;
    byCards[Math.min(5, cards)]!++;
    if (r[COL.firedFlex]) flexClears++;
    if (f & (F_T5 | F_T521)) fiveClears++;
    const kind = f & F_T521 ? 'five-card 21 (1,000)' : f & F_T5 ? (r[COL.firedFlex] ? 'five-card hand (800) from a flexible finisher' : 'five-card hand (800) from a partial finisher') : f & F_T777 ? '7-7-7 (600)' : f & F_T21 ? (cards === 2 ? 'A + ten (400)' : cards === 3 ? '3-card 21 (400)' : '4-card 21 (400)') : 'other';
    addKind(kind, r[COL.bonus]!);
  }

  // ---- build length / streak points / scorecard ----------------------------------------------------------------------
  const gaps = chains.map((c) => c.gap).sort((a, b) => a - b);
  const gapHist = new Map<string, number>();
  for (const g of gaps) {
    const label = g <= 6 ? String(g) : g <= 10 ? '7–10' : '11+';
    gapHist.set(label, (gapHist.get(label) ?? 0) + 1);
  }
  const totalStreak = chains.reduce((a, c) => a + c.streakPts, 0);
  const totalScore = decks.reduce((a, d) => a + d.score, 0);
  const streakByLen = [2, 3, 4].map((L) => {
    const cs = chains.filter((c) => c.length === L);
    const pts = cs.reduce((a, c) => a + c.streakPts, 0);
    return { length: L, chains: cs.length, points: pts, share: totalStreak > 0 ? pts / totalStreak : 0 };
  });
  const chainAt = new Map<string, ChainRecord>();
  for (const c of chains) chainAt.set(`${c.deck}:${c.startCard}`, c);
  const card = new Map<string, { n: number; left: number; fired: number; pts: number; len: number; c2: number; c4: number; base: number }>();
  for (const r of rows) {
    if (r[COL.streak]! !== 0) continue;
    const key = `${Math.min(4, r[COL.armed]!)}|${p1Bucket(r[COL.p1]!, r[COL.flex]!)}`;
    const e = card.get(key) ?? { n: 0, left: 0, fired: 0, pts: 0, len: 0, c2: 0, c4: 0, base: 0 };
    e.n++;
    e.left += r[COL.left]!;
    const ch = r[COL.scored] ? chainAt.get(`${r[COL.deck]}:${r[COL.card]}`) : undefined;
    if (ch) {
      e.fired++;
      e.pts += ch.streakPts;
      e.len += ch.length;
      e.base += ch.basePts;
      if (ch.length >= 2) e.c2++;
      if (ch.length >= 4) e.c4++;
    }
    card.set(key, e);
  }
  const scorecard = [...card.entries()]
    .map(([k, e]) => {
      const [a, b] = k.split('|').map(Number);
      return { armed: a!, p1Bucket: P1_BUCKETS[b!]!.label, bucketIndex: b!, decisions: e.n, meanLeft: e.left / e.n, fired: e.fired / e.n, meanStreakPts: e.pts / e.n, meanChainLen: e.len / e.n, pChain2: e.c2 / e.n, pChain4: e.c4 / e.n, meanBasePts: e.base / e.n };
    })
    .sort((x, y) => x.armed - y.armed || x.bucketIndex - y.bucketIndex)
    .map(({ bucketIndex: _b, ...rest }) => rest);

  const saved = savedScores();
  const savedMean = decks.reduce((a, d) => a + saved.scores[d.index - saved.start]!, 0) / decks.length;
  const games = decks.length;
  const n1 = reach(1);
  return {
    engine: PRODUCTION_ENGINE,
    label: PRODUCTION_LABEL,
    deckSet: `VALIDATION (seed ${VALIDATION_SEED})`,
    decks: games,
    firstDeck: decks[0]!.index,
    lastDeck: decks[decks.length - 1]!.index,
    decisions: N,
    meanScore: totalScore / games,
    savedMeanOfSameDecks: savedMean,
    allScoresMatchSaved: decks.every((d) => d.score === d.savedScore && d.savedScore === saved.scores[d.index - saved.start]),
    playSeconds: decks.reduce((a, d) => a + d.seconds, 0),
    meanDecisionMs: usSum / N / 1000,
    armedDistribution: armedCount.map((c, a) => ({ armed: a, decisions: c, share: c / N, meanP1: c ? armedP1[a]! / c : 0, realised: c ? armedReal[a]! / c : 0 })),
    byStreak: stN.map((c, s) => ({ streak: s, decisions: c, meanP1: c ? stP1[s]! / c : 0, realisedScored: c ? stScored[s]! / c : 0, realisedCouldScore: c ? stCan[s]! / c : 0, declined: stCan[s]! - stScored[s]!, declinedShare: stCan[s]! ? (stCan[s]! - stScored[s]!) / stCan[s]! : 0, meanArmed: c ? stArmed[s]! / c : 0 })),
    lastLane: LAST_LANE.map((lane, i) => ({ lane, decisions: lastN[i]!, share: last3 ? lastN[i]! / last3 : 0, meanP1: lastN[i]! ? lastP[i]! / lastN[i]! : 0, realised: lastN[i]! ? lastR[i]! / lastN[i]! : 0, meanLeft: lastN[i]! ? lastLeft[i]! / lastN[i]! : 0, p1One: lastOne[i]! })),
    calibration: P1_BUCKETS.map((b, i) => ({ bucket: b.label, decisions: calN[i]!, meanP1: calN[i]! ? calP[i]! / calN[i]! : 0, realised: calN[i]! ? calR[i]! / calN[i]! : 0, meanLeft: calN[i]! ? calLeft[i]! / calN[i]! : 0 })),
    chains: {
      total: chains.length,
      byLength,
      perGame: byLength.map((c) => c / games),
      ends,
      pReach: [1, 2, 3, 4].map((j) => (n1 ? reach(j) / n1 : 0)),
      pReach4Given: { given1: n1 ? reach(4) / n1 : 0, given2: reach(2) ? reach(4) / reach(2) : 0, given3: reach(3) ? reach(4) / reach(3) : 0 },
      stepwise,
      breaks,
    },
    fourArmed: {
      decisions: fa,
      perGame: fa / games,
      gamesWithAny: gamesWithFour.size,
      meanP1: fa ? faP1 / fa : 0,
      realisedNext: fa ? faNext / fa : 0,
      fireCountDist: faDist,
      allFourFire: faDist[4]!,
      allFourShare: fa ? faDist[4]! / fa : 0,
      meanStreakPtsNext4: fa ? faStreakPts / fa : 0,
    },
    clears: {
      total: clears,
      perGame: clears / games,
      byKind: Object.entries(kinds)
        .map(([kind, e]) => ({ kind, count: e.count, share: e.count / clears, streakPts: e.streakPts }))
        .sort((a, b) => b.count - a.count),
      flexibleFinisherShare: clears ? flexClears / clears : 0,
      fiveCardShare: clears ? fiveClears / clears : 0,
      byCardCount: [2, 3, 4, 5].map((c) => ({ cards: c, count: byCards[c]!, share: clears ? byCards[c]! / clears : 0 })),
      declinedFires,
      declinedByStreak,
    },
    build: {
      meanGap: gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : 0,
      medianGap: gaps.length ? gaps[Math.floor((gaps.length - 1) / 2)]! : 0,
      histogram: ['1', '2', '3', '4', '5', '6', '7–10', '11+'].map((g) => ({ gap: g, chains: gapHist.get(g) ?? 0, share: chains.length ? (gapHist.get(g) ?? 0) / chains.length : 0 })),
    },
    streakPoints: { total: totalStreak, perGame: totalStreak / games, byLength: streakByLen, shareOfScore: totalScore ? totalStreak / totalScore : 0 },
    scorecard,
    stays: { total: stays, perGame: stays / games, whileStreakAlive: staysAlive, meanCardsLeft: stays ? stayCardsLeft / stays : 0 },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// markdown tables
// ---------------------------------------------------------------------------------------------------------------

function table(header: string[], align: ('l' | 'r')[], rows: (string | number)[][]): string {
  const lines = [`| ${header.join(' | ')} |`, `| ${align.map((a) => (a === 'r' ? '---:' : '---')).join(' | ')} |`];
  for (const r of rows) lines.push(`| ${r.join(' | ')} |`);
  return lines.join('\n');
}

export function markdownTables(exact: ExactResults, measured: Measured | null): string {
  const out: string[] = [];
  out.push('<!-- generated by `npx tsx scripts/setupStats.ts report` – do not edit the numbers by hand -->');
  out.push('\n### E1 · Single lanes: P(the next card clears it), fresh deck minus the lane\'s own cards (exact)\n');
  out.push(
    table(
      ['lane (dealt in this order)', 'type', 'clearing rank(s)', 'copies left', 'cards left', 'P(next card clears)'],
      ['l', 'l', 'l', 'r', 'r', 'r'],
      exact.headline.map((h) => [h.lane.split('').join('+'), h.type, h.outs === '' ? '–' : h.outs.split('').join(','), h.copies, h.n, pct(h.p)]),
    ),
  );
  out.push(`\n### E2 · All ${exact.laneContents} non-clearing lane contents grouped by type (exact; P over the contents of the group)\n`);
  out.push(
    table(
      ['type', 'cards', 'hard total', 'clears on', 'contents', 'P min', 'P max', 'examples (lane → P)'],
      ['l', 'r', 'r', 'l', 'r', 'r', 'r', 'l'],
      exact.laneTypes.map((r) => [r.type, r.size, `${r.hard}${r.soft ? ` (soft ${r.hard + 10})` : ''}`, r.outs === '' ? '–' : r.outs.split('').join(','), r.contents, pct(r.pMin), pct(r.pMax), r.examples.map((e) => `${e.lane} → ${e.copies}/${e.n} = ${pct(e.p)}`).join('; ')]),
    ),
  );
  out.push('\n### E3 · Boards: next-card fire probability = coverage / cards remaining (exact)\n');
  out.push(
    table(
      ['board (lanes)', 'armed', 'distinct clearing ranks', 'coverage (cards)', 'cards left', 'P(next card fires)', 'redundant lanes'],
      ['l', 'r', 'r', 'r', 'r', 'r', 'r'],
      exact.boards.map((b) => [`${b.name}: ${b.lanes.map((l) => (l === '' ? '–' : l.split('').join('+'))).join(' · ')}`, b.fire.armed, b.fire.coverageRanks, b.fire.coverageCards, b.fire.n, pct(b.fire.p), b.fire.redundancy]),
    ),
  );
  out.push('\n### E4 · Chains from canonical boards, streak 0, next 4 cards without replacement, a miss ends the chain (exact)\n');
  out.push(
    table(
      ['board', 'P(≥1)', 'P(≥2)', 'P(≥3)', 'P(4 = all four)', 'E[streak pts] best choice', 'E[streak pts] greedy lane', 'E[total pts] best choice', 'P(4) greedy lane'],
      ['l', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r'],
      exact.boards
        .filter((b) => b.fire.armed >= 1)
        .map((b) => {
          const o = b.chains.optimal;
          const g = b.chains.greedy;
          return [b.name, pct(o.pReach[1]!), pct(o.pReach[2]!), pct(o.pReach[3]!), pct(o.pReach[4]!, 2), fmt(o.eStreak), fmt(g.eStreak), fmt(o.eTotal), pct(g.pReach[4]!, 2)];
        }),
    ),
  );
  if (!measured) return out.join('\n');
  const m = measured;
  out.push(`\n### M1 · Armed lanes per decision (${m.label}, ${fmt(m.decks)} decks, ${fmt(m.decisions)} decisions)\n`);
  out.push(table(['armed lanes', 'decisions', 'share', 'mean p1 (predicted)', 'realised P(card scored)'], ['r', 'r', 'r', 'r', 'r'], m.armedDistribution.map((a) => [a.armed, fmt(a.decisions), pct(a.share), pct(a.meanP1), pct(a.realised)])));
  out.push('\n### M2 · P(the dealt card scores) by streak state: predicted p1 vs realised\n');
  out.push(
    table(
      ['streak before the card', 'decisions', 'mean armed lanes', 'mean p1 (predicted)', 'realised: card scored', 'realised: card COULD score', 'fires declined', 'declined share of scoring chances'],
      ['r', 'r', 'r', 'r', 'r', 'r', 'r', 'r'],
      m.byStreak.map((s) => [s.streak, fmt(s.decisions), s.meanArmed.toFixed(2), pct(s.meanP1), pct(s.realisedScored), pct(s.realisedCouldScore), fmt(s.declined), pct(s.declinedShare)]),
    ),
  );
  out.push('\n### M2b · At streak 3 exactly (three lanes just cleared, at most one lane still holds cards): what the last lane was, by its contents\n');
  out.push(
    table(
      ['the remaining lane', 'decisions', 'share', 'mean p1', 'realised: 4th clear', 'mean cards left', 'of which p1 = 1 (only its outs are left in the deck)'],
      ['l', 'r', 'r', 'r', 'r', 'r', 'r'],
      m.lastLane.map((l) => [l.lane, fmt(l.decisions), pct(l.share), pct(l.meanP1), pct(l.realised), l.decisions ? l.meanLeft.toFixed(1) : '–', fmt(l.p1One)]),
    ),
  );
  out.push('\n### M3 · Calibration of p1 (all decisions; p1 = 1 split by whether a flexible finisher is on the board)\n');
  out.push(table(['p1 bucket', 'decisions', 'mean p1', 'realised P(scored)', 'mean cards left'], ['l', 'r', 'r', 'r', 'r'], m.calibration.map((c) => [c.bucket, fmt(c.decisions), pct(c.meanP1), pct(c.realised), c.decisions ? c.meanLeft.toFixed(1) : '–'])));
  out.push('\n### M4 · Chains: how many, how they end\n');
  out.push(
    table(
      ['chain length', 'chains', 'per game', 'ended by a non-scoring placement', 'ended by STAY + non-scoring placement', 'ended by a bust', 'alive at the end of the game'],
      ['r', 'r', 'r', 'r', 'r', 'r', 'r'],
      [1, 2, 3, 4].map((L) => [L, fmt(m.chains.byLength[L]!), m.chains.perGame[L]!.toFixed(2), fmt(m.chains.ends.placement[L]!), fmt(m.chains.ends.stay[L]!), fmt(m.chains.ends.bust[L]!), fmt(m.chains.ends.deckEnd[L]!)]),
    ),
  );
  out.push(`\nP(chain reaches 4 | it reached 1) = ${pct(m.chains.pReach4Given.given1)}; | reached 2 = ${pct(m.chains.pReach4Given.given2)}; | reached 3 = ${pct(m.chains.pReach4Given.given3)}.\n`);
  out.push(table(['step', 'P(next card also scores)', 'excluding chains cut by the end of the game'], ['l', 'r', 'r'], m.chains.stepwise.map((s) => [`${s.from} → ${s.to}`, pct(s.p), pct(s.pExcludingDeckEnd)])));
  out.push('\n### M5 · The board when a chain of 2 or 3 broke (bust or non-scoring placement)\n');
  out.push(
    table(
      ['chain length at the break', 'breaks', 'armed lanes 0 / 1 / 2 / 3 / 4', 'mean p1 at the break', 'card could have scored (declined)', 'break was a bust', 'break used a STAY', 'a flexible finisher was on the board'],
      ['r', 'r', 'l', 'r', 'r', 'r', 'r', 'r'],
      m.chains.breaks.map((b) => [b.length, fmt(b.n), b.armedDist.join(' / '), pct(b.meanP1), pct(b.declinedShare), pct(b.bustShare), pct(b.stayShare), pct(b.flexOnBoardShare)]),
    ),
  );
  out.push('\n### M6 · Decisions with all four lanes armed\n');
  out.push(
    table(
      ['decisions', 'per game', 'games with ≥ 1', 'mean p1', 'realised: this card scored', 'next 4 cards fired 0 / 1 / 2 / 3 / 4', 'all four fired', 'mean streak pts over the next 4 cards'],
      ['r', 'r', 'r', 'r', 'r', 'l', 'r', 'r'],
      [[fmt(m.fourArmed.decisions), m.fourArmed.perGame.toFixed(2), `${m.fourArmed.gamesWithAny} / ${m.decks}`, pct(m.fourArmed.meanP1), pct(m.fourArmed.realisedNext), m.fourArmed.fireCountDist.join(' / '), `${m.fourArmed.allFourFire} (${pct(m.fourArmed.allFourShare)})`, fmt(m.fourArmed.meanStreakPtsNext4)]],
    ),
  );
  out.push(`\n### M7 · Clears by kind (${fmt(m.clears.total)} clears, ${m.clears.perGame.toFixed(2)} per game)\n`);
  out.push(table(['kind', 'clears', 'share', 'streak points attached'], ['l', 'r', 'r', 'r'], m.clears.byKind.map((k) => [k.kind, fmt(k.count), pct(k.share), fmt(k.streakPts)])));
  out.push(`\nFlexible finishers: ${pct(m.clears.flexibleFinisherShare)} of all clears; five-card hands (800 or 1,000): ${pct(m.clears.fiveCardShare)}. Fires declined (the card could have cleared a lane, the engine placed it elsewhere): ${fmt(m.clears.declinedFires)} – by streak 0/1/2/3/4: ${m.clears.declinedByStreak.join(' / ')}.\n`);
  out.push(table(['cards in the clearing hand', 'clears', 'share'], ['r', 'r', 'r'], m.clears.byCardCount.map((c) => [c.cards, fmt(c.count), pct(c.share)])));
  out.push(`\n### M8 · Build length: non-scoring cards before a chain starts (mean ${m.build.meanGap.toFixed(2)}, median ${m.build.medianGap})\n`);
  out.push(table(['non-scoring cards before the chain', 'chains', 'share'], ['l', 'r', 'r'], m.build.histogram.map((h) => [h.gap, fmt(h.chains), pct(h.share)])));
  out.push(`\n### M9 · Streak points by final chain length (${fmt(m.streakPoints.total)} streak points = ${m.streakPoints.perGame.toFixed(0)} per game = ${pct(m.streakPoints.shareOfScore)} of the score)\n`);
  out.push(table(['chain length', 'chains', 'streak points', 'share of streak points'], ['r', 'r', 'r', 'r'], m.streakPoints.byLength.map((s) => [s.length, fmt(s.chains), fmt(s.points), pct(s.share)])));
  out.push('\n### M10 · Setup scorecard: boards with streak 0, by (armed lanes, p1; p1 = 1 split by finisher); realised streak points of the chain that starts with this card\n');
  out.push(
    table(
      ['armed lanes', 'p1 bucket', 'decisions', 'mean cards left', 'card fired', 'mean streak pts', 'mean chain length', 'P(chain ≥ 2)', 'P(chain = 4)', 'mean base pts of the chain'],
      ['r', 'l', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r'],
      m.scorecard.map((s) => [s.armed, s.p1Bucket, fmt(s.decisions), s.meanLeft.toFixed(1), pct(s.fired), s.meanStreakPts.toFixed(1), s.meanChainLen.toFixed(2), pct(s.pChain2), pct(s.pChain4), s.meanBasePts.toFixed(0)]),
    ),
  );
  out.push(`\nSTAYs: ${m.stays.total} (${m.stays.perGame.toFixed(2)} per game), ${m.stays.whileStreakAlive} of them while a streak was alive, mean cards left at a STAY ${m.stays.meanCardsLeft.toFixed(1)}.`);
  return out.join('\n');
}

// ---------------------------------------------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------------------------------------------

function arg(name: string, def?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}

function cmdExact(): void {
  const t0 = performance.now();
  const exact = exactSection();
  console.log(markdownTables(exact, null));
  console.log(`\n(${exact.laneContents} lane contents, ${exact.boards.length} boards, ${((performance.now() - t0) / 1000).toFixed(2)} s)`);
}

function cmdPlay(): void {
  const start = Number(arg('start', String(VALIDATION_START)));
  const count = Number(arg('count', '80'));
  const budget = Number(arg('budget', '600'));
  const out = arg('out');
  if (!out) throw new Error('--out <partial.json> is required');
  const saved = savedScores();
  const { choose, ctx } = productionChooser();
  const logs: DeckLog[] = [];
  const t0 = performance.now();
  for (let i = 0; i < count; i++) {
    const index = start + i;
    const elapsed = (performance.now() - t0) / 1000;
    if (i > 0 && elapsed > budget) {
      console.log(`budget of ${budget} s reached after ${i} decks (${elapsed.toFixed(0)} s)`);
      break;
    }
    const savedScore = saved.scores[index - saved.start];
    if (savedScore === undefined) throw new Error(`deck ${index} is not in ${TOURNAMENT_FILE}`);
    const g = playLogged(index, choose, ctx);
    const ok = g.score === savedScore;
    console.log(`deck ${index}: score ${g.score} saved ${savedScore} ${ok ? 'OK' : 'MISMATCH'} · ${g.rows.length} decisions · ${g.seconds.toFixed(1)} s`);
    if (!ok) throw new Error(`deck ${index}: the logging wrapper changed the result (${g.score} ≠ saved ${savedScore})`);
    logs.push({ index, score: g.score, savedScore, seconds: g.seconds, rows: g.rows });
  }
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(resolve(out), JSON.stringify({ engine: PRODUCTION_ENGINE, label: PRODUCTION_LABEL, seed: VALIDATION_SEED, start, decks: logs.length, seconds: (performance.now() - t0) / 1000, columns: COL, logs }));
  console.log(`wrote ${out}: ${logs.length} decks, ${((performance.now() - t0) / 1000).toFixed(0)} s`);
}

function cmdReport(): void {
  const partials = (arg('partials') ?? '').split(',').filter(Boolean);
  if (partials.length === 0) throw new Error('--partials a.json,b.json is required');
  const jsonOut = arg('json', 'sim-results/dream/setups.json')!;
  const mdOut = arg('md');
  const logs: DeckLog[] = [];
  const seen = new Set<number>();
  for (const p of partials) {
    const j = JSON.parse(readFileSync(resolve(p), 'utf8')) as { engine: string; logs: DeckLog[] };
    if (j.engine !== PRODUCTION_ENGINE) throw new Error(`${p} was played with "${j.engine}", not ${PRODUCTION_ENGINE}`);
    for (const l of j.logs) {
      if (seen.has(l.index)) throw new Error(`deck ${l.index} appears twice`);
      seen.add(l.index);
      logs.push(l);
    }
  }
  const t0 = performance.now();
  const exact = exactSection();
  const measured = aggregate(logs);
  const md = markdownTables(exact, measured);
  const result = {
    generatedAt: new Date().toISOString(),
    commands: ['npx tsx scripts/setupStats.ts exact', 'npx tsx scripts/setupStats.ts play --start <deck> --count <n> --budget <s> --out <partial.json>', 'npx tsx scripts/setupStats.ts report --partials <a.json,b.json,…>'],
    rules: { streakBonusTable: RULES.streakBonusTable, score21: RULES.score21, scoreThreeSevens: RULES.scoreThreeSevens, scoreFiveCard: RULES.scoreFiveCard, scoreFiveCard21: RULES.scoreFiveCard21 },
    exact,
    measured,
    perDeck: logs.map((l) => ({ index: l.index, score: l.score, savedScore: l.savedScore, decisions: l.rows.length, clears: l.rows.filter((r) => r[COL.scored]).length, streakPts: l.rows.reduce((a, r) => a + r[COL.bonus]!, 0), busts: l.rows.filter((r) => r[COL.bust]).length, seconds: Math.round(l.seconds * 10) / 10 })),
  };
  mkdirSync(dirname(resolve(ROOT, jsonOut)), { recursive: true });
  // the aggregates indented, then every logged decision as one compact row (columns: `decisionColumns`, non-integers at
  // ROW_DECIMALS decimals; with the tolerant bucket edges every table re-aggregates exactly from these rows – the test and
  // the report check it) so the file is the complete record and can be re-aggregated without replaying the engine
  const head = JSON.stringify({ ...result, decisionColumns: COL, decisionDecimals: ROW_DECIMALS }, (_k, v) => (typeof v === 'number' && !Number.isInteger(v) ? Number(v.toFixed(6)) : v), 1);
  const rowText = logs
    .flatMap((l) => l.rows)
    .map((r) => `[${roundRow(r).join(',')}]`)
    .join(',\n');
  // the rounded rows must reproduce every table (bucketed ones included) – assert it before writing
  const roundedLogs: DeckLog[] = logs.map((l) => ({ ...l, rows: l.rows.map(roundRow) }));
  const mdRounded = markdownTables(exact, aggregate(roundedLogs));
  if (mdRounded !== md) throw new Error('the rounded decision rows do not reproduce the tables – raise ROW_DECIMALS');
  writeFileSync(resolve(ROOT, jsonOut), `${head.slice(0, -1)},\n "decisionRows": [\n${rowText}\n]\n}\n`);
  if (mdOut) writeFileSync(resolve(mdOut), md);
  console.log(md);
  console.log(`\nwrote ${jsonOut}${mdOut ? ` and ${mdOut}` : ''} · ${logs.length} decks, ${measured.decisions} decisions, all scores match saved: ${measured.allScoresMatchSaved} · ${((performance.now() - t0) / 1000).toFixed(1)} s`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cmd = process.argv[2];
  if (cmd === 'exact') cmdExact();
  else if (cmd === 'play') cmdPlay();
  else if (cmd === 'report') cmdReport();
  else {
    console.error('usage: npx tsx scripts/setupStats.ts exact | play --start N --count K --budget S --out F | report --partials A,B [--json F] [--md F]');
    process.exit(2);
  }
}
