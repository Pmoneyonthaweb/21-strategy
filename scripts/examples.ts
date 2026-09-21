/**
 * Example decks from a paired benchmark: where engine B strongly beats engine A, where A beats B, and
 * where they end (almost) level – each with the critical move (the first decision where the games part ways).
 *
 *   npx tsx scripts/examples.ts --from sim-results/paired/final-test-10k.json --count 5
 *   npx tsx scripts/examples.ts --from sim-results/paired/p4-final-test.json --old p3 --new p4 --count 5 --groups wins,losses,ties
 *   npx tsx scripts/examples.ts --set test --games 300 --count 5          (plays the decks in-process first)
 *
 * HONESTY: the "wins" are deliberately the decks with the largest B − A difference and the "losses" the
 * largest A − B difference (that is what such an example is). The full paired distribution is printed
 * first so the examples are never mistaken for the typical case.
 */
import { readFileSync } from 'node:fs';
import { replayWithTimeline, type TimelineEntry } from '../src/engine/replayTimeline';
import { deckSetByName } from '../src/training/seeds';
import { arg } from './simulate';
import { chooserFor, deckOf, engineSpec } from './engines';

const from = arg('from');
const count = Number(arg('count', '5'));
const anyDeck = process.argv.includes('--any');
const groups = (arg('groups', 'wins') ?? 'wins').split(',');
const oldName = arg('old', 'old')!;
const newName = arg('new', 'new')!;
const oldEngine = chooserFor(engineSpec(oldName));
const newEngine = chooserFor(engineSpec(newName, arg('model')));

let setName = arg('set', 'test')!;
let startIndex = Number(arg('start', '0'));
let oldScores: number[] = [];
let newScores: number[] = [];

if (from) {
  type Saved = { set: string; startIndex: number; engines: { name: string; scores: number[] }[] };
  const j = JSON.parse(readFileSync(from, 'utf8')) as Saved;
  // --old-from <file> [--old-saved-as <name>]: the baseline's scores live in another saved benchmark (same decks)
  const oldFile = arg('old-from');
  const jo = oldFile ? (JSON.parse(readFileSync(oldFile, 'utf8')) as Saved) : j;
  if (jo.set !== j.set || jo.startIndex !== j.startIndex) throw new Error('--old-from covers different decks');
  setName = j.set;
  startIndex = j.startIndex;
  oldScores = jo.engines.find((e) => e.name === (arg('old-saved-as') ?? oldName))!.scores;
  newScores = j.engines.find((e) => e.name === newName)!.scores;
  const n0 = Math.min(oldScores.length, newScores.length);
  oldScores = oldScores.slice(0, n0);
  newScores = newScores.slice(0, n0);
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
console.log(`\nPaired ${newName} − ${oldName} over ${n.toLocaleString('en-US')} ${set.name} decks: mean ${(diffs.reduce((a, b) => a + b, 0) / n).toFixed(1)} · ${newName} wins ${((wins / n) * 100).toFixed(1)}% · ties ${(((n - wins - losses) / n) * 100).toFixed(1)}% · ${newName} loses ${((losses / n) * 100).toFixed(1)}%`);
console.log(`difference quantiles: P5 ${q(0.05)} · P25 ${q(0.25)} · median ${q(0.5)} · P75 ${q(0.75)} · P95 ${q(0.95)} · worst ${sorted[0]} · best ${sorted[n - 1]}`);

const fmt = (x: number) => x.toLocaleString('en-US');
const streakOf = (t: readonly TimelineEntry[]) => t.reduce((a, e) => a + e.streakBonus, 0);
const hand = (e: TimelineEntry) => e.types.join('+').replace('TWENTY_ONE', '21').replace('THREE_SEVENS', '777').replace('FIVE_CARD_21', 'five-card 21').replace('FIVE_CARD', 'five-card hand');
const what = (e: TimelineEntry) =>
  e.scored ? `${hand(e)} +${e.basePoints}${e.streakBonus ? ` +${e.streakBonus} ${e.streakLabel}` : ''}` : e.busted ? 'BUST' : e.declinedScore ? `declines an immediate +${e.availablePoints}` : 'no score';

/** Consecutive scoring cards starting at index `i` (inclusive when it scored, else right after it). */
function chainFrom(t: readonly TimelineEntry[], i: number): TimelineEntry[] {
  const out: TimelineEntry[] = [];
  let k = t[i]?.scored ? i : i + 1;
  for (; k < t.length && t[k]!.scored; k++) out.push(t[k]!);
  return out;
}
const pts = (es: readonly TimelineEntry[]) => es.reduce((a, e) => a + e.basePoints + e.streakBonus, 0);

/** Points each engine collected from card index `from` to the end (incl. Perfect), and the 10-card endgame share. */
function tail(t: readonly TimelineEntry[], fromIdx: number): number {
  let s = 0;
  for (let k = fromIdx; k < t.length; k++) s += t[k]!.basePoints + t[k]!.streakBonus + t[k]!.perfectBonus;
  return s;
}

function explain(i: number): boolean {
  const index = startIndex + i;
  const deck = deckOf(set.seed, index);
  const o = replayWithTimeline(deck, oldEngine.choose, oldEngine.ctx.cr);
  const w = replayWithTimeline(deck, newEngine.choose, newEngine.ctx.cr);
  // An engine with a time/expansion-limited exact endgame depends (slightly) on how warm its memo was in the
  // benchmark worker; a deck whose in-process replay does not reproduce the saved score is skipped, not explained.
  if (o.finalScore !== oldScores[i] || w.finalScore !== newScores[i]) return false;
  // Same deck + same moves ⇒ same board, so the first different move is where the games part ways.
  let div = 0;
  while (div < o.timeline.length && div < w.timeline.length && o.timeline[div]!.move === w.timeline[div]!.move) div++;
  const d = w.finalScore - o.finalScore;
  console.log(`\n── ${set.name} deck #${index} (seed ${set.seed}) ─ ${oldName} ${fmt(o.finalScore)} → ${newName} ${fmt(w.finalScore)}  (${d >= 0 ? '+' : ''}${fmt(d)})`);
  console.log(`   ${oldName.padEnd(6)}: ${o.timeline.filter((e) => e.scored).length} scoring events · streak bonus ${fmt(streakOf(o.timeline))} · busts ${o.busts} · STAY ${o.holdsUsed}`);
  console.log(`   ${newName.padEnd(6)}: ${w.timeline.filter((e) => e.scored).length} scoring events · streak bonus ${fmt(streakOf(w.timeline))} · busts ${w.busts} · STAY ${w.holdsUsed}`);
  if (div >= o.timeline.length || div >= w.timeline.length) {
    console.log('   identical games.');
    return true;
  }
  const eo = o.timeline[div]!;
  const ew = w.timeline[div]!;
  const left = 52 - div;
  console.log(`   Critical move – card #${div + 1} (${ew.rank}), ${left} cards left, board ${ew.boardBefore}:`);
  console.log(`     ${oldName} plays ${eo.move} (${what(eo)}) → ${eo.armedLanesAfter} armed lanes, ${eo.scoringOutsAfter}/${left - 1} scoring outs.`);
  console.log(`     ${newName} plays ${ew.move} (${what(ew)}) → ${ew.armedLanesAfter} armed lanes, ${ew.scoringOutsAfter}/${left - 1} scoring outs, P(next two both score) ${(ew.pChain2After * 100).toFixed(0)}%.`);
  const co = chainFrom(o.timeline, div);
  const cw = chainFrom(w.timeline, div);
  if (co.length >= 2 || cw.length >= 2) console.log(`     next chain: ${oldName} ${co.length} in a row = ${fmt(pts(co))} · ${newName} ${cw.length} in a row = ${fmt(pts(cw))}`);
  console.log(`     from this card to the end: ${oldName} +${fmt(tail(o.timeline, div))} · ${newName} +${fmt(tail(w.timeline, div))}   (last 10 cards: ${oldName} +${fmt(tail(o.timeline, Math.max(div, 42)))} · ${newName} +${fmt(tail(w.timeline, Math.max(div, 42)))})`);
  const tags: string[] = [];
  if (left <= 10) tags.push('inside the exact-endgame range');
  if (ew.declinedScore && !eo.declinedScore) tags.push(`${newName} delays a score`);
  if (eo.declinedScore && !ew.declinedScore) tags.push(`${oldName} delays a score`);
  if (ew.move.startsWith('STAY') !== eo.move.startsWith('STAY')) tags.push(`STAY decision (${ew.move.startsWith('STAY') ? newName : oldName} uses it)`);
  if (o.busts !== w.busts) tags.push(`busts ${o.busts} vs ${w.busts} (Perfect ${o.busts === 0 ? 'kept' : 'lost'} / ${w.busts === 0 ? 'kept' : 'lost'})`);
  if (tags.length) console.log(`     → ${tags.join(' · ')}`);
  return true;
}

function showBest(order: { d: number; i: number }[]): void {
  let shown = 0;
  for (const { i } of order) {
    if (shown >= count) break;
    if (!anyDeck) {
      const deck = deckOf(set.seed, startIndex + i);
      const o = replayWithTimeline(deck, oldEngine.choose, oldEngine.ctx.cr);
      const w = replayWithTimeline(deck, newEngine.choose, newEngine.ctx.cr);
      // default: "pure strategy" examples – BOTH engines finish the deck without a bust (no one busting out). --any lifts it.
      if (o.busts > 0 || w.busts > 0) continue;
    }
    if (explain(i)) shown++;
  }
}

const ranked = diffs.map((d, i) => ({ d, i }));
if (groups.includes('wins')) {
  console.log(`\n================ ${count} decks where ${newName} beats ${oldName} by the most${anyDeck ? '' : ' (both bust-free)'} ================`);
  showBest([...ranked].sort((a, b) => b.d - a.d));
}
if (groups.includes('losses')) {
  console.log(`\n================ ${count} decks where ${oldName} beats ${newName} by the most${anyDeck ? '' : ' (both bust-free)'} ================`);
  showBest([...ranked].sort((a, b) => a.d - b.d));
}
if (groups.includes('endgame')) {
  // The cleanest view of the exact endgame solver: games that are IDENTICAL until the last cards, so the whole
  // difference comes from decisions inside the solver's range (same board, same cards still to come).
  const firstDivergence = (i: number): number => {
    const deck = deckOf(set.seed, startIndex + i);
    const o = replayWithTimeline(deck, oldEngine.choose, oldEngine.ctx.cr);
    const w = replayWithTimeline(deck, newEngine.choose, newEngine.ctx.cr);
    if (o.finalScore !== oldScores[i] || w.finalScore !== newScores[i]) return -1;
    let div = 0;
    while (div < o.timeline.length && div < w.timeline.length && o.timeline[div]!.move === w.timeline[div]!.move) div++;
    return div;
  };
  const sample = Math.min(n, Number(arg('endgame-sample', '1500')));
  const late: { d: number; i: number }[] = [];
  for (let i = 0; i < sample; i++) {
    if (diffs[i] === 0) continue;
    const div = firstDivergence(i);
    if (div >= 42) late.push({ d: diffs[i]!, i });
  }
  const mean = late.reduce((a2, x) => a2 + x.d, 0) / Math.max(1, late.length);
  console.log(`
================ games identical up to the last 10 cards (first ${sample.toLocaleString('en-US')} decks): ${late.length} decks, ${newName} − ${oldName} = ${mean >= 0 ? '+' : ''}${mean.toFixed(1)} on average, ${newName} ahead in ${late.filter((x) => x.d > 0).length}, behind in ${late.filter((x) => x.d < 0).length} ================`);
  console.log(`-- the ${count} largest gains`);
  for (const x of [...late].sort((a2, b2) => b2.d - a2.d).slice(0, count)) explain(x.i);
  console.log(`
-- the ${count} largest losses (the exact move maximises the EXPECTED score – the cards that actually came favoured the other line)`);
  for (const x of [...late].sort((a2, b2) => a2.d - b2.d).slice(0, count)) explain(x.i);
}
if (groups.includes('ties')) {
  console.log(`\n================ ${count} decks where they end (almost) level but did not play the same game ================`);
  const near = ranked.filter((x) => Math.abs(x.d) <= 50 && x.d !== 0 ? true : x.d === 0).sort((a, b) => Math.abs(a.d) - Math.abs(b.d) || a.i - b.i);
  let shown = 0;
  for (const { i } of near) {
    if (shown >= count) break;
    const deck = deckOf(set.seed, startIndex + i);
    const o = replayWithTimeline(deck, oldEngine.choose, oldEngine.ctx.cr);
    const w = replayWithTimeline(deck, newEngine.choose, newEngine.ctx.cr);
    if (o.timeline.every((e, k) => w.timeline[k]?.move === e.move)) continue; // identical games teach nothing
    if (explain(i)) shown++;
  }
  const identical = ranked.filter((x) => x.d === 0).length;
  console.log(`\n(${identical.toLocaleString('en-US')} of ${n.toLocaleString('en-US')} decks end with exactly the same score.)`);
}
console.log('');
