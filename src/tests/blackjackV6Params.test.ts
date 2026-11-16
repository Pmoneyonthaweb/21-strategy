import { describe, expect, it } from 'vitest';
import { train } from '../../research/blackjack-target-v2/model';
import { DEFAULT_SCENARIO, play } from '../../research/blackjack-target-v2/sim';
import { v6Params } from '../../research/blackjack-target-v2/v6Params';

const sc = { ...DEFAULT_SCENARIO, cut: 4, rules: { ...DEFAULT_SCENARIO.rules, startingBankroll: 3_000 } };

describe('Blackjack target-action parameter screen', () => {
  it('keeps legal actions and public counts for every frozen candidate', () => {
    const model = train(sc, 8_400_000, 40);
    const policies = v6Params(sc, model, []);
    for (const [name, policy] of Object.entries(policies)) {
      const game = play(9_600_020, sc, policy, { audit: true });
      expect(game.audit![0]!.state.bankroll, name).toBe(3_000);
      expect(game.audit!.every(a => a.legal.includes(a.choice) && a.state.unseen.reduce((sum, n) => sum + n, 0) === a.state.undealt + a.state.unknown), name).toBe(true);
      expect(game.score).toBe(game.bankroll - game.penalty);
    }
  });
});
