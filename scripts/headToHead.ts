/**
 * HEAD-TO-HEAD (Triumph-style matches): our engines against a ladder of opponents, from saved paired-benchmark files.
 *
 *  · SAME DECK  – both players get the identical shuffle (how a fair skill-game match is usually dealt): deck i vs deck i.
 *  · OTHER DECK – each player gets their own shuffle: every one of our games against every opponent game (n × m pairs).
 *  · FIXED SCORE – how often we beat a given opponent score (5,000 … 12,000).
 * Higher score wins; equal scores are ties (reported separately; a tie counts half in "win rate incl. ties").
 *
 *   npx tsx scripts/headToHead.ts --ours sim-results/tournament/final-1000.json:optimal,p4open \
 *     --opponents sim-results/triumph/opponents-500.json [--games 500] [--md out.md] [--json out.json]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { arg } from './simulate';

interface Saved {
  set: string;
  seed: number;
  startIndex: number;
  engines: { name: string; label: string; scores: number[] }[];
}
const load = (p: string) => JSON.parse(readFileSync(p, 'utf8')) as Saved;

const [oursPath, oursNames] = (arg('ours') ?? '').split(':');
const oppPath = arg('opponents')!;
if (!oursPath || !oursNames || !oppPath) throw new Error('--ours <file>:<engine,engine> --opponents <file> required');
const ours = load(oursPath);
const opp = load(oppPath);
if (ours.set !== opp.set || ours.seed !== opp.seed || ours.startIndex !== opp.startIndex) throw new Error('the two files do not start on the same decks');
const n = Number(arg('games', String(Math.min(...opp.engines.map((e) => e.scores.length)))));

const pick = (f: Saved, name: string) => {
  const e = f.engines.find((x) => x.name === name);
  if (!e) throw new Error(`engine ${name} not in file (${f.engines.map((x) => x.name).join(', ')})`);
  if (e.scores.length < n) throw new Error(`engine ${name} has only ${e.scores.length} games`);
  return { name: e.name, label: e.label, scores: e.scores.slice(0, n) };
};
const us = oursNames.split(',').map((x) => pick(ours, x));
const them = opp.engines.map((e) => pick(opp, e.name));

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const pct = (x: number) => `${(100 * x).toFixed(1)} %`;
const f0 = (x: number) => Math.round(x).toLocaleString('en-US');

function sameDeck(a: number[], b: number[]) {
  let w = 0, t = 0, l = 0;
  for (let i = 0; i < a.length; i++) a[i]! > b[i]! ? w++ : a[i]! < b[i]! ? l++ : t++;
  const m = a.length;
  return { win: w / m, tie: t / m, loss: l / m, withTies: (w + t / 2) / m, margin: mean(a.map((x, i) => x - b[i]!)) };
}
function otherDeck(a: number[], b: number[]) {
  const sb = [...b].sort((x, y) => x - y);
  let w = 0, t = 0;
  for (const x of a) {
    // count b < x and b == x by binary search
    let lo = 0, hi = sb.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (sb[mid]! < x) lo = mid + 1; else hi = mid; }
    let eq = lo;
    while (eq < sb.length && sb[eq] === x) eq++;
    w += lo; t += eq - lo;
  }
  const pairs = a.length * b.length;
  return { win: w / pairs, tie: t / pairs, loss: 1 - (w + t) / pairs, withTies: (w + t / 2) / pairs };
}

const lines: string[] = [];
lines.push(`# Head-to-head · ${n} decks · ${opp.set} ${opp.startIndex.toLocaleString('en-US')}–${(opp.startIndex + n - 1).toLocaleString('en-US')}`);
lines.push('');
lines.push('## Opponents (their own score distribution)');
lines.push('');
lines.push('| opponent | average | median | ≥ 8,000 | ≥ 9,000 | ≥ 10,000 |');
lines.push('|---|---:|---:|---:|---:|---:|');
const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const rate = (xs: number[], t: number) => xs.filter((x) => x >= t).length / xs.length;
for (const p of [...us, ...them]) lines.push(`| ${us.includes(p) ? '**' + p.name + '** (ours)' : p.name} | ${f0(mean(p.scores))} | ${f0(med(p.scores))} | ${pct(rate(p.scores, 8000))} | ${pct(rate(p.scores, 9000))} | ${pct(rate(p.scores, 10000))} |`);

const json: Record<string, unknown> = { set: opp.set, startIndex: opp.startIndex, games: n, ours: {}, fixed: {} };
for (const u of us) {
  lines.push('');
  lines.push(`## ${u.name} vs every opponent`);
  lines.push('');
  lines.push('| opponent | SAME deck: win | tie | loss | avg margin | OTHER deck: win | tie | loss |');
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|');
  const rows: Record<string, unknown> = {};
  for (const o of them) {
    const s = sameDeck(u.scores, o.scores);
    const d = otherDeck(u.scores, o.scores);
    rows[o.name] = { same: s, other: d };
    lines.push(`| ${o.name} | **${pct(s.win)}** | ${pct(s.tie)} | ${pct(s.loss)} | ${s.margin >= 0 ? '+' : ''}${f0(s.margin)} | **${pct(d.win)}** | ${pct(d.tie)} | ${pct(d.loss)} |`);
  }
  (json.ours as Record<string, unknown>)[u.name] = rows;
}
lines.push('');
lines.push('## Against a fixed opponent score');
lines.push('');
lines.push(`| opponent scored | ${us.map((u) => `${u.name} beats it`).join(' | ')} | ${us.map((u) => `${u.name} ties`).join(' | ')} |`);
lines.push(`|---:|${us.map(() => '---:').join('|')}|${us.map(() => '---:').join('|')}|`);
for (let t = 5000; t <= 12000; t += 500) {
  const beat = us.map((u) => u.scores.filter((x) => x > t).length / n);
  const tie = us.map((u) => u.scores.filter((x) => x === t).length / n);
  (json.fixed as Record<string, unknown>)[t] = Object.fromEntries(us.map((u, i) => [u.name, { beat: beat[i], tie: tie[i] }]));
  lines.push(`| ${f0(t)} | ${beat.map(pct).join(' | ')} | ${tie.map(pct).join(' | ')} |`);
}
const text = lines.join('\n');
console.log(text);
const md = arg('md');
if (md) writeFileSync(md, `${text}\n`);
const out = arg('json');
if (out) writeFileSync(out, JSON.stringify(json, null, 1));
