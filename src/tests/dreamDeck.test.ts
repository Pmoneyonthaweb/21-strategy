/**
 * THE DREAM GAME (scripts/dreamDeck.ts + scripts/dreamDeck.py + sim-results/dream/dream-deck.json).
 *
 *  1. the clear-group enumeration matches the rules: every group clears exactly on its last card and not earlier, its
 *     points are the rules' points, and an INDEPENDENT brute force over card sequences through evaluateColumn (actual
 *     cards, not the column table) finds exactly the same clear groups, non-clearing lane contents and bust groups;
 *  2. the witness of every real-game variant replays to the reported ILP optimum on BOTH engines (compactApply and
 *     gameEngine.applyCard), with all 52 cards placed and no bust – rebuilt from the plan AND replayed from the stored steps;
 *  3. variant (c) "every card must score" = 15,400 with the phase-11 shape (17 clears: one A+T, one five-card hand of hard
 *     total 14, fifteen 3-card 21s of which one is 7-7-7);
 *  4. the ILP's per-rank accounting sums to the deck for every stored solution, and its score arithmetic (base from the
 *     TypeScript enumeration + chain bonuses from the rules + Perfect) reproduces the stored score;
 *  5. (when python3 + scipy are available) the integer programme re-solved from a fresh enumeration gives the stored optima.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Rank } from '../types/game';
import { RANKS } from '../types/game';
/** Triumph's rank count (the dream-deck analysis is Triumph-only). */
const NRANKS = 10;
import { GAME_RULES } from '../config/gameRules';
import { RANK_VALUES } from '../engine/cards';
import { evaluateColumn } from '../engine/scoringEngine';
import {
  GROUP_KINDS,
  buildWitness,
  chainBonus,
  enumerateDreamGroups,
  orderString,
  replayCompact,
  replayGameEngine,
  type DreamGroups,
  type DreamPlan,
  type WitnessStep,
} from '../../scripts/dreamDeck';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const JSON_PATH = join(ROOT, 'sim-results', 'dream', 'dream-deck.json');
const DECK = GAME_RULES.deckComposition;

interface StoredSolution extends DreamPlan {
  status: string;
  chains: { fours: number; remainder: number };
  structure: Record<string, number>;
  perRank: number[];
  freeDumps?: Record<string, number>;
}
interface StoredVariant {
  name: string;
  realGame: boolean;
  solution: StoredSolution | null;
  witness?: {
    order: string;
    steps: { index: number; card: string; lane: number; stay: number; phase: WitnessStep['phase']; chain: number }[];
    compact: { score: number; cardsPlaced: number; busts: number };
    gameEngine: { score: number; cardsPlaced: number; busts: number };
    matchesIlp: boolean;
  };
}
interface DreamJson {
  optimum: number;
  variants: Record<string, StoredVariant>;
  structureRanks: StoredSolution[];
  fiveCard21Sweep: { fiveCard21s: number; score: number }[];
  extras: Record<string, StoredSolution & { name: string }>;
}

const json = JSON.parse(readFileSync(JSON_PATH, 'utf8')) as DreamJson;
const enumeration: DreamGroups = enumerateDreamGroups(GAME_RULES);
const RANK_CHARS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'];
const rankOf = (ch: string) => RANK_CHARS.indexOf(ch);

/** Independent brute force: every card sequence (within the deck's copies) into an empty lane, judged by evaluateColumn. */
function bruteForce() {
  const clears = new Map<string, number>();
  const lanes = new Set<string>();
  const busts = new Set<string>();
  const cnt = new Array<number>(NRANKS).fill(0);
  const cards: Rank[] = [];
  const rec = (): void => {
    for (let r = 0; r < NRANKS; r++) {
      if (cnt[r]! >= DECK[r]!) continue;
      cards.push(RANKS[r]!);
      cnt[r]!++;
      const ev = evaluateColumn(cards, GAME_RULES);
      const key = cnt.join(',');
      if (ev.busted) busts.add(key);
      else if (ev.clears) clears.set(key, ev.points);
      else {
        lanes.add(key);
        if (cards.length < 8) rec();
      }
      cards.pop();
      cnt[r]!--;
    }
  };
  rec();
  return { clears, lanes, busts };
}

describe('dream game – enumeration of clear groups', () => {
  it('every clear group clears exactly on its last card (never earlier, never busts) with the rules\' points', () => {
    expect(enumeration.groups.length).toBe(501);
    for (const g of enumeration.groups) {
      const cards = g.order.map((r) => RANKS[r]!);
      expect(cards.length).toBe(g.size);
      for (let k = 1; k < cards.length; k++) {
        const ev = evaluateColumn(cards.slice(0, k), GAME_RULES);
        expect(ev.busted, `${g.label}: prefix ${k} busts`).toBe(false);
        expect(ev.clears, `${g.label}: prefix ${k} clears early`).toBe(false);
      }
      const full = evaluateColumn(cards, GAME_RULES);
      expect(full.busted).toBe(false);
      expect(full.clears).toBe(true);
      expect(full.points).toBe(g.base);
      // multiset bookkeeping
      const counts = new Array<number>(NRANKS).fill(0);
      for (const r of g.order) counts[r]!++;
      expect(counts).toEqual(g.counts);
      expect(g.hard).toBe(g.order.reduce((a, r) => a + RANK_VALUES[r]!, 0));
      expect(g.aces).toBe(counts[0]);
      expect(g.tens).toBe(counts[9]);
      const expectedKind =
        full.scores[0] === 'FIVE_CARD_21' ? '521' : full.scores[0] === 'FIVE_CARD' ? '5' : full.scores[0] === 'THREE_SEVENS' ? '777' : g.size === 2 ? 'BJ' : g.size === 3 ? '21x3' : '21x4';
      expect(g.kind).toBe(expectedKind);
      expect(GROUP_KINDS).toContain(g.kind);
    }
  });

  it('non-clearing lane contents never clear or bust in their order; bust groups bust exactly on the last card', () => {
    for (const h of enumeration.laneContents) {
      const cards = h.order.map((r) => RANKS[r]!);
      for (let k = 1; k <= cards.length; k++) {
        const ev = evaluateColumn(cards.slice(0, k), GAME_RULES);
        expect(ev.busted || ev.clears, `${h.label}: prefix ${k}`).toBe(false);
      }
      expect(h.size).toBeLessThanOrEqual(GAME_RULES.fiveCardCount - 1);
      expect(h.hard).toBeLessThanOrEqual(20);
    }
    for (const b of enumeration.bustGroups) {
      const cards = b.order.map((r) => RANKS[r]!);
      for (let k = 1; k < cards.length; k++) {
        const ev = evaluateColumn(cards.slice(0, k), GAME_RULES);
        expect(ev.busted || ev.clears, `${b.label}: prefix ${k}`).toBe(false);
      }
      expect(evaluateColumn(cards, GAME_RULES).busted).toBe(true);
      expect(b.hard).toBeGreaterThan(21);
    }
  });

  it('an independent brute force over card sequences finds exactly the same groups, lane contents and bust groups', () => {
    const bf = bruteForce();
    expect(new Set(enumeration.groups.map((g) => g.key))).toEqual(new Set(bf.clears.keys()));
    for (const g of enumeration.groups) expect(bf.clears.get(g.key)).toBe(g.base);
    expect(new Set(enumeration.laneContents.map((h) => h.key))).toEqual(bf.lanes);
    expect(new Set(enumeration.bustGroups.map((b) => b.key))).toEqual(bf.busts);
    // the known shape of the catalogue
    const byKind = new Map<string, number>();
    for (const g of enumeration.groups) byKind.set(g.kind, (byKind.get(g.kind) ?? 0) + 1);
    expect(byKind.get('BJ')).toBe(1); // A+T is the only 2-card clear
    expect(byKind.get('777')).toBe(1);
    // 10 hard no-ace triples (7-7-7 is its own kind) + T-T-A + 5 soft (A-A-9, A-2-8, A-3-7, A-4-6, A-5-5)
    expect(byKind.get('21x3')).toBe(16);
    expect(enumeration.groups.filter((g) => g.kind === '21x3' && g.soft).map((g) => g.label).sort()).toEqual(['A-2-8', 'A-3-7', 'A-4-6', 'A-5-5', 'A-A-9']);
    expect(enumeration.groups.filter((g) => g.kind === '21x3' && g.tens === 2).map((g) => g.label)).toEqual(['T-T-A']);
  });

  it('chain bonuses follow the rules\' streak table (2nd +250, 3rd +500, 4th +1,000)', () => {
    const t = GAME_RULES.streakBonusTable;
    expect(chainBonus(1, t)).toBe(0);
    expect(chainBonus(2, t)).toBe(250);
    expect(chainBonus(3, t)).toBe(750);
    expect(chainBonus(4, t)).toBe(1750);
  });
});

describe('dream game – the integer programme\'s accounting (sim-results/dream/dream-deck.json)', () => {
  const realVariants = Object.entries(json.variants).filter(([, v]) => v.realGame && v.solution && v.solution.status === 'optimal');

  it('lists the optimum and the six requested variants', () => {
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) expect(json.variants[id]?.solution?.status, id).toBe('optimal');
    expect(json.optimum).toBe(json.variants.a!.solution!.score);
    expect(json.optimum).toBe(15_650);
  });

  it('every stored solution accounts for exactly the deck, rank by rank, and its score arithmetic holds', () => {
    const groupByKey = new Map(enumeration.groups.map((g) => [g.key, g]));
    const laneByKey = new Map(enumeration.laneContents.map((h) => [h.key, h]));
    const bustByKey = new Map(enumeration.bustGroups.map((b) => [b.key, b]));
    const all: { s: StoredSolution; streakTable: readonly number[] }[] = [
      ...Object.values(json.variants)
        .map((v) => v.solution)
        .filter((s): s is StoredSolution => !!s && s.status === 'optimal')
        .map((s) => ({ s, streakTable: GAME_RULES.streakBonusTable })),
      ...json.structureRanks.map((s) => ({ s, streakTable: GAME_RULES.streakBonusTable })),
      // the "streak pays nothing" extra is a rule variant with an all-zero table
      ...Object.entries(json.extras)
        .filter(([, s]) => s.status === 'optimal')
        .map(([key, s]) => ({ s, streakTable: key === 'noStreakRule' ? [0, 0, 0, 0] : GAME_RULES.streakBonusTable })),
    ];
    expect(all.length).toBeGreaterThanOrEqual(6);
    for (const { s, streakTable } of all) {
      const perRank = new Array<number>(NRANKS).fill(0);
      let base = 0;
      let clears = 0;
      for (const it of s.groups) {
        const g = groupByKey.get(it.key)!;
        expect(g, it.key).toBeDefined();
        g.counts.forEach((c, r) => (perRank[r]! += c * it.count));
        base += g.base * it.count;
        clears += it.count;
      }
      for (const it of s.dumps) {
        const h = laneByKey.get(it.key)!;
        expect(h, it.key).toBeDefined();
        h.counts.forEach((c, r) => (perRank[r]! += c * it.count));
      }
      for (const it of s.busts ?? []) {
        const b = bustByKey.get(it.key)!;
        expect(b, it.key).toBeDefined();
        b.counts.forEach((c, r) => (perRank[r]! += c * it.count));
      }
      for (const [ch, n] of Object.entries(s.freeDumps ?? {})) perRank[rankOf(ch)]! += n;
      expect(perRank).toEqual([...DECK]);
      expect(s.perRank).toEqual([...DECK]);
      expect(clears).toBe(s.clears);
      expect(clears).toBe(4 * s.chains.fours + s.chains.remainder);
      expect(s.chains.remainder).toBeLessThanOrEqual(3);
      const streak = s.chains.fours * chainBonus(4, streakTable) + chainBonus(s.chains.remainder, streakTable);
      expect(s.basePoints).toBe(base);
      expect(s.streakBonus).toBe(streak);
      expect(s.score).toBe(base + streak + s.perfectBonus);
      // dump lanes never exceed 4 + STAYs, STAYs never exceed the rules
      expect(s.dumps.reduce((a, d) => a + d.count, 0)).toBeLessThanOrEqual(GAME_RULES.columnCount + s.stays);
      expect(s.stays).toBeLessThanOrEqual(GAME_RULES.maxHolds);
    }
  });

  it('variant (c) "every card must score" is 15,400 with the phase-11 shape', () => {
    const c = json.variants.c!.solution!;
    expect(c.score).toBe(15_400);
    expect(c.clears).toBe(17);
    expect(c.dumps).toEqual([]);
    expect(c.structure).toMatchObject({ BJ: 1, '777': 1, '5': 1, '521': 0, '21x4': 0 });
    expect(c.structure['21x3']).toBe(14); // + 7-7-7 = fifteen 3-card 21s
    const five = c.groups.find((g) => enumeration.groups.find((e) => e.key === g.key)!.kind === '5')!;
    expect(enumeration.groups.find((e) => e.key === five.key)!.hard).toBe(14);
    // fourteen 3-card 21s + 7-7-7 + A+T + the five-card hand + four chains of four + Perfect
    expect(c.score).toBe(14 * 400 + 600 + 400 + 800 + 4 * chainBonus(4, GAME_RULES.streakBonusTable) + GAME_RULES.perfectDeckBonus);
  });

  it('the optimum dominates every other variant; busts and STAYs never help; the bust relaxation stays below the optimum', () => {
    const a = json.variants.a!.solution!;
    for (const [, v] of realVariants) expect(v.solution!.score).toBeLessThanOrEqual(a.score);
    expect(json.variants.b!.solution!.score).toBe(a.score); // no STAY needed
    expect(json.variants.d!.solution!.score).toBe(a.score); // busts do not help
    expect(json.variants.d!.solution!.busts ?? []).toEqual([]);
    expect(json.variants['d*']!.realGame).toBe(false);
    expect(json.variants['d*']!.solution!.score).toBeLessThan(a.score);
    expect(json.variants['d*']!.solution!.score).toBe(a.score - GAME_RULES.perfectDeckBonus);
    expect(a.clears).toBe(18);
    expect(a.stays).toBe(0);
    expect(json.extras.clears19?.status).not.toBe('optimal');
    // the sweep is monotone: every extra five-card 21 costs points
    const sweep = json.fiveCard21Sweep;
    expect(sweep[0]!.score).toBe(a.score);
    for (let i = 1; i < sweep.length; i++) expect(sweep[i]!.score).toBeLessThan(sweep[i - 1]!.score);
    expect(json.variants.f!.solution!.structure['521']).toBe(sweep[sweep.length - 1]!.fiveCard21s);
  });
});

describe('dream game – the witnesses replay to the ILP optimum on both engines', () => {
  const withWitness = Object.entries(json.variants).filter(([, v]) => v.realGame && v.solution?.status === 'optimal');

  it('every real-game variant has a stored witness that both engines confirmed', () => {
    expect(withWitness.length).toBe(6);
    for (const [id, v] of withWitness) {
      expect(v.witness, id).toBeDefined();
      expect(v.witness!.matchesIlp, id).toBe(true);
      expect(v.witness!.order.length, id).toBe(52);
    }
  });

  it.each(Object.keys(json.variants).filter((id) => json.variants[id]!.realGame && json.variants[id]!.solution?.status === 'optimal'))(
    'variant %s: rebuilt witness and stored steps both score the ILP optimum, 52 cards, no bust, on compactApply and gameEngine.applyCard',
    (id) => {
      const v = json.variants[id]!;
      const plan = v.solution!;
      const rebuilt = buildWitness(plan, enumeration);
      expect(rebuilt.length).toBe(52);
      expect(orderString(rebuilt)).toBe(v.witness!.order);
      const stored: WitnessStep[] = v.witness!.steps.map((s) => ({ index: s.index, rank: rankOf(s.card), lane: s.lane, stay: s.stay, phase: s.phase, chain: s.chain }));
      for (const steps of [rebuilt, stored]) {
        const rc = replayCompact(steps, GAME_RULES);
        const rg = replayGameEngine(steps, GAME_RULES);
        for (const r of [rc, rg]) {
          expect(r.score).toBe(plan.score);
          expect(r.cardsPlaced).toBe(52);
          expect(r.busts).toBe(0);
          expect(r.clears).toBe(plan.clears);
          expect(r.basePoints).toBe(plan.basePoints);
          expect(r.streakBonus).toBe(plan.streakBonus);
          expect(r.perfectBonus).toBe(GAME_RULES.perfectDeckBonus);
          expect(r.staysUsed).toBe(plan.stays);
          expect(r.longestStreak).toBeLessThanOrEqual(4);
        }
        // the two engines agree card by card
        expect(rg.rows.map((r) => [r.points, r.streak])).toEqual(rc.rows.map((r) => [r.points, r.streak]));
      }
      // the deck is used exactly once
      const used = new Array<number>(NRANKS).fill(0);
      for (const s of rebuilt) used[s.rank]!++;
      expect(used).toEqual([...DECK]);
    },
  );

  it('the optimal game: 18 clears in four chains of four and one of two, one 2 stranded, no STAY', () => {
    const a = json.variants.a!;
    const steps = buildWitness(a.solution!, enumeration);
    const rg = replayGameEngine(steps, GAME_RULES);
    expect(rg.score).toBe(15_650);
    expect(rg.clears).toBe(18);
    expect(rg.streakBonus).toBe(4 * 1750 + 250);
    expect(rg.basePoints).toBe(17 * 400 + 600);
    expect(rg.staysUsed).toBe(0);
    const streaks = rg.rows.filter((r) => r.laneAfter.startsWith('CLEAR')).map((r) => r.streak);
    expect(streaks).toEqual([1, 2, 3, 4, 1, 2, 3, 4, 1, 2, 3, 4, 1, 2, 3, 4, 1, 2]);
    expect(rg.rows[51]!.laneAfter).toBe('2'); // the stranded card is the last one dealt
  });
});

describe('dream game – the integer programme itself (optional, needs python3 + scipy)', () => {
  const probe = spawnSync('python3', ['-c', 'import scipy.optimize, numpy; print(scipy.__version__)'], { encoding: 'utf8' });
  const hasScipy = probe.status === 0;

  it.skipIf(!hasScipy)('re-solving from a fresh enumeration reproduces the stored optima of variants a–f', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dream-'));
    try {
      const groupsPath = join(dir, 'groups.json');
      const outPath = join(dir, 'out.json');
      writeFileSync(groupsPath, JSON.stringify(enumeration));
      const run = spawnSync('python3', ['scripts/dreamDeck.py', '--groups', groupsPath, '--out', outPath, '--quick'], { cwd: ROOT, encoding: 'utf8', timeout: 300_000 });
      expect(run.status, run.stderr).toBe(0);
      const fresh = JSON.parse(readFileSync(outPath, 'utf8')) as DreamJson;
      for (const id of ['a', 'b', 'c', 'd', 'd*', 'e', 'f']) {
        expect(fresh.variants[id]!.solution!.score, id).toBe(json.variants[id]!.solution!.score);
        expect(fresh.variants[id]!.solution!.structure, id).toEqual(json.variants[id]!.solution!.structure);
      }
      expect(fresh.optimum).toBe(15_650);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 320_000);
});
