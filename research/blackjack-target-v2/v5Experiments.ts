import { endgame } from './endgame';
import { researchActions, TARGET, type Policy, type Scenario } from './sim';
import { v4Experiments } from './v4Experiments';
import { buildModelPolicy, type Model } from './model';

/** Frozen v5 alternatives, all falling back to the validated v4 combined policy. */
export function v5Experiments(sc: Scenario, model: Model, limited: readonly Model[]) {
  const control = v4Experiments(sc, model, limited).combined;
  const pooled = buildModelPolicy(sc, model);
  const inTargetWindow = (bankroll: number) => bankroll >= TARGET - 1_500 && bankroll <= TARGET + 1_000;
  const coupledBet: Policy['bet'] = (s, time) => {
    const cards = s.count.undealt + 4;
    if (cards >= 5 && cards <= 12 && s.count.unknownDealt === 2 && inTargetWindow(s.bankroll)) {
      // The v4 late-bet evaluator assumed chart actions until the cutoff, although v4
      // may choose a different target-aware action in that window.
      const exact = endgame(s, sc, time, 'target', undefined, {
        exactFutureRounds: true,
        preserveChartUntilCut: false,
        maxNodes: 48_000,
      });
      if (exact) return exact;
    }
    return control.bet(s, time);
  };
  const exactAction: Policy['act'] = (s, time) => {
    if (s.count.undealt > sc.cut && s.count.undealt + s.count.unknownDealt <= 10 && inTargetWindow(s.bankroll + s.committed)) {
      const exact = endgame(s, sc, time, 'target', undefined, { exactFutureRounds: true, maxNodes: 32_000 });
      if (exact) return exact;
    }
    return control.act(s, time);
  };
  return {
    combined: control,
    coupledBet: { bet: coupledBet, act: control.act },
    exactAction: { bet: control.bet, act: exactAction },
    coupledBoth: { bet: coupledBet, act: exactAction },
    wideActions: {
      bet: control.bet,
      act(s, time) {
        const unseen = s.count.undealt + s.count.unknownDealt;
        if (s.count.undealt > sc.cut && unseen >= 13 && unseen <= 14 && inTargetWindow(s.bankroll + s.committed)) {
          const result = endgame(s, sc, time, 'target', pooled.value, { maxUnseen: 14, maxNodes: 20_000 });
          if (result) return result;
        }
        return control.act(s, time);
      },
    },
    splitFocus: {
      bet: control.bet,
      act(s, time) {
        const unseen = s.count.undealt + s.count.unknownDealt;
        if (s.count.undealt > sc.cut && unseen <= 12 && unseen >= 9 && inTargetWindow(s.bankroll + s.committed) && researchActions(s).includes('SPLIT')) {
          const result = endgame(s, sc, time, 'target', pooled.value, { maxNodes: 48_000 });
          if (result) return result;
        }
        return control.act(s, time);
      },
    },
  } satisfies Record<string, Policy>;
}
