/**
 * Scoring-event timeline of one game: card #, hand, base points, streak before → after,
 * streak bonus, running total. Use it to check the scoring model against a real match.
 *
 *   npx tsx scripts/timeline.ts --engine new --set test --index 17
 *   npx tsx scripts/timeline.ts --engine old --set test --index 17 --all      (every card, not only scoring events)
 */
import { formatScoringTimeline, replayWithTimeline } from '../src/engine/replayTimeline';
import { deckSetByName } from '../src/training/seeds';
import { arg } from './simulate';
import { chooserFor, deckOf, engineSpec, REAL_RULES } from './engines';

const engine = arg('engine', 'new')!;
const set = deckSetByName(arg('set', 'test')!);
const index = Number(arg('index', '0'));
const all = process.argv.includes('--all');

const spec = engineSpec(engine, arg('model'));
const { choose, ctx } = chooserFor(spec);
const { timeline, finalScore, busts, holdsUsed } = replayWithTimeline(deckOf(set.seed, index), choose, ctx.cr);

console.log(`\n${spec.label} · ${set.name} deck #${index} · streak table ${JSON.stringify(REAL_RULES.streakBonusTable)} (beyond: ${REAL_RULES.streakBeyondTable})\n`);
if (all) {
  for (const e of timeline) {
    const what = e.scored ? `${e.types.join('+')} +${e.basePoints}${e.streakBonus ? ` ${e.streakLabel} +${e.streakBonus}` : ''}` : e.busted ? 'BUST' : e.declinedScore ? `(declined +${e.availablePoints})` : '';
    console.log(
      `#${String(e.card).padStart(2)} ${e.rank.padStart(2)}  ${e.boardBefore.padEnd(38)} → ${e.move.padEnd(14)} ${what.padEnd(34)} armed ${e.armedLanesAfter} · outs ${String(e.scoringOutsAfter).padStart(2)} · P2 ${(e.pChain2After * 100).toFixed(0).padStart(2)}%  total ${e.total.toLocaleString('en-US')}`,
    );
  }
} else {
  for (const line of formatScoringTimeline(timeline)) console.log(line);
}
const events = timeline.filter((e) => e.scored);
const base = events.reduce((a, e) => a + e.basePoints, 0);
const streak = events.reduce((a, e) => a + e.streakBonus, 0);
const perfect = timeline.reduce((a, e) => a + e.perfectBonus, 0);
console.log(`\n${events.length} scoring events · base ${base.toLocaleString('en-US')} + streak ${streak.toLocaleString('en-US')} + perfect ${perfect.toLocaleString('en-US')} = ${finalScore.toLocaleString('en-US')} · busts ${busts} · STAY used ${holdsUsed}`);
