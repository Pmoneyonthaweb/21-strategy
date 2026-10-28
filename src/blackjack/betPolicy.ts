import { PRACTICE_RULES, type Rank } from './core';

/** Provisional policies measured by scripts/blackjackBench.ts. These are
 * match-horizon heuristics, not solutions to the actual game's unknown rules. */
export type BetPolicy = 'fixed200' | 'fixed500' | 'first-card' | 'target4000' | 'target5000' | 'balanced';
export function recommendBet(policy: BetPolicy, first: Rank, dealer: Rank, available: number, bankroll: number): number {
  const favorable = first === 'A' || ['10', 'J', 'Q', 'K'].includes(first) && ['2', '3', '4', '5', '6'].includes(dealer);
  const target = policy === 'target4000' ? 4000 : policy === 'target5000' ? 5000 : null;
  const desired = policy === 'fixed200' || target !== null && bankroll >= target ? 200 : policy === 'fixed500' || target !== null ? 500 : policy === 'balanced' ? favorable ? 500 : bankroll < 4000 ? 350 : 200 : favorable ? 500 : 200;
  return PRACTICE_RULES.bets.filter(x => x <= available && x <= desired).at(-1) ?? 0;
}
