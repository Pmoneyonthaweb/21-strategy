import { describe, expect, it } from 'vitest';
import { train } from '../../research/blackjack-target-v2/model';
import { DEFAULT_SCENARIO, play } from '../../research/blackjack-target-v2/sim';
import { v5Experiments } from '../../research/blackjack-target-v2/v5Experiments';

const sc = { ...DEFAULT_SCENARIO, cut: 4, rules: { ...DEFAULT_SCENARIO.rules, startingBankroll: 3_000 } };

describe('Blackjack v5 lookahead research', () => {
  it('keeps every new candidate legal with the isolated public-state profile', () => {
    const model = train(sc, 8_400_000, 40);
    const variants = v5Experiments(sc, model, []);
    for (const [name, policy] of Object.entries(variants)) {
      const result = play(9_480_012, sc, policy, { audit: true });
      expect(result.audit![0]!.state.bankroll).toBe(3_000);
      expect(result.audit!.every(d => d.legal.includes(d.choice)), name).toBe(true);
      expect(result.score).toBe(result.bankroll - result.penalty);
    }
  });

  it('recommends reproducibly from the same observed shoe', () => {
    const model = train(sc, 8_400_000, 40);
    const policy = v5Experiments(sc, model, []).coupledBoth;
    const a = play(9_480_013, sc, policy, { audit: true });
    const b = play(9_480_013, sc, policy, { audit: true });
    expect(a.score).toBe(b.score);
    expect(a.audit!.map(({ ms: _ms, ...x }) => x)).toEqual(b.audit!.map(({ ms: _ms, ...x }) => x));
  });
});
