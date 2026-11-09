/**
 * Candidate registry for the 52-card decision lab.
 *
 * A candidate is a declarative policy wrapper, not arbitrary code: the engine
 * configuration, the value model and the switch parameters fully identify it.
 * The baseline is the frozen reference `optimal@m=maze-lin-v1c` (production
 * optimal-8 search + the verified maze-lin-v1c value model).
 *
 * The three switches below are deliberately narrow root rules. Each one only
 * re-ranks moves that the unchanged search already considers near-tied, so it
 * cannot turn a clearly losing move into the choice; the search, scoring and
 * safety rules are untouched.
 */
import { readFileSync } from 'node:fs';
import B from '../models/maze-lin-v1c.json';
import C from '../models/maze-lin-v2a.json';
import D from '../models/maze-lin-v3b.json';
import type { ValueModelData } from '../../src/engine/valueModel';
import { hash } from './hash';

export type SwitchId =
  | 'baseline'
  | 'hold-defer'
  | 'hold-reset'
  | 'streak-guard'
  | 'five-chase'
  | 'pure-mean-endgame'
  | 'deep-search'
  | 'close-boost'
  | 'fixed-nodes'
  | 'setup-completion'
  | 'setup-flex'
  | 'setup-streak';

export interface CandidateSpec {
  readonly id: string;
  readonly label: string;
  /** Parent value model; the baseline is `maze-lin-v1c`. */
  readonly parent: string;
  /** Engine name understood by scripts/engines.ts (`optimal`, `optimal@…`). */
  readonly engine: string;
  /** Lab value model name, or `streak-full-v2` for the production model. */
  readonly model: string;
  readonly switch: SwitchId;
  readonly params: Readonly<Record<string, number>>;
  readonly hypothesis: string;
  readonly targets: string;
  readonly failure: string;
  readonly family: 'baseline' | 'hold' | 'streak' | 'five-card' | 'diagnostic' | 'setup' | 'compute';
}

export const LAB_MODELS: Readonly<Record<string, ValueModelData>> = Object.freeze({
  'maze-lin-v1c': B as ValueModelData,
  'maze-lin-v2a': C as ValueModelData,
  'maze-lin-v3b': D as ValueModelData,
});

export const BASELINE: CandidateSpec = Object.freeze({
  id: 'baseline-B',
  label: 'B · optimal-8 search + maze-lin-v1c (frozen reference)',
  parent: 'maze-lin-v1c',
  engine: 'optimal',
  model: 'maze-lin-v1c',
  switch: 'baseline',
  params: {},
  hypothesis: 'Frozen reference: production optimal-8 search, B value model, production safety and exact endgame.',
  targets: 'Control arm for every paired comparison.',
  failure: 'Not a promotion claim; its 5,000-deck C-vs-B evidence was inconclusive.',
  family: 'baseline',
});

/** Production model A, kept as a viable alternate baseline in the small check. */
export const PRODUCTION_A: CandidateSpec = Object.freeze({
  id: 'baseline-A',
  label: 'A · optimal-8 search + streak-full-v2 (shipped production model)',
  parent: 'streak-full-v2',
  engine: 'optimal',
  model: 'streak-full-v2',
  switch: 'baseline',
  params: {},
  hypothesis: 'Alternate baseline: the model shipped by the production Optimal engine.',
  targets: 'Small baseline check only.',
  failure: 'No 5,000-deck head-to-head against B is archived, so strength is unresolved.',
  family: 'baseline',
});

export const CANDIDATE_C: CandidateSpec = Object.freeze({
  id: 'baseline-C',
  label: 'C · optimal-8 search + maze-lin-v2a (inconclusive alternate)',
  parent: 'maze-lin-v2a',
  engine: 'optimal',
  model: 'maze-lin-v2a',
  switch: 'baseline',
  params: {},
  hypothesis: 'Alternate baseline: the retrained C model whose 5,000-deck C-vs-B interval crossed zero (+24, [-1.8, +50.2]).',
  targets: 'Small baseline check only.',
  failure: 'Historical result is inconclusive; not a reference.',
  family: 'baseline',
});

/**
 * C1 – diagnosis-supported: the search's own value often prefers a Hold that
 * clears a lane with almost no useful future, but the production tie-break
 * keeps the plain placement. This switch re-ranks only moves inside the
 * engine's documented 300-point confidence band, so a confident search choice
 * is never overridden.
 */
export const HOLD_RESET: CandidateSpec = Object.freeze({
  id: 'hold-reset-300',
  label: 'C1 · hold-reset within 300 points (weak-lane Hold preference)',
  parent: 'maze-lin-v1c',
  engine: 'optimal',
  model: 'maze-lin-v1c',
  switch: 'hold-reset',
  params: { epsilon: 300 },
  hypothesis:
    'Forced-action analysis flags plain placements into dead or clogged lanes while a legal Hold-plus-placement clears that lane. The search already values the reset on many of these decisions; the production pick keeps the placement only on near ties and on its safety tie-break. Re-ranking weak-lane Holds inside the search\'s own 300-point band should recover that score without touching confident choices.',
  targets: 'Dead (2+ cards, hard 20) and clogged (3+ cards, hard 17+) lanes, especially when the incoming card would make the lane worse.',
  failure: 'A Hold spent on a lane that could still improve; losing the reset before a later forced bust; a near-tie where the placement is genuinely better.',
  family: 'hold',
});

/**
 * C1b – the broader half of the same diagnosis: the replay evidence includes
 * Holds that clear short but awkward lanes (a lone 9/ten, an 18) where the
 * sampled continuations prefer the reset, but the lane is not "dead" yet.
 * This variant removes the weak-lane restriction and tests the general claim.
 */
export const HOLD_ANY: CandidateSpec = Object.freeze({
  id: 'hold-any-300',
  label: 'C1b · any-lane hold-reset within 300 points',
  parent: 'maze-lin-v1c',
  engine: 'optimal',
  model: 'maze-lin-v1c',
  switch: 'hold-reset',
  params: { epsilon: 300, anyLane: 1 },
  hypothesis:
    'Replay diagnosis finds decisions where a Hold-plus-placement clears an awkward short lane (a lone nine or ten, an 18) and the sampled continuations prefer it, but the production pick keeps the placement. The engine already ranks the Hold inside its 300-point confidence band. This variant asks whether the Hold is generally under-used as a reset, rather than only on dead/clogged lanes.',
  targets: 'Any non-empty lane inside the search\'s 300-point band where a Hold produces a better placement.',
  failure: 'Spending both Holds early, losing the reset before a forced bust, or clearing a valuable four-card build.',
  family: 'hold',
});

/**
 * C2 – diagnosis-supported: the exact endgame solves the production target
 * objective E[score] + 1,500 × P(final >= 9,000), not the pure mean. Removing
 * the target term inside the exact solver (only there) is a clean test of
 * whether the production planner is trading mean score for tail mass.
 */
export const PURE_MEAN_ENDGAME: CandidateSpec = Object.freeze({
  id: 'pure-mean-endgame',
  label: 'C2 · pure-mean exact endgame (no 9,000-target term)',
  parent: 'maze-lin-v1c',
  engine: 'optimal',
  model: 'maze-lin-v1c',
  switch: 'pure-mean-endgame',
  params: {},
  hypothesis:
    'The exact endgame maximizes E[final score] + 1,500 × P(final >= 9,000). The stated objective is the mean final score, so the tail term can trade expected points for the chance of crossing 9,000. Removing only the target term from the exact solver should raise the mean if the tradeoff is real; P(>= 9,000) is reported as the guardrail it puts at risk.',
  targets: 'Exact endgame decisions (last 12 cards) where the target solver and the pure-mean solver disagree.',
  failure: 'Lower P(>= 9,000), a worse lower tail, or no mean change; the target term may be a useful risk control rather than a bias.',
  family: 'streak',
});

export function candidateHash(spec: CandidateSpec): string {
  return hash({
    schema: 'decision-lab-candidate-v1',
    engine: spec.engine,
    model: spec.model,
    parent: spec.parent,
    switch: spec.switch,
    params: spec.params,
  });
}

/**
 * C3 – diagnosis-supported compute hypothesis: the flagged root-ordering
 * mistakes are decisions the production search answers at depth 2 with about
 * 5,000 nodes. Four times the node budget and a stronger close-decision boost
 * test whether those mistakes are compute-limited. It is a simulation-only
 * research engine: the live input path has a 49 ms ceiling and cannot carry it.
 */
export const DEEP_SEARCH: CandidateSpec = Object.freeze({
  id: 'deep-search-32k',
  label: 'C3 · 32k-node search + close boost 4 (compute test)',
  parent: 'maze-lin-v1c',
  engine: 'optimal',
  model: 'maze-lin-v1c',
  switch: 'deep-search',
  params: { nodeBudget: 32000, closeBoost: 4 },
  hypothesis:
    'The flagged root-ordering errors are positions where the production search stops at depth 2 with roughly 5,000 nodes. The same scoring, safety and exact endgame with a 32,000-node budget, the deep depth schedule and a close-decision boost of 4 should reduce those errors. The cost is about four times the search work, so this is a simulation-only test and cannot be recommended for the live 49 ms path.',
  targets: 'Pre-endgame decisions where the top two root moves are close and the search times out.',
  failure: 'Runtime blowup, no mean gain, gains concentrated in a few decks, or worse lower-tail scores from deeper but still noisy estimates.',
  family: 'diagnostic',
});

/**
 * S1 – setup-completion rule. The setup diagnostic found two decisions on one
 * fresh discovery deck where a legal regular 21 was available, the production
 * search valued it only 38 and 67 points below its chosen non-scoring move, and
 * the forced-action lower bounds were +324 and +205 in favour of taking the 21.
 * The production tie-break kept the non-scoring move. This switch re-ranks only
 * inside the search's own 300-point band and only toward a legal 21/five-card
 * 21, so a confident choice is never overridden.
 */
export const SETUP_COMPLETION_300: CandidateSpec = Object.freeze({
  id: 'setup-completion-300',
  label: 'S1 · take a legal 21 inside the 300-point search band',
  parent: 'maze-lin-v1c',
  engine: 'optimal',
  model: 'maze-lin-v1c',
  switch: 'setup-completion',
  params: { epsilon: 300 },
  hypothesis:
    'When the search is nearly indifferent between its chosen move and a move that completes a regular 21 or five-card 21, the completion should win the tie: it banks the clear and starts a fresh lane instead of leaving the 21 unclaimed. The setup diagnosis found exactly this miss twice on one deck (root gaps 38 and 67; sampled lower bounds +324 and +205).',
  targets: 'Pre-endgame decisions with a legal 21/five-card 21 inside the 300-point band of the search choice.',
  failure: 'Taking a 400-point 21 can forfeit a later five-card 21 or break a streak; the rule could also overfit two replay decisions.',
  family: 'setup',
});

/** Ablation for S1: a much wider 1,000-point band. If only the near-tie version helps, the band is the mechanism. */
export const SETUP_COMPLETION_1000: CandidateSpec = Object.freeze({
  id: 'setup-completion-1000',
  label: 'S1b · take a legal 21 inside a 1,000-point band (ablation)',
  parent: 'maze-lin-v1c',
  engine: 'optimal',
  model: 'maze-lin-v1c',
  switch: 'setup-completion',
  params: { epsilon: 1000 },
  hypothesis: 'Widening the completion band tests whether the gain comes from genuine near-ties or from overriding the search more aggressively.',
  targets: 'The same completion decisions, including ones the search considers clearly worse.',
  failure: 'Overriding confident search choices; more early 21s that block a better five-card setup or streak.',
  family: 'setup',
});

/**
 * S2 – deck-aware setup potential inside the same band. The setup diagnosis
 * found one weak flexibility loss; this is the smallest feature-based
 * alternative to the completion rule.
 */
export const SETUP_FLEX_300: CandidateSpec = Object.freeze({
  id: 'setup-flex-300',
  label: 'S2 · deck-aware setup potential inside the 300-point band',
  parent: 'maze-lin-v1c',
  engine: 'optimal',
  model: 'maze-lin-v1c',
  switch: 'setup-flex',
  params: { epsilon: 300 },
  hypothesis:
    'Inside the search confidence band, prefer the action whose whole-board expected target points, fallback clears and distinct finishing ranks are highest under the actual remaining counts. The setup path diagnostic found one weak case where the chosen action reduced future target probability.',
  targets: 'Close root actions that leave different numbers of live 21/five-card-21 paths across the four columns.',
  failure: 'The heuristic double-counts lanes competing for the same scarce rank; it may prefer a pretty setup to a concrete clear.',
  family: 'setup',
});

/**
 * C4 – adaptive compute increment. Production already spends a 2× node budget
 * when the top two root moves are within 100 points (`confidence.closeBoost`).
 * This candidate only raises that boost to 4×; nothing else changes. The audit
 * flagged the existing mechanism, so the experiment is an increment on it, not
 * a new adaptive scheme.
 */
export const CLOSE_BOOST_4: CandidateSpec = Object.freeze({
  id: 'close-boost-4',
  label: 'C4 · close-decision boost 4× (production is 2× at a 100-point gap)',
  parent: 'maze-lin-v1c',
  engine: 'optimal',
  model: 'maze-lin-v1c',
  switch: 'close-boost',
  params: { boost: 4 },
  hypothesis:
    'Production already deepens close root decisions (two best moves within 100 points) to 2× the node budget. Raising only that multiplier to 4× tests whether the flagged root-ordering errors are compute-limited. It is a simulation-only candidate: the live decision path has a 49 ms ceiling and cannot run a second budget tier.',
  targets: 'Close root decisions where the two best actions are within 100 points and the shallower search picks the wrong one.',
  failure: 'No mean gain, gains concentrated in a few decks, or a lower tail that worsens because deeper but still noisy estimates replace stable ones.',
  family: 'compute',
});

/**
 * Fixed-allocation control for C4: the same REALIZED search nodes per deck,
 * spent uniformly. A uniform cap does not match realized work 1:1 (the depth
 * schedule stops before the cap on many decisions), so the cap was calibrated
 * on the discovery pilot: 24k → 399,828 nodes/game, 26k → 453,478, while C4
 * realized 445,895. 25,700 is the interpolated match, frozen before the screen.
 */
export const FIXED_MATCHED: CandidateSpec = Object.freeze({
  id: 'fixed-nodes-matched',
  label: 'C4c · fixed node budget matched to C4 average, no close boost',
  parent: 'maze-lin-v1c',
  engine: 'optimal',
  model: 'maze-lin-v1c',
  switch: 'fixed-nodes',
  params: { nodeBudget: 25_700 },
  hypothesis:
    'If C4 helps, the gain should come from where the extra nodes are spent, not from spending more nodes. This arm gets the same average nodes per game as C4 but uniformly, with the close-decision boost disabled.',
  targets: 'Every root decision: a uniform budget increase with no close-decision allocation.',
  failure: 'Matching or beating C4 means the adaptive allocation adds nothing beyond extra work.',
  family: 'compute',
});

export const EXPERIMENT_CANDIDATES: readonly CandidateSpec[] = Object.freeze([
  HOLD_RESET,
  HOLD_ANY,
  PURE_MEAN_ENDGAME,
  DEEP_SEARCH,
  SETUP_COMPLETION_300,
  SETUP_COMPLETION_1000,
  SETUP_FLEX_300,
  CLOSE_BOOST_4,
  FIXED_MATCHED,
]);

export function allCandidates(): CandidateSpec[] {
  return [
    BASELINE, PRODUCTION_A, CANDIDATE_C, HOLD_RESET, HOLD_ANY, PURE_MEAN_ENDGAME, DEEP_SEARCH,
    SETUP_COMPLETION_300, SETUP_COMPLETION_1000, SETUP_FLEX_300, CLOSE_BOOST_4, FIXED_MATCHED,
    ...externalCandidates(),
  ];
}

const SWITCHES: ReadonlySet<string> = new Set([
  'baseline', 'hold-defer', 'hold-reset', 'streak-guard', 'five-chase', 'pure-mean-endgame',
  'deep-search', 'close-boost', 'fixed-nodes', 'setup-completion', 'setup-flex', 'setup-streak',
]);
const LAB_MODEL_NAMES = new Set(['maze-lin-v1c', 'maze-lin-v2a', 'maze-lin-v3b', 'streak-full-v2']);
const FAMILIES = new Set(['baseline', 'hold', 'streak', 'five-card', 'diagnostic', 'setup', 'compute']);

/**
 * Candidates generated by the discovery campaign are passed to the existing
 * runner through `DECISION_LAB_CANDIDATES` (a JSON array). This keeps the
 * frozen registry frozen while letting a campaign use the same shard runner,
 * identity checks and checkpoints as a hand-written candidate.
 */
export function externalCandidates(): CandidateSpec[] {
  const path = process.env.DECISION_LAB_CANDIDATES;
  if (!path) return [];
  const raw = JSON.parse(readFileSync(path, 'utf8')) as unknown;
  if (!Array.isArray(raw)) throw new Error(`${path}: expected a JSON array of candidate specs`);
  return raw.map((value, i) => validateExternal(value, `${path}[${i}]`));
}

function validateExternal(value: unknown, where: string): CandidateSpec {
  const v = value as Partial<CandidateSpec>;
  const fail = (message: string): never => {
    throw new Error(`${where}: ${message}`);
  };
  if (!v || typeof v.id !== 'string' || !/^[a-z0-9][a-z0-9-]{2,63}$/.test(v.id)) fail('invalid id');
  if (typeof v.label !== 'string' || !v.label) fail('missing label');
  if (typeof v.engine !== 'string' || !v.engine) fail('missing engine');
  if (typeof v.model !== 'string' || !LAB_MODEL_NAMES.has(v.model)) fail(`unknown model ${String(v.model)}`);
  if (typeof v.switch !== 'string' || !SWITCHES.has(v.switch)) fail(`unknown switch ${String(v.switch)}`);
  if (typeof v.family !== 'string' || !FAMILIES.has(v.family)) fail(`unknown family ${String(v.family)}`);
  const params = v.params ?? {};
  if (typeof params !== 'object' || params === null || Array.isArray(params)) fail('params must be an object');
  for (const [k, x] of Object.entries(params)) {
    if (!Number.isFinite(x)) fail(`param ${k} is not a finite number`);
  }
  return Object.freeze({
    id: v.id!,
    label: v.label!,
    parent: typeof v.parent === 'string' ? v.parent : 'maze-lin-v1c',
    engine: v.engine!,
    model: v.model!,
    switch: v.switch as SwitchId,
    params: Object.freeze({ ...(params as Record<string, number>) }),
    hypothesis: typeof v.hypothesis === 'string' ? v.hypothesis : '',
    targets: typeof v.targets === 'string' ? v.targets : '',
    failure: typeof v.failure === 'string' ? v.failure : '',
    family: v.family as CandidateSpec['family'],
  });
}

export function candidateById(id: string): CandidateSpec {
  const found = allCandidates().find((c) => c.id === id);
  if (!found) throw new Error(`Unknown candidate "${id}" (known: ${allCandidates().map((c) => c.id).join(', ')})`);
  return found;
}
