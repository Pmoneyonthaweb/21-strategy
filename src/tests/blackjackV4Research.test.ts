import { describe, expect, it } from 'vitest';
import { initialMatch } from '../blackjack/match';
import { revealProbabilities } from '../../research/blackjack-target-v2/endgame';
import { fingerprint, train } from '../../research/blackjack-target-v2/model';
import { rolloutBet } from '../../research/blackjack-target-v2/rollout';
import { DEFAULT_SCENARIO, event, play } from '../../research/blackjack-target-v2/sim';
import { v4Experiments } from '../../research/blackjack-target-v2/v4Experiments';

const sc = { ...DEFAULT_SCENARIO, cut: 4, rules: { ...DEFAULT_SCENARIO.rules, startingBankroll: 3_000 } };

describe('Blackjack v4 research decisions', () => {
  it('uses only publicly counted ranks and reproducible paired worlds for sampled stakes', () => {
    const base = event(event(initialMatch(sc.rules, null), { type: 'FIRST_CARD', rank: 0 }), { type: 'UPCARD', rank: 9 });
    const s = base;
    const future = (_cards: number, bankroll: number) => Number(bankroll >= 5_000);
    expect(rolloutBet(s, sc, 0, future, 8)).toEqual(rolloutBet(s, sc, 0, future, 8));
    expect(sc.rules.betOptions).toContain(rolloutBet(s, sc, 0, future, 8).choice);
    expect(() => rolloutBet(s, sc, 0, future, 1)).toThrow('Invalid sample count');
  });

  it('removes natural-completing hole cards only after a known negative peek', () => {
    const base = event(event(event(event(initialMatch(sc.rules, null), { type: 'FIRST_CARD', rank: 8 }), { type: 'UPCARD', rank: 9 }), { type: 'BET', stake: 200 }), { type: 'SECOND_CARD', rank: 7 });
    const pool = [1, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0];
    const s = { ...base, count: { ...base.count, unseen: pool, undealt: 2, unknownDealt: 1 } };
    expect(new Map(revealProbabilities({ ...s, round: { ...s.round!, dealerChecked: null } }, 'hole')).get(0)).toBeCloseTo(1 / 3);
    const checked = { ...s, round: { ...s.round!, dealerChecked: true, dealerNatural: false } };
    expect(new Map(revealProbabilities(checked, 'hole')).get(0) ?? 0).toBe(0);
    expect([...new Map(revealProbabilities(checked, 'draw')).values()].reduce((a, b) => a + b)).toBeCloseTo(1);
  });

  it('keeps every policy legal and respects the isolated 3,000-chip profile', () => {
    const model = train(sc, 8_400_000, 40);
    expect(model.fingerprint).toBe(fingerprint(sc));
    const variants = v4Experiments(sc, model, []);
    for (const [name, policy] of Object.entries(variants)) {
      const record = play(9_340_001, sc, policy, { audit: true });
      expect(record.audit!.every(row => row.legal.includes(row.choice)), name).toBe(true);
      expect(record.audit![0]!.state.bankroll).toBe(3_000);
    }
  });
});
