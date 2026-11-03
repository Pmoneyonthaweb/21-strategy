/**
 * The recorded 11,000 deck played by ENGINES – each chooses its own moves card by card, seeing only the current
 * card and the counts of the unseen cards (never the order). Scored with the corrected rules. Prints every
 * engine's trace next to the human's moves.
 *
 *   npx tsx scripts/humanDeckEngines.ts --engines p4frozen,p4safe,sf > sim-results/safe1000/human-deck-engines.md
 */
import { GAME_RULES } from '../src/config/gameRules';
import { rankLabel, rankAt } from '../src/engine/cards';
import { createCompactState, moveHold, moveTarget, STEP } from '../src/engine/compactGame';
import { simulateGame } from '../src/engine/simulator';
import { arg } from './simulate';
import { chooserFor, engineSpec } from './engines';
import { loadHumanFixture, parseToken, replayHuman } from './humanReplay';

const names = (arg('engines', 'p4frozen,p4safe,sf') ?? '').split(',').filter(Boolean);
const fx = loadHumanFixture();
const cards = fx.tokens.map(parseToken);
const order = Uint8Array.from(cards.map((c) => ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'].indexOf(c.rank)));
const humanStates = replayHuman(fx, GAME_RULES);
const human = { score: humanStates[humanStates.length - 1]!.currentScore, moves: cards.map((c, i) => (i + 1 === fx.stay.beforeCard ? `S${fx.stay.column}→${c.column + 1}` : `${c.column + 1}`)), totals: humanStates.map((s) => s.currentScore) };

interface Trace { name: string; score: number; busts: number; stays: number; perfect: boolean; moves: string[]; totals: number[]; events: string[] }
const traces: Trace[] = [];
for (const name of names) {
  const { choose, ctx } = chooserFor(engineSpec(name));
  const moves: string[] = [];
  const totals: number[] = [];
  const events: string[] = [];
  const s = createCompactState(4);
  const res = simulateGame(order, choose, ctx, s, (_r, m, st) => {
    const h = moveHold(m);
    moves.push(h >= 0 ? `S${h + 1}→${moveTarget(m) + 1}` : `${moveTarget(m) + 1}`);
    totals.push(st.score);
    events.push(STEP.bust ? 'BUST' : STEP.scored ? `+${STEP.basePoints}${STEP.streakBonus ? `+${STEP.streakBonus}` : ''}` : '');
  });
  traces.push({ name, score: res.score, busts: res.busts, stays: res.holdsUsed, perfect: res.perfect, moves, totals, events });
}

console.log(`# The recorded 11,000 deck played by the engines\n`);
console.log(`Scored with the corrected rules (4th consecutive clear +1,000). Each engine sees only the current card and the unseen-card counts. Column numbers 1–4; \`S3→3\` = STAY column 3, then play column 3.\n`);
console.log(`| player | final | busts | STAYs | Perfect | same move as the human |`);
console.log(`|---|---|---|---|---|---|`);
console.log(`| human | ${human.score.toLocaleString('en-US')} | 0 | 1 | yes | – |`);
for (const t of traces) {
  const same = t.moves.filter((m, i) => m === human.moves[i]).length;
  console.log(`| ${t.name} | ${t.score.toLocaleString('en-US')} | ${t.busts} | ${t.stays} | ${t.perfect ? 'yes' : 'no'} | ${same} of ${t.moves.length} |`);
}
console.log(`\n## Card by card\n`);
console.log(`| # | card | human | total | ${traces.map((t) => `${t.name} | total`).join(' | ')} |`);
console.log(`|---|---|---|---|${traces.map(() => '---|---').join('|')}|`);
for (let i = 0; i < cards.length; i++) {
  const row = [String(i + 1), `${cards[i]!.card} (${rankLabel(rankAt(order[i]!))})`, human.moves[i]!, human.totals[i]!.toLocaleString('en-US')];
  for (const t of traces) {
    const mv = t.moves[i];
    row.push(mv === undefined ? '–' : `${mv === human.moves[i] ? mv : `**${mv}**`}${t.events[i] ? ` ${t.events[i]}` : ''}`, t.totals[i] === undefined ? '–' : t.totals[i]!.toLocaleString('en-US'));
  }
  console.log(`| ${row.join(' | ')} |`);
}
