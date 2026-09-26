/**
 * THE MATHEMATICS OF "USE ALL 52 CARDS" AND OF "PREDICTING" THE NEXT CARD – every claim is derived in the
 * printed text AND checked by a computation in this script (rules from src/config/gameRules.ts, lane
 * transitions from the generated column table, games replayed with compactApply). Single-threaded.
 *
 *   npx tsx scripts/deckMath.ts --sections 1,2,3,4,5   (prediction + combinatorics, ≈ 30 s)
 *   npx tsx scripts/deckMath.ts --sections 6           (end of deck, perfect-foresight / online full clearance, ≈ 6 min)
 *   npx tsx scripts/deckMath.ts --sections 7           (MDP state counts + exact endgame-solver growth, ≈ 6 min)
 *   npx tsx scripts/deckMath.ts                        (everything, ≈ 13 min)   · add --quick for small samples
 *
 * Options (defaults in brackets): §1 --shuffles [2,000,000], --shuffle-offset [0] (replication on disjoint decks) · §6 --clear-decks [3,000] perfect-foresight full-clearance
 * decks, --clear-ref [300] of them re-checked by the unpruned reference DP, --online [400] decks for the online player,
 * --pimc [16] sampled futures per decision, --zero-decks [10] decks for the "nothing left on the table" test ·
 * §7 --bfs-levels [5] exact BFS depth, --samples [2,000] reachability samples per level, --node-budget [100,000],
 * --endgame-games [6] production trajectories, --endgame-max [12] largest endgame solved.
 *
 * Every random deck comes from the project shuffler (src/engine/cards.ts) on the TRAIN stream starting at deck
 * index 900,000 (deck i = shuffledDeckIndices(createRng(deriveSeed(TRAIN.seed, i)))). NOTE: that is the SIMULATOR's
 * shuffle; the real game's shuffle is unknown.
 *
 * Sections: 1 prediction / exchangeability · 2 arithmetic of a full clearance · 3 the tens · 4 five-card ceiling ·
 * 5 clear count · 6 end of deck · 7 exact solvability (Bellman equation, state counts, endgame-solver growth).
 * A "full clearance" = all 52 cards scored in clears (no card stranded, thrown away by a STAY or lost in a bust).
 */
import { GAME_RULES } from '../src/config/gameRules';
import { createRng, deriveSeed, shuffledDeckIndices } from '../src/engine/cards';
import { F_BUST, F_CLEARS, F_T5, F_T521, F_T777, NUM_RANKS, getColumnTable } from '../src/engine/columnTable';
import { compactApply, copyCompact, createCompactState, getCompactRules, moveHold, moveTarget, STEP, type CompactState } from '../src/engine/compactGame';
import { EndgameSolver } from '../src/engine/endgameSolver';
import { DECK_SETS } from '../src/training/seeds';

// ---------------------------------------------------------------------------------------------------------------
// setup
// ---------------------------------------------------------------------------------------------------------------

function arg(name: string, def?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}
const QUICK = process.argv.includes('--quick');
const SECTIONS = new Set((arg('sections', '1,2,3,4,5,6,7') ?? '').split(',').map(Number));
const RULES = GAME_RULES;
const CR = getCompactRules(RULES);
const T = getColumnTable(RULES);
const FULL: readonly number[] = RULES.deckComposition;
const DECK_SIZE = FULL.reduce((a, b) => a + b, 0);
const PIP = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const RANK = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'];
const ACE = 0;
const SEVEN = 6;
const TEN = 9;
const TRAIN_START = 900_000;
const trainDeck = (i: number, out?: Uint8Array) => shuffledDeckIndices(createRng(deriveSeed(DECK_SETS.TRAIN.seed, TRAIN_START + i)), RULES, out);

const FACTS: string[] = [];
let checksFailed = 0;
function fact(id: string, claim: string, value: string, check: string, ok = true): void {
  const line = `FACT ${id}: ${claim} — ${value} — verified by ${check}${ok ? '' : '  [CHECK FAILED]'}`;
  if (!ok) checksFailed++;
  FACTS.push(line);
  console.log(`\n  >> ${line}`);
}
function head(title: string): void {
  console.log(`\n${'='.repeat(110)}\n${title}\n${'='.repeat(110)}`);
}
const fmt = (x: number, d = 0) => x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const sci = (x: number) => x.toExponential(2);
const groupStr = (counts: readonly number[]) => {
  const out: string[] = [];
  for (let r = NUM_RANKS - 1; r >= 0; r--) for (let i = 0; i < counts[r]!; i++) out.push(RANK[r]!);
  return out.join('');
};

// chi-square upper tail Q(df/2, x/2) (regularized incomplete gamma, Numerical Recipes gser/gcf)
function lnGamma(x: number): number {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x;
  const tmp = x + 5.5 - (x + 0.5) * Math.log(x + 5.5);
  let ser = 1.000000000190015;
  for (const cj of c) ser += cj / ++y;
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}
function gammaQ(a: number, x: number): number {
  if (x <= 0) return 1;
  if (x < a + 1) {
    let sum = 1 / a;
    let del = sum;
    let ap = a;
    for (let n = 0; n < 1000; n++) {
      ap++;
      del *= x / ap;
      sum += del;
      if (Math.abs(del) < Math.abs(sum) * 1e-15) break;
    }
    return 1 - sum * Math.exp(-x + a * Math.log(x) - lnGamma(a));
  }
  let b = x + 1 - a;
  let c = 1 / 1e-300;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 1000; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < 1e-300) d = 1e-300;
    c = b + an / c;
    if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-15) break;
  }
  return Math.exp(-x + a * Math.log(x) - lnGamma(a)) * h;
}
const chi2p = (stat: number, df: number) => gammaQ(df / 2, stat / 2);
function pearson(obs: ArrayLike<number>, exp: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < obs.length; i++) if (exp[i]! > 0) s += (obs[i]! - exp[i]!) ** 2 / exp[i]!;
  return s;
}

function binom(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
}
function bigFact(n: number): bigint {
  let r = 1n;
  for (let i = 2n; i <= BigInt(n); i++) r *= i;
  return r;
}
const bigLog2 = (x: bigint) => {
  const s = x.toString(2);
  return s.length - 1 + Math.log2(Number.parseInt(s.slice(0, 53), 2) / 2 ** 52);
};

// ---------------------------------------------------------------------------------------------------------------
// clear groups: every multiset of cards that a lane can hold at the moment it clears (some order, no earlier clear,
// no bust) – enumerated by dealing EVERY rank sequence into an empty lane through the generated column table.
// ---------------------------------------------------------------------------------------------------------------

type Kind = '21' | '777' | '5' | '521';
interface Group {
  readonly counts: readonly number[];
  readonly key: string;
  readonly size: number;
  readonly hard: number;
  readonly aces: number;
  readonly tens: number;
  readonly kind: Kind;
  /** 21 reached with an Ace counted as 11 (hard total 11). */
  readonly soft: boolean;
  /** One order (rank indices) in which a lane receiving exactly these cards clears on the last one. */
  readonly order: readonly number[];
}

function enumerateGroups(): { groups: Group[]; laneContents: Map<number, number[][]> } {
  const groups = new Map<string, Group>();
  const lane = new Map<number, Map<string, number[]>>(); // lane code → multiset → counts
  const seq: number[] = [];
  const cnt = new Array<number>(NUM_RANKS).fill(0);
  const dfs = (code: number) => {
    for (let r = 0; r < NUM_RANKS; r++) {
      if (cnt[r]! >= FULL[r]!) continue;
      const i = code * NUM_RANKS + r;
      const f = T.flags[i]!;
      if (f & F_BUST) continue;
      seq.push(r);
      cnt[r]!++;
      const key = cnt.join(',');
      if (f & F_CLEARS) {
        if (!groups.has(key)) {
          let hard = 0;
          for (let q = 0; q < NUM_RANKS; q++) hard += cnt[q]! * PIP[q]!;
          const kind: Kind = f & F_T521 ? '521' : f & F_T5 ? '5' : f & F_T777 ? '777' : '21';
          groups.set(key, { counts: [...cnt], key, size: seq.length, hard, aces: cnt[ACE]!, tens: cnt[TEN]!, kind, soft: (kind === '21' || kind === '521') && hard === 11, order: [...seq] });
        }
      } else {
        const nc = T.next[i]!;
        let m = lane.get(nc);
        if (!m) lane.set(nc, (m = new Map()));
        if (!m.has(key)) m.set(key, [...cnt]);
        if (seq.length < 5) dfs(nc);
      }
      seq.pop();
      cnt[r]!--;
    }
  };
  dfs(0);
  const laneContents = new Map<number, number[][]>();
  for (const [c, m] of lane) laneContents.set(c, [...m.values()]);
  return { groups: [...groups.values()], laneContents };
}

const { groups: GROUPS, laneContents: LANE_CONTENTS } = enumerateGroups();

/** Order-free, rank-level DFS: find a multiset of groups (from `list`, each with an optional use cap) summing to `target`. */
function findPartition(target: number[], list: readonly Group[], maxUse?: (g: Group, used: number) => boolean): Group[] | null {
  const failed = new Set<string>();
  const rem = [...target];
  const chosen: Group[] = [];
  const uses = new Map<string, number>();
  const rec = (): boolean => {
    let top = -1;
    for (let r = NUM_RANKS - 1; r >= 0; r--)
      if (rem[r]! > 0) {
        top = r;
        break;
      }
    if (top < 0) return true;
    const key = rem.join(',') + '|' + [...uses.entries()].filter(([, v]) => v > 0).map(([k, v]) => `${k}:${v}`).join(';');
    if (failed.has(key)) return false;
    for (const g of list) {
      // the group must contain the highest remaining rank (canonical order of the search)
      if (g.counts[top] === 0) continue;
      let fits = true;
      for (let r = 0; r < NUM_RANKS; r++) if (g.counts[r]! > rem[r]!) { fits = false; break; }
      if (!fits) continue;
      const u = uses.get(g.key) ?? 0;
      if (maxUse && !maxUse(g, u)) continue;
      for (let r = 0; r < NUM_RANKS; r++) rem[r]! -= g.counts[r]!;
      uses.set(g.key, u + 1);
      chosen.push(g);
      if (rec()) return true;
      chosen.pop();
      uses.set(g.key, u);
      for (let r = 0; r < NUM_RANKS; r++) rem[r]! += g.counts[r]!;
    }
    failed.add(key);
    return false;
  };
  return rec() ? [...chosen] : null;
}

/**
 * Play a planned partition through the REAL engine (compactApply): the groups are dealt in batches of up to four,
 * the first cards of every group of the batch go to their own lane, then the closing cards follow back to back.
 * Returns the final state and the card order used.
 */
function playPartition(batches: readonly (readonly Group[])[]): { s: CompactState; order: number[]; clears: number; scoredCards: number } {
  const s = createCompactState(4);
  for (let r = 0; r < NUM_RANKS; r++) s.deck[r] = FULL[r]!;
  s.n = DECK_SIZE;
  s.holds = RULES.maxHolds;
  s.holdsUsed = 0;
  const order: number[] = [];
  let clears = 0;
  let scoredCards = 0;
  const lens = [0, 0, 0, 0];
  const deal = (r: number, lane: number) => {
    s.deck[r]!--;
    s.n--;
    order.push(r);
    lens[lane]!++;
    compactApply(s, r, -1, lane, CR);
    if (STEP.bust) throw new Error('planned order busted');
    if (STEP.scored) {
      clears++;
      scoredCards += lens[lane]!;
      lens[lane] = 0;
    }
  };
  for (const batch of batches) {
    batch.forEach((g, lane) => g.order.slice(0, -1).forEach((r) => deal(r, lane)));
    batch.forEach((g, lane) => deal(g.order[g.order.length - 1]!, lane));
  }
  return { s, order, clears, scoredCards };
}

// ---------------------------------------------------------------------------------------------------------------
// §1 PREDICTION
// ---------------------------------------------------------------------------------------------------------------

function section1(): void {
  head('§1 PREDICTION – what can be known about the next card');
  console.log(`
THEOREM (exchangeability). Let the deck be a uniformly random arrangement of the multiset with counts c_r
(Σ c_r = N = ${DECK_SIZE}). Every arrangement has probability Π c_r! / N!. Condition on ANY observed prefix x_1..x_k
and let m_r = c_r − #{i ≤ k : x_i = r}, n = N − k. The arrangements consistent with the prefix are exactly
"prefix + any arrangement of the multiset m", all equally likely, so:
  (a) the unseen suffix is a UNIFORM arrangement of m – its law depends on the prefix only through m;
  (b) P(next card = r | prefix) = m_r / n, and the same holds for the card j places ahead (any j < n);
  (c) the ORDER of the seen cards carries no information: A-then-T and T-then-A give the same future.
Hence the remaining-count vector m is a sufficient statistic: exact card counting IS the complete prediction,
and no strategy can predict better (any "pattern" in the past order is independent of the future).
The only exception is an imperfect shuffler: a shuffle driven by a small-state PRNG determines the whole deck from
its seed; recovering it requires knowing the algorithm (true of the simulator below, unknown for the real game).`);

  // exact: number of distinct rank orders
  let denom = bigFact(FULL[TEN]!);
  for (let r = 0; r < TEN; r++) denom *= bigFact(FULL[r]!);
  const orders = bigFact(DECK_SIZE) / denom;
  const log2Orders = bigLog2(orders);
  console.log(`\n  distinct rank orders of the deck = 52! / (4!^9 · 16!) = ${orders.toString().slice(0, 6)}… (${orders.toString().length} digits) = 2^${log2Orders.toFixed(2)}`);

  // exact level-by-level: E[max_r m_r / n] (best possible guess of the next rank) and E[H(m/n)] (entropy of the next card)
  const t0 = performance.now();
  const eMax = new Float64Array(DECK_SIZE + 1);
  const eH = new Float64Array(DECK_SIZE + 1);
  const eTen = new Float64Array(DECK_SIZE + 1);
  const hTbl: Float64Array[] = [];
  for (let n = 0; n <= DECK_SIZE; n++) {
    const t = new Float64Array(FULL[TEN]! + 1);
    for (let d = 1; d <= FULL[TEN]!; d++) if (n > 0 && d <= n) t[d] = -(d / n) * Math.log2(d / n);
    hTbl.push(t);
  }
  const cN = Array.from({ length: DECK_SIZE + 1 }, (_, n) => binom(DECK_SIZE, n));
  const m = new Int32Array(NUM_RANKS);
  let vectors = 0;
  const rec = (r: number, n: number, w: number, mx: number) => {
    if (r === TEN) {
      for (let d = 0; d <= FULL[TEN]!; d++) {
        const nn = n + d;
        vectors++;
        if (nn === 0) continue;
        m[TEN] = d;
        const p = (w * binom(FULL[TEN]!, d)) / cN[nn]!;
        eMax[nn]! += (p * Math.max(mx, d)) / nn;
        let h = 0;
        for (let q = 0; q < NUM_RANKS; q++) h += hTbl[nn]![m[q]!]!;
        eH[nn]! += p * h;
        eTen[nn]! += (p * d) / nn;
      }
      return;
    }
    for (let d = 0; d <= FULL[r]!; d++) {
      m[r] = d;
      rec(r + 1, n + d, w * binom(FULL[r]!, d), Math.max(mx, d));
    }
  };
  rec(0, 0, 1, 0);
  let sumMax = 0;
  let sumH = 0;
  for (let n = 1; n <= DECK_SIZE; n++) {
    sumMax += eMax[n]!;
    sumH += eH[n]!;
  }
  const cum: number[] = [];
  let acc = 0;
  for (let n = DECK_SIZE; n >= 1; n--) {
    acc += eH[n]!;
    cum.push(acc);
  }
  const cardsFor32 = cum.findIndex((x) => x >= 32) + 1;
  // Collision probability of a k-card rank prefix, Σ_x P(x)² over all prefixes x of length k (exact). A prefix with
  // rank counts c has P(x) = Π_r (F_r)_{c_r} / (N)_k (falling factorials) and there are k!/Π_r c_r! such prefixes, so
  //   Σ_x P(x)² = k! / ((N)_k)² · Σ_c Π_r (F_r)_{c_r}² / c_r!   — a product of one polynomial per rank.
  const coll = new Float64Array(DECK_SIZE + 1);
  {
    let poly: number[] = [1];
    for (let r = 0; r < NUM_RANKS; r++) {
      const g: number[] = [];
      let ff = 1;
      let cf = 1;
      for (let c = 0; c <= FULL[r]!; c++) {
        if (c > 0) {
          ff *= FULL[r]! - c + 1;
          cf *= c;
        }
        g.push((ff * ff) / cf);
      }
      const np = new Array<number>(poly.length + g.length - 1).fill(0);
      for (let i = 0; i < poly.length; i++) for (let j = 0; j < g.length; j++) np[i + j]! += poly[i]! * g[j]!;
      poly = np;
    }
    let kf = 1;
    let fall = 1;
    for (let k = 0; k <= DECK_SIZE; k++) {
      if (k > 0) {
        kf *= k;
        fall *= DECK_SIZE - k + 1;
      }
      coll[k] = (kf * poly[k]!) / (fall * fall);
    }
  }
  const SEEDS = 2 ** 32;
  const otherSeeds = (k: number) => (SEEDS - 1) * coll[k]!;
  let cardsUnique = 1;
  while (cardsUnique < DECK_SIZE && otherSeeds(cardsUnique) >= 1) cardsUnique++;
  let cardsUnique05 = 1;
  while (cardsUnique05 < DECK_SIZE && otherSeeds(cardsUnique05) >= 0.05) cardsUnique05++;
  // sanity: k = 1 gives Σ (F_r/N)², k = N gives 1/#orders
  let coll1 = 0;
  for (let r = 0; r < NUM_RANKS; r++) coll1 += (FULL[r]! / DECK_SIZE) ** 2;
  const collOk = Math.abs(coll[1]! - coll1) < 1e-12 && Math.abs(-Math.log2(coll[DECK_SIZE]!) - log2Orders) < 1e-6;
  console.log(`  exact enumeration of all ${fmt(vectors)} remaining-count vectors (${((performance.now() - t0) / 1000).toFixed(1)} s):`);
  console.log(`    Σ_n E[H(next | counts)] = ${sumH.toFixed(4)} bits  vs  log2(#orders) = ${log2Orders.toFixed(4)} bits (chain rule: must be equal)`);
  console.log(`    next-card entropy: first card ${eH[DECK_SIZE]!.toFixed(3)} bits · at 26 left ${eH[26]!.toFixed(3)} · at 10 left ${eH[10]!.toFixed(3)} · at 2 left ${eH[2]!.toFixed(3)} · last card ${eH[1]!.toFixed(3)}`);
  console.log(`    best single guess of the next rank (always the most frequent remaining rank): ${sumMax.toFixed(3)} of 52 correct on average`);
  let tenDev = 0;
  for (let n = 1; n <= DECK_SIZE; n++) tenDev = Math.max(tenDev, Math.abs(eTen[n]! - FULL[TEN]! / DECK_SIZE));
  console.log(`    without counting (always guess "ten-value"): ${fmt(FULL[TEN]!)} of 52; unconditionally P(card k is a ten) = 16/52 at EVERY position k (max deviation over n: ${tenDev.toExponential(1)})`);

  // empirical: project shuffler
  const decks = Number(arg('shuffles', QUICK ? '300000' : '2000000'));
  const offset = Number(arg('shuffle-offset', '0')); // replication on disjoint decks: --shuffle-offset 2000000
  console.log(`\n  EMPIRICAL CHECK on the project shuffler: ${fmt(decks)} decks (TRAIN stream, indices ${fmt(TRAIN_START + offset)}…${fmt(TRAIN_START + offset + decks - 1)})`);
  const t1 = performance.now();
  const deck = new Uint8Array(DECK_SIZE);
  const vr = createRng(0x5eed1234); // randomisation of the PIT (independent of the decks)
  const PIT_BINS = 100;
  const pit = new Float64Array(PIT_BINS);
  const pitPrev: Float64Array[] = Array.from({ length: NUM_RANKS }, () => new Float64Array(20));
  const pitAhead = new Float64Array(20);
  const pair = new Float64Array(100);
  let pitN = 0;
  let pairN = 0;
  let aheadN = 0;
  // prefix-conditioned next-card counts
  const prefixes: { name: string; seq: number[] }[] = [
    { name: 'T T T T T', seq: [TEN, TEN, TEN, TEN, TEN] },
    { name: '7 7 7', seq: [SEVEN, SEVEN, SEVEN] },
    { name: 'A T', seq: [ACE, TEN] },
    { name: 'T A', seq: [TEN, ACE] },
  ];
  const prefObs = prefixes.map(() => new Float64Array(NUM_RANKS));
  const rem = new Int32Array(NUM_RANKS);
  let sumCorrect = 0;
  const upos = new Float64Array(DECK_SIZE);
  // prefix keys (first k ranks as a base-10 number, exact below 2^53) for the seed-collision check
  const PREFIX_KS = [10, 11, 12, 13];
  const prefixKeys = PREFIX_KS.map(() => new Float64Array(decks));
  for (let g = 0; g < decks; g++) {
    trainDeck(offset + g, deck);
    {
      let key = 0;
      let ki = 0;
      for (let i = 0; i < PREFIX_KS[PREFIX_KS.length - 1]!; i++) {
        key = key * 10 + deck[i]!;
        if (i + 1 === PREFIX_KS[ki]) prefixKeys[ki++]![g] = key;
      }
    }
    prefixes.forEach((p, pi) => {
      for (let i = 0; i < p.seq.length; i++) if (deck[i] !== p.seq[i]) return;
      prefObs[pi]![deck[p.seq.length]!]!++;
    });
    for (let r = 0; r < NUM_RANKS; r++) rem[r] = FULL[r]!;
    for (let k = 0; k < DECK_SIZE; k++) {
      const n = DECK_SIZE - k;
      const x = deck[k]!;
      let below = 0;
      let guess = TEN;
      for (let r = 0; r < x; r++) below += rem[r]!;
      for (let r = NUM_RANKS - 1; r >= 0; r--) if (rem[r]! > rem[guess]!) guess = r; // a most frequent remaining rank (fixed tie-break)
      if (x === guess) sumCorrect++;
      const u = (below + vr() * rem[x]!) / n; // randomized PIT of the conditional law m/n
      upos[k] = u;
      pit[Math.min(PIT_BINS - 1, Math.floor(u * PIT_BINS))]!++;
      pitN++;
      if (k > 0) pitPrev[deck[k - 1]!]![Math.min(19, Math.floor(u * 20))]!++;
      // look-ahead: the card 7 places ahead has the same conditional law m/n
      if (k === 20) {
        const y = deck[k + 7]!;
        let b2 = 0;
        for (let r = 0; r < y; r++) b2 += rem[r]!;
        const u2 = (b2 + vr() * rem[y]!) / n;
        pitAhead[Math.min(19, Math.floor(u2 * 20))]!++;
        aheadN++;
      }
      rem[x]!--;
    }
    for (let k = 0; k + 1 < DECK_SIZE; k += 2) {
      pair[Math.min(9, Math.floor(upos[k]! * 10)) * 10 + Math.min(9, Math.floor(upos[k + 1]! * 10))]!++;
      pairN++;
    }
  }
  const secs = (performance.now() - t1) / 1000;
  const flat = (bins: number, total: number) => new Float64Array(bins).fill(total / bins);
  const x1 = pearson(pit, flat(PIT_BINS, pitN));
  const p1 = chi2p(x1, PIT_BINS - 1);
  let x2 = 0;
  for (let q = 0; q < NUM_RANKS; q++) x2 += pearson(pitPrev[q]!, flat(20, pitPrev[q]!.reduce((a, b) => a + b, 0)));
  const p2 = chi2p(x2, NUM_RANKS * 19);
  const x3 = pearson(pair, flat(100, pairN));
  const p3 = chi2p(x3, 99);
  const x4 = pearson(pitAhead, flat(20, aheadN));
  const p4 = chi2p(x4, 19);
  console.log(`    (${secs.toFixed(0)} s) Rosenblatt test: u_k = [#(remaining ranks below x_k) + V·m_x] / n is i.i.d. Uniform(0,1) for all k`);
  console.log(`    ⇔ every card's conditional law given the ENTIRE past is m/n. ${fmt(pitN)} values:`);
  console.log(`      calibration   (100 bins)                 χ² = ${x1.toFixed(1)} on ${PIT_BINS - 1} df → p = ${p1.toFixed(3)}`);
  console.log(`      by previous card (10 × 20 bins)          χ² = ${x2.toFixed(1)} on ${NUM_RANKS * 19} df → p = ${p2.toFixed(3)}   (the order of the past adds nothing)`);
  console.log(`      serial pairs (u_k, u_k+1), 10 × 10 grid χ² = ${x3.toFixed(1)} on 99 df → p = ${p3.toFixed(3)}   (${fmt(pairN)} disjoint pairs)`);
  console.log(`      card 7 places AHEAD vs counts at card 21  χ² = ${x4.toFixed(1)} on 19 df → p = ${p4.toFixed(3)}   (exchangeability of the suffix)`);
  const prefPs: number[] = [];
  prefixes.forEach((p, pi) => {
    const r0 = [...FULL];
    for (const x of p.seq) r0[x]!--;
    const n = DECK_SIZE - p.seq.length;
    const obs = prefObs[pi]!;
    const tot = obs.reduce((a, b) => a + b, 0);
    const exp = r0.map((c) => (tot * c) / n);
    const x = pearson(obs, exp);
    const df = r0.filter((c) => c > 0).length - 1;
    const pv = chi2p(x, df);
    prefPs.push(pv);
    console.log(`      prefix ${p.name.padEnd(10)} seen ${fmt(tot).padStart(7)}×: next ~ m/${n} = [${r0.join(',')}]/${n}   χ² = ${x.toFixed(1)} on ${df} df → p = ${pv.toFixed(3)}   observed [${Array.from(obs).join(',')}]`);
  });
  // two-sample homogeneity: A-then-T vs T-then-A
  const a = prefObs[2]!;
  const b = prefObs[3]!;
  const ta = a.reduce((s, v) => s + v, 0);
  const tb = b.reduce((s, v) => s + v, 0);
  let x5 = 0;
  for (let r = 0; r < NUM_RANKS; r++) {
    const tot = a[r]! + b[r]!;
    if (tot === 0) continue;
    const ea = (tot * ta) / (ta + tb);
    const eb = (tot * tb) / (ta + tb);
    x5 += (a[r]! - ea) ** 2 / ea + (b[r]! - eb) ** 2 / eb;
  }
  const p5 = chi2p(x5, NUM_RANKS - 1);
  console.log(`      order of the seen cards: next card after "A T" vs after "T A" (homogeneity)   χ² = ${x5.toFixed(1)} on 9 df → p = ${p5.toFixed(3)}`);
  const allP = [p1, p2, p3, p4, p5, ...prefPs];
  const minP = Math.min(...allP);
  // Bonferroni over the 9 tests: reject only if some p < 0.001/9
  const mcGuess = (sumCorrect / pitN) * 52;
  const mcSe = Math.sqrt((sumCorrect / pitN) * (1 - sumCorrect / pitN) / pitN) * 52 * Math.sqrt(52); // conservative (positions within a deck are not independent)
  const ok = minP > 0.001 / allP.length && Math.abs(sumH - log2Orders) < 1e-6 && tenDev < 1e-9 && Math.abs(mcGuess - sumMax) < 4 * mcSe;
  console.log(`      best-guess hit rate on these decks: ${mcGuess.toFixed(3)} ± ${mcSe.toFixed(3)} of 52 (exact: ${sumMax.toFixed(3)})`);
  const seedBits = 32;
  // empirical: pairs of the decks above that share their first k cards vs the exact expectation C(N,2)·Σ_x P(x)²
  // (deriveSeed is a bijection of the deck index, so these are 2^32-distinct seeds, i.e. distinct decks of the model)
  const pairRows: { k: number; obs: number; exp: number }[] = [];
  let pairsOk = true;
  PREFIX_KS.forEach((k, ki) => {
    const a = prefixKeys[ki]!.sort();
    let obs = 0;
    let run = 1;
    for (let i = 1; i <= a.length; i++) {
      if (i < a.length && a[i] === a[i - 1]) run++;
      else {
        obs += (run * (run - 1)) / 2;
        run = 1;
      }
    }
    const exp = ((decks * (decks - 1)) / 2) * coll[k]!;
    if (Math.abs(obs - exp) > 5 * Math.sqrt(exp) + 2) pairsOk = false;
    pairRows.push({ k, obs, exp });
  });
  console.log(`\n  SIMULATOR CAVEAT: every simulated deck is a function of one 32-bit seed (mulberry32 state), i.e. at most 2^32 of the`);
  console.log(`  2^${log2Orders.toFixed(1)} possible orders. The first ${cardsFor32} cards carry ≥ ${seedBits} bits of Shannon entropy on average (exact cumulative`);
  console.log(`  entropy above) — NECESSARY for identifying the seed, but not sufficient. The deck is pinned down only when the expected`);
  console.log(`  number of OTHER seeds whose deck shares the first k cards, (2^32 − 1)·Σ_x P(x)² (Σ_x P(x)² = exact collision probability`);
  console.log(`  of a k-card prefix; −log2 of it is the Rényi-2 entropy H2), falls below 1 (independent-shuffle model of the seeds):`);
  for (let k = 9; k <= 14; k++)
    console.log(`      k = ${String(k).padStart(2)}: Shannon ${cum[k - 1]!.toFixed(2)} bits · H2 ${(-Math.log2(coll[k]!)).toFixed(2)} bits · expected other seeds sharing the prefix ${otherSeeds(k) >= 0.01 ? otherSeeds(k).toFixed(3) : otherSeeds(k).toExponential(2)}`);
  console.log(`  ⇒ a player who knew the ALGORITHM could in principle identify the simulator deck after ≈ ${cardsUnique}–${cardsUnique05} cards (first k with`);
  console.log(`  < 1 other seed expected: ${cardsUnique}; < 0.05: ${cardsUnique05}), not after ${cardsFor32}. Empirical check on the ${fmt(decks)} decks above — pairs of decks sharing`);
  console.log(`  their first k cards, observed vs C(N,2)·Σ_x P(x)²: ${pairRows.map((p) => `k=${p.k}: ${fmt(p.obs)} vs ${p.exp.toFixed(1)}`).join(' · ')} ${pairsOk ? '(consistent)' : '(MISMATCH)'}.`);
  console.log(`  Sanity: Σ P² at k=1 = Σ(F_r/52)² and at k=52 = 1/#orders: ${collOk ? 'ok' : 'FAILED'}. This says nothing about the real game, whose`);
  console.log(`  shuffle is unknown; against a proper shuffle counting is the ceiling.`);

  fact(
    '1',
    'Given everything seen, the next card is r with probability exactly m_r/n and the unseen order is a uniform arrangement of the remaining counts (the count vector is a sufficient statistic; the order of past cards adds nothing) — the best possible rank guesser gets this many of the 52 cards right',
    `${sumMax.toFixed(2)} of 52 correct (vs 16 without counting); Σ next-card entropies = ${sumH.toFixed(3)} bits = log2(52!/(4!^9·16!)) = ${log2Orders.toFixed(3)}; project shuffler: min p-value over 9 tests = ${minP.toFixed(3)} on ${fmt(decks)} decks`,
    `exact enumeration of all ${fmt(vectors)} count vectors (chain-rule identity) + Rosenblatt/χ² tests on ${fmt(pitN)} conditional draws (calibration p=${p1.toFixed(2)}, previous-card p=${p2.toFixed(2)}, serial p=${p3.toFixed(2)}, look-ahead p=${p4.toFixed(2)}, A-T vs T-A p=${p5.toFixed(2)}, 4 prefix tests) — \`npx tsx scripts/deckMath.ts --sections 1\``,
    ok,
  );
  fact(
    '1b',
    'Simulator-only caveat: each simulated deck is determined by a 32-bit seed, so its order is in principle recoverable after enough cards; this is NOT a property of the real game',
    `2^32 seeds vs 2^${log2Orders.toFixed(1)} orders; ${cardsFor32} cards carry ≥ 32 Shannon bits (necessary only); expected number of OTHER seeds sharing the first k cards = ${[10, 11, 12, 13].map((k) => otherSeeds(k).toFixed(k >= 13 ? 3 : 2)).join(' / ')} at k = 10/11/12/13 (H2 = ${[10, 11, 12, 13].map((k) => (-Math.log2(coll[k]!)).toFixed(2)).join(' / ')} bits) ⇒ identifiable after ≈ ${cardsUnique}–${cardsUnique05} cards; deck pairs sharing the first k cards among ${fmt(decks)} decks: ${pairRows.map((p) => `${fmt(p.obs)} vs ${p.exp.toFixed(1)} expected (k=${p.k})`).join(', ')}`,
    'exact cumulative next-card entropy and exact prefix collision probability Σ_x P(x)² (§1 enumeration; sanity k=1 and k=52) + empirical prefix-pair count on the §1 decks; createRng/deriveSeed in src/engine/cards.ts',
    collOk && pairsOk,
  );
}

// ---------------------------------------------------------------------------------------------------------------
// §2–§5 COMBINATORICS OF CLEARS (order ignored)
// ---------------------------------------------------------------------------------------------------------------

/** Aggregated profile of a group: what the order-free arithmetic sees. */
interface Profile {
  size: number;
  hard: number;
  aces: number;
  tens: number;
  q: Int32Array; // tracked quantities (see Q_NAMES)
}
const Q_NAMES = ['clears', 'soft 21s', 'five-card <21', 'five-card 21s', '2-card clears', '3-card clears', '4-card clears', 'Σ hard of five-card <21', 'A-T-T clears', 'clears with a ten', 'tens in five-card hands'] as const;
function quantities(g: Group): Int32Array {
  return Int32Array.from([
    1,
    g.soft ? 1 : 0,
    g.kind === '5' ? 1 : 0,
    g.kind === '521' ? 1 : 0,
    g.size === 2 ? 1 : 0,
    g.size === 3 ? 1 : 0,
    g.size === 4 ? 1 : 0,
    g.kind === '5' ? g.hard : 0,
    g.key === groupKeyOf([ACE, TEN, TEN]) ? 1 : 0,
    g.tens > 0 ? 1 : 0,
    g.size === 5 ? g.tens : 0,
  ]);
}
function groupKeyOf(ranks: number[]): string {
  const c = new Array<number>(NUM_RANKS).fill(0);
  for (const r of ranks) c[r]!++;
  return c.join(',');
}

/**
 * Min / max of every tracked quantity over all multisets of profiles with the given totals (cards, hard pips, aces,
 * tens) – an unbounded-knapsack DP over the aggregated resources. It ignores the individual ranks 2–9, so it is a
 * RELAXATION: "no solution" and "min = max" results transfer to the real deck; existence is shown separately by an
 * explicit rank-level partition.
 */
function aggregateDP(profiles: Profile[], track: readonly number[]): { at: (c: number, h: number, a: number, t: number) => { min: number[]; max: number[] } | null } {
  const HC = HARD_PIPS + 1;
  const cells = (DECK_SIZE + 1) * HC * 5 * 17;
  const idx = (c: number, h: number, a: number, t: number) => ((c * HC + h) * 5 + a) * 17 + t;
  const nq = track.length;
  const mn = new Int16Array(cells * nq).fill(32767);
  const mx = new Int16Array(cells * nq).fill(-32768);
  const reach = new Uint8Array(cells);
  reach[0] = 1;
  for (let k = 0; k < nq; k++) {
    mn[k] = 0;
    mx[k] = 0;
  }
  const pq = profiles.map((p) => Int32Array.from(track, (k) => p.q[k]!));
  for (let c = 0; c <= DECK_SIZE; c++)
    for (let h = 0; h < HC; h++)
      for (let a = 0; a <= 4; a++)
        for (let t = 0; t <= 16; t++) {
          const i = idx(c, h, a, t);
          if (!reach[i]) continue;
          for (let pi = 0; pi < profiles.length; pi++) {
            const p = profiles[pi]!;
            const c2 = c + p.size;
            const h2 = h + p.hard;
            const a2 = a + p.aces;
            const t2 = t + p.tens;
            if (c2 > DECK_SIZE || h2 >= HC || a2 > 4 || t2 > 16) continue;
            const j = idx(c2, h2, a2, t2);
            reach[j] = 1;
            const q = pq[pi]!;
            for (let k = 0; k < nq; k++) {
              const lo = mn[i * nq + k]! + q[k]!;
              const hi = mx[i * nq + k]! + q[k]!;
              if (lo < mn[j * nq + k]!) mn[j * nq + k] = lo;
              if (hi > mx[j * nq + k]!) mx[j * nq + k] = hi;
            }
          }
        }
  return {
    at: (c, h, a, t) => {
      const i = idx(c, h, a, t);
      if (!reach[i]) return null;
      // expand back to the Q_NAMES layout (untracked quantities = NaN)
      const min = Q_NAMES.map(() => NaN);
      const max = Q_NAMES.map(() => NaN);
      track.forEach((k, j) => {
        min[k] = mn[i * nq + j]!;
        max[k] = mx[i * nq + j]!;
      });
      return { min, max };
    },
  };
}

const ALL_Q = Q_NAMES.map((_, k) => k);
const dpCache = new Map<string, ReturnType<typeof aggregateDP>>();
/** 'full' = the whole deck in clears; 'any' = leftover single cards allowed; 'tens' = leftover cards allowed except tens. */
function dpFor(kind: 'full' | 'any' | 'tens'): ReturnType<typeof aggregateDP> {
  let d = dpCache.get(kind);
  if (!d) {
    const t0 = performance.now();
    const profiles = kind === 'full' ? profilesOf(GROUPS, false) : profilesOf(GROUPS, true).filter((p) => kind === 'any' || !(p.size === 1 && p.tens === 1));
    const track = kind === 'full' ? ALL_Q : [Q_NAMES.indexOf('clears'), Q_NAMES.indexOf('clears with a ten')];
    d = aggregateDP(profiles, track);
    dpCache.set(kind, d);
    console.log(`  [aggregated DP '${kind}': ${profiles.length} profiles, ${((performance.now() - t0) / 1000).toFixed(1)} s]`);
  }
  return d;
}

function profilesOf(list: readonly Group[], singles: boolean): Profile[] {
  const byKey = new Map<string, Profile>();
  for (const g of list) {
    const q = quantities(g);
    const k = `${g.size}|${g.hard}|${g.aces}|${g.tens}|${q.join(',')}`;
    if (!byKey.has(k)) byKey.set(k, { size: g.size, hard: g.hard, aces: g.aces, tens: g.tens, q });
  }
  if (singles)
    // a card that is never part of a clear (stranded / STAY / bust) – contributes nothing to the quantities
    for (let r = 0; r < NUM_RANKS; r++) byKey.set(`single${r}`, { size: 1, hard: PIP[r]!, aces: r === ACE ? 1 : 0, tens: r === TEN ? 1 : 0, q: new Int32Array(Q_NAMES.length) });
  return [...byKey.values()];
}

const HARD_PIPS = FULL.reduce((s, c, r) => s + c * PIP[r]!, 0);

let FULL_CLEARANCE_EXAMPLES: { a: number; with777: boolean; groups: Group[] }[] = [];

function section2(): void {
  head('§2 ARITHMETIC OBSTRUCTION – can all 52 cards be scored?');
  const kinds = { '21': 0, '777': 0, '5': 0, '521': 0 } as Record<Kind, number>;
  for (const g of GROUPS) kinds[g.kind]++;
  console.log(`
  A "full clearance" = every one of the 52 cards is placed into a lane that later CLEARS AND SCORES (no card stranded,
  none thrown away by a STAY, none lost in a bust). Order is ignored here: a full clearance of any deck order gives a
  partition of the 52 cards into "clear groups". Enumerated clear groups (every rank sequence dealt into an empty
  lane through the column table, clearing exactly on its last card): ${GROUPS.length} multisets
  (${kinds['21']} 21s of 2–4 cards, ${kinds['777']} 7-7-7, ${kinds['5']} five-card hands under 21, ${kinds['521']} five-card 21s).

  Hard pip sum of the deck (Ace = 1): 4·(1+…+9) + 16·10 = ${HARD_PIPS}.
  Every clear has hard total ≤ 21 (hard > 21 is a bust). A 21 is either HARD (hard total 21) or SOFT (hard total 11
  with an Ace counted as 11); a soft 21 needs its own Ace, so s ≤ 4.

  (i) 21-type clears only:  340 = 21h + 11s.  Mod 21: 11s ≡ 340 ≡ 4, and 11⁻¹ ≡ 2 (mod 21) ⇒ s ≡ 8 (mod 21) — impossible for s ≤ 4.`);
  const sol: string[] = [];
  for (let h = 0; h <= 20; h++) for (let s = 0; s <= 4; s++) if (21 * h + 11 * s === HARD_PIPS) sol.push(`(${h},${s})`);
  console.log(`      brute force over h = 0..20, s = 0..4: ${sol.length === 0 ? 'NO solution' : sol.join(' ')}`);
  console.log(`
  (ii) EVERY full clearance has exactly 17 clears:
       lower: 21·k ≥ 340 ⇒ k ≥ 17.
       upper: only A+T clears with 2 cards (no two cards make a hard 21), everything else needs ≥ 3 cards.
       Write slack = Σ(21 − hard) = 21k − 340 and excess = Σ(size − 3) = 52 − 3k. A soft 21 has slack 10, a five-card
       hand under 21 with hard total U has slack 21 − U ≥ 1 and excess 2, A+T has excess −1, all else slack 0.
       k = 18: excess −2 ⇒ ≥ 2 A+T; slack 38 = 10s + Σ(21−U) ⇒ s ≤ 3. A five-card hand would force #A+T ≥ 2 + 2 = 4 > 3,
               so there is none, and then 38 = 10s has no solution.   k ≥ 19: excess ≤ −5 needs ≥ 5 A+T, only 4 Aces.
       k = 17: slack 17 = 10s + Σ(21−U) ⇒ s ≤ 1. s = 0 ⇒ no 2-card clear ⇒ excess 1 = #4-card + 2·#5-card ⇒ no five-card
               hand ⇒ slack 0 ≠ 17. So s = 1, the five-card hands carry slack 7, and excess 1 = −#A+T + #4-card +
               2·#5-card with ≥ 1 five-card hand forces: the soft 21 IS the 2-card A+T, exactly ONE five-card hand, no
               4-card clear, no five-card 21. The five-card hand has hard total 21 − 7 = 14; all other 15 clears are
               3-card HARD 21s (7-7-7 included).`);

  // aggregated DP over all group profiles
  console.log('');
  const res = dpFor('full').at(DECK_SIZE, HARD_PIPS, FULL[ACE]!, FULL[TEN]!);
  if (!res) throw new Error('aggregated DP: no partition at all');
  console.log(`  CHECK – aggregated knapsack DP over all ${profilesOf(GROUPS, false).length} group profiles (resources: cards, hard pips, Aces, tens), final cell (52, 340, 4, 16):`);
  Q_NAMES.forEach((name, k) => console.log(`      ${name.padEnd(26)} min ${String(res.min[k]).padStart(3)}   max ${String(res.max[k]).padStart(3)}`));

  // rank-level structure: 1 A+T, a × A-T-T, (15−2a) × T+x+(11−x), a small triples summing 21, one five-card hand of 14 with (3−a) Aces
  const allowed = GROUPS.filter((g) => (g.size === 3 && g.hard === 21) || (g.size === 2 && g.soft) || (g.kind === '5' && g.hard === 14));
  const at = GROUPS.find((g) => g.key === groupKeyOf([ACE, TEN]))!;
  const att = GROUPS.find((g) => g.key === groupKeyOf([ACE, TEN, TEN]))!;
  const s777 = GROUPS.find((g) => g.kind === '777')!;
  FULL_CLEARANCE_EXAMPLES = [];
  const examples: string[] = [];
  for (let a = 0; a <= 3; a++)
    for (const with777 of [false, true]) {
      // pre-place the A+T, a × A-T-T and (optionally) the 7-7-7, then partition the rest with every other allowed group
      const fixed = [at, ...Array.from({ length: a }, () => att), ...(with777 ? [s777] : [])];
      const target = [...FULL];
      for (const g of fixed) for (let r = 0; r < NUM_RANKS; r++) target[r]! -= g.counts[r]!;
      const rest = findPartition(target, allowed.filter((g) => g !== at && g !== att && g !== s777), (g, used) => g.kind !== '5' || used < 1);
      if (rest) {
        const part = [...fixed, ...rest];
        FULL_CLEARANCE_EXAMPLES.push({ a, with777, groups: part });
        examples.push(`a=${a}${with777 ? ' +777' : '     '}: ${part.map((g) => groupStr(g.counts)).join(' ')}`);
      } else examples.push(`a=${a}${with777 ? ' +777' : '     '}: none`);
    }
  console.log(`\n  rank-level: a = #A-T-T clears ∈ {0,1,2,3}; tens 16 = 1 + 2a + b ⇒ b = 15 − 2a clears T+x+(11−x); 15 = a + b + c ⇒ c = a`);
  console.log(`  clears of three cards 2–9 summing 21; Aces 4 = 1 + a + (Aces in the five-card hand) ⇒ the five-card 14 holds 3 − a Aces.`);
  console.log(`  explicit partitions found by rank-level DFS (every family exists):`);
  for (const e of examples) console.log(`      ${e}`);

  // Count the distinct full-clearance partitions (multisets of allowed groups): repeatedly take the groups whose highest
  // rank is the highest remaining rank `top`, in non-decreasing list order (each multiset counted once), memoised on
  // (remaining cards, specials used) whenever `top` changes.
  const countMemo = new Map<string, number>();
  const rem = [...FULL];
  const countRec = (usedAT: number, usedF: number): number => {
    let top = -1;
    for (let r = NUM_RANKS - 1; r >= 0; r--) if (rem[r]! > 0) { top = r; break; }
    if (top < 0) return 1;
    const key = `${rem.join(',')}|${usedAT}${usedF}`;
    const hit = countMemo.get(key);
    if (hit !== undefined) return hit;
    const total = countTop(top, 0, usedAT, usedF);
    countMemo.set(key, total);
    return total;
  };
  const byTop: Group[][] = Array.from({ length: NUM_RANKS }, () => []);
  for (const g of allowed) {
    let top = 0;
    for (let r = NUM_RANKS - 1; r >= 0; r--) if (g.counts[r]! > 0) { top = r; break; }
    byTop[top]!.push(g);
  }
  const countTop = (top: number, start: number, usedAT: number, usedF: number): number => {
    if (rem[top] === 0) return countRec(usedAT, usedF);
    let total = 0;
    const list = byTop[top]!;
    for (let gi = start; gi < list.length; gi++) {
      const g = list[gi]!;
      if (g === at && usedAT) continue;
      if (g.kind === '5' && usedF) continue;
      let fits = true;
      for (let r = 0; r < NUM_RANKS; r++) if (g.counts[r]! > rem[r]!) { fits = false; break; }
      if (!fits) continue;
      for (let r = 0; r < NUM_RANKS; r++) rem[r]! -= g.counts[r]!;
      total += countTop(top, gi, usedAT + (g === at ? 1 : 0), usedF + (g.kind === '5' ? 1 : 0));
      for (let r = 0; r < NUM_RANKS; r++) rem[r]! += g.counts[r]!;
    }
    return total;
  };
  const nPartitions = countRec(0, 0);
  console.log(`  number of distinct full-clearance partitions of the deck (multisets of clear groups): ${fmt(nPartitions)}`);

  const k = 0;
  const unique = res.min[k] === 17 && res.max[k] === 17 && res.min[1] === 1 && res.max[1] === 1 && res.min[2] === 1 && res.max[2] === 1 && res.min[3] === 0 && res.max[3] === 0 && res.min[4] === 1 && res.max[4] === 1 && res.min[5] === 15 && res.max[5] === 15 && res.min[6] === 0 && res.max[6] === 0 && res.min[7] === 14 && res.max[7] === 14;
  fact(
    '2',
    '340 = 21h + 11s has NO solution with s ≤ 4 (needs s ≡ 8 mod 21), so 21s alone can never use all 52 cards; every full clearance contains EXACTLY ONE five-card hand under 21 (min = max = 1), of hard total exactly 14, and the only (h, s, five-card total) is (15 three-card hard 21s, 1 soft 21 = A+T, 14)',
    `(h, s, U) = (15, 1, 14): 21·15 + 11 + 14 = 340; ${fmt(nPartitions)} distinct partitions; families a = #A-T-T ∈ {0,1,2,3} all realizable`,
    `brute force of 21h+11s=340; aggregated knapsack DP over all ${GROUPS.length} enumerated clear groups (min=max for clears/soft/five-card/sizes/U); rank-level DFS partitions; \`npx tsx scripts/deckMath.ts --sections 2\``,
    sol.length === 0 && unique && [0, 1, 2, 3].every((a) => FULL_CLEARANCE_EXAMPLES.some((e) => e.a === a)) && nPartitions === 35,
  );

  // play full clearances through the real engine: serial (no streak) and in batches of four (max streak)
  const best = FULL_CLEARANCE_EXAMPLES.find((e) => e.with777) ?? FULL_CLEARANCE_EXAMPLES[0]!;
  const serial = playPartition(best.groups.map((g) => [g]));
  const sorted = [...best.groups].sort((x, y) => y.size - x.size); // the five-card hand first, A+T last
  const batches: Group[][] = [];
  for (let i = 0; i < 16; i += 4) batches.push(sorted.slice(i, i + 4));
  batches.push(sorted.slice(16));
  const streaky = playPartition(batches);
  const baseMax = 14 * RULES.score21 + RULES.scoreThreeSevens + RULES.score21 + RULES.scoreFiveCard;
  const streakMax = 4 * RULES.streakBonusTable.slice(0, 4).reduce((s, v) => s + v, 0);
  const cap = baseMax + streakMax + RULES.perfectDeckBonus;
  const strandedS = serial.s.cols.reduce((s, c) => s + T.count[c]!, 0);
  const strandedB = streaky.s.cols.reduce((s, c) => s + T.count[c]!, 0);
  console.log(`\n  REAL-ENGINE REPLAY (compactApply, GAME_RULES) of the partition "${best.groups.map((g) => groupStr(g.counts)).join(' ')}":`);
  console.log(`      one group after the other : ${serial.clears} clears, ${serial.scoredCards} cards scored, ${strandedS} stranded, busts ${serial.s.busts} → score ${fmt(serial.s.score)} (no streak bonus)`);
  console.log(`      batches of four closers   : ${streaky.clears} clears, ${streaky.scoredCards} cards scored, ${strandedB} stranded, busts ${streaky.s.busts} → score ${fmt(streaky.s.score)}`);
  console.log(`      deck order used: ${streaky.order.map((r) => RANK[r]).join('')}`);
  console.log(`  Score of ANY full clearance: base = 15 three-card 21s + A+T + five-card = 16·400 + 800 = 7,200 (+200 with the one 7-7-7 the`);
  console.log(`  four 7s allow) ≤ ${fmt(baseMax)}; streak ≤ 4 runs of 4 consecutive clears (a run cannot exceed the 4 lanes) + 1 single =`);
  console.log(`  4·(0+250+500+1,000) = ${fmt(streakMax)}; Perfect +1,000 ⇒ ceiling ${fmt(cap)} — no five-card 21 (1,000) can ever be part of it.`);
  fact(
    '2b',
    'A full clearance is playable in the real engine and its score is capped: base 7,200–7,400 (never a five-card 21), streak ≤ 7,000, Perfect 1,000',
    `ceiling ${fmt(cap)}; replayed orders score ${fmt(serial.s.score)} (serial) and ${fmt(streaky.s.score)} (batched), 52/52 cards scored, 0 stranded`,
    'compactApply replay of an explicit deck order built from a found partition (scripts/deckMath.ts §2)',
    serial.scoredCards === 52 && streaky.scoredCards === 52 && strandedS === 0 && strandedB === 0 && streaky.s.score === cap,
  );
}

function section3(): void {
  head('§3 THE TENS');
  const maxT = (pred: (g: Group) => boolean) => Math.max(...GROUPS.filter(pred).map((g) => g.tens));
  const hard21 = maxT((g) => g.kind === '21' && !g.soft);
  const soft21 = maxT((g) => g.kind === '21' && g.soft);
  const t777 = maxT((g) => g.kind === '777');
  const five = maxT((g) => g.kind === '5');
  const five21 = maxT((g) => g.kind === '521');
  const twoTen = GROUPS.filter((g) => g.tens >= 2);
  const attOrders: string[] = [];
  // which orders of {A,T,T} clear on the last card? deal every permutation through the table
  for (const o of [[ACE, TEN, TEN], [TEN, ACE, TEN], [TEN, TEN, ACE]]) {
    let code = 0;
    let at = -1;
    for (let i = 0; i < o.length; i++) {
      const j = code * NUM_RANKS + o[i]!;
      if (T.flags[j]! & F_CLEARS) {
        at = i + 1;
        break;
      }
      code = T.next[j]!;
    }
    attOrders.push(`${o.map((r) => RANK[r]).join('-')} clears after ${at} card${at > 1 ? 's' : ''}`);
  }
  console.log(`
  Max tens per clear (enumerated groups): hard 21 → ${hard21} · soft 21 → ${soft21} · 7-7-7 → ${t777} · five-card < 21 → ${five} · five-card 21 → ${five21}.
  Two tens already make hard 20, so the only clear holding two tens is ${twoTen.map((g) => groupStr(g.counts)).join(', ')} and only in the order T-T-A
  (${attOrders.join('; ')}). Three tens bust. A five-card hand with two tens would need three more cards worth ≤ 1 – impossible.

  Bound: every ten must sit in some clear for all tens to score. With d clears of type A-T-T (d ≤ 4 Aces), the tens need
  ≥ d + (16 − 2d) = 16 − d ≥ 12 clears containing a ten. In a full clearance one Ace is in the A+T, so d = a ≤ 3 and
  the ten-clears number 1 + a + (15 − 2a) = 16 − a ≥ 13 of the 17.`);
  // aggregated DP: every ten in a clear, other cards may stay unscored (leftover singles that are never tens)
  console.log('');
  const allTens = dpFor('tens').at(DECK_SIZE, HARD_PIPS, FULL[ACE]!, FULL[TEN]!)!;
  const kTen = Q_NAMES.indexOf('clears with a ten');
  const full = dpFor('full').at(DECK_SIZE, HARD_PIPS, FULL[ACE]!, FULL[TEN]!)!;
  console.log(`\n  CHECK – aggregated DP: games scoring all 16 tens (other cards may be unscored): clears containing a ten min ${allTens.min[kTen]}, max ${allTens.max[kTen]}`);
  console.log(`          full clearances: clears containing a ten min ${full.min[kTen]}, max ${full.max[kTen]}; A-T-T clears min ${full.min[Q_NAMES.indexOf('A-T-T clears')]}, max ${full.max[Q_NAMES.indexOf('A-T-T clears')]}`);
  fact(
    '3',
    'A clear holds at most 2 tens (only T-T-A, Ace last), a soft 21 / five-card hand at most 1, 7-7-7 none; scoring all 16 tens needs ≥ 12 clears that contain a ten, and a full clearance has 13–16 of its 17 clears containing a ten',
    `max tens: hard21 ${hard21}, soft21 ${soft21}, 777 ${t777}, five-card ${five}, five-card-21 ${five21}; ten-clears ≥ ${allTens.min[kTen]} (all tens scored), ${full.min[kTen]}–${full.max[kTen]} (full clearance)`,
    'enumeration of all clear groups through the column table + aggregated knapsack DP (scripts/deckMath.ts §3)',
    hard21 === 2 && soft21 === 1 && five === 1 && five21 === 1 && allTens.min[kTen] === 12 && full.min[kTen] === 13 && full.max[kTen] === 16,
  );
}

function section4(): void {
  head('§4 FIVE-CARD CEILING');
  const sortedPips: number[] = [];
  for (let r = 0; r < NUM_RANKS; r++) for (let i = 0; i < FULL[r]!; i++) sortedPips.push(PIP[r]!);
  sortedPips.sort((a, b) => a - b);
  const smallest = (m: number) => sortedPips.slice(0, m).reduce((a, b) => a + b, 0);
  let kMax = 0;
  const rows: string[] = [];
  for (let k = 1; 5 * k <= DECK_SIZE; k++) {
    const s = smallest(5 * k);
    rows.push(`k=${k}: smallest ${5 * k} cards sum ${s} ${s <= 21 * k ? '≤' : '>'} ${21 * k}`);
    if (s <= 21 * k) kMax = k;
    else break;
  }
  console.log(`\n  k disjoint five-card hands use 5k cards of hard total ≤ 21k (no bust), and 5k cards total at least the sum of the`);
  console.log(`  5k smallest cards:  ${rows.join(' · ')}  ⇒ k ≤ ${kMax}.`);
  const fiveAll = GROUPS.filter((g) => g.size === 5);
  const five21 = GROUPS.filter((g) => g.kind === '521');
  const search = (list: Group[], k: number): Group[] | null => {
    const rem = [...FULL];
    const out: Group[] = [];
    const rec = (start: number): boolean => {
      if (out.length === k) return true;
      for (let i = start; i < list.length; i++) {
        const g = list[i]!;
        let fits = true;
        for (let r = 0; r < NUM_RANKS; r++) if (g.counts[r]! > rem[r]!) { fits = false; break; }
        if (!fits) continue;
        for (let r = 0; r < NUM_RANKS; r++) rem[r]! -= g.counts[r]!;
        out.push(g);
        if (rec(i)) return true;
        out.pop();
        for (let r = 0; r < NUM_RANKS; r++) rem[r]! += g.counts[r]!;
      }
      return false;
    };
    return rec(0) ? out : null;
  };
  const f5 = search(fiveAll, kMax);
  let best21 = 0;
  let ex21: Group[] | null = null;
  for (let k = kMax; k >= 1; k--) {
    const r = search(five21, k);
    if (r) {
      best21 = k;
      ex21 = r;
      break;
    }
  }
  console.log(`  rank-level DFS: ${kMax} disjoint five-card hands EXIST${f5 ? '' : ' – NOT FOUND (!)'} (e.g. ${f5?.map((g) => groupStr(g.counts)).join(' ')})`);
  console.log(`                  ${best21} disjoint five-card 21s exist (e.g. ${ex21?.map((g) => groupStr(g.counts)).join(' ')})`);
  console.log(`
  Consequences: in ANY deck order at most ${kMax} five-card hands can ever score (≤ ${5 * kMax} of the 52 cards, ≤ ${fmt(kMax * RULES.scoreFiveCard21)} base points),
  each holding ≤ 1 ten, so ≥ ${FULL[TEN]! - kMax} tens and ≥ ${DECK_SIZE - 5 * kMax} cards must be scored as 2–4-card 21s or thrown away. A
  "five-card only" plan therefore wastes at least 27 cards, and by §2 a full clearance contains exactly one five-card
  hand and no five-card 21 at all: chasing five-card 21s and scoring every card are mutually exclusive.`);
  fact(
    '4',
    'At most 5 five-card hands (any total) and at most 5 five-card 21s can be formed from one deck (the 30 smallest cards sum 128 > 6·21 = 126); a five-card-only plan leaves ≥ 27 cards unscored',
    `max five-card hands = ${kMax}, max five-card 21s = ${best21}`,
    'smallest-5k-cards bound computed on the deck (upper bound) + rank-level DFS constructions over the enumerated five-card groups (existence) (scripts/deckMath.ts §4)',
    kMax === 5 && !!f5 && best21 === 5,
  );
}

function section5(): void {
  head('§5 CLEAR COUNT');
  const any = dpFor('any').at(DECK_SIZE, HARD_PIPS, FULL[ACE]!, FULL[TEN]!)!;
  const kMaxAny = any.max[0]!;
  // rank-level: find a partial partition with kMaxAny clears (leftover cards allowed)
  const singles: Group[] = [];
  for (let r = 0; r < NUM_RANKS; r++) {
    const c = new Array<number>(NUM_RANKS).fill(0);
    c[r] = 1;
    singles.push({ counts: c, key: `s${r}`, size: 1, hard: PIP[r]!, aces: r === ACE ? 1 : 0, tens: r === TEN ? 1 : 0, kind: '21', soft: false, order: [r] });
  }
  const list = [...GROUPS.filter((g) => g.size <= 3), ...singles];
  let found: Group[] | null = null;
  for (let k = kMaxAny; k >= 17 && !found; k--) {
    const need = k;
    // DFS: exactly `need` clears among the groups (singles are unscored cards)
    found = (() => {
      const rem = [...FULL];
      const chosen: Group[] = [];
      const failed = new Set<string>();
      const rec = (clears: number): boolean => {
        let top = -1;
        for (let r = NUM_RANKS - 1; r >= 0; r--) if (rem[r]! > 0) { top = r; break; }
        if (top < 0) return clears === need;
        const key = `${rem.join(',')}|${clears}`;
        if (failed.has(key)) return false;
        // bound: remaining clears ≤ remaining cards / 2
        let left = 0;
        for (let r = 0; r < NUM_RANKS; r++) left += rem[r]!;
        if (clears + Math.floor(left / 2) < need) { failed.add(key); return false; }
        for (const g of list) {
          if (g.counts[top] === 0) continue;
          let fits = true;
          for (let r = 0; r < NUM_RANKS; r++) if (g.counts[r]! > rem[r]!) { fits = false; break; }
          if (!fits) continue;
          for (let r = 0; r < NUM_RANKS; r++) rem[r]! -= g.counts[r]!;
          chosen.push(g);
          if (rec(clears + (g.size > 1 ? 1 : 0))) return true;
          chosen.pop();
          for (let r = 0; r < NUM_RANKS; r++) rem[r]! += g.counts[r]!;
        }
        failed.add(key);
        return false;
      };
      return rec(0) ? chosen : null;
    })();
    if (found) console.log(`  rank-level DFS: a deck CAN hold ${k} disjoint clears: ${found.filter((g) => g.size > 1).map((g) => groupStr(g.counts)).join(' ')} + unscored ${found.filter((g) => g.size === 1).map((g) => groupStr(g.counts)).join('') || '–'}`);
  }
  const kFound = found ? found.filter((g) => g.size > 1).length : 0;
  console.log(`
  Full clearance: k = 17 exactly (§2), so 52/17 = ${(52 / 17).toFixed(3)} cards per clear, i.e. 15 clears of 3 cards, one of 2 and one of 5.
  Any game: the aggregated DP bounds the number of clears by ${kMaxAny}; the rank-level search realises ${kFound}.
  Production engine (numbers GIVEN in the task: 1,000 fresh decks, not re-measured here): 12.9 short 21s + 0.8 five-card +
  0.7 five-card 21 ≈ 14.4 clears and 44.5 cards scored per game ⇒ ${(44.5 / 14.4).toFixed(2)} cards per clear — the same density as a full
  clearance (3.06). The gap to "all 52 scored" is therefore NOT the size of the clears but their number: 17 − 14.4 ≈ 2.6 clears
  missing, i.e. the 52 − 44.5 ≈ 7.5 unscored cards per game: 2.7 stranded + 3.5 thrown away by STAYs + 1.0 lost in busts
  = 7.2 (given figures). The other ≈ 0.3 per game falls in none of these three categories — presumably cards never dealt
  because a 3rd bust ended the game early (the simulator's card-flow counters scored/stranded/held/busted do not count
  them), plus rounding of the given figures; not measured here. On top of that, the engine's 1.5 five-card clears per
  game are incompatible with a full clearance (which allows exactly one, of total 14).`);
  fact(
    '5',
    'Every full clearance has exactly 17 clears (21k ≥ 340 ⇒ k ≥ 17; card count + slack ⇒ k ≤ 17), i.e. 52/17 = 3.06 cards per clear; no game of any kind can score more than 18 clears (18 is only possible with ≥ 1 card left unscored)',
    `k_full = 17 (min = max); max clears in any game = ${kFound} (DP bound ${kMaxAny}); engine ≈ 14.4 clears · 3.09 cards/clear (given)`,
    'aggregated knapsack DP (min/max clears) + rank-level DFS construction (scripts/deckMath.ts §5)',
    kFound === kMaxAny,
  );
}

// ---------------------------------------------------------------------------------------------------------------
// §6 END OF DECK
// ---------------------------------------------------------------------------------------------------------------

/** Dense index of a lane code (0 = empty). */
const CODE_IDX = new Int32Array(1024).fill(-1);
const IDX_CODE: number[] = [0];
CODE_IDX[0] = 0;
for (const c of T.reachable) {
  CODE_IDX[c] = IDX_CODE.length;
  IDX_CODE.push(c);
}
const NCODES = IDX_CODE.length;

function sortedKey(cols: ArrayLike<number>): number {
  let a = CODE_IDX[cols[0]!]!,
    b = CODE_IDX[cols[1]!]!,
    c = CODE_IDX[cols[2]!]!,
    d = CODE_IDX[cols[3]!]!,
    t: number;
  if (a > b) { t = a; a = b; b = t; }
  if (c > d) { t = c; c = d; d = t; }
  if (a > c) { t = a; a = c; c = t; }
  if (b > d) { t = b; b = d; d = t; }
  if (b > c) { t = b; b = c; c = t; }
  return ((a * NCODES + b) * NCODES + c) * NCODES + d;
}
function unKey(k: number, out: Int32Array): void {
  out[3] = IDX_CODE[k % NCODES]!;
  k = Math.floor(k / NCODES);
  out[2] = IDX_CODE[k % NCODES]!;
  k = Math.floor(k / NCODES);
  out[1] = IDX_CODE[k % NCODES]!;
  out[0] = IDX_CODE[Math.floor(k / NCODES)]!;
}

/**
 * Full-clearance placement rule from §2 (only 3-card hard 21s, one A+T, one five-card 14): the new flags
 * (bit0 = A+T used, bit1 = five-card 14 used) after placing rank r on a lane holding `code`, or −1 when the placement
 * makes a full clearance impossible (bust, a forbidden clear, or a lane that can no longer become an allowed group).
 */
function structuredPlacement(code: number, r: number, flags: number): number {
  const f = T.flags[code * NUM_RANKS + r]!;
  if (f & F_BUST) return -1;
  const cnt = T.count[code]! + 1;
  const hard = T.hard[code]! + PIP[r]!;
  if (f & F_CLEARS) {
    if (cnt === 3 && hard === 21) return flags; // a 3-card hard 21 (7-7-7 included)
    if (cnt === 2 && hard === 11 && !(flags & 1)) return flags | 1; // the A+T
    if (cnt === 5 && hard === 14 && !(flags & 2)) return flags | 2; // the five-card 14
    return -1;
  }
  if (cnt >= 3) return flags & 2 || hard > 14 - (5 - cnt) ? -1 : flags; // must become the five-card 14
  if (cnt === 2 && hard < 11 && flags & 2) return -1; // can only become a 3-card 21 now, which needs hard ≥ 11
  return flags;
}

/**
 * Perfect-foresight full-clearance test for a KNOWN order of the remaining cards, from a given board: forward DP over
 * sorted lane contents, no STAY, no bust, success iff every lane is empty after the last card (then every card was
 * scored). `structured` prunes with the §2 theorem (structuredPlacement); the plain version (any clear allowed) is the
 * reference — both must agree deck by deck.
 */
function clearanceDP(startCols: ArrayLike<number>, startFlags: number, order: ArrayLike<number>, structured: boolean): { ok: boolean; maxLayer: number } {
  const cols = new Int32Array(4);
  let layer = new Set<number>([structured ? sortedKey(startCols) * 4 + startFlags : sortedKey(startCols)]);
  let maxLayer = 1;
  const n0 = order.length;
  for (let i = 0; i < n0; i++) {
    const r = order[i]!;
    const left = n0 - i - 1; // cards after this one
    const next = new Set<number>();
    for (const key of layer) {
      const flags = structured ? key % 4 : 0;
      unKey(structured ? Math.floor(key / 4) : key, cols);
      for (let t = 0; t < 4; t++) {
        const code = cols[t]!;
        let dup = false;
        for (let p = 0; p < t; p++) if (cols[p] === code) { dup = true; break; }
        if (dup) continue;
        const j = code * NUM_RANKS + r;
        let nf = flags;
        if (structured) {
          nf = structuredPlacement(code, r, flags);
          if (nf < 0) continue;
        } else if (T.flags[j]! & F_BUST) continue;
        cols[t] = T.next[j]!;
        // every non-empty lane needs at least one more card; (structured) at most one ≥ 3-card five-card prefix
        let nonEmpty = 0;
        let big = 0;
        for (let q = 0; q < 4; q++) {
          if (cols[q] !== 0) nonEmpty++;
          if (T.count[cols[q]!]! >= 3) big++;
        }
        if (nonEmpty <= left && (!structured || big <= 1)) next.add(structured ? sortedKey(cols) * 4 + nf : sortedKey(cols));
        cols[t] = code;
      }
    }
    layer = next;
    if (layer.size > maxLayer) maxLayer = layer.size;
    if (layer.size === 0) return { ok: false, maxLayer };
  }
  for (const key of layer) if ((structured ? Math.floor(key / 4) : key) === 0) return { ok: true, maxLayer };
  return { ok: false, maxLayer };
}
const EMPTY4 = [0, 0, 0, 0];
/**
 * Perfect-foresight "nothing left on the table" test (weaker than a full clearance): STAYs allowed (they throw cards
 * away), busts not allowed, success iff every lane is empty after the last card. Depth-first search over (lanes, STAYs
 * left, card index) with a failure memo; returns null when the node budget runs out (undecided).
 */
function zeroStrandedDFS(order: ArrayLike<number>, budget: number): boolean | null {
  const n0 = order.length;
  const cols = new Int32Array(4);
  const failed = new Set<number>();
  let nodes = 0;
  const ABORT_Z = new Error('zero-budget');
  const rec = (i: number, holds: number): boolean => {
    if (i === n0) return cols[0] === 0 && cols[1] === 0 && cols[2] === 0 && cols[3] === 0;
    if (++nodes > budget) throw ABORT_Z;
    const key = (sortedKey(cols) * 3 + holds) * 64 + i;
    if (failed.has(key)) return false;
    const r = order[i]!;
    const left = n0 - i - 1;
    // candidate moves (STAY lane h or none, then place on t), clears first, STAYs last
    const moves: number[] = [];
    for (let h = -1; h < 4; h++) {
      if (h >= 0 && (holds === 0 || cols[h] === 0)) continue;
      for (let t = 0; t < 4; t++) {
        const code = h === t ? 0 : cols[t]!;
        const f = T.flags[code * NUM_RANKS + r]!;
        if (f & F_BUST) continue;
        const pri = (f & F_CLEARS ? 0 : code !== 0 ? 1 : 2) + (h >= 0 ? 3 : 0);
        moves.push(pri * 64 + (h + 1) * 8 + t);
      }
    }
    moves.sort((x, y) => x - y);
    for (const mv of moves) {
      const h = ((mv >> 3) & 7) - 1;
      const t = mv & 7;
      const savedH = h >= 0 ? cols[h]! : 0;
      const savedT = cols[t]!;
      if (h >= 0) cols[h] = 0;
      cols[t] = T.next[cols[t]! * NUM_RANKS + r]!;
      const nh = h >= 0 ? holds - 1 : holds;
      let nonEmpty = 0;
      for (let q = 0; q < 4; q++) if (cols[q] !== 0) nonEmpty++;
      const ok = nonEmpty <= left + Math.min(nh, left) && rec(i + 1, nh);
      cols[t] = savedT;
      if (h >= 0) cols[h] = savedH;
      if (ok) return true;
    }
    failed.add(key);
    return false;
  };
  try {
    return rec(0, RULES.maxHolds);
  } catch (e) {
    if (e !== ABORT_Z) throw e;
    return null;
  }
}
/** Complete (layered) version of zeroStrandedDFS: lane configurations with the most STAYs left dominate. */
function zeroStrandedBFS(order: ArrayLike<number>): { ok: boolean; maxLayer: number } {
  const cols = new Int32Array(4);
  let layer = new Map<number, number>([[sortedKey(EMPTY4), RULES.maxHolds]]);
  let maxLayer = 1;
  const n0 = order.length;
  for (let i = 0; i < n0; i++) {
    const r = order[i]!;
    const left = n0 - i - 1;
    const next = new Map<number, number>();
    for (const [key, holds] of layer) {
      unKey(key, cols);
      for (let h = -1; h < 4; h++) {
        if (h >= 0 && (holds === 0 || cols[h] === 0)) continue;
        const savedH = h >= 0 ? cols[h]! : 0;
        if (h >= 0) cols[h] = 0;
        const nh = h >= 0 ? holds - 1 : holds;
        for (let t = 0; t < 4; t++) {
          const code = cols[t]!;
          const j = code * NUM_RANKS + r;
          if (T.flags[j]! & F_BUST) continue;
          cols[t] = T.next[j]!;
          let nonEmpty = 0;
          for (let q = 0; q < 4; q++) if (cols[q] !== 0) nonEmpty++;
          if (nonEmpty <= left + Math.min(nh, left)) {
            const k2 = sortedKey(cols);
            const prev = next.get(k2);
            if (prev === undefined || nh > prev) next.set(k2, nh);
          }
          cols[t] = code;
        }
        if (h >= 0) cols[h] = savedH;
      }
    }
    layer = next;
    if (layer.size > maxLayer) maxLayer = layer.size;
    if (layer.size === 0) return { ok: false, maxLayer };
  }
  return { ok: layer.has(0), maxLayer };
}
const fullClearancePossible = (order: ArrayLike<number>, structured: boolean) => clearanceDP(EMPTY4, 0, order, structured);

/**
 * An ONLINE full-clearance player (sees one card at a time): among the placements that keep a full clearance possible,
 * it picks the one that is still fully clearable in the most of K sampled futures (uniform arrangements of the known
 * remaining counts – exactly the law of the future by §1; "perfect-information Monte Carlo"). Any online policy's
 * success rate is a LOWER bound on the best achievable online probability. Returns the lane chosen for every card.
 */
function playOnline(order: Uint8Array, K: number, rng: () => number): { ok: boolean; lanes: number[]; failedAt: number } {
  const cols = new Int32Array(4);
  let flags = 0;
  const m = [...FULL];
  const lanes: number[] = [];
  const future = new Uint8Array(DECK_SIZE);
  const cols2 = new Int32Array(4);
  for (let i = 0; i < order.length; i++) {
    const r = order[i]!;
    m[r]!--;
    const left = order.length - i - 1;
    const cands: { t: number; nf: number }[] = [];
    for (let t = 0; t < 4; t++) {
      let dup = false;
      for (let p = 0; p < t; p++) if (cols[p] === cols[t]) { dup = true; break; }
      if (dup) continue;
      const nf = structuredPlacement(cols[t]!, r, flags);
      if (nf < 0) continue;
      cols2.set(cols);
      cols2[t] = T.next[cols[t]! * NUM_RANKS + r]!;
      let nonEmpty = 0;
      let big = 0;
      for (let q = 0; q < 4; q++) {
        if (cols2[q] !== 0) nonEmpty++;
        if (T.count[cols2[q]!]! >= 3) big++;
      }
      if (nonEmpty <= left && big <= 1) cands.push({ t, nf });
    }
    if (cands.length === 0) return { ok: false, lanes, failedAt: i + 1 };
    let best = cands[0]!;
    if (cands.length > 1 && left > 0) {
      // K common sampled futures
      const futures: Uint8Array[] = [];
      for (let k = 0; k < K; k++) {
        let q = 0;
        for (let x = 0; x < NUM_RANKS; x++) for (let c = 0; c < m[x]!; c++) future[q++] = x;
        for (let a = q - 1; a > 0; a--) {
          const b = Math.floor(rng() * (a + 1));
          const tmp = future[a]!;
          future[a] = future[b]!;
          future[b] = tmp;
        }
        futures.push(future.slice(0, q));
      }
      let bestScore = -1;
      for (const c of cands) {
        cols2.set(cols);
        cols2[c.t] = T.next[cols[c.t]! * NUM_RANKS + r]!;
        let score = 0;
        for (const fut of futures) if (clearanceDP(cols2, c.nf, fut, true).ok) score++;
        if (score > bestScore) {
          bestScore = score;
          best = c;
        }
        if (score === K) break;
      }
    }
    lanes.push(best.t);
    cols[best.t] = T.next[cols[best.t]! * NUM_RANKS + r]!;
    flags = best.nf;
  }
  return { ok: cols.every((c) => c === 0), lanes, failedAt: 0 };
}

function section6(): void {
  head('§6 END OF DECK – what must hold for zero stranded cards');
  // (a) no single card clears an empty lane
  let emptyClears = 0;
  for (let r = 0; r < NUM_RANKS; r++) if (T.flags[r]! & (F_CLEARS | F_BUST)) emptyClears++;
  // (b) which non-empty lane codes can be finished by one card, and by which ranks
  let oneAway = 0;
  for (const c of T.reachable) {
    let any = false;
    for (let r = 0; r < NUM_RANKS; r++) {
      const f = T.flags[c * NUM_RANKS + r]!;
      if (f & F_CLEARS && !(f & F_BUST)) any = true;
    }
    if (any) oneAway++;
  }
  // (c) the checksum Q = 3P − 21C: removing c cards of p hard pips from play changes it by 21c − 3p. Enumerate every
  // lane-emptying event (a STAY of any reachable lane content, and every clear or bust a further card can cause) from
  // the reachable lane contents of the column table, deck counts respected, and find the ones that are NOT part of a full
  // clearance yet still map some Q of the set into the set (so the set is a necessary condition only).
  const QSET = [-72, -63, -9, 0];
  interface QEv { what: string; cards: number; hard: number; example: string; dq: number; allowed: boolean }
  const qEvents = new Map<string, QEv>();
  const addEv = (what: string, counts: readonly number[], example: string, allowed: boolean) => {
    let cards = 0;
    let hard = 0;
    for (let q = 0; q < NUM_RANKS; q++) {
      cards += counts[q]!;
      hard += counts[q]! * PIP[q]!;
    }
    const key = `${what}|${cards}|${hard}`;
    if (!qEvents.has(key)) qEvents.set(key, { what, cards, hard, example, dq: 21 * cards - 3 * hard, allowed });
  };
  for (const [code, lists] of LANE_CONTENTS) {
    for (const m of lists) {
      addEv('STAY', m, groupStr(m), false);
      for (let r = 0; r < NUM_RANKS; r++) {
        if (m[r]! >= FULL[r]!) continue;
        const f = T.flags[code * NUM_RANKS + r]!;
        if (!(f & (F_BUST | F_CLEARS))) continue;
        const m2 = [...m];
        m2[r]!++;
        const ex = `${groupStr(m)}+${RANK[r]}`;
        if (f & F_BUST) {
          addEv('bust', m2, ex, false);
          continue;
        }
        const cards = T.count[code]! + 1;
        const hard = T.hard[code]! + PIP[r]!;
        const label = f & F_T521 ? 'five-card 21' : f & F_T5 ? 'five-card <21' : f & F_T777 ? '7-7-7' : `${cards}-card 21`;
        const allowed = (cards === 3 && hard === 21) || (cards === 2 && hard === 11) || (cards === 5 && hard === 14 && !(f & F_T521));
        addEv(`clear ${label}`, m2, ex, allowed);
      }
    }
  }
  const qAll = [...qEvents.values()];
  const allowedDq = [...new Set(qAll.filter((e) => e.allowed).map((e) => e.dq))].sort((a, b) => a - b);
  const qLeaks = qAll.filter((e) => !e.allowed && QSET.some((q) => QSET.includes(q + e.dq)));
  const qTrans = (e: QEv) => QSET.filter((q) => QSET.includes(q + e.dq)).map((q) => `${q}→${q + e.dq}`).join(', ');
  // the reviewer's counterexamples must be among them
  const mustLeak: [string, number, number][] = [
    ['STAY', 1, 7], // a lone 7
    ['STAY', 2, 14], // 7-7, 6-8, 5-9, 4-T
    ['clear five-card <21', 5, 11], // 2-2-2-2-3
    ['clear five-card 21', 5, 11], // A-2-2-3-3
    ['clear five-card <21', 5, 17], // −63 → −9
    ['bust', 4, 28], // 5-5-8 + T
    ['bust', 3, 24], // T-T + 4
  ];
  const leakKeys = new Set(qLeaks.map((e) => `${e.what}|${e.cards}|${e.hard}`));
  const mustLeakOk = mustLeak.every(([w, c, h]) => leakKeys.has(`${w}|${c}|${h}`));
  const qCheckOk = allowedDq.join(',') === '0,9,63' && mustLeakOk;
  // print every such event type, grouped by its ΔQ
  const leakByDq = new Map<number, QEv[]>();
  for (const e of qLeaks) {
    if (!leakByDq.has(e.dq)) leakByDq.set(e.dq, []);
    leakByDq.get(e.dq)!.push(e);
  }
  const whatOrder = (w: string) => (w === 'STAY' ? 0 : w === 'bust' ? 2 : 1);
  const leakLines = [...leakByDq.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([dq, es]) => {
      const list = es
        .slice()
        .sort((a, b) => whatOrder(a.what) - whatOrder(b.what) || a.cards - b.cards || a.hard - b.hard)
        .map((e) => `${e.what} ${e.example} (${e.cards} card${e.cards === 1 ? '' : 's'}, hard ${e.hard})`)
        .join('; ');
      return `        · ΔQ ${dq >= 0 ? '+' : ''}${dq} (${qTrans(es[0]!)}): ${list}`;
    })
    .join('\n');
  console.log(`
  (a) A lane is emptied only by a clear (21 / 5th card), a bust, or a STAY. A STAY is followed by placing the current
      card, and one card never clears or busts an empty lane (checked for all ${NUM_RANKS} ranks: ${emptyClears} do). Hence after the
      LAST card the lane that received it is empty only if that card CLEARED (or busted) a non-empty lane:
        · an all-empty board with one card left ALWAYS strands that card;
        · before the last card at most 1 lane may be non-empty, or 2 if a STAY is left (STAY one, close the other).
  (b) Each card empties at most the lane it lands on, plus one STAY per card. With m non-empty lanes, n cards to come
      (incoming included) and s STAYs left, zero stranded needs  m ≤ n + min(s, n);  without STAYs/busts (every card
      scored) each lane needs ≥ 1 more card:  m ≤ n.  ${oneAway} of the ${T.reachable.length} non-empty lane contents can be closed by a single card.
  (c) Full clearance (all 52 scored) invariants, from §2 — with P = hard pips still in the deck + on the board, C = cards
      still in the deck + on the board, k = clears still to come, α = 1 if the A+T is still to come, φ = 1 if the
      five-card 14 is still to come:   P = 21k − 10α − 7φ   and   C = 3k − α + 2φ.
      Eliminating k: Q = 3P − 21C = −9α − 63φ ∈ {−72, −63, −9, 0}. Q starts at 3·340 − 21·52 = −72. Removing c cards of
      p hard pips from play (by a clear, a STAY or a bust) changes Q by 21c − 3p: a 3-card hard 21 leaves it unchanged,
      the A+T adds 9, the five-card 14 adds 63 (enumerated ΔQ of the allowed clears: {${allowedDq.join(', ')}}). This is a
      NECESSARY condition only — a one-way running check: once Q is anything else, scoring every card has become
      impossible; but staying in the set proves nothing. Of the ${qAll.filter((e) => !e.allowed).length} other lane-emptying event types (STAY / clear / bust
      by cards and hard pips, from every reachable lane content with deck counts respected), ${qLeaks.length} map some Q of the set
      back into the set${mustLeakOk ? '' : ' [EXPECTED COUNTEREXAMPLES MISSING]'}:
${leakLines}`);
  console.log(`  (d) The last card of a full clearance is the closer of its group: the third card of a 3-card 21, the A or T of the A+T,
      or the fifth card of the 14; in A-T-T the Ace must come last.`);

  // verify (c) along the replayed full clearances
  let invOk = true;
  for (const ex of FULL_CLEARANCE_EXAMPLES.length ? FULL_CLEARANCE_EXAMPLES : []) {
    const { order } = playPartition(ex.groups.map((g) => [g]));
    // walk the order again, tracking P, C and the pending specials
    const s = createCompactState(4);
    for (let r = 0; r < NUM_RANKS; r++) s.deck[r] = FULL[r]!;
    s.n = DECK_SIZE;
    s.holds = RULES.maxHolds;
    let k = 17;
    let alpha = 1;
    let phi = 1;
    const lens = [0];
    for (const r of order) {
      s.deck[r]!--;
      s.n--;
      const before = s.cols[0]!;
      compactApply(s, r, -1, 0, CR);
      lens[0]!++;
      if (STEP.scored) {
        k--;
        const cnt = T.count[before]! + 1;
        if (cnt === 2) alpha = 0;
        if (cnt === 5) phi = 0;
        lens[0] = 0;
      }
      let P = 0;
      let C = 0;
      for (let q = 0; q < NUM_RANKS; q++) {
        P += s.deck[q]! * PIP[q]!;
        C += s.deck[q]!;
      }
      P += T.hard[s.cols[0]!]!;
      C += T.count[s.cols[0]!]!;
      if (P !== 21 * k - 10 * alpha - 7 * phi || C !== 3 * k - alpha + 2 * phi || 3 * P - 21 * C !== -9 * alpha - 63 * phi) invOk = false;
    }
  }
  console.log(`      checked after every card of ${FULL_CLEARANCE_EXAMPLES.length} replayed full clearances: ${invOk ? 'invariants hold' : 'VIOLATED'}`);

  // (d) perfect-foresight full clearance on random decks
  const nDecks = Number(arg('clear-decks', QUICK ? '300' : '3000'));
  const nRef = Math.min(nDecks, Number(arg('clear-ref', QUICK ? '30' : '300')));
  const t0 = performance.now();
  let possible = 0;
  let agree = 0;
  let refPossible = 0;
  let maxLayer = 0;
  let maxRefLayer = 0;
  const deck = new Uint8Array(DECK_SIZE);
  const examples: number[] = [];
  const clearable: boolean[] = [];
  for (let g = 0; g < nDecks; g++) {
    trainDeck(g, deck);
    const s = fullClearancePossible(deck, true);
    clearable.push(s.ok);
    maxLayer = Math.max(maxLayer, s.maxLayer);
    if (s.ok) {
      possible++;
      if (examples.length < 5) examples.push(TRAIN_START + g);
    }
    if (g < nRef) {
      const ref = fullClearancePossible(deck, false);
      maxRefLayer = Math.max(maxRefLayer, ref.maxLayer);
      if (ref.ok) refPossible++;
      if (ref.ok === s.ok) agree++;
    }
  }
  const secs = (performance.now() - t0) / 1000;
  const p = possible / nDecks;
  const se = Math.sqrt((p * (1 - p)) / nDecks);
  console.log(`\n  PERFECT FORESIGHT: can the deck be fully cleared if the whole order is known in advance? (${fmt(nDecks)} TRAIN decks, ${secs.toFixed(0)} s)`);
  console.log(`      structured DP (uses the §2 theorem): ${possible} decks possible = ${(100 * p).toFixed(2)} % ± ${(196 * se).toFixed(2)} (95 %), largest layer ${fmt(maxLayer)}`);
  console.log(`      reference DP (plain rules: any clear, no STAY, no bust, all lanes empty at the end) on the first ${nRef}: ${refPossible} possible, agrees on ${agree}/${nRef} decks, largest layer ${fmt(maxRefLayer)}`);
  if (examples.length) console.log(`      fully clearable decks (TRAIN indices): ${examples.join(', ')}`);
  const nZero = Math.min(nDecks, Number(arg('zero-decks', QUICK ? '3' : '10')));
  const t3 = performance.now();
  let zeroOk = 0;
  let zeroUnd = 0;
  let zeroBad = 0;
  let zeroLayer = 0;
  for (let g = 0; g < nZero; g++) {
    trainDeck(g, deck);
    // fast depth-first attempt, the complete layered search when it runs out of budget
    let z = zeroStrandedDFS(deck, Number(arg('zero-budget', '50000')));
    if (z === null) {
      const bfs = zeroStrandedBFS(deck);
      z = bfs.ok;
      zeroUnd++;
      zeroLayer = Math.max(zeroLayer, bfs.maxLayer);
    }
    if (z) zeroOk++;
    else if (clearable[g]) zeroBad++; // a full clearance is also a zero-stranded game: must never happen
  }
  console.log(`      weaker goal "no card left on the table" (STAYs may throw cards away, still no bust), perfect foresight: ${zeroOk} of ${nZero} decks = ${((100 * zeroOk) / nZero).toFixed(1)} % (${((performance.now() - t3) / 1000).toFixed(0)} s; ${zeroUnd} decks needed the complete layered search, largest layer ${fmt(zeroLayer)})`);
  console.log(`  A real player sees one card at a time, so his chance is BELOW these perfect-foresight shares.`);

  // (e) an online player (one card at a time) that only aims at a full clearance
  const nOnline = Math.min(nDecks, Number(arg('online', QUICK ? '40' : '400')));
  const K = Number(arg('pimc', '16'));
  const t2 = performance.now();
  const orng = createRng(99);
  let onlineOk = 0;
  let replayOk = true;
  let failSum = 0;
  let clairOfOnline = 0;
  const scores: number[] = [];
  for (let g = 0; g < nOnline; g++) {
    trainDeck(g, deck);
    if (clearable[g]) clairOfOnline++;
    const res = playOnline(deck, K, orng);
    if (!res.ok) {
      failSum += res.failedAt;
      continue;
    }
    onlineOk++;
    if (!clearable[g]) replayOk = false; // impossible: an online success is a perfect-foresight success
    // replay the online game through the real engine
    const s = createCompactState(4);
    for (let r = 0; r < NUM_RANKS; r++) s.deck[r] = FULL[r]!;
    s.n = DECK_SIZE;
    s.holds = RULES.maxHolds;
    let scoredCards = 0;
    const lens = [0, 0, 0, 0];
    for (let i = 0; i < DECK_SIZE; i++) {
      const r = deck[i]!;
      s.deck[r]!--;
      s.n--;
      const t = res.lanes[i]!;
      lens[t]!++;
      compactApply(s, r, -1, t, CR);
      if (STEP.bust) replayOk = false;
      if (STEP.scored) {
        scoredCards += lens[t]!;
        lens[t] = 0;
      }
    }
    if (scoredCards !== DECK_SIZE || s.cols.some((c) => c !== 0)) replayOk = false;
    scores.push(s.score);
  }
  const wilson = (x: number, n: number) => {
    const z = 1.96;
    const ph = x / n;
    const c = (ph + (z * z) / (2 * n)) / (1 + (z * z) / n);
    const h = (z * Math.sqrt((ph * (1 - ph)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n);
    return [Math.max(0, c - h), Math.min(1, c + h)] as const;
  };
  const [wl, wh] = wilson(onlineOk, nOnline);
  console.log(`\n  ONLINE (one card at a time, no foresight): a player that ONLY aims at scoring every card, choosing each placement by`);
  console.log(`  ${K} sampled futures (exact law of the future by §1) — ${fmt(nOnline)} TRAIN decks, ${((performance.now() - t2) / 1000).toFixed(0)} s:`);
  console.log(`      fully cleared ${onlineOk} of ${nOnline} decks = ${((100 * onlineOk) / nOnline).toFixed(1)} % (95 % CI ${(100 * wl).toFixed(1)}–${(100 * wh).toFixed(1)} %); ${clairOfOnline} of the same decks were clearable with perfect foresight`);
  console.log(`      failed games got stuck after card ${onlineOk < nOnline ? (failSum / (nOnline - onlineOk)).toFixed(1) : '–'} on average; successful games replayed through compactApply: ${replayOk ? 'all 52 cards scored, 0 busts' : 'MISMATCH'}${scores.length ? `, scores ${scores.map((x) => fmt(x)).join(' / ')}` : ''}`);
  console.log(`  (this player ignores points: it never STAYs, never takes a five-card 21 or a 4-card 21, and gives up nothing for streaks)`);
  console.log(`  This heuristic's rate is a LOWER bound on the best achievable online rate, not the optimum; the optimal online chance`);
  console.log(`  of a full clearance lies between it and the perfect-foresight share above and was not computed here.`);
  fact(
    '6',
    'Zero stranded needs the last card to close a non-empty lane (one card never clears an empty lane), m ≤ n + min(s, n) lanes vs cards/STAYs, and for a full clearance the checksum 3P − 21C (pips/cards not yet scored) ∈ {−72, −63, −9, 0} (a NECESSARY condition only: leaving the set proves a full clearance impossible, but some STAYs, busts and other clears keep Q in the set); even with the whole order known in advance only this share of decks can be fully cleared',
    `${(100 * p).toFixed(2)} % of ${fmt(nDecks)} decks fully clearable with perfect foresight (95 % CI ±${(196 * se).toFixed(2)} pts); an online full-clearance-only heuristic player (a lower bound, not the optimal online rate) managed ${onlineOk}/${nOnline} (${((100 * onlineOk) / nOnline).toFixed(1)} %, 95 % CI ${(100 * wl).toFixed(1)}–${(100 * wh).toFixed(1)} %); "nothing left on the table" with STAYs, perfect foresight: ${zeroOk}/${nZero}`,
    `column-table check (0 ranks clear an empty lane), invariant replay, checksum event enumeration (allowed ΔQ {${allowedDq.join(', ')}}; ${qLeaks.length} of ${qAll.filter((e) => !e.allowed).length} other event types keep Q in the set, the 7 known counterexamples ${mustLeakOk ? 'all found' : 'NOT all found'}), forward DP per deck cross-checked against an unpruned reference DP on ${nRef} decks (${agree}/${nRef} agree), online PIMC player (${K} futures/decision) replayed through compactApply — \`npx tsx scripts/deckMath.ts --sections 6\``,
    emptyClears === 0 && invOk && qCheckOk && agree === nRef && replayOk && zeroBad === 0,
  );
}

// ---------------------------------------------------------------------------------------------------------------
// §7 EXACT SOLVABILITY
// ---------------------------------------------------------------------------------------------------------------

function section7(): void {
  head('§7 EXACT SOLVABILITY – the whole game as a finite-horizon MDP');
  console.log(`
  State before a card is revealed: x = (L, m, s, b, t) — L the multiset of the 4 lane codes, m the remaining counts
  (n = Σ m), s STAYs left, b busts used (< 3), t the streak (what the bonus table can still distinguish). By §1 the
  next card is r with probability m_r/n whatever the history, so x is a sufficient state and, with values measured as
  FUTURE points (the banked score is additive):

      V(L, m, s, b, t) = Σ_r (m_r / n) · max_{a ∈ A(L, r, s)} [ R(L, r, a, t, b) + 1{game continues} · V(L', m − e_r, s', b', t') ]

  A(L, r, s) = place r on one of the (distinct) lanes, or STAY a non-empty lane (s ≥ 1) then place; R = hand points
  + streak bonus (+1,000 Perfect on the 52nd card if b = 0); a 3rd bust ends the game (V = 0); V(·, 0, ·) = 0.
  The optimal expected score is V(empty, full deck, 2, 0, 0).`);

  const R = T.reachable.length + 1;
  const lanesMultisets = binom(R + 3, 4);
  let deckVectors = 1;
  for (const c of FULL) deckVectors *= c + 1;
  const sbt = (RULES.maxHolds + 1) * RULES.maxLives * (RULES.streakBonusTable.length + 1);
  console.log(`\n  lane codes (column table: reachable non-empty + empty) = ${R}; multisets of 4 lanes = C(${R}+3, 4) = ${fmt(lanesMultisets)}`);
  console.log(`  remaining-deck vectors Π(c_r + 1) = 5^9 · 17 = ${fmt(deckVectors)}; (STAYs, busts, streak) combinations ≤ 3 · 3 · 5 = ${sbt}`);
  console.log(`  crude product bound: ${sci(lanesMultisets * deckVectors * sbt)} states`);

  // deck vectors per level
  const perLevel = new Float64Array(DECK_SIZE + 1);
  const rec = (r: number, n: number) => {
    if (r === NUM_RANKS) {
      perLevel[n]!++;
      return;
    }
    for (let d = 0; d <= FULL[r]!; d++) rec(r + 1, n + d);
  };
  rec(0, 0);

  // ---- exact forward BFS of the first levels (ground truth for the reachability predicate below) -------------------
  const bfsLevels = Number(arg('bfs-levels', QUICK ? '4' : '5'));
  const radix: number[] = [];
  let acc = 1;
  for (const c of FULL) {
    radix.push(acc);
    acc *= c + 1;
  }
  const NT = RULES.streakBonusTable.length + 1; // streak 0..4 (a 5th consecutive clear is impossible with 4 lanes)
  type St = { cols: Int32Array; m: Int32Array; s: number; b: number; t: number };
  const keyOf = (x: St) => {
    const v = Array.from(x.cols, (c) => CODE_IDX[c]!).sort((a, b) => a - b);
    const li = v[0]! + binom(v[1]! + 1, 2) + binom(v[2]! + 2, 3) + binom(v[3]! + 3, 4); // combinatorial rank of the multiset
    let mi = 0;
    for (let r = 0; r < NUM_RANKS; r++) mi += x.m[r]! * radix[r]!;
    return (li * deckVectors + mi) * sbt + (x.s * RULES.maxLives + x.b) * NT + Math.min(x.t, NT - 1);
  };
  const decode = (key: number): St => {
    const tIdx = key % sbt;
    const rest = Math.floor(key / sbt);
    const mi = rest % deckVectors;
    let rem = Math.floor(rest / deckVectors);
    const v = [0, 0, 0, 0];
    for (let j = 3; j >= 0; j--) {
      let d = 0;
      while (binom(d + 1 + j, j + 1) <= rem) d++;
      v[j] = d;
      rem -= binom(d + j, j + 1);
    }
    const m = new Int32Array(NUM_RANKS);
    let x = mi;
    for (let r = 0; r < NUM_RANKS; r++) {
      m[r] = x % (FULL[r]! + 1);
      x = Math.floor(x / (FULL[r]! + 1));
    }
    return { cols: Int32Array.from(v.map((i) => IDX_CODE[i]!)), m, s: Math.floor(tIdx / (RULES.maxLives * NT)), b: Math.floor(tIdx / NT) % RULES.maxLives, t: tIdx % NT };
  };
  const t1 = performance.now();
  const start: St = { cols: new Int32Array(4), m: Int32Array.from(FULL), s: RULES.maxHolds, b: 0, t: 0 };
  if (decode(keyOf(start)).s !== start.s) throw new Error('state key round trip failed');
  let layer = new Set<number>([keyOf(start)]);
  const bfsLayers: Set<number>[] = [layer];
  const bfsRows: string[] = [];
  const cs = createCompactState(4);
  for (let k = 1; k <= bfsLevels; k++) {
    const next = new Set<number>();
    const pairs = new Set<number>();
    for (const key of layer) {
      const x = decode(key);
      for (let r = 0; r < NUM_RANKS; r++) {
        if (x.m[r] === 0) continue;
        // every legal move: plain plays and every STAY h + target t
        const moves: [number, number][] = [];
        for (let t = 0; t < 4; t++) moves.push([-1, t]);
        if (x.s > 0) for (let h = 0; h < 4; h++) if (x.cols[h] !== 0) for (let t = 0; t < 4; t++) moves.push([h, t]);
        for (const [h, t] of moves) {
          cs.cols.set(x.cols);
          cs.deck.set(x.m);
          cs.deck[r]!--;
          cs.n = DECK_SIZE - k;
          cs.holds = x.s;
          cs.holdsUsed = RULES.maxHolds - x.s;
          cs.busts = x.b;
          cs.streak = x.t;
          cs.score = 0;
          compactApply(cs, r, h, t, CR);
          if (STEP.gameOver) continue;
          const ky = keyOf({ cols: cs.cols, m: cs.deck, s: cs.holds, b: cs.busts, t: cs.streak });
          next.add(ky);
          pairs.add(Math.floor(ky / sbt));
        }
      }
    }
    layer = next;
    bfsLayers.push(layer);
    bfsRows.push(`k=${k} dealt (n=${DECK_SIZE - k}): ${fmt(layer.size).padStart(10)} states  (${fmt(pairs.size)} distinct (L, m))`);
  }
  console.log(`\n  EXACT forward BFS from the start (every card, every legal move incl. all STAY/target pairs and busts; ${((performance.now() - t1) / 1000).toFixed(0)} s):`);
  console.log(`      ${bfsRows.join('\n      ')}`);

  // ---- reachability predicate ---------------------------------------------------------------------------------------
  // A state (L, m, s, b, t) with k = 52 − n cards dealt is reachable iff the DEALT multiset E = full − m splits into
  //   · the current lane contents (each a valid content of its lane code),
  //   · exactly (2 − s) STAY groups (valid lane contents), exactly b bust groups (valid content + one busting card),
  //   · any number of clear groups, at least t of them (the last t placements cleared lanes that are empty now: t ≤ #empty),
  //   · and if the board is empty with t = 0, at least one bust (the last event),
  // because any such split can be dealt in a suitable order (group by group through one free lane, the final contents
  // last, the t closing cards back to back). Checked against the BFS below, then used by uniform sampling.
  const contentSet = new Map<string, number[]>();
  for (const lists of LANE_CONTENTS.values()) for (const c of lists) contentSet.set(c.join(','), c);
  const bustSet = new Map<string, number[]>();
  for (const [code, lists] of LANE_CONTENTS)
    for (let r = 0; r < NUM_RANKS; r++)
      if (T.flags[code * NUM_RANKS + r]! & F_BUST)
        for (const c of lists) {
          const bg = [...c];
          bg[r]!++;
          if (bg[r]! <= FULL[r]!) bustSet.set(bg.join(','), bg);
        }
  const topOf = (c: readonly number[]) => {
    for (let r = NUM_RANKS - 1; r >= 0; r--) if (c[r]! > 0) return r;
    return -1;
  };
  const byTopK: { c: readonly number[]; kind: 0 | 1 | 2 }[][] = Array.from({ length: NUM_RANKS }, () => []);
  for (const g of GROUPS) byTopK[topOf(g.counts)]!.push({ c: g.counts, kind: 0 });
  for (const c of contentSet.values()) byTopK[topOf(c)]!.push({ c, kind: 1 });
  for (const c of bustSet.values()) byTopK[topOf(c)]!.push({ c, kind: 2 });
  const UNDECIDED = new Error('budget');
  const NODE_BUDGET = Number(arg('node-budget', '100000'));
  let budget = 0;
  const failMemo = new Set<string>();
  const disposable = (X: number[], st: number, bu: number, cl: number): boolean => {
    if (--budget < 0) throw UNDECIDED;
    const top = topOf(X);
    if (top < 0) return st === 0 && bu === 0 && cl <= 0;
    const key = `${X.join(',')}|${st}${bu}${Math.max(0, cl)}`;
    if (failMemo.has(key)) return false;
    for (const g of byTopK[top]!) {
      if ((g.kind === 1 && st === 0) || (g.kind === 2 && bu === 0)) continue;
      let fits = true;
      for (let r = 0; r <= top; r++) if (g.c[r]! > X[r]!) { fits = false; break; }
      if (!fits) continue;
      for (let r = 0; r <= top; r++) X[r]! -= g.c[r]!;
      const ok = disposable(X, st - (g.kind === 1 ? 1 : 0), bu - (g.kind === 2 ? 1 : 0), cl - (g.kind === 0 ? 1 : 0));
      for (let r = 0; r <= top; r++) X[r]! += g.c[r]!;
      if (ok) return true;
    }
    if (failMemo.size > 3_000_000) failMemo.clear();
    failMemo.add(key);
    return false;
  };
  /** true / false, or null when the search budget ran out (undecided). */
  const reachable = (cols: ArrayLike<number>, m: ArrayLike<number>, s: number, b: number, t: number): boolean | null => {
    const nonEmpty = Array.from(cols).filter((c) => c !== 0).sort((x, y) => x - y);
    if (t > 4 - nonEmpty.length) return false;
    // an empty board with streak 0 after ≥ 1 card: the last event was a bust (a clear would leave streak ≥ 1, any other
    // placement leaves its card on the board)
    if (nonEmpty.length === 0 && t === 0 && b === 0) return false;
    const X = FULL.map((c, r) => c - m[r]!);
    budget = NODE_BUDGET;
    const recL = (i: number): boolean => {
      if (i === nonEmpty.length) return disposable(X, RULES.maxHolds - s, b, t);
      for (const cand of LANE_CONTENTS.get(nonEmpty[i]!)!) {
        let fits = true;
        for (let r = 0; r < NUM_RANKS; r++) if (cand[r]! > X[r]!) { fits = false; break; }
        if (!fits) continue;
        for (let r = 0; r < NUM_RANKS; r++) X[r]! -= cand[r]!;
        const ok = recL(i + 1);
        for (let r = 0; r < NUM_RANKS; r++) X[r]! += cand[r]!;
        if (ok) return true;
      }
      return false;
    };
    try {
      return recL(0);
    } catch (e) {
      if (e !== UNDECIDED) throw e;
      return null;
    }
  };

  // validate the predicate against the BFS: every BFS state must be reachable; random one-field mutations of BFS states
  // (lane code, STAYs, busts, streak) must be reachable exactly when they are in the BFS layer
  const vr = createRng(4242);
  let vPos = 0;
  let vNeg = 0;
  let vBad = 0;
  let vUnd = 0;
  let vNegIn = 0;
  for (let k = 1; k <= bfsLevels; k++) {
    const keys = [...bfsLayers[k]!];
    const tests = Math.min(keys.length, QUICK ? 300 : 1500);
    for (let i = 0; i < tests; i++) {
      const x = decode(keys[Math.floor(vr() * keys.length)]!);
      const inSet = reachable(x.cols, x.m, x.s, x.b, x.t);
      if (inSet === null) vUnd++;
      else if (!inSet) vBad++;
      vPos++;
      // mutation
      const y: St = { cols: Int32Array.from(x.cols), m: x.m, s: x.s, b: x.b, t: x.t };
      const which = Math.floor(vr() * 4);
      if (which === 0) y.cols[Math.floor(vr() * 4)] = IDX_CODE[Math.floor(vr() * NCODES)]!;
      else if (which === 1) y.s = Math.floor(vr() * (RULES.maxHolds + 1));
      else if (which === 2) y.b = Math.floor(vr() * RULES.maxLives);
      else y.t = Math.floor(vr() * NT);
      const truth = bfsLayers[k]!.has(keyOf(y));
      if (truth) vNegIn++;
      const pred = reachable(y.cols, y.m, y.s, y.b, y.t);
      if (pred === null) vUnd++;
      else if (pred !== truth) {
        vBad++;
        if (vBad <= 3) console.log(`      disagreement k=${k}: lanes ${Array.from(y.cols)} m ${Array.from(y.m)} s ${y.s} b ${y.b} t ${y.t} · BFS ${truth} · predicate ${pred}`);
      }
      vNeg++;
    }
  }
  console.log(`  reachability predicate vs exact BFS (k ≤ ${bfsLevels}): ${fmt(vPos)} BFS states + ${fmt(vNeg)} mutated states (${fmt(vNegIn)} of them reachable) tested → ${vBad} disagreements, ${vUnd} undecided`);

  // uniform sampling of (L, m, s, b, t) per level
  const ways: Float64Array[] = Array.from({ length: NUM_RANKS + 1 }, () => new Float64Array(DECK_SIZE + 1));
  ways[NUM_RANKS]![0] = 1;
  for (let r = NUM_RANKS - 1; r >= 0; r--) for (let n = 0; n <= DECK_SIZE; n++) for (let d = 0; d <= FULL[r]! && d <= n; d++) ways[r]![n]! += ways[r + 1]![n - d]!;
  const rng = createRng(777);
  const sampleDeck = (n: number): number[] => {
    const m: number[] = [];
    let left = n;
    for (let r = 0; r < NUM_RANKS; r++) {
      let u = rng() * ways[r]![left]!;
      let d = 0;
      for (; d <= FULL[r]!; d++) {
        const w = ways[r + 1]![left - d] ?? 0;
        if (u < w) break;
        u -= w;
      }
      m.push(d);
      left -= d;
    }
    return m;
  };
  const sampleLanes = (): number[] => {
    for (;;) {
      const c = [0, 0, 0, 0].map(() => IDX_CODE[Math.floor(rng() * R)]!).sort((a, b) => a - b);
      // i.i.d. codes hit a multiset with probability ∝ its number of orderings; accepting with 1/orderings makes it uniform
      let perms = 24;
      let run = 1;
      for (let i = 1; i <= 4; i++) {
        if (i < 4 && c[i] === c[i - 1]) run++;
        else {
          for (let f = 2; f <= run; f++) perms /= f;
          run = 1;
        }
      }
      if (rng() * perms < 1) return c;
    }
  };
  const samples = Number(arg('samples', QUICK ? '300' : '2000'));
  const levels = [48, 44, 40, 36, 32, 28, 24, 20, 16, 12, 8, 4];
  const estLo = new Map<number, number>();
  const estHi = new Map<number, number>();
  const t0 = performance.now();
  console.log(`\n  reachable states per level n (cards left), estimated from ${fmt(samples)} uniform samples of (L, m, s, b, t) per level:`);
  console.log(`      n   deck vectors   space at level   reachable share (undecided)   est. reachable states`);
  for (const n of levels) {
    let ok = 0;
    let und = 0;
    for (let i = 0; i < samples; i++) {
      const res = reachable(sampleLanes(), sampleDeck(n), Math.floor(rng() * (RULES.maxHolds + 1)), Math.floor(rng() * RULES.maxLives), Math.floor(rng() * NT));
      if (res === null) und++;
      else if (res) ok++;
    }
    const space = lanesMultisets * perLevel[n]! * sbt;
    estLo.set(n, (ok / samples) * space);
    estHi.set(n, ((ok + und) / samples) * space);
    console.log(`     ${String(n).padStart(2)}   ${fmt(perLevel[n]!).padStart(12)}   ${sci(space).padStart(14)}   ${(100 * (ok / samples)).toFixed(2).padStart(8)} % (${(100 * (und / samples)).toFixed(2)} %)         ${sci(estLo.get(n)!)}${und ? ` – ${sci(estHi.get(n)!)}` : ''}`);
  }
  // integrate over all levels: interpolate the reachable SHARE linearly between sampled levels
  let total = 0;
  let totalHi = 0;
  let peak = 0;
  let peakN = 0;
  for (let n = 1; n <= DECK_SIZE; n++) {
    const space = lanesMultisets * perLevel[n]! * sbt;
    const shareAt = (est: Map<number, number>, L: number) => est.get(L)! / (lanesMultisets * perLevel[L]! * sbt);
    let lo = levels[levels.length - 1]!;
    let hi = levels[0]!;
    for (const L of levels) {
      if (L <= n && L > lo) lo = L;
      if (L >= n && L < hi) hi = L;
    }
    const interp = (est: Map<number, number>) => {
      const a = shareAt(est, lo);
      const b = shareAt(est, hi);
      return n <= lo ? a : n >= hi ? (n > levels[0]! ? 0 : b) : a + ((b - a) * (n - lo)) / (hi - lo);
    };
    const e = interp(estLo) * space;
    total += e;
    totalHi += interp(estHi) * space;
    if (e > peak) {
      peak = e;
      peakN = n;
    }
  }
  console.log(`      (${((performance.now() - t0) / 1000).toFixed(0)} s) Σ over all levels ≈ ${sci(total)}${totalHi > total * 1.001 ? ` – ${sci(totalHi)}` : ''} reachable states, largest level ≈ ${sci(peak)} at n ≈ ${peakN}`);
  console.log(`      (levels with ≤ 5 cards dealt are exact above and negligible; the uniform sample cannot resolve shares < 1/${samples} at n = 44–48)`);

  // endgame solver growth on production trajectories
  const games = Number(arg('endgame-games', QUICK ? '3' : '6'));
  const maxN = Number(arg('endgame-max', QUICK ? '10' : '12'));
  const minN = 6;
  console.log(`\n  EXACT ENDGAME SOLVER (src/engine/endgameSolver.ts, cold memo 2^24 entries, stateValue = the chance node before the next card)`);
  console.log(`  on positions of ${games} production-engine ('optimal') games, TRAIN decks ${fmt(TRAIN_START)}+, taken at n = ${minN}…${maxN} cards left:`);
  // imported lazily: the production chooser loads the value models
  return void endgameGrowth(games, minN, maxN, total, peak);
}

async function endgameGrowth(games: number, minN: number, maxN: number, stateEstimate: number, peakEstimate: number): Promise<void> {
  const { chooserFor, engineSpec } = await import('./engines');
  const { resetCompactForNewGame } = await import('../src/engine/simulator');
  const { choose } = chooserFor(engineSpec('optimal'));
  const pos = new Map<number, CompactState[]>();
  const tPlay = performance.now();
  for (let g = 0; g < games; g++) {
    const s = createCompactState(4);
    const order = trainDeck(g);
    resetCompactForNewGame(s, RULES);
    for (let i = 0; i < order.length; i++) {
      if (s.n >= minN && s.n <= maxN) {
        const c = createCompactState(4);
        copyCompact(s, c);
        if (!pos.has(s.n)) pos.set(s.n, []);
        pos.get(s.n)!.push(c);
      }
      if (s.n <= minN) break;
      const r = order[i]!;
      s.deck[r]!--;
      s.n--;
      const m = choose(s, r);
      compactApply(s, r, moveHold(m), moveTarget(m), CR);
      if (STEP.gameOver) break;
    }
  }
  console.log(`      (${((performance.now() - tPlay) / 1000).toFixed(0)} s to play the trajectories)`);
  const solver = new EndgameSolver(CR, { memoSizeLog2: 24 });
  const pts: { n: number; ex: number; ms: number }[] = [];
  const tSolve = performance.now();
  for (let n = minN; n <= maxN; n++) {
    const list = pos.get(n) ?? [];
    const exs: number[] = [];
    const mss: number[] = [];
    for (const p of list) {
      solver.clearMemo();
      const t0 = performance.now();
      solver.stateValue(p);
      const ms = performance.now() - t0;
      const ex = (solver as unknown as { expanded: number }).expanded;
      exs.push(ex);
      mss.push(ms);
      pts.push({ n, ex, ms });
    }
    const gm = (xs: number[]) => Math.exp(xs.reduce((a, b) => a + Math.log(Math.max(1, b)), 0) / Math.max(1, xs.length));
    console.log(`      n=${String(n).padStart(2)}: ${list.length} positions · states expanded geo-mean ${fmt(gm(exs)).padStart(10)} (max ${fmt(Math.max(...exs)).padStart(10)}) · time geo-mean ${fmt(gm(mss), 1).padStart(8)} ms (max ${fmt(Math.max(...mss)).padStart(6)} ms)`);
  }
  // least squares fit of ln(expanded) = a + b·n
  const xs = pts.map((p) => p.n);
  const ys = pts.map((p) => Math.log(Math.max(1, p.ex)));
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < xs.length; i++) {
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    sxx += (xs[i]! - mx) ** 2;
  }
  const b = sxy / sxx;
  const a = my - b * mx;
  const growth = Math.exp(b);
  const usPerState = (pts.reduce((s, p) => s + p.ms, 0) * 1000) / pts.reduce((s, p) => s + p.ex, 0);
  const ex52 = Math.exp(a + b * 52);
  const years = (x: number) => (x * usPerState) / 1e6 / 3600 / 24 / 365;
  const bytesPerEntry = 24; // the solver's memo stride: key A, key B, value (Float64 each)
  console.log(`      (${((performance.now() - tSolve) / 1000).toFixed(0)} s) fit ln(states) = ${a.toFixed(2)} + ${b.toFixed(3)}·n  ⇒ ×${growth.toFixed(2)} per extra card; ${usPerState.toFixed(2)} µs per expanded state`);
  console.log(`      naive extrapolation to n = 52: ${sci(ex52)} expanded states (${sci(years(ex52))} CPU-years) — exceeds the whole state space, so the`);
  console.log(`      growth must saturate; the binding estimate is the state count: ≈ ${sci(stateEstimate)} states (peak level ≈ ${sci(peakEstimate)})`);
  console.log(`      → ${sci(years(stateEstimate))} CPU-years at the measured ${usPerState.toFixed(2)} µs/state and ${sci(stateEstimate * bytesPerEntry)} bytes of memo (${sci((peakEstimate * 2 * bytesPerEntry) / 1e12)} TB for two adjacent levels alone).`);
  const feasible = stateEstimate * bytesPerEntry < 1e10;
  fact(
    '7',
    'The game is a finite-horizon MDP with sufficient state (lane multiset, remaining counts, STAYs, busts, streak) and an exact Bellman equation, but a full exact solve from 52 cards is NOT feasible: the reachable state space and the measured solver growth are far beyond this machine',
    `${T.reachable.length + 1} lane codes, ${fmt(binom(T.reachable.length + 4, 4))} lane multisets, ${fmt(33203125)} deck vectors; ≈ ${sci(stateEstimate)} reachable states; solver ×${growth.toFixed(2)}/card (n = ${minN}…${maxN}); ≈ ${sci(years(stateEstimate))} CPU-years and ${sci(stateEstimate * bytesPerEntry)} B memo`,
    `column table count, exact deck-vector enumeration, realizability sampling, exact BFS of the first levels, cold EndgameSolver.stateValue on ${pts.length} production positions — \`npx tsx scripts/deckMath.ts --sections 7\``,
    !feasible,
  );
  finish();
}

// ---------------------------------------------------------------------------------------------------------------

function finish(): void {
  head('SUMMARY');
  for (const f of FACTS) console.log(f);
  console.log(checksFailed === 0 ? '\nall checks passed' : `\n${checksFailed} CHECK(S) FAILED`);
  if (checksFailed > 0) process.exitCode = 1;
}

console.log(`deck ${FULL.join(',')} (A..9, T) · ${DECK_SIZE} cards · hard pip sum ${HARD_PIPS} · ${GROUPS.length} clear groups · ${T.reachable.length} non-empty lane codes`);
if (SECTIONS.has(1)) section1();
if (SECTIONS.has(2) || SECTIONS.has(6)) section2();
if (SECTIONS.has(3)) section3();
if (SECTIONS.has(4)) section4();
if (SECTIONS.has(5)) section5();
if (SECTIONS.has(6)) section6();
if (SECTIONS.has(7)) section7();
else finish();
