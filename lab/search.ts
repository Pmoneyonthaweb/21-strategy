import { baseline, hash, specification, type Candidate } from './engine';
import { rng } from './stats';
export const methods = ['random', 'bayesian', 'evolutionary', 'coordinate', 'search', 'weights', 'td'] as const;
export type Method = typeof methods[number];
export interface Observation { candidate: Candidate; fitness: number; uncertainty: number }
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
