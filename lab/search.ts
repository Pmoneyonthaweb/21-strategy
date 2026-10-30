import { baseline, candidateHash, hash, specification, type Candidate } from './engine';
import { rng } from './stats';
import { collect } from './training';
import { createSearchV2 } from '../src/engine/strategyEngineV2';
import { loadValueModel } from '../src/engine/valueModel';
import { getCompactRules } from '../src/engine/compactGame';
import { observation } from './engine';
export const methods = ['random', 'bayesian', 'evolutionary', 'coordinate', 'search', 'weights', 'td'] as const;
export type Method = typeof methods[number];
export interface Observation { candidate: Candidate; fitness: number; uncertainty: number; cpuSeconds?: number }
/** Deterministic 20% random floor; otherwise rotate under-sampled families or exploit
 * positive conservative development gain / completed task CPU with diminishing returns. */
export function chooseFamily(sequence: number, observations: Observation[]): Method {
  const supported = methods.filter(m => m !== 'td');
  if (sequence % 5 === 0) return 'random';
  const counts = supported.map(method => ({ method, rows: observations.filter(o => o.candidate.method === method) }));
  const unseen = counts.find(x => !x.rows.length); if (unseen) return unseen.method;
  return counts.sort((a, b) => {
    const utility = (x: typeof a) => x.rows.reduce((s, o) => s + Math.max(0, o.fitness - o.uncertainty), 0) / Math.max(1, x.rows.reduce((s, o) => s + (o.cpuSeconds ?? 1), 0)) + 1 / Math.sqrt(x.rows.length);
    return utility(b) - utility(a);
  })[0]!.method;
}
let probes: ReturnType<typeof collect> | undefined;
/** Same frozen development states for both policies; short deterministic search only.
 * Agreement is an apparent duplicate, NOT proof of full-policy equivalence. */
export function actionProbe(candidate: Candidate) {
  probes ??= collect({ seed: 520260030, games: 10, rollouts: 2, sampleEvery: 8, lambda: 10, iteration: 1, parent: baseline() }).filter((_, i) => i % 3 === 0).slice(0, 16);
  const compare = (c: Candidate) => {
    const spec = specification(c), search = createSearchV2(loadValueModel(spec.model), getCompactRules(), { ...spec.search, nodeBudget: 1000, depthSchedule: [[52, 2]], endgame: undefined });
    return probes!.map(row => { const s = observation(row.observation), rank = s.deck.findIndex(n => n > 0); s.deck[rank]!--; s.n--; return search.chooseForSimulation(s, rank); });
  };
  const reference = compare(baseline(candidate.parent)), actions = compare(candidate);
  return { version: 'development-probe-v1', candidateHash: candidateHash(candidate), stateHash: hash(probes.map(p => p.observation)), signature: hash(actions), count: actions.length, changed: actions.filter((m, i) => m !== reference[i]).length, reducedBudget: true, limitation: '16 or fewer reference-greedy development states; 1000-node depth-2 probe, endgame disabled. Low-fidelity agreement can miss real full-budget differences; every fifth proposal is audited.' };
}
const bounds: Record<string, [number, number]> = { four: [-100, 300], four18: [-100, 200], gamma: [.8, 1], cover: [0, 200] };
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
/** Deterministic candidate interfaces: no inference, network or generated executable code. */
export function propose(method: Method, parent: string, sequence: number, observations: Observation[], seed: number): Candidate {
  const random = rng(seed + sequence * 7919), knobs: Record<string, number> = {};
  let weights: number[] | undefined;
  const ranked = [...observations].sort((a, b) => (b.fitness - b.uncertainty) - (a.fitness - a.uncertainty));
  const makeRandom = () => Object.fromEntries(Object.entries(bounds).map(([k, [lo, hi]]) => [k, k === 'gamma' ? Math.round((lo + random() * (hi - lo)) * 100) / 100 : Math.round((lo + random() * (hi - lo)) / 25) * 25]));
  if (method === 'random') Object.assign(knobs, makeRandom());
  if (method === 'coordinate') { const keys = Object.keys(bounds), k = keys[sequence % keys.length]!; Object.assign(knobs, ranked[0]?.candidate.knobs); const [lo, hi] = bounds[k]!; knobs[k] = clamp((knobs[k] ?? (k === 'gamma' ? 1 : 0)) + (sequence % 2 ? -1 : 1) * (hi - lo) / 8, lo, hi); }
  if (method === 'evolutionary') {
    const population = ranked.slice(0, 8), a = population[Math.floor(random() * population.length)]?.candidate, b = population[Math.floor(random() * population.length)]?.candidate;
    for (const [k, [lo, hi]] of Object.entries(bounds)) knobs[k] = Math.round(clamp((random() < .5 ? a?.knobs[k] : b?.knobs[k]) ?? (lo + hi) / 2, lo, hi) * 100) / 100;
    const k = Object.keys(bounds)[Math.floor(random() * Object.keys(bounds).length)]!, [lo, hi] = bounds[k]!;
    knobs[k] = Math.round(clamp(knobs[k]! + (random() - .5) * (hi - lo) * .4, lo, hi) * 100) / 100;
  }
  if (method === 'bayesian') {
    // Gaussian-kernel surrogate with observation-noise shrinkage and UCB exploration.
    // Lightweight sequential model-based optimization, not a claim of a fitted GP/Optuna implementation.
    let best = -Infinity;
    for (let i = 0; i < 48; i++) {
      const trial = makeRandom(); let total = 0, prediction = 0;
      for (const o of observations.slice(-80)) { let d = 0; for (const [k, [lo, hi]] of Object.entries(bounds)) d += ((trial[k]! - (o.candidate.knobs[k] ?? (k === 'gamma' ? 1 : 0))) / (hi - lo)) ** 2;      const w = Math.exp(-d / .15) / (1 + o.uncertainty / 100); prediction += w * o.fitness; total += w; }
      const acquisition = prediction / (1 + total) + 100 / Math.sqrt(1 + total);
      if (acquisition > best) { best = acquisition; Object.assign(knobs, trial); }
    }
  }
  if (method === 'search') { const arms = [{ nodes: 4000 }, { nodes: 16000 }, { eg: 13, egred: 1 }, { eg: 11 }, { nodes: 8000, egred: 1 }]; Object.assign(knobs, arms[sequence % arms.length]); }
  if (method === 'weights' || method === 'td') {
    const source = specification(baseline(parent)).model;
    const previous = ranked.find(x => x.candidate.weights)?.candidate.weights;
    weights = [...(previous ?? source.weights)];
    const feature = 1 + Math.floor(random() * (source.featureCount - 1)), multiplier = 1 + (random() - .5) * .1;
    for (let p = 0; p < source.phases; p++) weights[p * source.featureCount + feature] = weights[p * source.featureCount + feature]! * multiplier;
  }
  const payload = { parent, model: parent, knobs, ...(weights ? { weights } : {}), method };
  const candidate: Candidate = { ...payload, id: 'lab-' + hash({ parent, model: parent, knobs, weights }).slice(0, 16), hypothesis: method === 'td' ? 'TD research feasibility: parameter perturbation only until separate transition-training evidence is available; not a trained RL policy' : `${method}: improve score or cost under identical rules, production safety and fresh paired decks` };
  specification(candidate);
  return candidate;
}
