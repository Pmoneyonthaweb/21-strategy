/**
 * Phase 11 – "use every card" research engine. `@pcard=<X>` (scripts/engines.ts) makes the POLICY decide as if every card
 * that ends in a scoring clear were worth X more (GameRules.researchBonusPerClearedCard), so cards thrown away by a STAY,
 * lost in a bust or stranded at the end cost X each in the engine's eyes. Every game is still SCORED with GAME_RULES.
 * These tests pin the plumbing: the knob reaches the policy's rules, the column table, the exact endgame solver and the
 * value-search engine (search tree, exact endgame, pondering) and nothing else; only integers 0 … 10,000 are accepted;
 * `gapscale` scales the root's absolute-point thresholds; the production rules (and their version hash) are untouched.
 */
import { describe, expect, it } from 'vitest';
import {
  GAME_RULES,
  HISTORICAL_PHASE5_RULES,
  RESEARCH_BONUS_PER_CARD_MAX,
  checkResearchBonusPerClearedCard,
  rulesVersion,
  withRules,
} from '../config/gameRules';
import { STRATEGY_WEIGHTS } from '../config/strategyWeights';
import { createRng, deriveSeed, shuffledDeckIndices } from '../engine/cards';
import { F_BUST, F_CLEARS, getColumnTable, packSummary, RANK_STRIDE } from '../engine/columnTable';
import { createCompactState, encodeMove, getCompactRules } from '../engine/compactGame';
import { EndgameSolver } from '../engine/endgameSolver';
import { summarizeColumn } from '../engine/handEvaluator';
import { evaluateColumn } from '../engine/scoringEngine';
import { makeEvalContext } from '../engine/boardEvaluator';
import { makeChooser, runSimulation, simulateGame, type GameResult } from '../engine/simulator';
import { createSearchV2 } from '../engine/strategyEngineV2';
import { loadValueModel } from '../engine/valueModel';
import { DECK_SETS } from '../training/seeds';
import { columnToCode } from '../engine/columnTable';
import { cards } from './testUtils';
import type { Rank } from '../types/game';
/** Triumph's rank count (this file is Triumph-only); RANK_STRIDE is the table stride. */
const NR = GAME_RULES.deckComposition.length;

/** rulesVersion(GAME_RULES) measured BEFORE the knob existed (2026-09-26). The knob must never change it. */
const PRODUCTION_RULES_VERSION = 'r130489e2';
const X = 150;
const TEN = 9;

const code = (c: Rank[]) => packSummary(summarizeColumn(c));
const idx = (c: Rank[], r: number) => code(c) * RANK_STRIDE + r;

/** Four lanes of 11, three 10s left in the deck and a 10 incoming: four 3-card 21s in a row + chain bonuses + Perfect. */
const fourElevens = (rules = GAME_RULES) => {
  const s = createCompactState(4);
  ['5,6', '9,2', '8,3', '7,4'].forEach((c, i) => (s.cols[i] = columnToCode(cards(c))));
  s.deck[TEN] = 3;
  s.n = 3;
  s.holds = rules.maxHolds;
  return s;
};
const FOUR_ELEVENS_REAL = 1600 + 250 + 500 + 1000 + 1000;

/** The score is exactly the real-rule composition: no per-card bonus leaked into it. */
const expectRealAccounting = (res: GameResult) => {
  expect(res.score).toBe(res.pts21 + res.pts777 + res.ptsFive + res.ptsFive21 + res.ptsStreak + res.ptsPerfect);
  expect(res.pts21 + res.pts777 + res.ptsFive + res.ptsFive21).toBe(400 * res.twentyOnes + 600 * res.threeSevens + 800 * res.fiveCards + 1000 * res.fiveCard21s);
  expect(res.cardsScored + res.cardsStranded + res.cardsHeld + res.cardsBusted).toBeLessThanOrEqual(52);
};

describe('card-usage tilt (researchBonusPerClearedCard)', () => {
  it('the production rules never carry the key, so their version hash is unchanged', () => {
    expect('researchBonusPerClearedCard' in GAME_RULES).toBe(false);
    expect(Object.keys(GAME_RULES)).not.toContain('researchBonusPerClearedCard');
    expect(JSON.stringify(GAME_RULES)).not.toContain('researchBonusPerClearedCard');
    expect(rulesVersion(GAME_RULES)).toBe(PRODUCTION_RULES_VERSION);
    // a rules object built the ordinary way (no knob) hashes the same; the tilted one does not (caches keyed on it separate)
    expect(rulesVersion(withRules({}))).toBe(PRODUCTION_RULES_VERSION);
    expect(rulesVersion(withRules({ researchBonusPerClearedCard: X }))).not.toBe(PRODUCTION_RULES_VERSION);
  });

  it('@pcard reaches only the POLICY rules and composes with the believed hand values', async () => {
    const { engineSpec, REAL_RULES } = await import('../../scripts/engines');
    const base = engineSpec('optimal');
    expect(base.policyRules).toBeUndefined();
    expect(REAL_RULES).toBe(GAME_RULES);

    const spec = engineSpec(`optimal@pcard=${X}`);
    expect(spec.policyRules!.researchBonusPerClearedCard).toBe(X);
    // every real rule value is carried unchanged
    const { researchBonusPerClearedCard: _knob, ...rest } = spec.policyRules!;
    expect(JSON.stringify(rest)).toBe(JSON.stringify(GAME_RULES));
    // same model and search as production – only the beliefs differ
    expect(JSON.stringify(spec.search)).toBe(JSON.stringify(base.search));
    expect(spec.model).toBe(base.model);
    expect(GAME_RULES.researchBonusPerClearedCard).toBeUndefined();

    // composes with p21 / p5 / p521 / p777 in either order: the final policy rules carry every override
    for (const name of [`optimal@p21=-2000+pcard=${X}+p521=1500`, `optimal@pcard=${X}+p521=1500+p21=-2000`]) {
      const pr = engineSpec(name).policyRules!;
      expect(pr.researchBonusPerClearedCard).toBe(X);
      expect(pr.score21).toBe(-2000);
      expect(pr.scoreFiveCard21).toBe(1500);
      expect(pr.scoreFiveCard).toBe(GAME_RULES.scoreFiveCard);
    }
    // and with a base engine that already decides with other rules
    const frozen = engineSpec(`p4frozen@pcard=${X}`).policyRules!;
    expect(frozen.researchBonusPerClearedCard).toBe(X);
    expect(frozen.streakBonusTable).toEqual(HISTORICAL_PHASE5_RULES.streakBonusTable);

    // the range ends are accepted
    expect(engineSpec('optimal@pcard=0').policyRules!.researchBonusPerClearedCard).toBe(0);
    expect(engineSpec(`optimal@pcard=${RESEARCH_BONUS_PER_CARD_MAX}`).policyRules!.researchBonusPerClearedCard).toBe(RESEARCH_BONUS_PER_CARD_MAX);
    // strict parsing: digits only, exactly one "=", once per name, integer 0 … 10,000 (fractions would be truncated per
    // hand by the Int32 column table; negatives push clears to ≤ 0 points, which every "this card scores" test reads as
    // a non-scoring placement)
    for (const bad of [
      'pcard=abc',
      'pcard=',
      'pcard',
      'pcard=1=2',
      'pcard=0x10',
      'pcard= 5',
      'pcard=5 ',
      'pcard=1e3',
      'pcard=1.5',
      'pcard=0.3',
      'pcard=-150',
      'pcard=+5',
      'pcard=Infinity',
      `pcard=${RESEARCH_BONUS_PER_CARD_MAX + 1}`,
      'pcard=100+pcard=200',
      'pcard=100+p21=-2000+pcard=100',
    ]) {
      expect(() => engineSpec(`optimal@${bad}`), bad).toThrow();
    }
  });

  it('bad per-card values are refused by the rules themselves, whatever builds them', () => {
    for (const bad of [0.5, 0.3, -1, -150, RESEARCH_BONUS_PER_CARD_MAX + 1, Number.NaN, Infinity, 4.3e8]) {
      expect(() => checkResearchBonusPerClearedCard(bad), String(bad)).toThrow(RangeError);
      const rules = withRules({ researchBonusPerClearedCard: bad });
      // the column table is built from resolveColumnSummary, so no search, solver or feature can run on such rules
      expect(() => getColumnTable(rules), String(bad)).toThrow(RangeError);
      expect(() => evaluateColumn(['T', '9', '2'], rules), String(bad)).toThrow(RangeError);
    }
    expect(checkResearchBonusPerClearedCard(0)).toBe(0);
    expect(checkResearchBonusPerClearedCard(RESEARCH_BONUS_PER_CARD_MAX)).toBe(RESEARCH_BONUS_PER_CARD_MAX);
    // the production path never evaluates the check's failure branch: no key, no bonus
    expect(evaluateColumn(['T', '9', '2'], GAME_RULES).points).toBe(400);
  });

  it('table points: a 3-card 21 = 400 + 3X, a five-card 21 = 1,000 + 5X; unchanged without the knob; a bust gets nothing', async () => {
    const { engineSpec } = await import('../../scripts/engines');
    const tiltedRules = engineSpec(`optimal@pcard=${X}`).policyRules!;
    const tilted = getCompactRules(tiltedRules).table;
    const real = getColumnTable(GAME_RULES);

    const short = idx(['T', '9'], 1); // + a 2 → 21 with three cards
    expect(tilted.flags[short]! & F_CLEARS).toBeTruthy();
    expect(tilted.points[short]).toBe(400 + 3 * X);
    expect(real.points[short]).toBe(400);

    const five21 = idx(['2', '3', '4', '5'], 6); // + a 7 → five-card 21
    expect(tilted.points[five21]).toBe(1000 + 5 * X);
    expect(real.points[five21]).toBe(1000);

    expect(tilted.points[idx(['A'], TEN)]).toBe(400 + 2 * X); // blackjack (soft 21)
    expect(tilted.points[idx(['7', '7'], 6)]).toBe(600 + 3 * X); // 7-7-7
    expect(tilted.points[idx(['2', '2', '2', '2'], 2)]).toBe(800 + 5 * X); // five cards, 11

    // the Int32 table and the fractional-capable evaluator agree exactly (integer bonus): same numbers everywhere
    expect(evaluateColumn(['T', '9', '2'], tiltedRules).points).toBe(tilted.points[short]);
    expect(evaluateColumn(['2', '3', '4', '5', '7'], tiltedRules).points).toBe(tilted.points[five21]);
    expect(evaluateColumn(['A', 'T'], tiltedRules).points).toBe(tilted.points[idx(['A'], TEN)]);

    const bust = idx(['T', '9'], 4); // + a 5 → 24
    expect(tilted.flags[bust]! & F_BUST).toBeTruthy();
    expect(tilted.points[bust]).toBe(0);
    expect(tilted.points[idx(['T'], 4)]).toBe(0); // no clear, no bonus

    // the whole table: identical transitions and flags, and points differ by exactly X × cards for scoring clears only;
    // every scoring clear keeps at least its real award, so it stays > 0 (what every "this card scores" test reads)
    expect(Array.from(tilted.next)).toEqual(Array.from(real.next));
    expect(Array.from(tilted.flags)).toEqual(Array.from(real.flags));
    let clears = 0;
    for (const c of [0, ...real.reachable]) {
      for (let r = 0; r < NR; r++) {
        const i = c * RANK_STRIDE + r;
        const scoringClear = (real.flags[i]! & F_CLEARS) !== 0 && (real.flags[i]! & F_BUST) === 0;
        if (scoringClear) {
          clears++;
          expect(tilted.points[i]!).toBeGreaterThan(0);
        }
        expect(tilted.points[i]! - real.points[i]!).toBe(scoringClear ? X * (real.count[c]! + 1) : 0);
      }
    }
    expect(clears).toBeGreaterThan(50);

    // the real-game path (GAME_RULES) never sees the knob
    expect(evaluateColumn(['T', '9', '2']).points).toBe(400);
    expect(evaluateColumn(['2', '3', '4', '5', '7']).points).toBe(1000);
    expect(new Set(real.points)).toEqual(new Set([0, 400, 600, 800, 1000]));
  });

  it('the exact endgame solver built on the policy rules values every cleared card at X more', () => {
    const realValue = new EndgameSolver(getCompactRules(GAME_RULES), { memoSizeLog2: 12 }).solve(fourElevens(), TEN, [encodeMove(-1, 0)]).values[0];
    expect(realValue).toBe(FOUR_ELEVENS_REAL);
    const tiltedRules = withRules({ researchBonusPerClearedCard: X });
    const tiltedValue = new EndgameSolver(getCompactRules(tiltedRules), { memoSizeLog2: 12 }).solve(fourElevens(tiltedRules), TEN, [encodeMove(-1, 0)]).values[0];
    expect(tiltedValue).toBe(realValue! + 4 * 3 * X);

    // every lane busts on the last card and no STAY is left: no bonus, with or without the knob (Perfect lost either way)
    const doomed = (rules = GAME_RULES) => {
      const s = createCompactState(4);
      ['T,2', 'T,3', 'T,4', 'T,5'].forEach((c, i) => (s.cols[i] = columnToCode(cards(c))));
      s.holds = 0;
      s.holdsUsed = rules.maxHolds;
      return s;
    };
    const busted = new EndgameSolver(getCompactRules(tiltedRules), { memoSizeLog2: 12 }).solve(doomed(tiltedRules), TEN, [encodeMove(-1, 0)]).values[0]!;
    const bustedReal = new EndgameSolver(getCompactRules(GAME_RULES), { memoSizeLog2: 12 }).solve(doomed(), TEN, [encodeMove(-1, 0)]).values[0]!;
    expect(Math.abs(busted)).toBe(0); // the solver may return -0
    expect(Math.abs(bustedReal)).toBe(0);
  });

  it('gapscale scales the root thresholds (a search control for pcard sweeps) and nothing else', async () => {
    const { engineSpec } = await import('../../scripts/engines');
    const base = engineSpec('optimal').search!;
    expect(base.confidence).toEqual({ easyGap: 300, closeGap: 100, closeBoost: 2 });
    expect(base.rootPruneMargin).toBe(300);
    expect(base.tieEpsilon).toBe(25);

    for (const name of [`optimal@pcard=${X}+gapscale=1.5`, `optimal@gapscale=1.5+pcard=${X}`]) {
      const spec = engineSpec(name);
      expect(spec.policyRules!.researchBonusPerClearedCard).toBe(X);
      expect(spec.search!.confidence).toEqual({ easyGap: 450, closeGap: 150, closeBoost: 2 });
      expect(spec.search!.rootPruneMargin).toBe(450);
      expect(spec.search!.tieEpsilon).toBe(37.5);
      // no budget, depth or other search field moves
      const { confidence: _c, rootPruneMargin: _m, tieEpsilon: _t, ...others } = spec.search!;
      const { confidence: _c0, rootPruneMargin: _m0, tieEpsilon: _t0, ...baseOthers } = base;
      expect(JSON.stringify(others)).toBe(JSON.stringify(baseOthers));
    }
    // applied after every other override, whatever the order
    for (const name of ['optimal@easy=400+gapscale=2', 'optimal@gapscale=2+easy=400']) {
      const s = engineSpec(name).search!;
      expect(s.confidence).toEqual({ easyGap: 800, closeGap: 200, closeBoost: 2 });
      expect(s.rootPruneMargin).toBe(600);
    }
    // gapscale alone changes no belief; gapscale=1 is the identity
    expect(engineSpec('optimal@gapscale=2').policyRules).toBeUndefined();
    expect(JSON.stringify(engineSpec('optimal@gapscale=1').search)).toBe(JSON.stringify(base));
    // the other control: no early stop in either arm, identical searches
    expect(JSON.stringify(engineSpec(`optimal@pcard=${X}+easy=inf`).search)).toBe(JSON.stringify(engineSpec('optimal@easy=inf').search));
    expect(engineSpec('optimal@easy=inf').search!.confidence!.easyGap).toBe(Infinity);

    expect(engineSpec('optimal@gapscale=0.5').search!.rootPruneMargin).toBe(150);
    for (const bad of ['gapscale=0', 'gapscale=0.0', 'gapscale=-1', 'gapscale=inf', 'gapscale=Infinity', 'gapscale=0x2', 'gapscale=1e1', 'gapscale=', 'gapscale', 'gapscale= 2', 'gapscale=1=2', 'gapscale=abc', 'gapscale=2+gapscale=3']) {
      expect(() => engineSpec(`optimal@${bad}`), bad).toThrow();
    }
  });

  it('a game decided with the tilted rules is still scored with the real ones (fast chooser)', () => {
    const tiltedCtx = makeEvalContext(undefined, withRules({ researchBonusPerClearedCard: X }));
    const realCtx = makeEvalContext(undefined, GAME_RULES);
    expect(tiltedCtx.cr).not.toBe(realCtx.cr);
    const choose = makeChooser('fast', tiltedCtx);
    for (let g = 0; g < 4; g++) {
      const deck = shuffledDeckIndices(createRng(deriveSeed(900_000, g)), GAME_RULES);
      expectRealAccounting(simulateGame(deck, choose, realCtx));
    }
  });

  it('the value-search engine (search tree, exact endgame, pondering) decides with the tilt and is scored with the real rules', async () => {
    const { engineSpec, REAL_RULES } = await import('../../scripts/engines');
    // the benchmark engine with smaller budgets (same code path: value-search, exact endgame from 12 cards, pondering)
    const name = `optimal@pcard=${X}+nodes=1500+egp=100000`;
    const spec = engineSpec(name);
    expect(spec.policy).toBe('value-search');
    expect(spec.search!.endgame).toEqual({ maxCards: 12, maxExpanded: 40_000, ponderExpanded: 100_000 });
    const policyCtx = makeEvalContext(STRATEGY_WEIGHTS, spec.policyRules!);
    const realCtx = makeEvalContext(STRATEGY_WEIGHTS, REAL_RULES);
    expect(policyCtx.cr).not.toBe(realCtx.cr);
    // exactly what makeChooser('value-search', …) builds inside runSimulation
    const searcher = createSearchV2(loadValueModel(spec.model!), policyCtx.cr, spec.search!);

    // (1) the searcher's OWN exact endgame values the tilt (four 3-card 21s = real + 12X), the real engine's does not
    const tiltedEg = searcher.solveEndgame(fourElevens(spec.policyRules), TEN, [encodeMove(-1, 0)], Infinity);
    expect(tiltedEg![0]).toBe(FOUR_ELEVENS_REAL + 4 * 3 * X);
    const realSpec = engineSpec('optimal@nodes=1500+egp=100000');
    const realSearcher = createSearchV2(loadValueModel(realSpec.model!), realCtx.cr, realSpec.search!);
    expect(realSearcher.solveEndgame(fourElevens(), TEN, [encodeMove(-1, 0)], Infinity)![0]).toBe(FOUR_ELEVENS_REAL);

    // (2) a whole game: tree search mid-game, the exact solver in the last 12 cards, pondering between cards
    const set = DECK_SETS.TRAIN;
    const deck = shuffledDeckIndices(createRng(deriveSeed(set.seed, 900_000)), REAL_RULES);
    const egBefore = { ...searcher.endgameStats };
    const res = simulateGame(deck, (s, r) => searcher.chooseForSimulation(s, r), realCtx);
    expectRealAccounting(res);
    expect(searcher.endgameStats.decisions - egBefore.decisions).toBeGreaterThan(0);
    expect(searcher.endgameStats.solved - egBefore.solved).toBeGreaterThan(0);

    // (3) pondering ran on the same (tilted) solver: without it the decisions in the endgame expand more states
    const noPonder = engineSpec(`optimal@pcard=${X}+nodes=1500+egp=0`);
    const plain = createSearchV2(loadValueModel(noPonder.model!), makeEvalContext(STRATEGY_WEIGHTS, noPonder.policyRules!).cr, noPonder.search!);
    const resPlain = simulateGame(deck, (s, r) => plain.chooseForSimulation(s, r), realCtx);
    expectRealAccounting(resPlain);
    expect(searcher.endgameStats.expanded - egBefore.expanded).toBeLessThan(plain.endgameStats.expanded);

    // (4) the benchmark worker's own path (runSimulation with the EngineSpec spread in) plays the same game
    const acc = runSimulation({ games: 1, seed: set.seed, startIndex: 900_000, rules: REAL_RULES, keepRecords: true, ...spec });
    expect(acc.games).toBe(1);
    expect(acc.sumScore).toBe(res.score);
  }, 60_000);
});
