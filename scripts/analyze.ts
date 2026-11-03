/**
 * Top-game / bad-game analysis of a saved run (needs `--records` in the run).
 *
 *   npx tsx scripts/analyze.ts sim-results/test/score-v3-search.json
 *
 * Compares the top 1 % / top 0.1 % / median band / bottom 10 % of games:
 * score composition, five-card and three-7 counts, streaks, Holds, busts,
 * completion. Answers "what makes a high game different from a median one?"
 */
import { readFileSync } from 'node:fs';
import { GAME_RULES } from '../src/config/gameRules';

interface Saved {
  config: { policy: string; model?: string | null; set: string; games: number };
  recordFields?: readonly string[];
  records?: number[];
}

const file = process.argv[2];
if (!file) throw new Error('usage: analyze.ts <run.json>');
const run = JSON.parse(readFileSync(file, 'utf8')) as Saved;
if (!run.records || !run.recordFields) throw new Error('run must be saved with --records');
const F = run.recordFields;
const S = F.length;
const n = run.records.length / S;
const idx = (name: string) => F.indexOf(name);
const I = { score: idx('score'), busts: idx('busts'), holds: idx('holds'), cards: idx('cards'), n21: idx('n21'), n777: idx('n777'), n5: idx('n5'), n521: idx('n521'), longest: idx('longestStreak'), streakPts: idx('ptsStreak'), completed: idx('completed'), perfect: idx('perfect') };
const rec = (g: number, f: number) => run.records![g * S + f]!;

const order = Array.from({ length: n }, (_, g) => g).sort((a, b) => rec(b, I.score) - rec(a, I.score));
const band = (from: number, to: number) => order.slice(Math.floor(from * n), Math.max(Math.floor(from * n) + 1, Math.floor(to * n)));
const groups: [string, number[]][] = [
  ['top 0.1%', band(0, 0.001)],
  ['top 1%', band(0, 0.01)],
  ['top 10%', band(0, 0.1)],
  ['median band (45–55%)', band(0.45, 0.55)],
  ['bottom 10%', band(0.9, 1)],
  ['bottom 1%', band(0.99, 1)],
];

const avg = (gs: number[], f: number) => gs.reduce((a, g) => a + rec(g, f), 0) / Math.max(1, gs.length);
const f1 = (x: number) => x.toFixed(2);
const f0 = (x: number) => Math.round(x).toLocaleString('en-US');
const R = GAME_RULES;

console.log(`\n${file} · ${run.config.policy}${run.config.model ? ` (${run.config.model})` : ''} · ${n.toLocaleString()} games`);
console.log('group                    games   avg score  21s   5-card  5c-21  777   busts  holds  longest streak  streak pts  completed  perfect');
for (const [name, gs] of groups) {
  console.log(
    `${name.padEnd(24)} ${String(gs.length).padStart(6)}  ${f0(avg(gs, I.score)).padStart(9)}  ${f1(avg(gs, I.n21)).padStart(5)}  ${f1(avg(gs, I.n5)).padStart(6)}  ${f1(avg(gs, I.n521)).padStart(5)}  ${f1(avg(gs, I.n777)).padStart(4)}  ${f1(avg(gs, I.busts)).padStart(5)}  ${f1(avg(gs, I.holds)).padStart(5)}  ${f1(avg(gs, I.longest)).padStart(14)}  ${f0(avg(gs, I.streakPts)).padStart(10)}  ${(100 * avg(gs, I.completed)).toFixed(0).padStart(8)}%  ${(100 * avg(gs, I.perfect)).toFixed(0).padStart(6)}%`,
  );
}
console.log('\nscore composition (average points per game):');
console.log('group                    21s      777    5-card   5c-21   streak  perfect');
for (const [name, gs] of groups) {
  const c21 = avg(gs, I.n21) * R.score21;
  const c777 = avg(gs, I.n777) * R.scoreThreeSevens;
  const c5 = avg(gs, I.n5) * R.scoreFiveCard;
  const c521 = avg(gs, I.n521) * R.scoreFiveCard21;
  const cs = avg(gs, I.streakPts);
  const cp = avg(gs, I.perfect) * R.perfectDeckBonus;
  console.log(`${name.padEnd(24)} ${f0(c21).padStart(6)}  ${f0(c777).padStart(6)}  ${f0(c5).padStart(7)}  ${f0(c521).padStart(6)}  ${f0(cs).padStart(6)}  ${f0(cp).padStart(7)}`);
}
// Bad games: why?
const bottom = band(0.9, 1);
const b3 = bottom.filter((g) => rec(g, I.completed) === 0).length;
const bBust = bottom.filter((g) => rec(g, I.busts) > 0).length;
const bHoldsAll = bottom.filter((g) => rec(g, I.holds) >= R.maxHolds).length;
const bLow5 = bottom.filter((g) => rec(g, I.n5) + rec(g, I.n521) === 0).length;
console.log(`\nbottom 10% (${bottom.length} games): out of lives ${((100 * b3) / bottom.length).toFixed(0)}% · at least one bust ${((100 * bBust) / bottom.length).toFixed(0)}% · both Holds used ${((100 * bHoldsAll) / bottom.length).toFixed(0)}% · no five-card hand ${((100 * bLow5) / bottom.length).toFixed(0)}%`);
