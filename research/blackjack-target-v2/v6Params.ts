import { endgame } from './endgame';
import { buildModelPolicy, type Model } from './model';
import { chart, TARGET, type Policy, type Scenario } from './sim';
import { v4Experiments } from './v4Experiments';

/** Frozen action-window and minimum-advantage parameter hypotheses. */
export function v6Params(sc: Scenario, model: Model, limited: readonly Model[]) {
  const control = v4Experiments(sc, model, limited).combined;
  const pooled = buildModelPolicy(sc, model);
  const variant = (floor: number, ceiling: number, margin = 0): Policy => ({
    bet: control.bet,
    act(s, time) {
      const bankroll = s.bankroll + s.committed;
      if (s.count.undealt <= sc.cut || bankroll < floor || bankroll > ceiling) return control.act(s, time);
      const candidate = endgame(s, sc, time, 'target', pooled.value);
      if (!candidate) return control.act(s, time);
      if (margin > 0) {
        const current = chart(s);
        const values = candidate.alternatives;
        const proposed = values.find(a => a.choice === candidate.choice)!;
        const prior = values.find(a => a.choice === current)!;
        if (proposed.pTarget - prior.pTarget <= margin) {
          return { choice: current, basis: 'approximate-continuation margin fallback', alternatives: values };
        }
      }
      return candidate;
    },
  });
  return {
    combined: control,
    lowerFloor: variant(2_500, 6_000),
    broadWindow: variant(2_500, 6_500),
    belowTarget: variant(0, 6_000),
    highWindow: variant(3_500, 8_000),
    margin01: variant(TARGET - 1_500, TARGET + 1_000, 0.01),
    margin03: variant(TARGET - 1_500, TARGET + 1_000, 0.03),
    broadMargin01: variant(2_500, 6_500, 0.01),
  } satisfies Record<string, Policy>;
}
