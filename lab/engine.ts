import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { engineSpec, deckOf } from '../scripts/engines';
import { GAME_RULES, rulesVersion } from '../src/config/gameRules';
import { STRATEGY_WEIGHTS } from '../src/config/strategyWeights';
import { makeEvalContext } from '../src/engine/boardEvaluator';
import { makeChooser, simulateGame, type GameResult } from '../src/engine/simulator';
import { applyCard, createInitialState, checkInvariants } from '../src/engine/gameEngine';
import { moveHold, moveTarget, encodeMove, copyCompact, createCompactState, type CompactState } from '../src/engine/compactGame';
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
export function canonical(x: unknown): string {
  if (x === null || typeof x !== 'object') return JSON.stringify(x) ?? 'null';
  if (Array.isArray(x) || ArrayBuffer.isView(x)) return '[' + Array.from(x as ArrayLike<unknown>, canonical).join(',') + ']';
  return '{' + Object.entries(x).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => JSON.stringify(k) + ':' + canonical(v)).join(',') + '}';
}
export const hash = (x: unknown): string => createHash('sha256').update(canonical(x)).digest('hex');
declare const __LAB_SOURCE_HASH__: string;
export const sourceFingerprint = typeof __LAB_SOURCE_HASH__ === 'undefined' ? 'unbundled-development' : __LAB_SOURCE_HASH__;
export const evaluatorVersion = 'lab-v3-observation-copy-independent-streams-memo-reset:' + sourceFingerprint;
export const deckHash = (seed: number, index: number) => hash([...deckOf(seed, index)]);
export const policySeed = (index: number) => parseInt(hash(['policy-rollout-v1', index]).slice(0, 8), 16);
export function observation(s: CompactState): CompactState { const out = createCompactState(s.cols.length); copyCompact(s, out); return out; }
export interface Candidate { id: string; parent: string; model: string; knobs: Record<string, number>; weights?: number[]; method: string; hypothesis: string; artifact?: ValueModelData; training?: { datasetHash: string; iteration: number; parentHash: string } }
export const baseline = (model = 'maze-lin-v1c'): Candidate => ({ id: model, parent: model, model, knobs: {}, method: 'baseline', hypothesis: 'Source-backed frozen baseline replay' });
export const registry = ['streak-full-v2', ...Object.keys(models)];
export function specification(c: Candidate, live = false) {
  if (!registry.includes(c.model)) throw new Error('Unknown model');
  const allowed: Record<string, [number, number]> = { four: [-100, 300], four18: [-100, 200], gamma: [.8, 1], nodes: [1000, 32000], eg: [10, 13], egred: [0, 1], cover: [0, 200], streakw: [0, 1] };
  for (const [k, v] of Object.entries(c.knobs)) if (!allowed[k] || !Number.isFinite(v) || v < allowed[k]![0] || v > allowed[k]![1]) throw new Error(`Unsafe candidate parameter ${k}`);
  if (typeof c.id !== 'string' || !c.id.length || c.id.length > 160 || typeof c.hypothesis !== 'string' || c.hypothesis.length > 4000 || !c.knobs || Array.isArray(c.knobs)) throw new Error('Invalid declarative candidate');
  const fields = ['id', 'parent', 'model', 'knobs', 'weights', 'method', 'hypothesis', 'artifact', 'training'];
  if (Object.keys(c).some(k => !fields.includes(k)) || !registry.includes(c.parent)) throw new Error('Unsupported candidate payload');
  const suffix = Object.entries(c.knobs).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('+');
  const spec = engineSpec(`optimal${suffix ? '@' + suffix : ''}`);
  let model = c.model === 'streak-full-v2' ? spec.model! : models[c.model]!;
  if (c.artifact) {
    const a = c.artifact;
    if (!Number.isInteger(a.version) || a.version < 1 || a.profileId !== model.profileId || !Array.isArray(a.weights) || a.net || a.laneTables || a.canonicalLanes || a.disabledGroups || a.profileKey !== model.profileKey || a.rulesVersion !== rulesVersion() || a.weights.some(v => !Number.isFinite(v) || Math.abs(v) > 1e7)) throw new Error('Unsupported/invalid trained model');
    model = a;
  }
  if (c.weights) { if (c.weights.length !== model.weights.length || c.weights.some(v => !Number.isFinite(v) || Math.abs(v) > 1e7)) throw new Error('Invalid candidate weights'); model = { ...model, name: c.id, weights: c.weights }; }
  if (model.rulesVersion !== undefined && model.rulesVersion !== rulesVersion()) throw new Error('Model rules mismatch');
  // The frozen phase-3 production leaf predates rulesVersion tags; source file hash pins it.
  if (model.rulesVersion === undefined && c.model !== 'streak-full-v2') throw new Error('Untagged research model refused');
  if (model.weights.some(v => !Number.isFinite(v) || Math.abs(v) > 1e7)) throw new Error('Invalid model weights');
  loadValueModel(model);
  return { ...spec, model, search: { ...spec.search!, ...(live ? { ...OPTIMAL_LIVE_SEARCH, endgame: spec.search!.endgame ? { ...spec.search!.endgame, ponderExpanded: undefined } : undefined, nodeBudget: Infinity } : {}), ...PRODUCTION_SAFETY } };
}
export interface Arm { result: GameResult; moves: number[]; cards: number[]; decisionMs: number[]; replayVerified: boolean; live: boolean; elapsedMs: number; policyMs: number; replayMs: number; setupMs: number; phases: string[]; cache: { memoBytes: number; capacity: number; filled: number; limitation: string } | null }
export function play(c: Candidate, seed: number, index: number, live = false, heartbeat?: () => void): Arm {
  const setupStarted = performance.now();
  // New chooser and solver per deck. No cross-deck memo dependence or worker-layout effects.
  const spec = specification(c, live), ctx = makeEvalContext(STRATEGY_WEIGHTS, GAME_RULES);
  // Repository solver instances are shared, so explicitly reset between decks AND arms.
  const solver = endgameSolverFor(ctx.cr, 20, spec.search.bustPenalty ?? 0, spec.search.endgame?.reductions === true, { safeOnly: true, target: spec.search.endgameTarget });
  solver?.clearMemo();
  const choose = makeChooser(spec.policy, ctx, 2, createRng(policySeed(index)), spec.model, spec.search);
  const visible = createCompactState();
  const moves: number[] = [], cards: number[] = [], decisionMs: number[] = [], phases: string[] = [];
  let liveState = createInitialState();
  const started = performance.now();
  const result = simulateGame(deckOf(seed, index), (s: CompactState, r: number) => {
    heartbeat?.();
    const t = performance.now();
    let m: number;
    if (live) {
      const rec = recommendMoveV2(liveState, rankAt(r), { model: spec.model, search: spec.search, timeBudgetMs: 28 });
      m = encodeMove(rec.move.type === 'HOLD_AND_PLAY' ? rec.move.holdColumn : -1, rec.move.column);
      const applied = applyCard(liveState, rankAt(r), rec.move);
      if (!applied.ok) throw new Error('Live recommender returned illegal move');
      liveState = applied.state;
    } else { copyCompact(s, visible); m = choose(visible, r); }
    decisionMs.push(performance.now() - t); phases.push(s.n >= 34 ? 'early' : s.n >= 13 ? 'middle' : 'late'); return m;
  }, ctx, undefined, (r, m) => { cards.push(r); moves.push(m); });
  const replayStarted = performance.now();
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
  const replayMs = performance.now() - replayStarted;
  const cache = solver ? { memoBytes: solver.memoBytes(), capacity: solver.memoCapacity, filled: solver.memoFilled(), limitation: 'Exact solver fixed memo only; auxiliary partition caches excluded, hit/eviction counters unavailable in read-only production API' } : null;
  return { result, moves, cards, decisionMs, phases, cache, replayVerified: true, live, elapsedMs: performance.now() - started, setupMs: started - setupStarted, policyMs: decisionMs.reduce((s, n) => s + n, 0), replayMs };
}
export function playPair(candidate: Candidate, seed: number, index: number, live = false, heartbeat?: () => void) {
  const base = baseline(candidate.parent);
  // Alternate arm order to reduce systematic timing bias.
  let a: Arm, b: Arm;
  if (index % 2) { b = play(candidate, seed, index, live, heartbeat); a = play(base, seed, index, live, heartbeat); }
  else { a = play(base, seed, index, live, heartbeat); b = play(candidate, seed, index, live, heartbeat); }
  return { index, seed, deckHash: hash([...deckOf(seed, index)]), baseline: a, candidate: b };
}
export type Pair = ReturnType<typeof playPair>;
export function candidateHash(c: Candidate) { const s = specification(c); return hash({ comparator: c.parent, model: { ...s.model, name: undefined, version: undefined, provenance: undefined, validation: undefined, searchValidation: undefined }, search: s.search, rules: GAME_RULES, evaluatorVersion }); }
export function identity(c: Candidate) {
  const s = specification(c);
  return { ...c, identity: hash({ model: s.model, search: s.search, rules: GAME_RULES, evaluatorVersion }), evaluatorVersion, policyStream: 'policy-rollout-v1 independent of deck seed', modelHash: hash(s.model), search: s.search, rules: rulesVersion() };
}
