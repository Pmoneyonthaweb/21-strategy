/** Generous combinatorial ceiling: ignores deck order, rank matching, holds, busts and board constraints. */
import { PERSISTENT_STREAK_RULES as rules } from '../src/config/persistentStreakRules';

const deckSize = rules.deckComposition.reduce((sum, count) => sum + count, 0);
const twoCardMaximum = rules.deckComposition[0]!; // Ace + ten is the only two-card 21
let best = { points: 0, clears: 0, twoCard: 0, fiveCard: 0 };
for (let clears = 0; clears <= deckSize / 2; clears++) {
  for (let twoCard = 0; twoCard <= Math.min(clears, twoCardMaximum); twoCard++) {
    for (let fiveCard = 0; fiveCard <= clears - twoCard; fiveCard++) {
      if (3 * clears - twoCard + 2 * fiveCard > deckSize) continue;
      const ordinary = clears - fiveCard;
      const threeSevensUplift = ordinary > twoCard ? Math.max(0, rules.scoreThreeSevens - rules.score21) : 0;
      const base = ordinary * rules.score21 + fiveCard * Math.max(rules.scoreFiveCard, rules.scoreFiveCard21) + threeSevensUplift;
      let streak = 0;
      for (let i = 1; i <= clears; i++) streak += rules.streakBonusTable[Math.min(i, rules.streakBonusTable.length) - 1]!;
      const points = base + streak + rules.perfectDeckBonus;
      if (points > best.points) best = { points, clears, twoCard, fiveCard };
    }
  }
}
console.log(best);
