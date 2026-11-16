import { endgame } from './endgame';
import { lateExperiments } from './lateExperiments';
import { buildModelPolicy, type Model } from './model';
import { rolloutBet } from './rollout';
import { shoeRollout } from './shoeRollout';
import { TARGET, type Policy, type Scenario } from './sim';

/** Frozen policy definitions for the 3,000 -> 5,000 / four-card research profile. */
export function v4Experiments(sc: Scenario, model: Model, limited: readonly Model[]) {
  const prior = lateExperiments(sc, model, limited);
  const pooled = buildModelPolicy(sc, model);
  const live = prior.live;
  const exactLateBet = prior.exactLateBet;
  const earlyActions = prior.earlyActions;
  return {
    live,
    exactLateBet,
    earlyActions,
    // A public-state, common-random-number estimate of each legal bet's round distribution.
    compositionBet: {
      bet(s, time) {
        const cards = s.count.undealt + 4;
        if (cards >= 13 && cards <= 28 && s.bankroll >= 3_400 && s.bankroll <= 6_200)
          return rolloutBet(s, sc, time, pooled.value, 32);
        return live.bet(s, time);
      },
      act: live.act,
    },
    // Full finite-shoe samples replace pooled post-round continuation in this window.
    shoeContinuation: {
      bet(s, time) {
        const cards = s.count.undealt + 4;
        if (cards >= 13 && cards <= 20 && s.bankroll >= 3_400 && s.bankroll <= 6_200)
          return shoeRollout(s, sc, time) ?? live.bet(s, time);
        return live.bet(s, time);
      },
      act: live.act,
    },
    // Independent 2026-11-14 winners, evaluated together on new shoes.
    combined: {
      bet: exactLateBet.bet,
      act: earlyActions.act,
    },
    // Allocate a larger exact late-bet budget only when pooled target estimates are close.
    adaptive: {
      bet(s, time) {
        const cards = s.count.undealt + 4;
        if (cards >= 5 && cards <= 12 && s.count.unknownDealt === 2) {
          const offers = pooled.evaluate(s, time);
          const spread = Math.max(...offers.map(o => o.pTarget)) - Math.min(...offers.map(o => o.pTarget));
          if (spread <= 0.07 && s.bankroll >= TARGET - 1_500 && s.bankroll <= TARGET + 1_000) {
            const exact = endgame(s, sc, time, 'target', undefined, {
              exactFutureRounds: true,
              preserveChartUntilCut: true,
              maxNodes: 48_000,
            });
            if (exact) return exact;
          }
        }
        return exactLateBet.bet(s, time);
      },
      act: earlyActions.act,
    },
  } satisfies Record<string, Policy>;
}
