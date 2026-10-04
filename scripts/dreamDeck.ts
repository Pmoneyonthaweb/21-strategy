/**
 * THE DREAM GAME – if you could choose the ORDER of all 52 cards AND every placement, what is the highest score the
 * rules allow, and what does that game look like?
 *
 * This file is the TypeScript half of an exact three-step proof (the integer programme is scripts/dreamDeck.py):
 *
 *   npx tsx scripts/dreamDeck.ts groups [--out FILE]
 *       Enumerates, from the generated column table (src/engine/columnTable.ts, i.e. from the rules), every CLEAR GROUP
 *       (multiset of ranks a lane holds at the moment it clears, with one legal order, kind, base points, hard pips,
 *       aces, tens), every NON-CLEARING LANE CONTENT (multisets a lane can hold without having cleared or busted – the
 *       only things that can be stranded at the end of the game or thrown away by a STAY) and every BUST GROUP
 *       (non-clearing content + the card that busts it). Prints JSON (or writes it to --out).
 *
 *   python3 scripts/dreamDeck.py
 *       Solves the exact integer programme over those groups (scipy.optimize.milp / HiGHS) for every variant and writes
 *       sim-results/dream/dream-deck.json.
 *
 *   npx tsx scripts/dreamDeck.ts witness [--json sim-results/dream/dream-deck.json] [--variant a]
 *       Builds an explicit 52-card order + lane choice from the optimal plan of each variant (build phases, fire
 *       phases, STAYs of dump lanes, end-of-game dump lanes), REPLAYS it through compactApply (src/engine/compactGame.ts)
 *       AND independently through gameEngine.applyCard (src/engine/gameEngine.ts) – both must give exactly the ILP
 *       optimum with all 52 cards placed – prints the game as a table and stores the witnesses in the JSON.
 *
 * The functions are exported (no top-level side effects unless run as a script) so src/tests/dreamDeck.test.ts can
 * re-run the enumeration, the witness construction and both replays.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CardMove, GameState } from '../src/types/game';
import { GAME_RULES, type GameRules } from '../src/config/gameRules';
import { RANK_VALUES, rankAt, rankLabel } from '../src/engine/cards';
import { F_BUST, F_CLEARS, F_T5, F_T521, F_T777, getColumnTable, RANK_STRIDE } from '../src/engine/columnTable'
import { STEP, compactApply, createCompactState, getCompactRules } from '../src/engine/compactGame';
import { applyCard, createInitialState } from '../src/engine/gameEngine';
/** Triumph's rank count (the tests/scripts in this file are Triumph-only); RANK_STRIDE is the table stride. */
const NR = GAME_RULES.deckComposition.length;

// ---------------------------------------------------------------------------------------------------------------
// Enumeration
// ---------------------------------------------------------------------------------------------------------------

/** BJ = the 2-card A+T; 21x3 / 21x4 = three- / four-card 21 (hard, or soft with one Ace as 11); 777; 5 = five cards under 21; 521 = five-card 21. */
export type GroupKind = 'BJ' | '21x3' | '21x4' | '777' | '5' | '521';
export const GROUP_KINDS: readonly GroupKind[] = ['BJ', '21x3', '21x4', '777', '5', '521'];

export interface ClearGroup {
  /** counts.join(',') – the multiset identity. */
  readonly key: string;
  /** Copies of each rank (A,2..9,T). */
  readonly counts: readonly number[];
  readonly size: number;
  /** Hard pip total (A = 1). */
  readonly hard: number;
  readonly aces: number;
  readonly tens: number;
  readonly kind: GroupKind;
  /** 21 reached with an Ace counted as 11 (hard total 11). */
  readonly soft: boolean;
  /** Base points of the clear (before streak bonus), read from the column table. */
  readonly base: number;
  /** One order (rank indices) in which a lane receiving exactly these cards clears on the last card and not earlier. */
  readonly order: readonly number[];
  /** Human label of `order`, e.g. "T-T-A". */
  readonly label: string;
}

export interface LaneContent {
  readonly key: string;
  readonly counts: readonly number[];
  readonly size: number;
  readonly hard: number;
  readonly hasAce: boolean;
  /** One order in which a lane receiving these cards never clears or busts. */
  readonly order: readonly number[];
  readonly label: string;
}

export interface BustGroup {
  readonly key: string;
  readonly counts: readonly number[];
  readonly size: number;
  readonly hard: number;
  /** One order: every card but the last is a non-clearing placement, the last one busts. */
  readonly order: readonly number[];
  readonly label: string;
}

export interface DreamGroups {
  readonly deck: readonly number[];
  readonly rules: {
    readonly columnCount: number;
    readonly maxHolds: number;
    readonly maxLives: number;
    readonly perfectDeckBonus: number;
    readonly streakBonusTable: readonly number[];
    readonly score21: number;
    readonly scoreThreeSevens: number;
    readonly scoreFiveCard: number;
    readonly scoreFiveCard21: number;
  };
  readonly groups: readonly ClearGroup[];
  readonly laneContents: readonly LaneContent[];
  readonly bustGroups: readonly BustGroup[];
}

const RANK_CHARS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'];
export const labelOf = (order: readonly number[]): string => order.map((r) => RANK_CHARS[r]!).join('-');

/**
 * Deal EVERY rank sequence (bounded by the deck's copies) into an empty lane through the column table. A sequence that
 * clears is a clear group, one that busts is a bust group, and every intermediate state is a non-clearing lane content.
 * Multisets are recorded once (first order found) – the order is only needed as a witness of legality.
 */
export function enumerateDreamGroups(rules: GameRules = GAME_RULES): DreamGroups {
  const T = getColumnTable(rules);
  const deck = [...rules.deckComposition];
  const groups = new Map<string, ClearGroup>();
  const lanes = new Map<string, LaneContent>();
  const busts = new Map<string, BustGroup>();
  const seq: number[] = [];
  const cnt = new Array<number>(NR).fill(0);
  const hardOf = () => cnt.reduce((acc, c, r) => acc + c * RANK_VALUES[r]!, 0);
  const dfs = (code: number): void => {
    if (seq.length > 8) throw new Error('lane deeper than 8 cards – the column table should have cleared or busted');
    for (let r = 0; r < NR; r++) {
      if (cnt[r]! >= deck[r]!) continue;
      const i = code * RANK_STRIDE + r;
      const f = T.flags[i]!;
      seq.push(r);
      cnt[r]!++;
      const key = cnt.join(',');
      if (f & F_BUST) {
        if (!busts.has(key)) busts.set(key, { key, counts: [...cnt], size: seq.length, hard: hardOf(), order: [...seq], label: labelOf(seq) });
      } else if (f & F_CLEARS) {
        if (!groups.has(key)) {
          const hard = hardOf();
          let kind: GroupKind;
          if (f & F_T521) kind = '521';
          else if (f & F_T5) kind = '5';
          else if (f & F_T777) kind = '777';
          else if (seq.length === 2) kind = 'BJ';
          else if (seq.length === 3) kind = '21x3';
          else if (seq.length === 4) kind = '21x4';
          else throw new Error(`unexpected clear of ${seq.length} cards without a five-card flag: ${labelOf(seq)}`);
          groups.set(key, {
            key,
            counts: [...cnt],
            size: seq.length,
            hard,
            aces: cnt[0]!,
            tens: cnt[NR - 1]!,
            kind,
            soft: hard === 11 && cnt[0]! > 0 && kind !== '5',
            base: T.points[i]!,
            order: [...seq],
            label: labelOf(seq),
          });
        }
      } else {
        if (!lanes.has(key)) lanes.set(key, { key, counts: [...cnt], size: seq.length, hard: hardOf(), hasAce: cnt[0]! > 0, order: [...seq], label: labelOf(seq) });
        dfs(T.next[i]!);
      }
      seq.pop();
      cnt[r]!--;
    }
  };
  dfs(0);
  return {
    deck,
    rules: {
      columnCount: rules.columnCount,
      maxHolds: rules.maxHolds,
      maxLives: rules.maxLives,
      perfectDeckBonus: rules.perfectDeckBonus,
      streakBonusTable: [...rules.streakBonusTable],
      score21: rules.score21,
      scoreThreeSevens: rules.scoreThreeSevens,
      scoreFiveCard: rules.scoreFiveCard,
      scoreFiveCard21: rules.scoreFiveCard21,
    },
    groups: [...groups.values()],
    laneContents: [...lanes.values()],
    bustGroups: [...busts.values()],
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Plans (what the integer programme returns) and witnesses (an explicit game realising a plan)
// ---------------------------------------------------------------------------------------------------------------

export interface PlanItem {
  readonly key: string;
  readonly count: number;
}

/** The part of an ILP solution the witness builder needs (dreamDeck.py writes it under variants.<v>.solution). */
export interface DreamPlan {
  readonly score: number;
  readonly basePoints: number;
  readonly streakBonus: number;
  readonly perfectBonus: number;
  readonly clears: number;
  readonly stays: number;
  readonly groups: readonly PlanItem[];
  readonly dumps: readonly PlanItem[];
  readonly busts?: readonly PlanItem[];
}

export interface WitnessStep {
  /** 1-based card number. */
  readonly index: number;
  readonly rank: number;
  readonly lane: number;
  /** Lane emptied by a STAY before this card is placed, or -1. */
  readonly stay: number;
  /** What the plan intends: build / fire / stay-dump / end-dump / bust. */
  readonly phase: 'build' | 'fire' | 'stay-dump' | 'end-dump' | 'bust';
  readonly chain: number;
}

/** Chain bonus for a chain of `len` consecutive clears (2nd card pays table[1], 3rd table[2] …). */
export function chainBonus(len: number, table: readonly number[]): number {
  let b = 0;
  for (let i = 2; i <= len; i++) b += table[Math.min(i, table.length) - 1] ?? 0;
  return b;
}

/**
 * From a plan, build an explicit game:
 *   0. bust groups (if any) are played first, one lane at a time (build the content, then the busting card);
 *   1. dump lanes that will be thrown away by a STAY are built first (one lane each);
 *   2. the clear groups are arranged into chains of four (the last chain takes the remainder); every chain is a BUILD
 *      phase (each group's cards except the last, in the group's legal order, into its own lane – a lane still holding a
 *      STAY dump is emptied by the STAY as its first build card is placed) and a FIRE phase (the closing cards, back to
 *      back, so every clear extends the streak);
 *   3. the remaining dump contents are placed into the (all empty) lanes after the last clear.
 * The result is only a candidate: replayCompact / replayGameEngine prove what it scores.
 */
export function buildWitness(plan: DreamPlan, enumeration: DreamGroups): WitnessStep[] {
  const lanesCount = enumeration.rules.columnCount;
  const byKey = new Map<string, ClearGroup>(enumeration.groups.map((g) => [g.key, g]));
  const laneByKey = new Map<string, LaneContent>(enumeration.laneContents.map((h) => [h.key, h]));
  const bustByKey = new Map<string, BustGroup>(enumeration.bustGroups.map((b) => [b.key, b]));
  const groups: ClearGroup[] = [];
  for (const it of plan.groups) {
    const g = byKey.get(it.key);
    if (!g) throw new Error(`unknown clear group ${it.key}`);
    for (let i = 0; i < it.count; i++) groups.push(g);
  }
  const dumps: LaneContent[] = [];
  for (const it of plan.dumps) {
    const h = laneByKey.get(it.key);
    if (!h) throw new Error(`unknown lane content ${it.key}`);
    for (let i = 0; i < it.count; i++) dumps.push(h);
  }
  const busts: BustGroup[] = [];
  for (const it of plan.busts ?? []) {
    const b = bustByKey.get(it.key);
    if (!b) throw new Error(`unknown bust group ${it.key}`);
    for (let i = 0; i < it.count; i++) busts.push(b);
  }
  // Larger dump contents first, so the end-of-game lanes (≤ 4) take the rest.
  dumps.sort((a, b) => b.size - a.size);
  const staysNeeded = Math.max(0, dumps.length - lanesCount);
  if (staysNeeded > plan.stays) throw new Error(`plan needs ${staysNeeded} STAYs but allows ${plan.stays}`);
  if (staysNeeded > enumeration.rules.maxHolds) throw new Error(`plan needs ${staysNeeded} STAYs, rules allow ${enumeration.rules.maxHolds}`);
  const stayDumps = dumps.slice(0, staysNeeded);
  const endDumps = dumps.slice(staysNeeded);

  const steps: WitnessStep[] = [];
  const junk = new Array<boolean>(lanesCount).fill(false);
  let index = 0;
  const place = (rank: number, lane: number, phase: WitnessStep['phase'], chain: number): void => {
    const stay = junk[lane] ? lane : -1;
    junk[lane] = false;
    steps.push({ index: ++index, rank, lane, stay, phase, chain });
  };

  // 0. deliberate busts (variant d) – lane 0, one after the other
  for (const b of busts) for (const r of b.order) place(r, 0, 'bust', 0);
  // 1. STAY dumps: build the junk, leave it in place; the STAY happens when the lane is next needed
  stayDumps.forEach((h, lane) => {
    for (const r of h.order) place(r, lane, 'stay-dump', 0);
    junk[lane] = true;
  });
  // 2. chains of four (remainder last)
  const chains: ClearGroup[][] = [];
  for (let i = 0; i < groups.length; i += lanesCount) chains.push(groups.slice(i, i + lanesCount));
  chains.forEach((chain, ci) => {
    chain.forEach((g, lane) => g.order.slice(0, -1).forEach((r) => place(r, lane, 'build', ci + 1)));
    chain.forEach((g, lane) => place(g.order[g.order.length - 1]!, lane, 'fire', ci + 1));
  });
  // any STAY dump that no chain reused (fewer groups than junk lanes) is still on the board: it becomes an end lane
  // 3. end-of-game dump lanes
  let lane = 0;
  for (const h of endDumps) {
    while (lane < lanesCount && junk[lane]) lane++;
    if (lane >= lanesCount) throw new Error('more end-of-game dump lanes than lanes');
    for (const r of h.order) place(r, lane, 'end-dump', chains.length + 1);
    lane++;
  }
  return steps;
}

export interface ReplayRow {
  readonly index: number;
  readonly card: string;
  readonly lane: number;
  readonly action: string;
  readonly laneAfter: string;
  readonly points: number;
  readonly streak: number;
  readonly phase: WitnessStep['phase'];
}

export interface ReplayResult {
  readonly score: number;
  readonly cardsPlaced: number;
  readonly busts: number;
  readonly clears: number;
  readonly basePoints: number;
  readonly streakBonus: number;
  readonly perfectBonus: number;
  readonly staysUsed: number;
  readonly longestStreak: number;
  readonly rows: readonly ReplayRow[];
}

const laneName = (lane: number) => `L${lane + 1}`;

/** Replay through the compact engine (compactApply). Throws if a step is illegal for the plan (unexpected bust / clear). */
export function replayCompact(steps: readonly WitnessStep[], rules: GameRules = GAME_RULES): ReplayResult {
  const cr = getCompactRules(rules);
  const s = createCompactState(rules.columnCount);
  for (let r = 0; r < NR; r++) s.deck[r] = rules.deckComposition[r]!;
  s.n = s.deck.reduce((a, b) => a + b, 0);
  s.holds = rules.maxHolds;
  const laneCards: string[][] = Array.from({ length: rules.columnCount }, () => []);
  const rows: ReplayRow[] = [];
  let clears = 0;
  let base = 0;
  let streakBonus = 0;
  let perfect = 0;
  let longest = 0;
  let placed = 0;
  for (const st of steps) {
    if (s.deck[st.rank]! <= 0) throw new Error(`card #${st.index}: no ${RANK_CHARS[st.rank]} left in the deck`);
    if (s.busts >= cr.maxLives) throw new Error(`card #${st.index}: game already over`);
    s.deck[st.rank]!--;
    s.n--;
    if (st.stay >= 0) {
      if (s.holds <= 0) throw new Error(`card #${st.index}: no STAY left`);
      if (s.cols[st.stay] === 0) throw new Error(`card #${st.index}: STAY on an empty lane`);
      laneCards[st.stay] = [];
    }
    compactApply(s, st.rank, st.stay, st.lane, cr);
    placed++;
    laneCards[st.lane]!.push(RANK_CHARS[st.rank]!);
    let laneAfter: string;
    if (STEP.bust) {
      laneAfter = `BUST ${laneCards[st.lane]!.join('')}`;
      laneCards[st.lane] = [];
      if (st.phase !== 'bust') throw new Error(`card #${st.index}: unplanned bust`);
    } else if (STEP.scored) {
      clears++;
      base += STEP.basePoints;
      streakBonus += STEP.streakBonus;
      laneAfter = `CLEAR ${laneCards[st.lane]!.join('')}`;
      laneCards[st.lane] = [];
      if (st.phase !== 'fire') throw new Error(`card #${st.index}: unplanned clear (${laneAfter}) in phase ${st.phase}`);
    } else {
      laneAfter = laneCards[st.lane]!.join('');
      if (st.phase === 'fire') throw new Error(`card #${st.index}: planned clear did not clear (${laneAfter})`);
    }
    perfect += STEP.perfectBonus;
    longest = Math.max(longest, s.streak);
    rows.push({
      index: st.index,
      card: rankLabel(rankAt(st.rank)),
      lane: st.lane,
      action: st.stay >= 0 ? `STAY ${laneName(st.stay)} → PLAY ${laneName(st.lane)}` : `PLAY ${laneName(st.lane)}`,
      laneAfter,
      points: STEP.points,
      streak: s.streak,
      phase: st.phase,
    });
  }
  return { score: s.score, cardsPlaced: placed, busts: s.busts, clears, basePoints: base, streakBonus, perfectBonus: perfect, staysUsed: s.holdsUsed, longestStreak: longest, rows };
}

/** Independent replay through the UI game engine (gameEngine.applyCard). */
export function replayGameEngine(steps: readonly WitnessStep[], rules: GameRules = GAME_RULES): ReplayResult {
  let g: GameState = createInitialState(rules);
  const rows: ReplayRow[] = [];
  let clears = 0;
  let base = 0;
  let streakBonus = 0;
  let perfect = 0;
  for (const st of steps) {
    const card = rankAt(st.rank);
    const move: CardMove = st.stay >= 0 ? { type: 'HOLD_AND_PLAY', holdColumn: st.stay, column: st.lane } : { type: 'PLAY', column: st.lane };
    const res = applyCard(g, card, move, {}, rules);
    if (!res.ok) throw new Error(`card #${st.index} (${card} → ${laneName(st.lane)}): ${res.error.code} ${res.error.message}`);
    const before = g;
    g = res.state;
    let pts = g.currentScore - before.currentScore;
    let laneAfter = g.columns[st.lane]!.map((c) => (c === 'T' ? 'T' : c)).join('');
    for (const ev of res.events) {
      if (ev.type === 'SCORE') {
        clears++;
        base += ev.points;
        streakBonus += ev.streakBonus;
        laneAfter = `CLEAR ${ev.cards.join('')}`;
      } else if (ev.type === 'BUST') {
        laneAfter = `BUST ${ev.cards.join('')}`;
      } else if (ev.type === 'PERFECT_BONUS') {
        perfect += ev.points;
      }
    }
    rows.push({
      index: st.index,
      card: rankLabel(card),
      lane: st.lane,
      action: st.stay >= 0 ? `STAY ${laneName(st.stay)} → PLAY ${laneName(st.lane)}` : `PLAY ${laneName(st.lane)}`,
      laneAfter,
      points: pts,
      streak: g.currentStreak,
      phase: st.phase,
    });
    pts = 0;
  }
  return {
    score: g.currentScore,
    cardsPlaced: g.cardsProcessed,
    busts: g.bustsUsed,
    clears,
    basePoints: base,
    streakBonus,
    perfectBonus: perfect,
    staysUsed: g.holdsUsed,
    longestStreak: g.tally.longestStreak,
    rows,
  };
}

/** The game as a markdown table: card #, card, lane, action, lane after, points, streak. */
export function formatTable(rows: readonly ReplayRow[]): string {
  const lines = ['| # | card | lane | action | lane after | points | streak | phase |', '|---:|:---:|:---:|---|---|---:|---:|---|'];
  for (const r of rows) {
    lines.push(`| ${r.index} | ${r.card} | ${laneName(r.lane)} | ${r.action} | ${r.laneAfter || '(empty)'} | ${r.points ? r.points.toLocaleString('en-US') : ''} | ${r.streak} | ${r.phase} |`);
  }
  return lines.join('\n');
}

/** The 52-card order as a compact string ("TA TTA …" is not used – one char per card, T = ten-value). */
export const orderString = (steps: readonly WitnessStep[]): string => steps.map((s) => RANK_CHARS[s.rank]!).join('');

// ---------------------------------------------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------------------------------------------

interface VariantRecord {
  readonly name: string;
  readonly description?: string;
  readonly status?: string;
  readonly realGame?: boolean;
  readonly solution?: DreamPlan | null;
  witness?: unknown;
}

interface DreamJson {
  variants: Record<string, VariantRecord>;
  [k: string]: unknown;
}

function arg(name: string, def?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function cmdGroups(): void {
  const t0 = performance.now();
  const e = enumerateDreamGroups(GAME_RULES);
  const text = JSON.stringify(e);
  const out = arg('out');
  if (out) {
    mkdirSync(dirname(resolve(out)), { recursive: true });
    writeFileSync(out, text);
    console.log(`clear groups ${e.groups.length}, non-clearing lane contents ${e.laneContents.length}, bust groups ${e.bustGroups.length} → ${out} (${(performance.now() - t0).toFixed(0)} ms)`);
  } else {
    process.stdout.write(text);
  }
}

function cmdWitness(): void {
  const file = resolve(ROOT, arg('json', 'sim-results/dream/dream-deck.json')!);
  const only = arg('variant');
  const json = JSON.parse(readFileSync(file, 'utf8')) as DreamJson;
  const e = enumerateDreamGroups(GAME_RULES);
  let failures = 0;
  for (const [id, v] of Object.entries(json.variants)) {
    if (only && id !== only) continue;
    if (!v.solution || v.realGame === false) {
      console.log(`\n[${id}] ${v.name}: no witness (${v.realGame === false ? 'a relaxation, not a real game' : 'no solution'})`);
      continue;
    }
    const plan = v.solution;
    console.log(`\n${'='.repeat(100)}\n[${id}] ${v.name} – ILP optimum ${plan.score.toLocaleString('en-US')} (base ${plan.basePoints.toLocaleString('en-US')}, streak ${plan.streakBonus.toLocaleString('en-US')}, perfect ${plan.perfectBonus}, ${plan.clears} clears, STAYs ${plan.stays})\n${'='.repeat(100)}`);
    const steps = buildWitness(plan, e);
    const rc = replayCompact(steps);
    const rg = replayGameEngine(steps);
    const okC = rc.score === plan.score && rc.cardsPlaced === 52 && rc.busts === (plan.busts?.reduce((a, b) => a + b.count, 0) ?? 0);
    const okG = rg.score === plan.score && rg.cardsPlaced === 52 && rg.busts === rc.busts;
    const sameRows = rc.rows.every((r, i) => r.points === rg.rows[i]!.points && r.streak === rg.rows[i]!.streak);
    console.log(`order (${steps.length} cards): ${orderString(steps)}`);
    console.log(`compactApply      : score ${rc.score.toLocaleString('en-US')} · ${rc.cardsPlaced} cards · ${rc.busts} busts · ${rc.clears} clears · base ${rc.basePoints.toLocaleString('en-US')} · streak ${rc.streakBonus.toLocaleString('en-US')} · perfect ${rc.perfectBonus} · STAYs ${rc.staysUsed} · longest streak ${rc.longestStreak} → ${okC ? 'MATCHES ILP' : 'MISMATCH'}`);
    console.log(`gameEngine.apply  : score ${rg.score.toLocaleString('en-US')} · ${rg.cardsPlaced} cards · ${rg.busts} busts · ${rg.clears} clears · base ${rg.basePoints.toLocaleString('en-US')} · streak ${rg.streakBonus.toLocaleString('en-US')} · perfect ${rg.perfectBonus} · STAYs ${rg.staysUsed} · longest streak ${rg.longestStreak} → ${okG ? 'MATCHES ILP' : 'MISMATCH'}${sameRows ? '' : ' (per-card rows differ!)'}`);
    if (!okC || !okG || !sameRows) failures++;
    console.log(`\n${formatTable(rg.rows)}`);
    v.witness = {
      order: orderString(steps),
      steps: steps.map((s) => ({ index: s.index, card: RANK_CHARS[s.rank], lane: s.lane, stay: s.stay, phase: s.phase, chain: s.chain })),
      compact: { score: rc.score, cardsPlaced: rc.cardsPlaced, busts: rc.busts, clears: rc.clears, basePoints: rc.basePoints, streakBonus: rc.streakBonus, perfectBonus: rc.perfectBonus, staysUsed: rc.staysUsed, longestStreak: rc.longestStreak },
      gameEngine: { score: rg.score, cardsPlaced: rg.cardsPlaced, busts: rg.busts, clears: rg.clears, basePoints: rg.basePoints, streakBonus: rg.streakBonus, perfectBonus: rg.perfectBonus, staysUsed: rg.staysUsed, longestStreak: rg.longestStreak },
      matchesIlp: okC && okG && sameRows,
      table: rg.rows,
    };
  }
  writeFileSync(file, JSON.stringify(json, null, 1));
  console.log(`\nwitnesses stored in ${file}${failures ? ` – ${failures} variant(s) DID NOT reproduce the ILP optimum` : ' – every replayed variant reproduces its ILP optimum on both engines'}`);
  if (failures) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cmd = process.argv[2];
  if (cmd === 'groups') cmdGroups();
  else if (cmd === 'witness') cmdWitness();
  else {
    console.log('usage: npx tsx scripts/dreamDeck.ts groups [--out FILE] | witness [--json FILE] [--variant a]');
    process.exitCode = 2;
  }
}
