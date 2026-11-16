import { writeFileSync } from 'node:fs';
import { groupOf, GROUP_ACE, GROUP_TEN } from '../../src/blackjack/cards';
import { handTotal } from '../../src/blackjack/hand';
import { revealProbabilities } from './endgame';
import { chart, play, type Scenario } from './sim';

/** Proper predictive scores on hidden cards; evaluates the existing peek correction. */
export function scorePeek(sc: Scenario, first: number, games: number) {
  const policy = { bet: (s: Parameters<typeof chart>[0]) => s.rules.betOptions[0]!, act: chart };
  const scores = { natural: 0, noNatural: 0, holeLogPrior: 0, holeLogConditional: 0, drawLogPrior: 0, drawLogConditional: 0 };
  for (let seed = first; seed < first + games; seed++) play(seed, sc, policy, { onPeek(s, hole, next) {
    const pool = s.count.undealt + s.count.unknownDealt;
    const prior = s.count.unseen.map(n => n / pool);
    if (handTotal([s.round!.up!, hole]).total === 21) {
      scores.natural++;
      return;
    }
    scores.noNatural++;
    const checked = { ...s, round: { ...s.round!, dealerChecked: true, dealerNatural: false } };
    const pHole = new Map(revealProbabilities(checked, 'hole'));
    const pDraw = new Map(revealProbabilities(checked, 'draw'));
    scores.holeLogPrior -= Math.log(prior[hole]!);
    scores.holeLogConditional -= Math.log(pHole.get(hole)!);
    if (next !== null && s.count.undealt > 0) {
      scores.drawLogPrior -= Math.log(prior[next]!);
      scores.drawLogConditional -= Math.log(pDraw.get(next)!);
    }
    const banned = groupOf(s.round!.up!) === GROUP_ACE ? GROUP_TEN : GROUP_ACE;
    if (groupOf(hole) === banned) throw new Error('No-natural conditioning violated');
  } });
  return { first, games, ...scores, holeMeanNllPrior: scores.holeLogPrior / scores.noNatural, holeMeanNllConditional: scores.holeLogConditional / scores.noNatural, drawMeanNllPrior: scores.drawLogPrior / scores.noNatural, drawMeanNllConditional: scores.drawLogConditional / scores.noNatural };
}

if (process.argv[1]?.endsWith('peekScore.ts')) {
  const first = Number(process.argv[2]);
  const games = Number(process.argv[3]);
  const output = process.argv[4];
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(games) || games < 1 || !output) throw new Error('Usage: peekScore.ts FIRST N OUTPUT');
  const { DEFAULT_SCENARIO } = await import('./sim');
  const scenario = { ...DEFAULT_SCENARIO, cut: 4, rules: { ...DEFAULT_SCENARIO.rules, startingBankroll: 3_000 } };
  writeFileSync(output, JSON.stringify({ scenario, ...scorePeek(scenario, first, games) }, null, 2) + '\n');
}
