/**
 * DIFFERENCE STUDY: on paired decks, the FIRST decision where the old and the new engine choose differently. Up to that
 * card both played identical moves on the identical deck, so the pre-decision state is the same for both – the only
 * place where their choices are an equivalent-state comparison (after it the boards differ).
 *
 *   npx tsx maze/scripts/diffStudy.ts --replays maze/results/final/replays --old optimal --new "optimal@m=…" \
 *        --decks maze/decks/final-1000.json --result maze/results/final/final.json --out maze/results/final/diff-study.md
 *
 * For each selected deck: the state, both moves, each engine's own value of both moves (its search, same settings as in
 * the benchmark), an INDEPENDENT estimate of both moves (64 common-random-number rollouts of the continuation policy
 * from the visible counts – not the deck), and what actually happened on that deck. Expected value and the outcome on one
 * deck are reported separately: a move can be right in expectation and lose on the deck that was dealt.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { cardLabel } from './diffStudyLabels';
import { compactApply, createCompactState, copyCompact, getCompactRules, moveHold, moveTarget, STEP, type CompactState } from '../../src/engine/compactGame';
import { resetCompactForNewGame } from '../../src/engine/simulator';
import { createSearchV2, OPTIMAL_SIM_SEARCH } from '../../src/engine/strategyEngineV2';
import { loadValueModel } from '../../src/engine/valueModel';
import { GAME_RULES } from '../../src/config/gameRules';
import { STRATEGY_MODELS } from '../../src/strategies/index';
import { unpackCode } from '../../src/engine/columnTable';
import { makeContPolicy, rolloutReturns } from '../src/labels';

const arg = (k: string, d?: string) => (process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1] : d);
const cr = getCompactRules(GAME_RULES);
const oldName = arg('old', 'optimal')!;
const newName = arg('new')!;
const modelOf = (engine: string) => STRATEGY_MODELS[engine.includes('@m=') ? engine.split('@m=')[1]!.split('+')[0]! : 'streak-full-v2']!;
const decks = JSON.parse(readFileSync(arg('decks')!, 'utf8')).decks;
const res = JSON.parse(readFileSync(arg('result')!, 'utf8'));
const F: Record<string, number> = Object.fromEntries((res.recordFields as string[]).map((f, i) => [f, i]));
const recOf = (name: string) => res.engines.find((e: { name: string }) => e.name === name);
const fileOf = (name: string) => `${arg('replays')}/${name.replace(/[^A-Za-z0-9=+.-]/g, '_')}.jsonl`;
const load = (name: string) => readFileSync(fileOf(name), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) as { index: number; score: number; cards: string; moves: string }[];
const ro = load(oldName);
const rn = load(newName);
const oldRec = recOf(oldName);
const newRec = recOf(newName);
const R = res.recordFields.length;

const describe = (s: CompactState) =>
  Array.from(s.cols, (c, i) => {
    const u = unpackCode(c);
    return `C${i + 1} ${u.cardCount ? `${u.cardCount} card${u.cardCount > 1 ? 's' : ''}, ${u.hasAce && u.hardTotal + 10 <= 21 ? `soft ${u.hardTotal + 10}` : u.hardTotal}` : 'empty'}`;
  }).join(' · ') + ` · ${s.n} cards to come · Holds ${s.holds} · busts ${s.busts} · streak ${s.streak} · banked ${s.score}`;
const mv = (m: number) => (moveHold(m) >= 0 ? `HOLD C${moveHold(m) + 1} → C${moveTarget(m) + 1}` : `C${moveTarget(m) + 1}`);

interface Case {
  deck: number;
  diff: number;
  card: number;
  text: string;
  tags: string[];
}
const cases: Case[] = [];
const searchOld = createSearchV2(loadValueModel(modelOf(oldName)), cr, OPTIMAL_SIM_SEARCH);
const searchNew = createSearchV2(loadValueModel(modelOf(newName)), cr, OPTIMAL_SIM_SEARCH);
const cont = makeContPolicy(loadValueModel(STRATEGY_MODELS['streak-full-v2']!), cr, 800);
const K = Number(arg('K', '64'));
const games = Math.min(ro.length, rn.length);
const diffs = Array.from({ length: games }, (_, g) => rn[g]!.score - ro[g]!.score);
// candidate decks: largest gain, largest loss, forced-bust avoided, Hold differences, streak/special differences, ties with different moves
const order = Array.from({ length: games }, (_, g) => g);
const pick = new Set<number>();
const byDiff = [...order].sort((a, b) => diffs[b]! - diffs[a]!);
byDiff.slice(0, 3).forEach((g) => pick.add(g));
byDiff.slice(-3).forEach((g) => pick.add(g));
const f = (rec: { records: number[] }, g: number, k: string) => rec.records[g * R + F[k]!]!;
const forcedAvoided = order.filter((g) => f(oldRec, g, 'unavoidableBusts') > f(newRec, g, 'unavoidableBusts')).slice(0, 2);
forcedAvoided.forEach((g) => pick.add(g));
const holdDiff = order.filter((g) => f(oldRec, g, 'holds') !== f(newRec, g, 'holds')).sort((a, b) => Math.abs(diffs[b]!) - Math.abs(diffs[a]!)).slice(0, 2);
holdDiff.forEach((g) => pick.add(g));
const streakDiff = order.filter((g) => f(oldRec, g, 'longestStreak') !== f(newRec, g, 'longestStreak') || f(oldRec, g, 'n521') !== f(newRec, g, 'n521')).slice(0, 2);
streakDiff.forEach((g) => pick.add(g));
const tieDifferent = order.filter((g) => diffs[g] === 0 && ro[g]!.moves !== rn[g]!.moves).slice(0, 2);
tieDifferent.forEach((g) => pick.add(g));

for (const g of pick) {
  const cards = ro[g]!.cards.split(',').map(Number);
  const mo = ro[g]!.moves.split(',').map(Number);
  const mn = rn[g]!.moves.split(',').map(Number);
  let i = 0;
  while (i < mo.length && i < mn.length && mo[i] === mn[i]) i++;
  const tags: string[] = [];
  if (byDiff.slice(0, 3).includes(g)) tags.push('largest gain');
  if (byDiff.slice(-3).includes(g)) tags.push('largest loss');
  if (forcedAvoided.includes(g)) tags.push('forced bust avoided');
  if (holdDiff.includes(g)) tags.push('Holds differ');
  if (streakDiff.includes(g)) tags.push('streak / special hand differs');
  if (tieDifferent.includes(g)) tags.push('tie with different moves');
  if (i >= mo.length || i >= mn.length) {
    cases.push({ deck: g, diff: diffs[g]!, card: -1, text: 'identical move sequences', tags });
    continue;
  }
  // replay the common prefix
  const s = createCompactState(4);
  resetCompactForNewGame(s, GAME_RULES);
  for (let j = 0; j < i; j++) {
    s.deck[cards[j]!]!--;
    s.n--;
    compactApply(s, cards[j]!, moveHold(mo[j]!), moveTarget(mo[j]!), cr);
  }
  const r = cards[i]!;
  s.deck[r]!--;
  s.n--;
  const before = describe(s);
  const moves = [mo[i]!, mn[i]!];
  const w = createCompactState(4);
  copyCompact(s, w);
  const vo = searchOld.search(w, r, moves, Infinity).values;
  copyCompact(s, w);
  const vn = searchNew.search(w, r, moves, Infinity).values;
  const ret = rolloutReturns(s, r, moves, K, 0x5eed ^ g, cont, cr);
  const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;
  const d = ret[1]!.map((x, k) => x - ret[0]![k]!);
  const md = mean(d);
  const se = Math.sqrt(d.reduce((a, b) => a + (b - md) ** 2, 0) / (d.length - 1) / d.length);
  const text = [
    `Card ${i + 1} (${cardLabel(r)}): ${before}`,
    `Old engine plays **${mv(mo[i]!)}**, new engine plays **${mv(mn[i]!)}**.`,
    `Old engine's search values (expected final score): ${mv(mo[i]!)} ${vo[0]!.toFixed(0)} · ${mv(mn[i]!)} ${vo[1]!.toFixed(0)}. New engine's: ${vo.length ? `${mv(mo[i]!)} ${vn[0]!.toFixed(0)} · ${mv(mn[i]!)} ${vn[1]!.toFixed(0)}` : ''}.`,
    `Independent estimate (${K} shared futures from the visible counts, continuation policy π_c): ${mv(mo[i]!)} +${mean(ret[0]!).toFixed(0)}, ${mv(mn[i]!)} +${mean(ret[1]!).toFixed(0)} points to come → new − old ${md >= 0 ? '+' : ''}${md.toFixed(0)} ± ${(1.96 * se).toFixed(0)} (95 %).`,
    `On this deck: old ${ro[g]!.score.toLocaleString('en-US')}, new ${rn[g]!.score.toLocaleString('en-US')} (${diffs[g]! >= 0 ? '+' : ''}${diffs[g]}). The decks diverge after this card, so later choices are not comparable.`,
  ].join('\n');
  cases.push({ deck: g, diff: diffs[g]!, card: i, text, tags });
}
const md = [`# Difference study – ${oldName} vs ${newName}`, '', `${pick.size} paired decks selected by rule (largest gains / losses, forced busts, Holds, streak or special hands, ties with different moves).`, ''];
for (const c of cases) md.push(`## Deck ${decks[c.deck].id} · ${c.tags.join(', ')} · paired difference ${c.diff >= 0 ? '+' : ''}${c.diff}`, '', c.text, '');
writeFileSync(arg('out')!, md.join('\n'));
console.log(md.join('\n'));
