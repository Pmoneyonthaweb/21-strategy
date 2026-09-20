/**
 * Example decks where the NEW engine significantly beats the OLD engine, with the critical move.
 *
 *   npx tsx scripts/examples.ts --from sim-results/paired/final-test.json --count 5
 *   npx tsx scripts/examples.ts --set test --games 300 --count 5          (plays the decks in-process first)
 *
 * HONESTY: these are deliberately the decks with the largest NEW − OLD difference (that is what an
 * "example where NEW wins big" is). The full paired distribution – including the decks NEW loses –
 * is printed first so the examples are never mistaken for the typical case.
 */
import { readFileSync } from 'node:fs';
import { replayWithTimeline, type TimelineEntry } from '../src/engine/replayTimeline';
import { deckSetByName } from '../src/training/seeds';
import { arg } from './simulate';
import { chooserFor, deckOf, engineSpec } from './engines';

const from = arg('from');
const count = Number(arg('count', '5'));
const anyDeck = process.argv.includes('--any');
const oldName = arg('old', 'old')!;
const newName = arg('new', 'new')!;
const oldEngine = chooserFor(engineSpec(oldName));
const newEngine = chooserFor(engineSpec(newName, arg('model')));

let setName = arg('set', 'test')!;
let startIndex = Number(arg('start', '0'));
let oldScores: number[] = [];
let newScores: number[] = [];

if (from) {
  const j = JSON.parse(readFileSync(from, 'utf8')) as { set: string; startIndex: number; engines: { name: string; scores: number[] }[] };
  setName = j.set;
  startIndex = j.startIndex;
  oldScores = j.engines.find((e) => e.name === oldName)!.scores;
  newScores = j.engines.find((e) => e.name === newName)!.scores;
}
const set = deckSetByName(setName);
if (!from) {
  const games = Number(arg('games', '300'));
  for (let i = 0; i < games; i++) {
    const deck = deckOf(set.seed, startIndex + i);
    oldScores.push(replayWithTimeline(deck, oldEngine.choose, oldEngine.ctx.cr).finalScore);
    newScores.push(replayWithTimeline(deck, newEngine.choose, newEngine.ctx.cr).finalScore);
  }
}

const n = oldScores.length;
const diffs = oldScores.map((o, i) => newScores[i]! - o);
const wins = diffs.filter((d) => d > 0).length;
const losses = diffs.filter((d) => d < 0).length;
const sorted = [...diffs].sort((a, b) => a - b);
const q = (p: number) => sorted[Math.min(n - 1, Math.floor(p * n))]!;
console.log(`\nPaired NEW − OLD over ${n.toLocaleString('en-US')} ${set.name} decks: mean ${(diffs.reduce((a, b) => a + b, 0) / n).toFixed(1)} · NEW wins ${((wins / n) * 100).toFixed(1)}% · ties ${(((n - wins - losses) / n) * 100).toFixed(1)}% · NEW loses ${((losses / n) * 100).toFixed(1)}%`);
console.log(`difference quantiles: P5 ${q(0.05)} · P25 ${q(0.25)} · median ${q(0.5)} · P75 ${q(0.75)} · P95 ${q(0.95)} · worst ${sorted[0]} · best ${sorted[n - 1]}`);

const fmt = (x: number) => x.toLocaleString('en-US');
const streakOf = (t: readonly TimelineEntry[]) => t.reduce((a, e) => a + e.streakBonus, 0);
const hand = (e: TimelineEntry) => e.types.join('+').replace('TWENTY_ONE', '21').replace('THREE_SEVENS', '777').replace('FIVE_CARD_21', 'five-card 21').replace('FIVE_CARD', 'five-card hand');

/** The chain that follows card index `i` in a timeline: consecutive scoring cards right after it. */
function chainAfter(t: readonly TimelineEntry[], i: number): TimelineEntry[] {
  const out: TimelineEntry[] = [];
  for (let k = i + 1; k < t.length && t[k]!.scored; k++) out.push(t[k]!);
  return out;
}

const ranked = diffs.map((d, i) => ({ d, i })).sort((a, b) => b.d - a.d);
let shown = 0;
for (const { d, i } of ranked) {
  if (shown >= count) break;
  const index = startIndex + i;
  const deck = deckOf(set.seed, index);
  const o = replayWithTimeline(deck, oldEngine.choose, oldEngine.ctx.cr);
  const w = replayWithTimeline(deck, newEngine.choose, newEngine.ctx.cr);
  if (o.finalScore !== oldScores[i] || w.finalScore !== newScores[i]) throw new Error(`deck ${index}: replay does not reproduce the benchmark score (${o.finalScore}/${oldScores[i]}, ${w.finalScore}/${newScores[i]})`);
  // By default only "pure strategy" examples: BOTH engines finish the deck without a bust, so the whole
  // difference is scoring-event timing (not one engine busting out). --any lifts the filter.
  if (!anyDeck && (o.busts > 0 || w.busts > 0)) continue;
  // Same deck + same moves ⇒ same board, so the first different move is where the games part ways.
  let div = 0;
  while (div < o.timeline.length && div < w.timeline.length && o.timeline[div]!.move === w.timeline[div]!.move) div++;
  // The critical move: the first time NEW passes on points OLD takes (from the divergence on), else the divergence itself.
  let crit = div;
  for (let k = div; k < w.timeline.length; k++) {
    const e = w.timeline[k]!;
    if (e.declinedScore && chainAfter(w.timeline, k).length >= 2) {
      crit = k;
      break;
    }
  }
  const eNew = w.timeline[crit]!;
  const eOld = o.timeline[crit];
  shown++;
  console.log(`\n── Example ${shown}: ${set.name} deck #${index} (seed ${set.seed}, index ${index}) ─ OLD ${fmt(o.finalScore)} → NEW ${fmt(w.finalScore)}  (${d >= 0 ? '+' : ''}${fmt(d)})`);
  console.log(`   OLD: ${o.timeline.filter((e) => e.scored).length} scoring events, streak bonus ${fmt(streakOf(o.timeline))}, busts ${o.busts}, STAY ${o.holdsUsed}`);
  console.log(`   NEW: ${w.timeline.filter((e) => e.scored).length} scoring events, streak bonus ${fmt(streakOf(w.timeline))}, busts ${w.busts}, STAY ${w.holdsUsed}`);
  console.log(`   Games diverge at card #${div + 1}. Critical move – card #${eNew.card} (${eNew.rank}), board ${eNew.boardBefore}:`);
  if (crit === div && eOld) {
    const oldWhat = eOld.scored ? `${hand(eOld)} +${eOld.basePoints}${eOld.streakBonus ? ` +${eOld.streakBonus} streak` : ''}` : eOld.busted ? 'BUST' : 'no score';
    console.log(`     OLD plays ${eOld.move} (${oldWhat}).`);
  }
  const newWhat = eNew.scored
    ? `${hand(eNew)} +${eNew.basePoints}${eNew.streakBonus ? ` +${eNew.streakBonus} ${eNew.streakLabel}` : ''}`
    : eNew.declinedScore
      ? `declines an immediate +${eNew.availablePoints}`
      : 'no score';
  console.log(`     NEW plays ${eNew.move} (${newWhat}) → ${eNew.armedLanesAfter} armed lanes, ${eNew.scoringOutsAfter}/${52 - eNew.card} scoring outs, P(next two both score) ${(eNew.pChain2After * 100).toFixed(0)}%.`);
  const chain = chainAfter(w.timeline, crit);
  const chainAll = eNew.scored ? [eNew, ...chain] : chain;
  if (chainAll.length >= 2) {
    const pts = chainAll.reduce((a, e) => a + e.basePoints + e.streakBonus, 0);
    console.log(`     Pay-off: cards #${chainAll[0]!.card}–#${chainAll[chainAll.length - 1]!.card} score back-to-back (${chainAll.map((e) => `${hand(e)}${e.streakBonus ? ` +${e.streakBonus}` : ''}`).join(' → ')}) = ${fmt(pts)} points.`);
  }
}
console.log('');
