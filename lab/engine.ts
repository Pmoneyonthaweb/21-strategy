import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { engineSpec, deckOf } from '../scripts/engines';
import { GAME_RULES, rulesVersion } from '../src/config/gameRules';
import { STRATEGY_WEIGHTS } from '../src/config/strategyWeights';
import { makeEvalContext } from '../src/engine/boardEvaluator';
import { makeChooser, simulateGame, type GameResult } from '../src/engine/simulator';
import { applyCard, createInitialState, checkInvariants } from '../src/engine/gameEngine';
import { moveHold, moveTarget, encodeMove, type CompactState } from '../src/engine/compactGame';
import { rankAt, createRng } from '../src/engine/cards';
import { loadValueModel, type ValueModelData } from '../src/engine/valueModel';
import { OPTIMAL_LIVE_SEARCH, PRODUCTION_SAFETY } from '../src/engine/strategyEngineV2';
import { endgameSolverFor } from '../src/engine/endgameSolver';
import { recommendMoveV2 } from '../src/engine/strategyEngineV2Live';
import { evaluateColumn } from '../src/engine/scoringEngine';
import B from './models/maze-lin-v1c.json';
import C from './models/maze-lin-v2a.json';
import D from './models/maze-lin-v3b.json';

export const models: Record<string, ValueModelData> = { [B.name]: B as ValueModelData, [C.name]: C as ValueModelData, [D.name]: D as ValueModelData };
export const hash = (x: unknown): string => createHash('sha256').update(JSON.stringify(x)).digest('hex');
export interface Candidate { id: string; parent: string; model: string; knobs: Record<string, number>; weights?: number[]; method: string; hypothesis: string }
export const baseline = (model = 'maze-lin-v1c'): Candidate => ({ id: model, parent: model, model, knobs: {}, method: 'baseline', hypothesis: 'Source-backed frozen baseline replay' });
export const registry = ['streak-full-v2', ...Object.keys(models)];
export function specification(c: Candidate, live = false) {
  if (!registry.includes(c.model)) throw new Error('Unknown model');
  const allowed: Record<string, [number, number]> = { four: [-100, 300], four18: [-100, 200], gamma: [.8, 1], nodes: [1000, 32000], eg: [10, 13], egred: [0, 1], cover: [0, 200], streakw: [0, 1] };
  for (const [k, v] of Object.entries(c.knobs)) if (!allowed[k] || !Number.isFinite(v) || v < allowed[k]![0] || v > allowed[k]![1]) throw new Error(`Unsafe candidate parameter ${k}`);
  const suffix = Object.entries(c.knobs).map(([k, v]) => `${k}=${v}`).join('+');
  const spec = engineSpec(`optimal${suffix ? '@' + suffix : ''}`);
  let model = c.model === 'streak-full-v2' ? spec.model! : models[c.model]!;
  if (c.weights) { if (c.weights.length !== model.weights.length || c.weights.some(v => !Number.isFinite(v) || Math.abs(v) > 1e7)) throw new Error('Invalid candidate weights'); model = { ...model, name: c.id, weights: c.weights }; }
  if (model.rulesVersion !== undefined && model.rulesVersion !== rulesVersion()) throw new Error('Model rules mismatch');
  // The frozen phase-3 production leaf predates rulesVersion tags; source file hash pins it.
  if (model.rulesVersion === undefined && c.model !== 'streak-full-v2') throw new Error('Untagged research model refused');
  loadValueModel(model);
  return { ...spec, model, search: { ...spec.search!, ...(live ? { ...OPTIMAL_LIVE_SEARCH, endgame: spec.search!.endgame ? { ...spec.search!.endgame, ponderExpanded: undefined } : undefined, nodeBudget: Infinity } : {}), ...PRODUCTION_SAFETY } };
}
export interface Arm { result: GameResult; moves: number[]; cards: number[]; decisionMs: number[]; replayVerified: boolean; live: boolean; elapsedMs: number }
export function play(c: Candidate, seed: number, index: number, live = false): Arm {
  // New chooser and solver per deck. No cross-deck memo dependence or worker-layout effects.
  const spec = specification(c, live), ctx = makeEvalContext(STRATEGY_WEIGHTS, GAME_RULES);
  // Repository solver instances are shared, so explicitly reset between decks AND arms.
  endgameSolverFor(ctx.cr, 20, spec.search.bustPenalty ?? 0, spec.search.endgame?.reductions === true, { safeOnly: true, target: spec.search.endgameTarget })?.clearMemo();
  const choose = makeChooser(spec.policy, ctx, 2, createRng(seed ^ index), spec.model, spec.search);
  const moves: number[] = [], cards: number[] = [], decisionMs: number[] = [];
  let liveState = createInitialState();
  const started = performance.now();
  const result = simulateGame(deckOf(seed, index), (s: CompactState, r: number) => {
    const t = performance.now();
    let m: number;
    if (live) {
      const rec = recommendMoveV2(liveState, rankAt(r), { model: spec.model, search: spec.search, timeBudgetMs: 28 });
      m = encodeMove(rec.move.type === 'HOLD_AND_PLAY' ? rec.move.holdColumn : -1, rec.move.column);
      const applied = applyCard(liveState, rankAt(r), rec.move);
      if (!applied.ok) throw new Error('Live recommender returned illegal move');
      liveState = applied.state;
    } else m = choose(s, r);
    decisionMs.push(performance.now() - t); return m;
  }, ctx, undefined, (r, m) => { cards.push(r); moves.push(m); });
  let state = createInitialState(), avoidable = 0;
  for (let i = 0; i < moves.length; i++) {
    const h = moveHold(moves[i]!), column = moveTarget(moves[i]!), card = rankAt(cards[i]!);
    const wouldBust = evaluateColumn([...(h === column ? [] : state.columns[column]!), card]).busted;
    const safeExists = state.holdsRemaining > 0 || state.columns.some(col => !evaluateColumn([...col, card]).busted);
    if (wouldBust && safeExists) avoidable++;
    const next = applyCard(state, card, h < 0 ? { type: 'PLAY', column } : { type: 'HOLD_AND_PLAY', column, holdColumn: h });
    if (!next.ok) throw new Error(`Independent replay illegal: ${next.error.message}`);
    state = next.state;
  }
  if (!state.gameOver || state.currentScore !== result.score || state.bustsUsed !== result.busts || state.holdsUsed !== result.holdsUsed || avoidable !== result.avoidableBusts || checkInvariants(state).length) throw new Error('Independent replay disagreement');
  return { result, moves, cards, decisionMs, replayVerified: true, live, elapsedMs: performance.now() - started };
}
export function playPair(candidate: Candidate, seed: number, index: number, live = false) {
  const base = baseline(candidate.parent);
  // Alternate arm order to reduce systematic timing bias.
  let a: Arm, b: Arm;
  if (index % 2) { b = play(candidate, seed, index, live); a = play(base, seed, index, live); }
  else { a = play(base, seed, index, live); b = play(candidate, seed, index, live); }
  return { index, seed, deckHash: hash([...deckOf(seed, index)]), baseline: a, candidate: b };
}
export type Pair = ReturnType<typeof playPair>;
export function identity(c: Candidate) {
  const s = specification(c);
  return { ...c, identity: hash({ model: s.model, search: s.search, rules: GAME_RULES }), modelHash: hash(s.model), search: s.search, rules: rulesVersion() };
}
