import { baseline, candidateHash, hash, observation, specification, type Candidate } from './engine';
import { GAME_RULES, rulesVersion } from '../src/config/gameRules';
import { STRATEGY_WEIGHTS } from '../src/config/strategyWeights';
import { makeEvalContext } from '../src/engine/boardEvaluator';
import { compactApply, copyCompact, createCompactState, enumerateMoves, getCompactRules, moveHold, moveTarget, STEP, type CompactState } from '../src/engine/compactGame';
import { createRng, rankAt, shuffledDeckIndices } from '../src/engine/cards';
import { simulateGame } from '../src/engine/simulator';
import { createInitialState, applyCard, checkInvariants } from '../src/engine/gameEngine';
import { extractFeatures, FEATURE_NAMES, NF, NUM_PHASES, phaseOf } from '../src/engine/features';
import { loadValueModel, stateValue, modelFuture, type ValueModelData } from '../src/engine/valueModel';
import { rolloutFrom } from '../src/training/rollouts';
import { describe } from './stats';

export interface TrainingPlan { seed: number; games: number; rollouts: number; sampleEvery: number; lambda: number; iteration: number; parent: Candidate }
export interface TrainingRow { group: string; index: number; split: 'train' | 'holdout'; observation: CompactState; features: number[]; target: number; variance: number; policyHash: string; behaviorPolicyHash: string; streams: { sourceDeck: number; exploration: number; label: number }; featureVersion: string }
export const featureVersion = hash({ names: FEATURE_NAMES, phases: NUM_PHASES, semantics: 'raw noncanonical SCORE future incremental points, chance node, no discount' });
const stream = (seed: number, role: string, index: number) => parseInt(hash(['training-v1', seed, role, index]).slice(0, 8), 16);
/** Enumerate ALL legal actions, then enforce the production root no-avoidable-bust rule. */
export function safeMoves(s: CompactState, r: number): number[] {
  const cr = getCompactRules(), buf = new Int32Array(64), k = enumerateMoves(s, r, 1, cr, buf);
  const all = Array.from(buf.subarray(0, k));
  const safe = all.filter(m => !(cr.table.flags[(moveHold(m) === moveTarget(m) ? 0 : s.cols[moveTarget(m)]!) * 10 + r]! & 1));
  return safe.length ? safe : all;
}
export function greedy(c: Candidate) {
  const vm = loadValueModel(specification(c).model), cr = getCompactRules(), work = createCompactState();
  return (s: CompactState, r: number) => {
    let best = -1, value = -Infinity;
    for (const move of safeMoves(s, r)) {
      copyCompact(s, work); const w = work; compactApply(w, r, moveHold(move), moveTarget(move), cr);
      const v = stateValue(vm, w, cr, STEP.gameOver);
      if (!Number.isFinite(v)) throw new Error('Nonfinite model prediction');
      if (v > value) { value = v; best = move; }
    }
    if (best < 0) throw new Error('No legal action');
    return best;
  };
}
function features(s: CompactState, count: number): number[] {
  const out = new Float64Array(NF);
  extractFeatures(s.cols, s.deck, s.n, s.holds, s.busts, s.streak, s.score, false, getCompactRules(), out, 0, count);
  if (out.some(x => !Number.isFinite(x))) throw new Error('Invalid feature extraction');
  return Array.from(out.subarray(0, count));
}
export function collect(plan: TrainingPlan, heartbeat?: () => void): TrainingRow[] {
  const rows: TrainingRow[] = [], cr = getCompactRules(), ctx = makeEvalContext(STRATEGY_WEIGHTS, GAME_RULES);
  const reference = baseline(plan.parent.parent), refChoose = greedy(reference), parentChoose = greedy(plan.parent);
  const frozenLabelPolicy = refChoose; // B/reference mixture retention; no changing targets within iteration.
  const featureCount = specification(plan.parent).model.featureCount;
  for (let g = 0; g < plan.games; g++) {
    heartbeat?.();
    const order = shuffledDeckIndices(createRng(stream(plan.seed, 'source-deck', g)), GAME_RULES);
    const group = hash([...order]), split = g % 5 === 0 ? 'holdout' : 'train';
    const explore = createRng(stream(plan.seed, 'exploration', g));
    const states: CompactState[] = [], trace: [number, number][] = [];
    const choose = g % 2 === 0 ? refChoose : parentChoose;
    const result = simulateGame(order, (s, r) => {
      const visible = observation(s), moves = safeMoves(visible, r);
      return g % 4 === 3 && explore() < .1 ? moves[Math.floor(explore() * moves.length)]! : choose(visible, r);
    }, ctx, undefined, (r, m, s) => { trace.push([r, m]); if (s.n > 0 && s.busts < cr.maxLives && trace.length % plan.sampleEvery === 0) states.push(observation(s)); });
    let replay = createInitialState();
    for (const [r, m] of trace) {
      const h = moveHold(m), applied = applyCard(replay, rankAt(r), h < 0 ? { type: 'PLAY', column: moveTarget(m) } : { type: 'HOLD_AND_PLAY', holdColumn: h, column: moveTarget(m) });
      if (!applied.ok) throw new Error('Training trajectory replay illegal'); replay = applied.state;
    }
    if (!replay.gameOver || replay.currentScore !== result.score || replay.bustsUsed !== result.busts || replay.holdsUsed !== result.holdsUsed || result.avoidableBusts || checkInvariants(replay).length) throw new Error('Training trajectory replay disagreement');
    // Label AFTER source simulation: rollout STEP scratch must not overwrite simulator accounting.
    for (let j = 0; j < states.length; j++) {
      const s = states[j]!, random = createRng(stream(plan.seed, 'label-' + g, j)), values: number[] = [];
      for (let k = 0; k < plan.rollouts; k++) values.push(rolloutFrom(s, frozenLabelPolicy, cr, random, createCompactState(), new Uint8Array(52)) - s.score);
      const d = describe(values);
      rows.push({ group, index: j, split, observation: s, features: features(s, featureCount), target: d.mean, variance: d.sd ** 2, policyHash: candidateHash(reference), behaviorPolicyHash: candidateHash(g % 2 === 0 ? reference : plan.parent), streams: { sourceDeck: stream(plan.seed, 'source-deck', g), exploration: stream(plan.seed, 'exploration', g), label: stream(plan.seed, 'label-' + g, j) }, featureVersion });
    }
  }
  return rows;
}
/** Streaming Givens QR on standardized design + ridge pseudo-observations.
 * No inverse/normal equations; positive regularization, explicit finite checks. */
export function ridge(x: number[][], y: number[], lambda: number) {
  if (!x.length || x.length !== y.length || !(lambda > 0) || !Number.isFinite(lambda)) throw new Error('Invalid ridge input');
  const p = x[0]!.length;
  if (!p || x.some(r => r.length !== p || r.some(v => !Number.isFinite(v))) || y.some(v => !Number.isFinite(v))) throw new Error('Nonfinite/malformed training data');
  const mean = Array(p).fill(0) as number[], scale = Array(p).fill(0) as number[];
  for (let j = 1; j < p; j++) { mean[j] = x.reduce((s, row) => s + row[j]!, 0) / x.length; scale[j] = Math.sqrt(x.reduce((s, row) => s + (row[j]! - mean[j]!) ** 2, 0) / x.length); }
  const active = [0, ...Array.from({ length: p - 1 }, (_, i) => i + 1).filter(j => scale[j]! > 1e-9)];
  const m = active.length, R = Array.from({ length: m }, () => Array(m).fill(0) as number[]), z = Array(m).fill(0) as number[];
  const add = (row: number[], target: number) => {
    for (let j = 0; j < m; j++) {
      const a = R[j]![j]!, b = row[j]!, norm = Math.hypot(a, b); if (!norm) continue;
      const c = a / norm, s = b / norm;
      for (let k = j; k < m; k++) { const old = R[j]![k]!; R[j]![k] = c * old + s * row[k]!; row[k] = -s * old + c * row[k]!; }
      const old = z[j]!; z[j] = c * old + s * target; target = -s * old + c * target;
    }
  };
  for (let j = 1; j < m; j++) { const a = Array(m).fill(0) as number[]; a[j] = Math.sqrt(lambda * x.length); add(a, 0); }
  x.forEach((row, i) => add(active.map(j => j === 0 ? 1 : (row[j]! - mean[j]!) / scale[j]!), y[i]!));
  const w = Array(m).fill(0) as number[];
  for (let j = m - 1; j >= 0; j--) { if (Math.abs(R[j]![j]!) < 1e-12) throw new Error('Ill-conditioned QR'); w[j] = (z[j]! - w.slice(j + 1).reduce((s, v, i) => s + v * R[j]![j + 1 + i]!, 0)) / R[j]![j]!; }
  const raw = Array(p).fill(0) as number[]; raw[0] = w[0]!;
  for (let j = 1; j < m; j++) { const f = active[j]!; raw[f] = w[j]! / scale[f]!; raw[0]! -= raw[f]! * mean[f]!; }
  if (raw.some(v => !Number.isFinite(v) || Math.abs(v) > 1e7)) throw new Error('Unreasonable fitted weights');
  return { weights: raw, preprocessing: { mean, scale, active, foldedToRaw: true } };
}
export function train(plan: TrainingPlan, heartbeat?: () => void) {
  if (!Number.isInteger(plan.games) || plan.games < 10 || plan.games > 256 || !Number.isInteger(plan.rollouts) || plan.rollouts < 2 || plan.rollouts > 32 || !Number.isInteger(plan.sampleEvery) || plan.sampleEvery < 2 || plan.sampleEvery > 12 || !Number.isInteger(plan.iteration) || plan.iteration < 1 || plan.iteration > 10) throw new Error('Invalid bounded training plan');
  if (!Number.isInteger(plan.seed) || plan.seed < 0 || plan.seed > 0xffffffff || !Number.isFinite(plan.lambda) || plan.lambda <= 0) throw new Error('Invalid training seed/regularization');
  const rows = collect(plan, heartbeat), base = specification(plan.parent).model;
  if (base.net || base.laneTables || base.canonicalLanes || base.disabledGroups || base.profileKey !== 'SCORE') throw new Error('Training supports current raw linear SCORE features only');
  const F = base.featureCount;
  const vm = loadValueModel(base), weights = [...base.weights], preprocessing: unknown[] = [];
  const predict = (r: TrainingRow, w: readonly number[]) => r.features.reduce((s, v, j) => s + v * w[phaseOf(r.observation.n) * F + j]!, 0);
  for (let phase = 0; phase < NUM_PHASES; phase++) {
    const selected = rows.filter(r => r.split === 'train' && phaseOf(r.observation.n) === phase);
    if (selected.length < 8) { preprocessing.push({ phase, rows: selected.length, retainedParent: true }); continue; }
    const fit = ridge(selected.map(r => r.features), selected.map(r => r.target - predict(r, base.weights)), plan.lambda);
    for (let j = 0; j < F; j++) weights[phase * F + j]! += fit.weights[j]!;
    preprocessing.push({ phase, rows: selected.length, ...fit.preprocessing });
  }
  const dataHash = hash(rows.map(r => ({ ...r, observation: { ...r.observation, cols: [...r.observation.cols], deck: [...r.observation.deck] } })));
  const artifact: ValueModelData = { ...base, name: 'trained-' + dataHash.slice(0, 12), weights, version: base.version + 1, rulesVersion: rulesVersion(), provenance: { ...base.provenance, trainedAt: 'reproducible-content-artifact-v1', trainSet: dataHash, states: rows.filter(r => r.split === 'train').length, rolloutsPerState: plan.rollouts, rolloutPolicy: 'safe greedy frozen reference, independent observation-conditioned without-replacement shuffle', iteration: plan.iteration, notes: 'Residual ridge QR; raw folded scaling; whole-deck holdout; noisy future incremental score including terminal Perfect, gamma=1' } };
  // Parent validation metadata describes a different policy and must not travel with fitted weights.
  delete (artifact as { validation?: unknown }).validation;
  delete (artifact as { searchValidation?: unknown }).searchValidation;
  const loaded = loadValueModel(artifact);
  const test = rows.filter(r => r.split === 'holdout');
  if (!test.length || test.some(r => rows.some(t => t.split === 'train' && t.group === r.group))) throw new Error('Invalid grouped split');
  const diagnostics = (selected: TrainingRow[]) => {
    if (!selected.length) return { n: 0, residualMean: null, mae: null, rmse: null };
    const residuals = selected.map(r => predict(r, weights) - r.target);
    return { n: selected.length, residualMean: describe(residuals).mean, mae: describe(residuals.map(Math.abs)).mean, rmse: Math.sqrt(describe(residuals.map(x => x * x)).mean), parentRmse: Math.sqrt(describe(selected.map(r => (predict(r, base.weights) - r.target) ** 2)).mean) };
  };
  for (const r of rows) {
    const s = r.observation, runtime = modelFuture(loaded, s.cols, s.deck, s.n, s.holds, s.busts, s.streak, s.score, getCompactRules());
    if (!Number.isFinite(runtime) || Math.abs(runtime - predict(r, weights)) > 1e-6) throw new Error('Training/inference feature mismatch');
    const parent = modelFuture(vm, s.cols, s.deck, s.n, s.holds, s.busts, s.streak, s.score, getCompactRules());
    if (Math.abs(parent - predict(r, base.weights)) > 1e-6) throw new Error('Parent feature semantics mismatch');
  }
  const candidate: Candidate = { ...plan.parent, id: artifact.name, artifact, weights: undefined, method: 'training', hypothesis: 'Residual future-value calibration from development-only frozen-policy rollouts; requires full-game screening, not assumed stronger', training: { datasetHash: dataHash, iteration: plan.iteration, parentHash: candidateHash(plan.parent) } };
  specification(candidate);
  const parentRank = greedy(plan.parent), candidateRank = greedy(candidate), rolloutRank = greedy(baseline(plan.parent.parent));
  const rolloutWork = createCompactState(), rolloutOrder = new Uint8Array(52);
  const rankDiagnostics = test.slice(0, 8).map((row, probe) => {
    const s = observation(row.observation), r = s.deck.findIndex(n => n > 0);
    s.deck[r]!--; s.n--;
    const moves = safeMoves(s, r), values = moves.map(move => {
      const after = observation(s); compactApply(after, r, moveHold(move), moveTarget(move), getCompactRules());
      const terminal = STEP.gameOver;
      const returns = Array.from({ length: plan.rollouts }, (_, k) => terminal ? after.score : rolloutFrom(after, rolloutRank, getCompactRules(), createRng(stream(plan.seed, 'rank-' + probe, k)), rolloutWork, rolloutOrder));
      return { move, target: describe(returns).mean };
    });
    const baseMove = parentRank(observation(s), r), candidateMove = candidateRank(observation(s), r);
    const top = [...values].sort((a, b) => b.target - a.target)[0]!;
    return { group: row.group, r, baseMove, candidateMove, actionChanged: baseMove !== candidateMove, candidateMatchesNoisyTop: candidateMove === top.move, candidateNoisyRegret: top.target - values.find(v => v.move === candidateMove)!.target, values };
  });
  const report = { version: 1, actionRanking: { probes: rankDiagnostics, limitation: 'At most 8 held-out development probes, first available rank, noisy 2+ continuation labels with common random numbers across actions; not general ranking accuracy or confirmation' }, plan: { ...plan, parent: candidateHash(plan.parent) }, dataHash, featureVersion, target: 'Noisy mean future incremental score, no discount, terminal Perfect included; not exact/optimal value', labelPolicy: candidateHash(baseline(plan.parent.parent)), holdout: diagnostics(test), phases: Array.from({ length: NUM_PHASES }, (_, p) => ({ phase: p, ...diagnostics(test.filter(r => phaseOf(r.observation.n) === p)) })), holds: [0, 1, 2].map(h => ({ holds: h, ...diagnostics(test.filter(r => r.observation.holds === h)) })), streaks: [0, 1, 2, 3].map(s => ({ streak: s, ...diagnostics(test.filter(r => r.observation.streak === s)) })), scoreSlices: [0, 4000, 8000].map(s => ({ fromScore: s, ...diagnostics(test.filter(r => r.observation.score >= s && r.observation.score < s + 4000)) })), preprocessing, groups: { train: [...new Set(rows.filter(r => r.split === 'train').map(r => r.group))], holdout: [...new Set(test.map(r => r.group))] }, warning: 'Development diagnostics only. Greedy rollout labels are policy-conditional; full search policy improvement not established.' };
  return { candidate, report, rows };
}
