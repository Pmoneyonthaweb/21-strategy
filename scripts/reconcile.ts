/**
 * Scoring-model validation against OBSERVED real games.
 *
 * Given a real final score (and what is roughly known about the game), enumerate
 * every combination of scoring events (21 / three 7s / five-card / five-card 21)
 * and every way of grouping them into consecutive-score chains whose total –
 * under the configured rules – equals the observed score EXACTLY. If no
 * combination exists, the scoring model is wrong and must be fixed before any
 * strategy tuning.
 *
 *   npx tsx scripts/reconcile.ts
 *   npx tsx scripts/reconcile.ts --score 9650 --events 14 --streak 2250 --perfect 1
 */
import { GAME_RULES, streakTableBonus, type StreakBeyondTable } from '../src/config/gameRules';
import { arg } from './simulate';

interface Observed {
  name: string;
  score: number;
  perfect: boolean;
  /** Approximate number of scoring events (±tolerance). */
  events: number;
  /** Approximate streak bonus total reported by the player. */
  streak: number;
}

const R = GAME_RULES;
const OBSERVED: Observed[] = arg('score')
  ? [{ name: 'custom', score: Number(arg('score')), perfect: arg('perfect', '1') === '1', events: Number(arg('events', '14')), streak: Number(arg('streak', '0')) }]
  : [
      { name: 'OUR RUN', score: 8100, perfect: true, events: 15, streak: 500 },
      { name: 'OPPONENT', score: 9650, perfect: true, events: 14, streak: 2250 },
    ];

/** Total streak bonus of one chain of L consecutive scoring cards. */
function chainBonus(L: number, beyond: StreakBeyondTable): number {
  let b = 0;
  for (let k = 1; k <= L; k++) b += streakTableBonus(k, R.streakBonusTable, beyond);
  return b;
}

/** All streak totals reachable by splitting N scoring events into chains (with one example split each). */
function reachableStreakTotals(N: number, beyond: StreakBeyondTable): Map<number, number[]> {
  const out = new Map<number, number[]>();
  const rec = (left: number, maxPart: number, parts: number[], total: number) => {
    if (left === 0) {
      if (!out.has(total)) out.set(total, [...parts]);
      return;
    }
    for (let p = Math.min(left, maxPart); p >= 1; p--) {
      parts.push(p);
      rec(left - p, p, parts, total + chainBonus(p, beyond));
      parts.pop();
    }
  };
  rec(N, N, [], 0);
  return out;
}

for (const beyond of ['REPEAT_LAST', 'ZERO', 'RESTART'] as StreakBeyondTable[]) {
  console.log(`\n=== hypothesis for the 4th+ consecutive score: ${beyond}  (table ${JSON.stringify(R.streakBonusTable)}) ===`);
  for (const g of OBSERVED) {
    const solutions: { n21: number; n777: number; n5: number; n521: number; base: number; streak: number; chains: number[] }[] = [];
    for (let N = g.events - 1; N <= g.events + 1; N++) {
      const streakTotals = reachableStreakTotals(N, beyond);
      for (let n777 = 0; n777 <= 1; n777++) {
        for (let n5 = 0; n5 <= 5; n5++) {
          for (let n521 = 0; n521 <= 4; n521++) {
            const n21 = N - n777 - n5 - n521;
            if (n21 < 0) continue;
            // Cards: a 21 needs ≥2, 777 = 3, five-card = 5 → must fit in 52.
            if (n21 * 2 + n777 * 3 + (n5 + n521) * 5 > 52) continue;
            const base = n21 * R.score21 + n777 * R.scoreThreeSevens + n5 * R.scoreFiveCard + n521 * R.scoreFiveCard21;
            const streak = g.score - base - (g.perfect ? R.perfectDeckBonus : 0);
            const chains = streakTotals.get(streak);
            if (streak >= 0 && chains) solutions.push({ n21, n777, n5, n521, base, streak, chains });
          }
        }
      }
    }
    solutions.sort((a, b) => Math.abs(a.streak - g.streak) - Math.abs(b.streak - g.streak) || b.n21 - a.n21);
    const exactStreak = solutions.filter((s) => s.streak === g.streak);
    console.log(`\n${g.name}: final ${g.score.toLocaleString()} · perfect ${g.perfect ? '+1,000' : 'no'} · ~${g.events} scoring events · streak bonus ≈ +${g.streak.toLocaleString()}`);
    console.log(`  ${solutions.length} exact reconstructions of the final score; ${exactStreak.length} of them also match the reported streak total exactly.`);
    for (const s of solutions.slice(0, 4)) {
      console.log(
        `   • ${s.n21}×21 + ${s.n777}×777 + ${s.n5}×five-card + ${s.n521}×five-card-21 = base ${s.base.toLocaleString()}  |  streak +${s.streak.toLocaleString()} e.g. chains [${s.chains.join(', ')}]  |  +perfect → ${(s.base + s.streak + (g.perfect ? R.perfectDeckBonus : 0)).toLocaleString()}`,
      );
    }
    if (solutions.length === 0) console.log('   !! NO reconstruction – the scoring model cannot produce this score. Investigate the rules before tuning.');
  }
}
