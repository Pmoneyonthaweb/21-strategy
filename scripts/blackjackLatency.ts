/**
 * Latency of the Blackjack Arena engine on this machine: decisions and bets on a fresh deck (the worst case – the
 * largest pool) and late in the shoe.  Usage:  npx tsx scripts/blackjackLatency.ts [--budget N]
 */
import { ARENA_RULES } from '../src/blackjack/rules';
import { DEFAULT_NODE_BUDGET, evaluateBet, evaluateDecision } from '../src/blackjack/engine';
import { fullShoe, groupCounts } from '../src/blackjack/cards';

const budgetArg = process.argv.indexOf('--budget');
const budget = budgetArg >= 0 ? Number(process.argv[budgetArg + 1]) : DEFAULT_NODE_BUDGET;

function time<T>(label: string, f: () => T): T {
  const t0 = performance.now();
  const r = f();
  const ms = performance.now() - t0;
  console.log(`${label.padEnd(58)} ${ms.toFixed(1).padStart(8)} ms`);
  return r;
}

const unseen = fullShoe(1);
const take = (...ranks: number[]) => {
  for (const r of ranks) unseen[r]!--;
};

// fresh deck: player 8,8 vs dealer 7 (split enumeration is the expensive one)
take(7, 7, 6);
let groups = groupCounts(unseen);
const d1 = time('fresh deck: decision 8,8 vs 7 (stand/hit/double/split)', () =>
  evaluateDecision({ rules: ARENA_RULES, groups, reserved: 1, dealerUp: 6, peekApplied: false, nodeBudget: budget, hand: { hard: 16, hasAce: false, ncards: 2, split: false }, pairGroup: 7, queue: [], finished: [], extraUnits: 3 }),
);
console.log('   ', d1.actions.map((a) => `${a.action} ${a.ev.toFixed(4)} ${a.quality}`).join(' | '), `nodes=${d1.nodes}`);

const d2 = time('fresh deck: decision 8,8 vs 7 without split', () =>
  evaluateDecision({ rules: ARENA_RULES, groups, reserved: 1, dealerUp: 6, peekApplied: false, nodeBudget: budget, hand: { hard: 16, hasAce: false, ncards: 2, split: false }, pairGroup: null, queue: [], finished: [], extraUnits: 3 }),
);
console.log('   ', d2.actions.map((a) => `${a.action} ${a.ev.toFixed(4)}`).join(' | '), `nodes=${d2.nodes}`);

// fresh deck: A,A vs 6 (split aces, one card each)
const u2 = fullShoe(1);
u2[0] -= 2;
u2[5] -= 1;
const d3 = time('fresh deck: decision A,A vs 6', () =>
  evaluateDecision({ rules: ARENA_RULES, groups: groupCounts(u2), reserved: 1, dealerUp: 5, peekApplied: false, nodeBudget: budget, hand: { hard: 2, hasAce: true, ncards: 2, split: false }, pairGroup: 0, queue: [], finished: [], extraUnits: 3 }),
);
console.log('   ', d3.actions.map((a) => `${a.action} ${a.ev.toFixed(4)} ${a.quality}`).join(' | '), `nodes=${d3.nodes}`);

// fresh deck: bet with first card A vs dealer T (peek sensitivity recomputed) – the worst bet case
const u3 = fullShoe(1);
u3[0] -= 1;
u3[12] -= 1;
const b1 = time('fresh deck: bet, first A vs dealer K (peek + natural sensitivity)', () =>
  evaluateBet({ rules: ARENA_RULES, groups: groupCounts(u3), unseen: u3, reserved: 2, dealerUp: 9, firstGroup: 0, firstRank: 0, bankroll: 3000, nodeBudget: budget }),
);
console.log('   ', `unitEv=${b1.unitEv.toFixed(4)} best=${b1.best} even=${b1.bestEvenMoney} otherPeek=${b1.bestOtherPeek} nodes=${b1.nodes} budgetHit=${b1.budgetHit}`);

const u4 = fullShoe(1);
u4[4] -= 1;
u4[5] -= 1;
const b2 = time('fresh deck: bet, first 5 vs dealer 6', () =>
  evaluateBet({ rules: ARENA_RULES, groups: groupCounts(u4), unseen: u4, reserved: 2, dealerUp: 5, firstGroup: 4, firstRank: 4, bankroll: 3000, nodeBudget: budget }),
);
console.log('   ', `unitEv=${b2.unitEv.toFixed(4)} best=${b2.best} nodes=${b2.nodes} budgetHit=${b2.budgetHit}`);

// mid shoe (26 cards left): bet
const u5 = fullShoe(1);
for (const r of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) u5[r]!--;
u5[7] -= 1;
u5[6] -= 1;
const b3 = time('26-card shoe: bet, first 8 vs dealer 7', () =>
  evaluateBet({ rules: ARENA_RULES, groups: groupCounts(u5), unseen: u5, reserved: 2, dealerUp: 6, firstGroup: 7, firstRank: 7, bankroll: 3000, nodeBudget: budget }),
);
console.log('   ', `unitEv=${b3.unitEv.toFixed(4)} best=${b3.best} nodes=${b3.nodes}`);
groups = groupCounts(u5);
