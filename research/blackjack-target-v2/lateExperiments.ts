import { endgame } from './endgame';
import { buildModelPolicy, type Model } from './model';
import { policies } from './policies';
import { TARGET, type Policy, type Scenario } from './sim';

export function lateExperiments(sc: Scenario, model: Model, limitedModels: readonly Model[]) {
  const live = policies(sc, model).targetActions!;
  const pooled = buildModelPolicy(sc, model);
  const visible = buildModelPolicy(sc, model, { visibleOffersUntil: 20 });
  const funded = buildModelPolicy(sc, model, { limitedModels });
  return {
    live,
    exactLateBet: {
      bet(s, time) {
        if (s.count.undealt + 4 <= 12 && s.count.unknownDealt === 2) {
          const result = endgame(s, sc, time, 'target', undefined, {
            exactFutureRounds: true,
            preserveChartUntilCut: true,
            maxNodes: 24_000,
          });
          if (result) return result;
        }
        return live.bet(s, time);
      },
      act: live.act,
    },
    futureUpcards: {
      bet: (s, time) => visible.choose(s, time, 'dp'),
      act: live.act,
    },
    fundedBet: {
      bet: (s, time) => funded.choose(s, time, 'dp'),
      act: live.act,
    },
    earlyActions: {
      bet: live.bet,
      act(s, time) {
        const bankroll = s.bankroll + s.committed;
        if (s.count.undealt > sc.cut && bankroll >= TARGET - 1_500 && bankroll <= TARGET + 1_000) {
          const result = endgame(s, sc, time, 'target', pooled.value);
          if (result) return result;
        }
        return live.act(s, time);
      },
    },
  } satisfies Record<string, Policy>;
}
