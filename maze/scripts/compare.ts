/**
 * COMPARE two engines from a pairedBenchmark result file run on a maze deck file.
 *
 *   npx tsx maze/scripts/compare.ts --result maze/results/dev/ablation.json --decks maze/decks/dev-400.json \
 *        --old optimal --new "optimal@m=maze-lin-v1" --out maze/results/dev/ablation-maze-lin-v1
 *
 * Writes <out>.csv (one row per deck) and <out>.md (comparison table + 95 % paired BOOTSTRAP interval of the mean
 * difference, 10,000 resamples, fixed seed). The paired "higher / tied / lower" counts compare the two engines on the
 * same deck – they are not a win rate against real opponents.
 * Latency columns come from the simulator (per-game total and maximum decision time in µs on the machine that ran the
 * benchmark, simulation node budgets) – app-facing latency is measured separately by maze/scripts/latency.ts.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createRng } from '../../src/engine/cards';

const arg = (k: string, d?: string) => (process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1] : d);
// one result file holding both engines (--result), or one file per engine (--resultOld / --resultNew, same deck file,
// same start and same thread count – the dev runs are single-threaded so every candidate pairs with one baseline run)
const res = JSON.parse(readFileSync(arg('result') ?? arg('resultOld')!, 'utf8'));
if (arg('resultNew')) {
  const other = JSON.parse(readFileSync(arg('resultNew')!, 'utf8'));
  if (other.deckFile?.setHash !== res.deckFile?.setHash || other.startIndex !== res.startIndex || other.games !== res.games) throw new Error('the two result files are not on the same decks');
  if (other.threads !== res.threads) throw new Error(`thread counts differ (${res.threads} vs ${other.threads}) – results depend slightly on the partition`);
  if (JSON.stringify(other.recordFields) !== JSON.stringify(res.recordFields)) throw new Error('record layouts differ');
  res.engines = [...res.engines, ...other.engines];
}
const decks = JSON.parse(readFileSync(arg('decks')!, 'utf8'));
const out = arg('out')!;
const F: Record<string, number> = Object.fromEntries((res.recordFields as string[]).map((f, i) => [f, i]));
const eng = (name: string) => {
  const e = res.engines.find((x: { name: string }) => x.name === name);
  if (!e) throw new Error(`engine ${name} not in ${arg('result')} (have ${res.engines.map((x: { name: string }) => x.name).join(', ')})`);
  return e;
};
const oldE = eng(arg('old')!);
const newE = eng(arg('new')!);
const G = res.games as number;
if (res.deckFile?.setHash !== decks.setHash) throw new Error(`result was run on deck set ${res.deckFile?.setHash}, not ${decks.setHash}`);
const rec = (e: { records: number[] }, g: number, f: string) => e.records[g * res.recordFields.length + F[f]!]!;

const q = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * p;
  const lo = Math.floor(i);
  return s[lo]! + (s[Math.min(s.length - 1, lo + 1)]! - s[lo]!) * (i - lo);
};
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const sd = (xs: number[]) => {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
};
function summary(e: { records: number[] }) {
  const sc = Array.from({ length: G }, (_, g) => rec(e, g, 'score'));
  const per = (f: string) => mean(Array.from({ length: G }, (_, g) => rec(e, g, f)));
  const usPerDecision = Array.from({ length: G }, (_, g) => rec(e, g, 'decisionUs') / Math.max(1, rec(e, g, 'cards')));
  const maxUs = Array.from({ length: G }, (_, g) => rec(e, g, 'maxDecisionUs'));
  return {
    mean: mean(sc),
    median: q(sc, 0.5),
    p10: q(sc, 0.1),
    sd: sd(sc),
    min: Math.min(...sc),
    max: Math.max(...sc),
    at9000: sc.filter((x) => x >= 9000).length / G,
    completion: per('completed'),
    perfect: per('perfect'),
    busts: per('busts'),
    forcedBusts: per('unavoidableBusts'),
    avoidableBusts: per('avoidableBusts'),
    holds: per('holds'),
    longestStreak: per('longestStreak'),
    msPerDecisionP50: q(usPerDecision, 0.5) / 1000,
    msPerDecisionP95: q(usPerDecision, 0.95) / 1000,
    maxDecisionMs: Math.max(...maxUs) / 1000,
    fallbacks: per('fallbacks'),
    failed: Array.from({ length: G }, (_, g) => rec(e, g, 'failed')).reduce((a, b) => a + b, 0),
  };
}
const so = summary(oldE);
const sn = summary(newE);
const diffs = Array.from({ length: G }, (_, g) => rec(newE, g, 'score') - rec(oldE, g, 'score'));
const higher = diffs.filter((d) => d > 0).length;
const tied = diffs.filter((d) => d === 0).length;
const lower = diffs.filter((d) => d < 0).length;
const rng = createRng(20261005);
const boots: number[] = [];
for (let b = 0; b < 10000; b++) {
  let s = 0;
  for (let i = 0; i < G; i++) s += diffs[Math.floor(rng() * G)]!;
  boots.push(s / G);
}
const ci = [q(boots, 0.025), q(boots, 0.975)];
mkdirSync(dirname(out), { recursive: true });
const header = ['deck_id', 'deck_sha256', 'old_score', 'new_score', 'diff', 'old_completed', 'new_completed', 'old_busts', 'new_busts', 'old_forced_busts', 'new_forced_busts', 'old_avoidable_busts', 'new_avoidable_busts', 'old_holds', 'new_holds', 'old_perfect', 'new_perfect', 'old_longest_streak', 'new_longest_streak', 'old_ms_per_decision', 'new_ms_per_decision', 'old_max_decision_ms', 'new_max_decision_ms', 'old_fallbacks', 'new_fallbacks', 'old_failed', 'new_failed'];
const rows = [header.join(',')];
for (let g = 0; g < G; g++) {
  const d = decks.decks[res.startIndex + g];
  const both = (f: string, scale = 1) => [rec(oldE, g, f) * scale, rec(newE, g, f) * scale];
  rows.push(
    [d.id, d.sha256, rec(oldE, g, 'score'), rec(newE, g, 'score'), diffs[g], ...both('completed'), ...both('busts'), ...both('unavoidableBusts'), ...both('avoidableBusts'), ...both('holds'), ...both('perfect'), ...both('longestStreak'),
      (rec(oldE, g, 'decisionUs') / Math.max(1, rec(oldE, g, 'cards')) / 1000).toFixed(3), (rec(newE, g, 'decisionUs') / Math.max(1, rec(newE, g, 'cards')) / 1000).toFixed(3), ...both('maxDecisionUs', 0.001), ...both('fallbacks'), ...both('failed')].join(','),
  );
}
writeFileSync(`${out}.csv`, rows.join('\n') + '\n');
const f0 = (x: number) => Math.round(x).toLocaleString('en-US');
const f1 = (x: number) => x.toFixed(1);
const f2 = (x: number) => x.toFixed(2);
const pc = (x: number) => `${(x * 100).toFixed(1)} %`;
const line = (label: string, a: string, b: string) => `| ${label} | ${a} | ${b} |`;
const md = [
  `# ${arg('old')} vs ${arg('new')} – ${G} decks (${decks.name}, set sha256 ${decks.setHash.slice(0, 16)}…, decks ${res.startIndex}–${res.startIndex + G - 1})`,
  '',
  `Result file(s) \`${arg('result') ?? `${arg('resultOld')} + ${arg('resultNew')}`}\` · commit ${res.commit} · ${res.threads} threads · ${res.machine.cpu} · rules ${res.rulesVersion}. Untimed score benchmark (no game clock); latency below is simulator decision time.`,
  '',
  '| metric | old | new |',
  '|---|---|---|',
  line('Mean score', f0(so.mean), f0(sn.mean)),
  line('Median score', f0(so.median), f0(sn.median)),
  line('10th percentile', f0(so.p10), f0(sn.p10)),
  line('Standard deviation', f0(so.sd), f0(sn.sd)),
  line('Minimum / maximum', `${f0(so.min)} / ${f0(so.max)}`, `${f0(sn.min)} / ${f0(sn.max)}`),
  line('Games ≥ 9,000', pc(so.at9000), pc(sn.at9000)),
  line('Deck completion', pc(so.completion), pc(sn.completion)),
  line('Perfect (no-bust) games', pc(so.perfect), pc(sn.perfect)),
  line('Busts / game (forced · avoidable)', `${f2(so.busts)} (${f2(so.forcedBusts)} · ${f2(so.avoidableBusts)})`, `${f2(sn.busts)} (${f2(sn.forcedBusts)} · ${f2(sn.avoidableBusts)})`),
  line('Holds used / game', f2(so.holds), f2(sn.holds)),
  line('Longest streak (avg)', f2(so.longestStreak), f2(sn.longestStreak)),
  line('ms per decision, per-game mean: p50 / p95', `${f1(so.msPerDecisionP50)} / ${f1(so.msPerDecisionP95)}`, `${f1(sn.msPerDecisionP50)} / ${f1(sn.msPerDecisionP95)}`),
  line('Slowest single decision (ms)', f0(so.maxDecisionMs), f0(sn.maxDecisionMs)),
  line('Depth-0 fallbacks / game · failed games', `${f2(so.fallbacks)} · ${so.failed}`, `${f2(sn.fallbacks)} · ${sn.failed}`),
  '',
  `**Paired difference (new − old):** mean ${f1(mean(diffs))}, 95 % bootstrap interval [${f1(ci[0]!)}, ${f1(ci[1]!)}] (10,000 resamples) · median ${f1(q(diffs, 0.5))} · new higher on ${higher}, tied ${tied}, lower ${lower} of ${G} decks.`,
  `Low tail: decks below 6,000 – old ${Array.from({ length: G }, (_, g) => rec(oldE, g, 'score')).filter((x) => x < 6000).length}, new ${Array.from({ length: G }, (_, g) => rec(newE, g, 'score')).filter((x) => x < 6000).length}.`,
];
writeFileSync(`${out}.md`, md.join('\n') + '\n');
console.log(md.join('\n'));
writeFileSync(`${out}.summary.json`, JSON.stringify({ old: { name: arg('old'), ...so }, new: { name: arg('new'), ...sn }, meanDiff: mean(diffs), ci95: ci, higher, tied, lower, games: G }, null, 1) + '\n');
