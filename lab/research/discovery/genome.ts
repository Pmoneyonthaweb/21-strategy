/**
 * Bounded, explicit candidate genome for the discovery campaign.
 *
 * A genome is a declarative candidate spec plus its research provenance: the
 * parent, the generation method, the diagnosis pattern or screening result that
 * motivated it, and the failure it could introduce. Only implemented switches
 * and numeric parameters inside fixed bounds can be generated, so the search
 * space is finite and every candidate can run on the existing runner.
 */
import { candidateHash, type CandidateSpec, type SwitchId } from '../candidates';
import type { DiagnosisSummary, WeaknessPattern } from './features';

export type GenomeFamily = 'setup' | 'hold' | 'streak' | 'five-card' | 'compute';

export interface ParamBound {
  readonly min: number;
  readonly max: number;
  readonly step: number;
}

export const PARAM_BOUNDS: Readonly<Record<string, ParamBound>> = Object.freeze({
  epsilon: { min: 50, max: 1200, step: 50 },
  scoredBoost: { min: 0, max: 800, step: 50 },
  holdValue: { min: 0, max: 600, step: 50 },
  clogPenalty: { min: 0, max: 400, step: 50 },
  boost: { min: 2, max: 8, step: 1 },
  closeGap: { min: 50, max: 300, step: 25 },
  minStreak: { min: 1, max: 4, step: 1 },
  anyLane: { min: 0, max: 1, step: 1 },
  nodeBudget: { min: 8000, max: 50000, step: 1000 },
});

/** Which parameters a switch reads. A generated genome may not set others. */
export const SWITCH_PARAMS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'setup-completion': ['epsilon'],
  'setup-flex': ['epsilon'],
  'setup-streak': ['epsilon', 'scoredBoost', 'holdValue', 'clogPenalty'],
  'hold-reset': ['epsilon', 'anyLane'],
  'hold-defer': ['epsilon'],
  'streak-guard': ['epsilon', 'minStreak'],
  'five-chase': ['epsilon'],
  'close-boost': ['boost', 'closeGap'],
  'fixed-nodes': ['nodeBudget'],
});

export interface Genome {
  readonly id: string;
  readonly generation: number;
  readonly parentId: string;
  readonly method: string;
  readonly switch: SwitchId;
  readonly family: GenomeFamily;
  readonly model: string;
  readonly params: Readonly<Record<string, number>>;
  readonly hypothesis: string;
  readonly targets: string;
  readonly failure: string;
  readonly hash: string;
}

export function toSpec(g: Genome): CandidateSpec {
  return Object.freeze({
    id: g.id,
    label: `${g.id} · ${g.switch} (${Object.entries(g.params).map(([k, v]) => `${k}=${v}`).join(', ') || 'defaults'})`,
    parent: g.parentId,
    engine: 'optimal',
    model: g.model,
    switch: g.switch,
    params: g.params,
    hypothesis: g.hypothesis,
    targets: g.targets,
    failure: g.failure,
    family: g.family,
  });
}

export function genomeHash(switchId: SwitchId, params: Record<string, number>, model: string): string {
  return candidateHash({
    id: 'generated',
    label: '',
    parent: 'maze-lin-v1c',
    engine: 'optimal',
    model,
    switch: switchId,
    params,
    hypothesis: '',
    targets: '',
    failure: '',
    family: 'setup',
  });
}

function clamp(name: string, value: number): number {
  const b = PARAM_BOUNDS[name];
  if (!b) throw new Error(`No bound for parameter ${name}`);
  const stepped = Math.round(value / b.step) * b.step;
  return Math.max(b.min, Math.min(b.max, stepped));
}

export function validateGenomeParams(switchId: SwitchId, params: Record<string, number>): void {
  const allowed = SWITCH_PARAMS[switchId];
  if (!allowed) throw new Error(`Switch ${switchId} is not in the discovery space`);
  for (const [k, v] of Object.entries(params)) {
    if (!allowed.includes(k)) throw new Error(`Parameter ${k} is not valid for ${switchId}`);
    if (!Number.isFinite(v)) throw new Error(`Parameter ${k} is not finite`);
    const b = PARAM_BOUNDS[k]!;
    if (v < b.min || v > b.max) throw new Error(`Parameter ${k}=${v} outside [${b.min}, ${b.max}]`);
  }
  if (allowed.includes('epsilon') && !(params.epsilon > 0)) throw new Error('Rerank candidates need epsilon > 0');
}

export interface GenomeInput {
  id: string;
  generation: number;
  parentId: string;
  method: string;
  switch: SwitchId;
  family: GenomeFamily;
  params: Record<string, number>;
  hypothesis: string;
  targets: string;
  failure: string;
  model?: string;
}

export function makeGenome(input: GenomeInput): Genome {
  const params = Object.fromEntries(
    Object.entries(input.params)
      .filter(([, v]) => Number.isFinite(v))
      .map(([k, v]) => [k, clamp(k, v)]),
  );
  validateGenomeParams(input.switch, params);
  const model = input.model ?? 'maze-lin-v1c';
  return Object.freeze({
    id: input.id,
    generation: input.generation,
    parentId: input.parentId,
    method: input.method,
    switch: input.switch,
    family: input.family,
    model,
    params: Object.freeze(params),
    hypothesis: input.hypothesis,
    targets: input.targets,
    failure: input.failure,
    hash: genomeHash(input.switch, params, model),
  });
}

function patternEvidence(p: WeaknessPattern | undefined): string {
  if (!p) return 'no diagnosis pattern in this family (fallback seed)';
  return (
    `diagnosis pattern ${p.id} fired ${p.count}× on ${p.games} decks ` +
    `(example seed ${p.example.seed}/deck ${p.example.index}/turn ${p.example.turn}), ` +
    `mean severity ${p.meanSeverity.toFixed(0)}, rank score ${p.rankScore.toFixed(0)}`
  );
}

function pick(patterns: readonly WeaknessPattern[], event: WeaknessPattern['event']): WeaknessPattern | undefined {
  return patterns.find((p) => p.event === event);
}

/** Generation 1: one candidate per diagnosis family, in a fixed order. */
export function seedGeneration(
  diagnosis: DiagnosisSummary,
  generation: number,
  seqStart: number,
): Genome[] {
  const missed = pick(diagnosis.patterns, 'missed-21');
  const streakReset = pick(diagnosis.patterns, 'streak-reset');
  const holdHealthy = pick(diagnosis.patterns, 'hold-on-healthy');
  const forced = pick(diagnosis.patterns, 'forced-bust');
  const lowCover = pick(diagnosis.patterns, 'low-cover-choice');
  const clogged = pick(diagnosis.patterns, 'clogged-board');
  let seq = seqStart;
  const out: Genome[] = [];

  const completionEpsilon = missed ? (missed.count >= 4 ? 150 : 300) : 300;
  out.push(
    makeGenome({
      id: `d${String(seq++).padStart(2, '0')}-g${generation}-setup-completion`,
      generation,
      parentId: 'baseline-B',
      method: 'diagnosis-seeded/setup-completion',
      switch: 'setup-completion',
      family: 'setup',
      params: { epsilon: completionEpsilon },
      hypothesis: `Taking a legal 21 inside a ${completionEpsilon}-point root band banks the clear and starts a fresh lane. ${patternEvidence(missed)}.`,
      targets: 'Near-tied root decisions with a legal regular 21 or five-card 21.',
      failure: 'A 400-point 21 can forfeit a later five-card 21 or the streak; the band could overfit a few decisions.',
    }),
  );

  const holdPattern = holdHealthy ?? forced;
  const anyLane = holdHealthy ? 1 : 0;
  out.push(
    makeGenome({
      id: `d${String(seq++).padStart(2, '0')}-g${generation}-hold-reset`,
      generation,
      parentId: 'baseline-B',
      method: 'diagnosis-seeded/hold-reset',
      switch: 'hold-reset',
      family: 'hold',
      params: { epsilon: 300, anyLane },
      hypothesis:
        `A Hold that clears a ${anyLane ? 'short awkward' : 'weak'} lane can be worth more than the saved reset. ` +
        `${patternEvidence(holdPattern)}.`,
      targets: 'Close root decisions where a legal Hold-plus-placement clears a lane with little useful future.',
      failure: 'Spending a Hold before a forced bust; clearing a four-card lane that was a five-card opportunity.',
    }),
  );

  out.push(
    makeGenome({
      id: `d${String(seq++).padStart(2, '0')}-g${generation}-setup-flex`,
      generation,
      parentId: 'baseline-B',
      method: 'diagnosis-seeded/setup-flex',
      switch: 'setup-flex',
      family: 'setup',
      params: { epsilon: 300 },
      hypothesis:
        'Inside the search band, prefer the action whose whole-board target paths, fallback clears and finishing ranks are highest. ' +
        `${patternEvidence(lowCover ?? clogged)}.`,
      targets: 'Close actions that leave different numbers of live 21 / five-card-21 paths.',
      failure: 'Lanes compete for the same scarce rank; a pretty setup can be worth less than a concrete clear.',
    }),
  );

  const scoredBoost = streakReset ? Math.min(800, 200 + 100 * Math.max(1, Math.round(streakReset.count / 2))) : 250;
  const holdValue = lowCover ? 350 : 250;
  const clogPenalty = clogged ? 200 : 100;
  out.push(
    makeGenome({
      id: `d${String(seq++).padStart(2, '0')}-g${generation}-setup-streak`,
      generation,
      parentId: 'baseline-B',
      method: 'diagnosis-seeded/setup-streak-interaction',
      switch: 'setup-streak',
      family: 'setup',
      params: { epsilon: 300, scoredBoost, holdValue, clogPenalty },
      hypothesis:
        'Setup potential should interact with the streak and the Hold budget: a scoring card is worth more when it extends a streak, ' +
        `and a saved Hold is worth more when board cover is low. ${patternEvidence(streakReset ?? lowCover)}.`,
      targets: 'Close actions at streak ≥ 1 or exposed boards where setup value and streak/Hold value disagree.',
      failure: 'Double-counting points the search already values; chasing streak points into a worse board.',
    }),
  );
  return out;
}

/**
 * Generation N+1 from the measured winner of generation N.
 *
 * The direction is a function of the measured result, not of the hypothesis:
 * a positive parent gets its band tightened and its weights amplified; a
 * negative parent gets a smaller band (less invasive) and a family crossover,
 * because the evidence says overriding the search this often was too costly.
 */
export function refineGeneration(
  parent: Genome,
  parentMean: number,
  parentCi: readonly [number, number],
  generation: number,
  seqStart: number,
  rng: () => number,
): Genome[] {
  const positive = parentMean > 0;
  const eps = parent.params.epsilon ?? 300;
  const direction = positive ? 1 : -1;
  const step = (name: string, value: number, sign: number): number => {
    const b = PARAM_BOUNDS[name]!;
    return clamp(name, value + sign * direction * b.step * (name === 'epsilon' ? 2 : 1));
  };
  const parentResult = `parent ${parent.id} screened ${parentMean >= 0 ? '+' : ''}${parentMean.toFixed(1)} ` +
    `(95% CI ${parentCi[0].toFixed(1)}…${parentCi[1].toFixed(1)})`;
  let seq = seqStart;
  const out: Genome[] = [];

  const epsilon1 = step('epsilon', eps, 1);
  out.push(
    makeGenome({
      id: `d${String(seq++).padStart(2, '0')}-g${generation}-tighten`,
      generation,
      parentId: parent.id,
      method: `refine/epsilon-${direction > 0 ? 'widen' : 'narrow'}`,
      switch: parent.switch,
      family: parent.family,
      params: { ...parent.params, epsilon: epsilon1 },
      hypothesis:
        `The ${parentResult}, so the ${direction > 0 ? 'band was wide enough to help and is widened' : 'band was too invasive and is narrowed'} ` +
        `from ${eps} to ${epsilon1}.`,
      targets: 'The same decisions as the parent, with a different override band.',
      failure: 'A band change that only moves the candidate toward the baseline or into noisier overrides.',
    }),
  );

  const secondKey = SWITCH_PARAMS[parent.switch]?.find((k) => k !== 'epsilon' && k !== 'anyLane');
  if (secondKey) {
    const value = parent.params[secondKey] ?? PARAM_BOUNDS[secondKey]!.min;
    const next = step(secondKey, value, 1);
    out.push(
      makeGenome({
        id: `d${String(seq++).padStart(2, '0')}-g${generation}-weight`,
        generation,
        parentId: parent.id,
        method: `refine/${secondKey}-${direction > 0 ? 'amplify' : 'damp'}`,
        switch: parent.switch,
        family: parent.family,
        params: { ...parent.params, [secondKey]: next },
        hypothesis: `Isolate the ${secondKey} axis at ${next} after the ${parentResult}.`,
        targets: 'The parent’s targeted decisions, with one weight changed.',
        failure: 'A weight that only shifts a near-tie and cannot change the full-game mean.',
      }),
    );
  } else {
    out.push(
      makeGenome({
        id: `d${String(seq++).padStart(2, '0')}-g${generation}-lane-swap`,
        generation,
        parentId: parent.id,
        method: 'refine/hold-scope-swap',
        switch: parent.switch === 'hold-reset' ? 'hold-defer' : 'hold-reset',
        family: 'hold',
        params: parent.switch === 'hold-reset' ? { epsilon: eps } : { epsilon: eps, anyLane: 1 },
        hypothesis: `The ${parentResult}; swap the Hold scope to test whether the lane restriction was the mechanism.`,
        targets: 'Hold decisions at the parent’s band.',
        failure: 'A broader Hold rule spends resets on healthy lanes.',
      }),
    );
  }

  out.push(
    makeGenome({
      id: `d${String(seq++).padStart(2, '0')}-g${generation}-interaction`,
      generation,
      parentId: parent.id,
      method: 'refine/setup-streak-crossover',
      switch: 'setup-streak',
      family: 'setup',
      params: {
        epsilon: positive ? Math.min(600, eps) : Math.max(100, eps),
        scoredBoost: positive ? 350 : 150,
        holdValue: positive ? 350 : 150,
        clogPenalty: positive ? 200 : 100,
      },
      hypothesis:
        `Cross the ${parentResult} into the setup × streak × Hold interaction. ` +
        (positive
          ? 'The parent gained, so the interaction gets a comparable band and stronger streak/Hold weights.'
          : 'The parent lost, so the interaction is tested at a narrower band and weaker weights.'),
      targets: 'Close decisions where setup value, streak preservation and Hold scarcity disagree.',
      failure: 'The interaction adds correlated terms that double-count what the search already values.',
    }),
  );

  const jitter = rng();
  const familyCross: Genome =
    parent.switch === 'close-boost'
      ? makeGenome({
          id: `d${String(seq++).padStart(2, '0')}-g${generation}-boost-jitter`,
          generation,
          parentId: parent.id,
          method: 'refine/boost-jitter',
          switch: 'close-boost',
          family: 'compute',
          params: {
            boost: clamp('boost', (parent.params.boost ?? 4) + (jitter > 0.5 ? 1 : -1)),
            closeGap: parent.params.closeGap ?? 100,
          },
          hypothesis: `Test the neighbouring close-boost setting after the ${parentResult}.`,
          targets: 'Close root decisions.',
          failure: 'Extra compute with no allocation benefit.',
        })
      : makeGenome({
          id: `d${String(seq++).padStart(2, '0')}-g${generation}-five-chase`,
          generation,
          parentId: parent.id,
          method: 'refine/five-card-crossover',
          switch: 'five-chase',
          family: 'five-card',
          params: { epsilon: positive ? 200 : 100 },
          hypothesis: `Test a five-card-clear preference after the ${parentResult}, in case the setup family was the wrong target.`,
          targets: 'Close decisions with a safe five-card clear.',
          failure: 'Chasing five-card awards can sacrifice a larger streak or a better lane.',
        });
  out.push(familyCross);
  return out;
}
