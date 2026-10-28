/**
 * WORKER 4 — held-out decision ranking comparison (no full games).
 *
 *   node --import tsx maze/scripts/worker4Rank.ts
 *
 * Source stream seed 6800001, games [0,120), card indices 6/18/30 (disjoint from the fit stream 6600001 and
 * from PR #12's 6000001/200007+10j states). Each decision state is reached by B's 800-node continuation policy;
 * at that state three arms answer with the SAME production search configuration (OPTIMAL_SIM_SEARCH, 8,000 nodes):
 *   B, B+constant (maze-lin-v1c-w4const), B+Δ (maze-lin-v1c-w4).
 * Records the chosen (hold,target) of every arm, the root values of the chosen moves, the state features and Δ.
 * Predeclared gate: the candidate must change >= 2 % of decisions, else it is inert.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRng, deriveSeed, shuffledDeckIndices } from '../../src/engine/cards';
import { compactApply, createCompactState, enumerateMoves, getCompactRules, moveHold, moveTarget, STEP } from '../../src/engine/compactGame';
import { extractFeatures, NF } from '../../src/engine/features';
import { createSearchV2, OPTIMAL_SIM_SEARCH } from '../../src/engine/strategyEngineV2';
import { loadValueModel } from '../../src/engine/valueModel';
import { GAME_RULES } from '../../src/config/gameRules';
import { STRATEGY_MODELS } from '../../src/strategies/index';
import { makeContPolicy } from '../src/labels';

const OUT = 'maze/results/worker4';
const SRC_SEED = 6_800_001;
const GAMES = 120;
const IDX = [6, 18, 30] as const;
const F1 = 83, F2 = 87;
const MIN_CHANGE_RATE = 0.02;
const ARMS = ['B', 'B+c', 'B+Δ'] as const;
const NAMES = { B: 'maze-lin-v1c', 'B+c': 'maze-lin-v1c-w4const', 'B+Δ': 'maze-lin-v1c-w4' } as const;

const cr = getCompactRules(GAME_RULES);
const models = Object.fromEntries(ARMS.map((a) => [a, loadValueModel(STRATEGY_MODELS[NAMES[a]]!)])) as Record<(typeof ARMS)[number], ReturnType<typeof loadValueModel>>;
const bModel = models.B;
const feat = new Float64Array(NF);
const moveBuf = new Int32Array(64);

/** Seeded deltas, read from the fit summary for reporting only. */
const fit = JSON.parse(readFileSync(`${OUT}/fit-summary.json`, 'utf8'));
const dF1: number = fit.appliedDeltas.f1, dF2: number = fit.appliedDeltas.f2;
const mu1: number = fit.features.mean[0], mu2: number = fit.features.mean[1];

interface Row {
  game: number; cardIndex: number; card: number; remaining: number; score: number;
  chosen: Record<string, number>; chosenValue: Record<string, number | null>; best: Record<string, number | null>;
  changed: Record<string, boolean>; x1: number; x2: number; delta: number;
}

mkdirSync(OUT, { recursive: true });
const policy = makeContPolicy(bModel, cr, 800);
const rows: Row[] = [];
for (let game = 0; game < GAMES; game++) {
  const order = shuffledDeckIndices(createRng(deriveSeed(SRC_SEED, game)), GAME_RULES);
  const s = createCompactState(4);
  for (let r = 0; r < 10; r++) { s.deck[r] = GAME_RULES.deckComposition[r]!; s.n += s.deck[r]!; }
  s.holds = GAME_RULES.maxHolds;
  policy.reset();
  for (let cardIndex = 0; cardIndex <= IDX[2]; cardIndex++) {
    const card = order[cardIndex]!;
    if (IDX.includes(cardIndex as (typeof IDX)[number])) {
      extractFeatures(s.cols, s.deck, s.n, s.holds, s.busts, s.streak, s.score, false, cr, feat, 0, 103);
      const x1 = feat[F1]!, x2 = feat[F2]!;
      const chosen: Record<string, number> = {}, chosenValue: Record<string, number | null> = {}, best: Record<string, number | null> = {};
      const legal = enumerateMoves(s, card, 1, cr, moveBuf);
      const moves = Array.from(moveBuf.subarray(0, legal));
      for (const arm of ARMS) {
        const search = createSearchV2(models[arm], cr, OPTIMAL_SIM_SEARCH);
        const w = createCompactState(4);
        w.cols.set(s.cols); w.deck.set(s.deck); w.n = s.n; w.holds = s.holds; w.holdsUsed = s.holdsUsed;
        w.busts = s.busts; w.streak = s.streak; w.score = s.score;
        const mv = search.chooseForSimulation(w, card);
        chosen[arm] = mv;
        const vals = search.rootValuesForSimulation(w, card, moves);
        if (vals) {
          const idx = moves.indexOf(mv);
          chosenValue[arm] = idx >= 0 ? vals[idx]! : null;
          let b = -Infinity;
          for (let i = 0; i < moves.length; i++) if (vals[i]! > b) b = vals[i]!;
          best[arm] = Number.isFinite(b) ? b : null;
        } else { chosenValue[arm] = null; best[arm] = null; }
      }
      rows.push({ game, cardIndex, card, remaining: s.n, score: s.score, chosen, chosenValue, best,
        changed: { 'B+c': chosen['B+c'] !== chosen.B, 'B+Δ': chosen['B+Δ'] !== chosen.B },
        x1, x2, delta: dF1 * (x1 - mu1) + dF2 * (x2 - mu2) });
    }
    s.deck[card]!--; s.n--;
    const mv = policy.search.chooseForSimulation(s, card);
    compactApply(s, card, moveHold(mv), moveTarget(mv), cr);
    if (STEP.gameOver) break;
  }
}

const n = rows.length;
const rate = (arm: 'B+c' | 'B+Δ') => rows.filter((r) => r.changed[arm]).length / n;
const both = rows.filter((r) => r.changed['B+c'] && r.changed['B+Δ']).length;
const candOnly = rows.filter((r) => r.changed['B+Δ'] && !r.changed['B+c']).length;
const constOnly = rows.filter((r) => r.changed['B+c'] && !r.changed['B+Δ']).length;
const deltaStats = (arm: 'B' | 'B+c' | 'B+Δ') => {
  const v = rows.map((r) => r.chosenValue[arm]).filter((x): x is number => x !== null);
  return { n: v.length, mean: v.reduce((a, b) => a + b, 0) / Math.max(1, v.length) };
};
const rev = (mv: number) => ({ hold: moveHold(mv), target: moveTarget(mv) });
const changedDetail = rows.filter((r) => r.changed['B+Δ'] || r.changed['B+c']).slice(0, 60).map((r) => ({
  game: r.game, cardIndex: r.cardIndex, card: r.card, remaining: r.remaining, score: r.score,
  B: rev(r.chosen.B), constArm: rev(r.chosen['B+c']), candidate: rev(r.chosen['B+Δ']),
  changedBy: (['B+c', 'B+Δ'] as const).filter((a) => r.changed[a]),
  bValue: r.chosenValue.B, candidateValue: r.chosenValue['B+Δ'],
  bBest: r.best.B, candidateBest: r.best['B+Δ'], delta: r.delta,
}));

const summary = {
  schema: 'maze-worker4-rank/1',
  sourceSeed: SRC_SEED, games: GAMES, cardIndices: IDX, decisions: n,
  search: { config: 'OPTIMAL_SIM_SEARCH (engine `optimal` semantics)', nodeBudget: OPTIMAL_SIM_SEARCH.nodeBudget, endgame: OPTIMAL_SIM_SEARCH.endgame },
  models: NAMES, appliedDeltas: { f1: dF1, f2: dF2 }, minChangeRate: MIN_CHANGE_RATE,
  changeRate: { constArm: rate('B+c'), candidate: rate('B+Δ') },
  changeCounts: { any: rows.filter((r) => r.changed['B+c'] || r.changed['B+Δ']).length, both, candidateOnly: candOnly, constOnly },
  inert: rate('B+Δ') < MIN_CHANGE_RATE,
  value: { B: deltaStats('B'), constArm: deltaStats('B+c'), candidate: deltaStats('B+Δ') },
  deltaRange: { min: Math.min(...rows.map((r) => r.delta)), max: Math.max(...rows.map((r) => r.delta)),
    mean: rows.reduce((a, r) => a + r.delta, 0) / n },
  changedDetail, rows,
};
writeFileSync(`${OUT}/rank.json`, JSON.stringify(summary, null, 1) + '\n');
console.log(JSON.stringify({ decisions: n, changeRate: summary.changeRate, changeCounts: summary.changeCounts, inert: summary.inert,
  deltaRange: summary.deltaRange, value: summary.value }, null, 2));
if (summary.inert) { console.error('CANDIDATE INERT (<2% of held-out decisions) — stop per the predeclared rule'); process.exit(3); }
