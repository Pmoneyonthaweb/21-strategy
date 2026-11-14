import { describe, expect, it } from 'vitest';
import { initialMatch } from '../blackjack/match';
import { endgame } from '../../research/blackjack-target-v2/endgame';
import { buildModelPolicy, fingerprint, train, type Bin, type Model } from '../../research/blackjack-target-v2/model';
import { lateExperiments } from '../../research/blackjack-target-v2/lateExperiments';
import { DEFAULT_SCENARIO, event, play } from '../../research/blackjack-target-v2/sim';

const scenario = { ...DEFAULT_SCENARIO, cut: 4, rules: { ...DEFAULT_SCENARIO.rules, startingBankroll: 3_000 } };
const makeModel = (bins: Model['bins']): Model => ({ fingerprint: fingerprint(scenario), start: 0, games: 0, bins });
const point = (units: number): Bin => ({ units, cards: 4, time: 0, n: 1, natural: false });

describe('Blackjack late-shoe research', () => {
  it('observes future offers before choosing a stake in the conditioned continuation', () => {
    const model = makeModel({
      all: [1, -1, 2, -1].map(point),
      '0:0': [1, -1].map(point),
      '1:1': [2, -1].map(point),
    });
    const pooled = buildModelPolicy(scenario, model);
    const visible = buildModelPolicy(scenario, model, { visibleOffersUntil: 20 });
    expect(pooled.value(9, 4_300, 0)).toBe(0.375);
    expect(visible.value(9, 4_300, 0)).toBe(0.4375);
  });

  it('never calibrates outcomes with extra wagers the simulated bankroll cannot fund', () => {
    for (const limit of [0, 1, 2]) {
      const model = train(scenario, 8_400_000, 100, limit);
      expect(model.bins.all!.every(b => b.natural || Math.abs(b.units) <= limit + 1)).toBe(true);
    }
  });

  it('values the option of a further round with newly visible upcards', () => {
    const s = event(event(initialMatch(scenario.rules, null), { type: 'UPCARD', rank: 9 }), { type: 'FIRST_CARD', rank: 9 });
    const pool = [0, 4, 0, 0, 0, 0, 0, 4, 0, 1, 0, 0, 0];
    const bet = { ...s, bankroll: 4_800, count: { ...s.count, unseen: pool, undealt: 7, unknownDealt: 2 } };
    const current = endgame(bet, { ...scenario, cut: 8 }, 0, 'target');
    const continued = endgame(bet, scenario, 0, 'target', undefined, { exactFutureRounds: true, preserveChartUntilCut: true, maxNodes: 24_000 });
    expect(current).toBeTruthy();
    expect(continued).toBeTruthy();
    expect(continued!.alternatives.every(a => a.pTarget >= 0 && a.pTarget <= 1 + 1e-12)).toBe(true);
    expect(current!.alternatives[0]!.pTarget).toBeCloseTo(8 / 21);
    expect(continued!.alternatives[0]!.pTarget).toBeCloseTo(0.7);
  });

  it('falls back to a legal wager when the exact search exhausts its budget', () => {
    const s = event(event(initialMatch(scenario.rules, null), { type: 'UPCARD', rank: 9 }), { type: 'FIRST_CARD', rank: 9 });
    const pool = [0, 4, 0, 0, 0, 0, 0, 3, 0, 3, 0, 0, 0];
    const bet = { ...s, count: { ...s.count, unseen: pool, undealt: 8, unknownDealt: 2 } };
    expect(endgame(bet, scenario, 0, 'target', undefined, { exactFutureRounds: true, maxNodes: 0 })).toBeNull();
  });

  it('plays the live policy with the new scene rules and an affordable stake', () => {
    const model = train(scenario, 8_400_000, 100);
    const extra = [0, 1, 2].map(limit => train(scenario, 8_400_000, 100, limit));
    const policies = lateExperiments(scenario, model, extra);
    for (const policy of Object.values(policies)) {
      const record = play(9_299_800, scenario, policy, { audit: true });
      expect(record.audit![0]!.state.bankroll).toBe(3_000);
      expect(record.audit!.every(x => x.legal.includes(x.choice))).toBe(true);
    }
  });
});
