/**
 * COACH ENGINE – the side engine's building blocks (src/coach/types.ts):
 *  (a) solveForesight (src/engine/clairvoyant.ts) reproduces the research script's exact values on saved decks, agrees
 *      with an exhaustive brute force on short random sequences (STAYs included), stops on its budget with a lower
 *      bound and never pays the Perfect bonus for a prefix of the deck;
 *  (b) playDeck reproduces the per-deck scores saved by the engine tournament for the production engine (`p4open`)
 *      and for the `p4open` challenger (the tournament build; the file's `optimal` is optimal-6, which is production again);
 *  (c) paired practice is deterministic and its production scores are playDeck's;
 *  (d) every challenger resolves and differs from production only in its intended fields.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GAME_RULES, withRules } from '../config/gameRules';
import { CHALLENGERS, challengerConfig, challengerInfo } from '../config/challengers';
import type { ChallengerId, CoachEngineId, EngineLine } from '../coach/types';
import { createRng, deriveSeed, shuffledDeckIndices } from '../engine/cards';
import { solveForesight, unpackForesight } from '../engine/clairvoyant';
import { F_BUST, RANK_STRIDE } from '../engine/columnTable';
import { compactApply, createCompactState, getCompactRules, type CompactState } from '../engine/compactGame';
import { coachEngine, playDeck, playDeckWith, practiceDeck, runPracticeJob } from '../engine/engineLine';
import { OPTIMAL_SIM_SEARCH, SAFE_STREAK } from '../engine/strategyEngineV2';

const VALIDATION_SEED = 2_000_001;
const deckOf = (index: number) => shuffledDeckIndices(createRng(deriveSeed(VALIDATION_SEED, index)), GAME_RULES);
const BIG = { maxStates: 100_000_000, maxMs: 600_000 };

interface ClairvoyantFile {
  seed: number;
  holdsMode: number;
  bustsAllowed: boolean;
  rows: { deck: number; packed: number; score: number; chains4: number; chains3: number; chains2: number; n521: number; stays: number }[];
}
interface TournamentFile {
  seed: number;
  startIndex: number;
  engines: { name: string; label: string; scores: number[] }[];
}

const clairvoyant = () => JSON.parse(readFileSync('sim-results/dream/clairvoyant-470000.json', 'utf8')) as ClairvoyantFile;
const tournament = () => JSON.parse(readFileSync('sim-results/tournament/final-1000.json', 'utf8')) as TournamentFile;

// Lines computed once per engine and deck; the tests below share them (each game costs seconds).
const lineCache = new Map<string, EngineLine>();
function line(engine: CoachEngineId, index: number): EngineLine {
  const key = `${engine}:${index}`;
  let l = lineCache.get(key);
  if (!l) {
    l = playDeck(engine, deckOf(index));
    lineCache.set(key, l);
  }
  return l;
}

// ---------------------------------------------------------------------------
// Brute force written from scratch: every legal bust-free move at every card (plain play into any lane; with a STAY
// left, empty ANY non-empty lane and play into ANY lane – no pruning of dominated STAYs), the sequence's final score
// maximised by full recursion.
// Scoring itself comes from compactApply (proven against the real game engine in compactGame.test.ts); the DP's own
// contribution – state merging, the packed value, the pruned STAY set – is what this checks.
// ---------------------------------------------------------------------------
const cr = getCompactRules(GAME_RULES);

function bruteForce(order: readonly number[]): number {
  const lanes = GAME_RULES.columnCount;
  const flags = cr.table.flags;
  // top-down memo on (card i, the MULTISET of lane codes, STAYs left, streak) → best FUTURE points. Lanes are
  // interchangeable, so the multiset is the state; without it a 12-card sequence takes ~7 million raw states and a
  // minute (measured). Independent of the DP's dense code indices, its bottom-up layers and its packed value.
  const memo = new Map<string, number>();
  const rec = (s: CompactState, i: number): number => {
    if (i === order.length) return 0;
    const key = `${i}|${Array.from(s.cols).sort((a, b) => a - b).join(',')}|${s.holds}|${s.streak}`;
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    const r = order[i]!;
    const n = cr.deckSize - (i + 1);
    let best = -Infinity; // −∞ = no bust-free continuation (this line dies)
    for (let hold = -1; hold < lanes; hold++) {
      if (hold >= 0 && (s.holds <= 0 || s.cols[hold] === 0)) continue;
      for (let target = 0; target < lanes; target++) {
        const code = hold === target ? 0 : s.cols[target]!;
        if (flags[code * RANK_STRIDE + r]! & F_BUST) continue;
        const c = createCompactState(lanes);
        c.cols.set(s.cols);
        c.holds = s.holds;
        c.holdsUsed = s.holdsUsed;
        c.streak = s.streak;
        c.score = 0;
        c.busts = 0;
        c.n = n;
        const gained = compactApply(c, r, hold, target, cr);
        const future = rec(c, i + 1);
        if (gained + future > best) best = gained + future;
      }
    }
    memo.set(key, best);
    return best;
  };
  const s0 = createCompactState(lanes);
  s0.holds = GAME_RULES.maxHolds;
  const v = rec(s0, 0);
  return v === -Infinity ? 0 : v;
}

/** `count` cards drawn without replacement from a full deck (realistic rank mix), tens included. */
function randomSequence(rng: () => number, count: number): number[] {
  const deck = shuffledDeckIndices(rng, GAME_RULES);
  return Array.from(deck.subarray(0, count));
}

describe('coach · (a) solveForesight', () => {
  it('reproduces the exact values of the research script on the cheap saved decks (score and chain structure)', { timeout: 120_000 }, () => {
    const file = clairvoyant();
    expect(file.seed).toBe(VALIDATION_SEED);
    expect(file.bustsAllowed).toBe(false);
    for (const index of [470001, 470052, 470034]) {
      const row = file.rows.find((r) => r.deck === index)!;
      expect(row, `row ${index}`).toBeDefined();
      const res = solveForesight(deckOf(index), BIG);
      expect(res.complete).toBe(true);
      expect(res.cardsKnown).toBe(52);
      expect(res.score, `deck ${index}`).toBe(row.score);
      // mode 3 (pruned STAYs) has the same chain / five-card statistics of the canonical line as the script's mode 1
      expect([res.chains4, res.chains3, res.chains2, res.fiveCard21s], `deck ${index} line`).toEqual([row.chains4, row.chains3, row.chains2, row.n521]);
      expect(res.statesExpanded).toBeGreaterThan(1_000_000);
      // the packed value of the saved row unpacks to the row (the packing is the script's)
      const saved = unpackForesight(row.packed);
      expect(saved.score).toBe(row.score);
      expect(saved.stays).toBe(row.stays);
    }
    expect(solveForesight(deckOf(470001), BIG).score).toBe(12_300);
  });

  it('agrees with an exhaustive brute force on 40 random short sequences (8–12 cards, STAYs included)', { timeout: 120_000 }, () => {
    const rng = createRng(0xc0ac4);
    let withStay = 0;
    for (let k = 0; k < 40; k++) {
      const count = 8 + Math.floor(rng() * 5);
      const order = randomSequence(rng, count);
      const bf = bruteForce(order);
      const res = solveForesight(order, BIG);
      expect(res.complete).toBe(true);
      expect(res.cardsKnown).toBe(count);
      expect(res.score, `sequence ${k}: ${order.join(',')}`).toBe(bf);
      if (res.staysUsed > 0) withStay++;
      // the reported line is consistent with its score: every chain is worth at least its clears and bonuses
      const implied = res.chains4 * (4 * 400 + 250 + 500 + 1000) + res.chains3 * (3 * 400 + 250 + 500) + res.chains2 * (2 * 400 + 250);
      expect(res.score).toBeGreaterThanOrEqual(implied);
    }
    expect(withStay).toBeGreaterThan(0); // the sample exercised STAYs
  });

  it('stops on the state budget and on the time budget with complete = false and a score ≤ the exact one', { timeout: 60_000 }, () => {
    const deck = deckOf(470001);
    const exact = 12_300;
    const byStates = solveForesight(deck, { maxStates: 20_000, maxMs: 600_000 });
    expect(byStates.complete).toBe(false);
    expect(byStates.statesExpanded).toBeGreaterThan(20_000);
    expect(byStates.statesExpanded).toBeLessThan(200_000); // it stopped soon after the budget
    expect(byStates.score).toBeGreaterThanOrEqual(0);
    expect(byStates.score).toBeLessThanOrEqual(exact);
    expect(byStates.score % 50).toBe(0);
    const byTime = solveForesight(deck, { maxStates: 100_000_000, maxMs: 150 });
    expect(byTime.complete).toBe(false);
    expect(byTime.ms).toBeLessThan(2_000);
    expect(byTime.score).toBeLessThanOrEqual(exact);
    // a larger budget never reports less
    const more = solveForesight(deck, { maxStates: 200_000, maxMs: 600_000 });
    expect(more.complete).toBe(false);
    expect(more.score).toBeGreaterThanOrEqual(byStates.score);
  });

  it('never pays the Perfect bonus for a prefix of the deck', () => {
    // two clears (A + ten, A + ten): 400 + 400 + 250 streak – and NOT + 1,000 Perfect, the deck is not finished
    const two21 = solveForesight([0, 9, 0, 9], BIG);
    expect(two21.complete).toBe(true);
    expect(two21.score).toBe(1_050);
    expect(two21.chains2).toBe(1);
    // nothing scores: 0, not 1,000
    expect(solveForesight([1, 2], BIG).score).toBe(0);
    expect(solveForesight([], BIG)).toMatchObject({ score: 0, complete: true, cardsKnown: 0 });
    // a 51-card prefix of a deck whose 52-card line is Perfect: strictly less than the full deck's line by at least the bonus
    const deck = deckOf(470001);
    const full = solveForesight(deck, BIG).score;
    const prefix = solveForesight(deck.subarray(0, 51), BIG);
    expect(prefix.complete).toBe(true);
    expect(prefix.cardsKnown).toBe(51);
    expect(full - prefix.score).toBeGreaterThanOrEqual(GAME_RULES.perfectDeckBonus);
  });

  it('rejects malformed orders', () => {
    expect(() => solveForesight(new Array(53).fill(0), BIG)).toThrow(/53 cards/);
    expect(() => solveForesight([0, 10], BIG)).toThrow(/bad rank/);
  });
});

describe('coach · (b) playDeck', () => {
  it('the `optimal7` challenger (optimal-7) reproduces the saved p4open scores of the tournament on decks 470000–470002', { timeout: 300_000 }, () => {
    const t = tournament();
    expect(t.seed).toBe(VALIDATION_SEED);
    const p4open = t.engines.find((e) => e.name === 'p4open')!;
    for (let g = 0; g < 3; g++) {
      const l = line('optimal7', 470_000 + g);
      expect(l.score, `deck ${470_000 + g}`).toBe(p4open.scores[g]);
      expect(l.engine).toBe('optimal7');
      expect(l.cardsDealt).toBe(52);
      expect(l.moves).toHaveLength(l.cardsPlayed);
      expect(l.completed).toBe(l.busts < GAME_RULES.maxLives && l.cardsPlayed === 52);
      expect(l.perfect).toBe(l.completed && l.busts === 0);
      expect(l.streakPoints % 50).toBe(0);
      expect(l.chains4 + l.chains3 + l.chains2).toBeGreaterThanOrEqual(0);
    }
  });

  it('the legacy `optimal6` / `p4open` challengers reproduce the saved optimal-6 / p4open scores of the same file', { timeout: 300_000 }, () => {
    const t = tournament();
    const opt6 = t.engines.find((e) => e.name === 'optimal')!;
    expect(opt6.label).toMatch(/optimal-6/);
    const p4open = t.engines.find((e) => e.name === 'p4open')!;
    for (let g = 0; g < 3; g++) {
      expect(line('optimal6', 470_000 + g).score, `deck ${470_000 + g}`).toBe(opt6.scores[g]);
      expect(line('p4open', 470_000 + g).score, `deck ${470_000 + g}`).toBe(p4open.scores[g]);
    }
    // the two engines differ on deck 470002 in the saved file, and playDeck sees the same difference
    expect(line('optimal6', 470_002).score - line('optimal7', 470_002).score).toBe(opt6.scores[2]! - p4open.scores[2]!);
  });

  it('plays a prefix of the deck (a game that ended early) and never calls it Perfect', { timeout: 120_000 }, () => {
    const deck = Array.from(deckOf(470001).subarray(0, 20));
    const l = playDeck('optimal', deck);
    expect(l.cardsDealt).toBe(20);
    expect(l.cardsPlayed).toBeLessThanOrEqual(20);
    expect(l.moves).toHaveLength(l.cardsPlayed);
    expect(l.perfect).toBe(false);
    // the prefix's moves are the full game's first moves (the engine cannot see the deck)
    const full = line('optimal', 470001);
    expect(l.moves).toEqual(full.moves.slice(0, l.cardsPlayed));
    expect(() => playDeck('optimal', new Array(53).fill(0))).toThrow(/53 cards/);
  });
});

describe('coach · (c) paired practice', () => {
  it('is deterministic and its production scores are playDeck\'s', { timeout: 300_000 }, () => {
    const job = { engineA: 'optimal', engineB: 'perfectGuard', seed: VALIDATION_SEED, startIndex: 470_001, games: 2 } as const;
    const progress: number[] = [];
    const first = runPracticeJob(job, (done) => progress.push(done));
    const second = runPracticeJob(job);
    expect(progress).toEqual([1, 2]);
    expect(first.job).toEqual(job);
    expect(second.scoresA).toEqual(first.scoresA);
    expect(second.scoresB).toEqual(first.scoresB);
    expect([second.perfectA, second.perfectB, second.bustsA, second.bustsB]).toEqual([first.perfectA, first.perfectB, first.bustsA, first.bustsB]);
    expect(first.scoresA).toHaveLength(2);
    expect(first.scoresB).toHaveLength(2);
    for (let g = 0; g < 2; g++) {
      expect(Array.from(practiceDeck(job, g))).toEqual(Array.from(deckOf(470_001 + g)));
      expect(first.scoresA[g], `deck ${470_001 + g}`).toBe(line('optimal', 470_001 + g).score);
    }
    expect(first.perfectA).toBe([0, 1].filter((g) => line('optimal', 470_001 + g).perfect).length);
    expect(first.bustsA).toBe(line('optimal', 470_001).busts + line('optimal', 470_002).busts);
    expect(first.ms).toBeGreaterThan(0);
  });

  it('a built engine replays identically whether or not a state object is reused', { timeout: 120_000 }, () => {
    const eng = coachEngine('optimal');
    const st = createCompactState(4);
    const a = playDeckWith(eng, deckOf(470_002), st);
    const b = playDeckWith(eng, deckOf(470_002));
    expect(a).toEqual(b);
    expect(a.score).toBe(line('optimal', 470_002).score);
  });
});

describe('coach · (d) challengers', () => {
  const ids: ChallengerId[] = ['optimal7', 'search2x', 'endgame13', 'perfectGuard'];
  const norm = (x: object) => JSON.stringify(Object.fromEntries(Object.entries(x).sort()));

  it('every id resolves, is listed once with a label, a description and a cost factor', () => {
    expect(CHALLENGERS.map((c) => c.id).sort()).toEqual([...ids].sort());
    for (const id of ids) {
      const info = challengerInfo(id);
      expect(info.label.length).toBeGreaterThan(3);
      expect(info.description).toMatch(/\.$/);
      expect(info.costFactor).toBeGreaterThanOrEqual(1);
      expect(challengerConfig(id).search).toBeDefined();
      expect(() => coachEngine(id)).not.toThrow();
    }
    expect(() => challengerConfig('nope' as ChallengerId)).toThrow(/Unknown challenger/);
    expect(challengerInfo('search2x').costFactor).toBe(2);
    expect(challengerInfo('endgame13').costFactor).toBe(3);
  });

  /** Keys whose values differ between production and the challenger's search (a key present on one side only counts). */
  const differing = (search: object): string[] => {
    const keys = new Set([...Object.keys(OPTIMAL_SIM_SEARCH), ...Object.keys(search)]);
    const prod = OPTIMAL_SIM_SEARCH as unknown as Record<string, unknown>;
    const s = search as Record<string, unknown>;
    return [...keys].filter((k) => JSON.stringify(prod[k]) !== JSON.stringify(s[k]) || k in prod !== k in s).sort();
  };

  it('each search differs from production only in the intended fields', async () => {
    // optimal7 = production without the safety rule (phase 14 frozen baseline)
    const o7 = challengerConfig('optimal7');
    expect(differing(o7.search)).toEqual(['endgameTarget', 'innerSafeMoves', 'safetyFilter', 'safetyTieBreak']);
    expect(o7.search.safetyFilter).toBe(false);
    expect(o7.policyRules).toBeUndefined();
    const { engineSpec } = await import('../../scripts/engines');
    expect(norm(o7.search)).toBe(norm(engineSpec('optimal7').search!));
    // legacy optimal6: the rule in root and tree, but a full-move-list endgame solver
    const o6 = challengerConfig('optimal6');
    expect(differing(o6.search)).toEqual(['endgameSafeOnly', 'endgameTarget', 'safetyTieBreak']);
    expect(o6.search.safetyFilter).toBe(true);
    expect(o6.search.innerSafeMoves).toBe(true);
    expect(o6.search.endgameSafeOnly).toBe(false);
    expect('safetyTieBreak' in o6.search).toBe(false); // optimal-6 left it unset: it follows safetyFilter
    expect(o6.search.tieEpsilon).toBe(SAFE_STREAK.tieEpsilon);
    expect(norm(o6.search)).toBe(norm(engineSpec('optimal6').search!));
    // legacy p4open (main's name for the optimal-7 challenger) = optimal7
    expect(norm(challengerConfig('p4open').search)).toBe(norm(o7.search));
    expect(norm(OPTIMAL_SIM_SEARCH)).toBe(norm(engineSpec('optimal').search!));

    const s2 = challengerConfig('search2x');
    expect(differing(s2.search)).toEqual(['nodeBudget']);
    expect(s2.search.nodeBudget).toBe(16_000);
    expect(OPTIMAL_SIM_SEARCH.nodeBudget).toBe(8_000);
    expect(s2.policyRules).toBeUndefined();

    const e13 = challengerConfig('endgame13');
    expect(differing(e13.search)).toEqual(['endgame']);
    expect(e13.search.endgame).toEqual({ ...OPTIMAL_SIM_SEARCH.endgame!, maxCards: 13 });
    expect(OPTIMAL_SIM_SEARCH.endgame!.maxCards).toBe(12);
    expect(e13.policyRules).toBeUndefined();

    const pg = challengerConfig('perfectGuard');
    expect(differing(pg.search)).toEqual([]);
    expect(pg.policyRules).toBeDefined();
    expect(pg.policyRules!.perfectDeckBonus).toBe(2000);
    expect(pg.policyRules).toEqual(withRules({ perfectDeckBonus: 2000 }));
    expect(GAME_RULES.perfectDeckBonus).toBe(1000); // the real rules are untouched
  });
});
