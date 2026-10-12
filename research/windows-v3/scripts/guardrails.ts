/**
 * windows-v3 ACCEPTANCE STATISTICS for one paired comparison (new − old) from a pairedBenchmark / confirmShards result
 * file: the five predeclared criteria of research/windows-v3/PLAN.md §8, with paired bootstrap intervals
 * (10,000 resamples, fixed seed) for the mean score difference, the increase in the share of games below 6,000
 * (percentage points) and the Perfect-rate difference (percentage points), plus every secondary metric.
 *
 *   npx tsx research/windows-v3/scripts/guardrails.ts --result <merged.json> --decks <deckfile.json> \
 *        --old optimal@m=maze-lin-v1c --new optimal@m=maze-lin-v3a [--out research/windows-v3/final5/D-vs-B]
 *
 * Writes <out>.json and <out>.md. Independent of maze/scripts/compare.ts (own percentile rule, own bootstrap).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createRng } from '../../../src/engine/cards';

const arg = (k: string, d?: string) => (process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1] : d);
const res = JSON.parse(readFileSync(arg('result')!, 'utf8'));
const decks = JSON.parse(readFileSync(arg('decks')!, 'utf8'));
const oldName = arg('old')!;
const newName = arg('new')!;
const out = arg('out');
const B = Number(arg('boot', '10000'));

if (res.deckFile?.setHash !== decks.setHash) throw new Error(`result deck set ${res.deckFile?.setHash} ≠ deck file ${decks.setHash}`);
const F: Record<string, number> = Object.fromEntries((res.recordFields as string[]).map((f, i) => [f, i]));
const NF = res.recordFields.length as number;
const G = res.games as number;
const eng = (name: string) => {
  const e = res.engines.find((x: { name: string }) => x.name === name);
  if (!e) throw new Error(`engine ${name} not in the result (${res.engines.map((x: { name: string }) => x.name).join(', ')})`);
  return e as { name: string; records: number[] };
};
const o = eng(oldName);
const n = eng(newName);
if (o.records.length !== G * NF || n.records.length !== G * NF) throw new Error('record length mismatch');
const rec = (e: { records: number[] }, g: number, f: string) => e.records[g * NF + F[f]!]!;
const col = (e: { records: number[] }, f: string) => Array.from({ length: G }, (_, g) => rec(e, g, f));

/** Linear-interpolation percentile (the rule compare.ts uses); nearest-rank is reported beside it. */
const qLin = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * p;
  const lo = Math.floor(i);
  return lo === i ? s[lo]! : s[lo]! + (s[lo + 1]! - s[lo]!) * (i - lo);
};
const qRank = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.max(0, Math.ceil(p * xs.length) - 1)]!;
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const sd = (xs: number[]) => {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) * (x - m), 0) / (xs.length - 1));
};

/** Paired percentile bootstrap of the mean of per-deck differences `d` (resampling decks). */
function boot(d: number[], seed: number): [number, number] {
  const rng = createRng(seed);
  const means = new Float64Array(B);
  for (let b = 0; b < B; b++) {
    let s = 0;
    for (let i = 0; i < d.length; i++) s += d[Math.floor(rng() * d.length)]!;
    means[b] = s / d.length;
  }
  const sorted = Array.from(means).sort((a, b) => a - b);
  return [sorted[Math.floor(0.025 * B)]!, sorted[Math.ceil(0.975 * B) - 1]!];
}

const so = col(o, 'score');
const sn = col(n, 'score');
const diff = so.map((x, g) => sn[g]! - x);
const [ciLo, ciHi] = boot(diff, 20261012);
const below = (xs: number[]) => xs.map((x) => (x < 6000 ? 1 : 0));
const dBelow = below(so).map((x, g) => below(sn)[g]! - x); // +1 = new fell below 6,000 where old did not
const [bLo, bHi] = boot(dBelow, 20261013);
const dPerfect = col(o, 'perfect').map((x, g) => rec(n, g, 'perfect') - x);
const [pLo, pHi] = boot(dPerfect, 20261014);
const d9000 = so.map((x, g) => (sn[g]! >= 9000 ? 1 : 0) - (x >= 9000 ? 1 : 0));
const [nLo, nHi] = boot(d9000, 20261015);

function summary(e: { records: number[] }, sc: number[]) {
  const per = (f: string) => mean(col(e, f));
  const sum = (f: string) => col(e, f).reduce((a, b) => a + b, 0);
  return {
    games: G,
    mean: mean(sc),
    median: qLin(sc, 0.5),
    p10Linear: qLin(sc, 0.1),
    p10NearestRank: qRank(sc, 0.1),
    sd: sd(sc),
    min: Math.min(...sc),
    max: Math.max(...sc),
    below6000: sc.filter((x) => x < 6000).length,
    below6000Pct: (sc.filter((x) => x < 6000).length / G) * 100,
    at9000Pct: (sc.filter((x) => x >= 9000).length / G) * 100,
    perfectPct: per('perfect') * 100,
    completedPct: per('completed') * 100,
    bustsPerGame: per('busts'),
    forcedBustsPerGame: per('unavoidableBusts'),
    avoidableBusts: sum('avoidableBusts'),
    holdsPerGame: per('holds'),
    failed: sum('failed'),
    fallbacks: sum('fallbacks'),
    msPerDecision: mean(col(e, 'decisionUs').map((us, g) => us / Math.max(1, rec(e, g, 'cards')))) / 1000,
    maxDecisionMs: Math.max(...col(e, 'maxDecisionUs')) / 1000,
  };
}
const SO = summary(o, so);
const SN = summary(n, sn);
const pp = 100;
const criteria = {
  c1_meanLowerBoundAboveZero: { value: [ciLo, ciHi], pass: ciLo > 0 },
  c2_noAvoidableBustsFailuresNew: { value: { avoidableBusts: SN.avoidableBusts, failed: SN.failed, fallbacks: SN.fallbacks }, pass: SN.avoidableBusts === 0 && SN.failed === 0, note: 'invalid moves / crashes are counted independently by verifyReplays.ts (UI engine re-simulation)' },
  c3_p10NotBelowOldMinus100: { value: { old: SO.p10Linear, new: SN.p10Linear, oldNearestRank: SO.p10NearestRank, newNearestRank: SN.p10NearestRank }, pass: SN.p10Linear >= SO.p10Linear - 100 && SN.p10NearestRank >= SO.p10NearestRank - 100 },
  c4_below6000IncreaseUpperBoundAtMost0_5pp: { value: [bLo * pp, bHi * pp], pass: bHi * pp <= 0.5 },
  c5_perfectDiffLowerBoundAtLeastMinus1pp: { value: [pLo * pp, pHi * pp], pass: pLo * pp >= -1 },
};
const allPass = Object.values(criteria).every((c) => c.pass);
const result = {
  comparison: `${newName} − ${oldName}`,
  decks: { file: arg('decks'), name: decks.name, setHash: decks.setHash, games: G, startIndex: res.startIndex },
  resultFile: arg('result'),
  commit: res.commit,
  threads: res.threads,
  old: { name: oldName, ...SO },
  new: { name: newName, ...SN },
  paired: {
    meanDiff: mean(diff),
    medianDiff: qLin(diff, 0.5),
    sdDiff: sd(diff),
    seDiff: sd(diff) / Math.sqrt(G),
    ci95: [ciLo, ciHi],
    higher: diff.filter((d) => d > 0).length,
    tied: diff.filter((d) => d === 0).length,
    lower: diff.filter((d) => d < 0).length,
    below6000IncreasePp: { point: mean(dBelow) * pp, ci95: [bLo * pp, bHi * pp] },
    perfectDiffPp: { point: mean(dPerfect) * pp, ci95: [pLo * pp, pHi * pp] },
    at9000DiffPp: { point: mean(d9000) * pp, ci95: [nLo * pp, nHi * pp] },
    bootstrap: { resamples: B, seeds: [20261012, 20261013, 20261014, 20261015] },
  },
  criteria,
  allPass,
};
const f1 = (x: number) => x.toFixed(1);
const f2 = (x: number) => x.toFixed(2);
const md = [
  `# ${newName} − ${oldName} on ${decks.name} (${G} decks, set ${decks.setHash.slice(0, 16)}…)`,
  '',
  `| metric | ${oldName} | ${newName} |`,
  '|---|---|---|',
  `| Mean | ${f1(SO.mean)} | ${f1(SN.mean)} |`,
  `| Median | ${f1(SO.median)} | ${f1(SN.median)} |`,
  `| P10 (linear / nearest-rank) | ${f1(SO.p10Linear)} / ${SO.p10NearestRank} | ${f1(SN.p10Linear)} / ${SN.p10NearestRank} |`,
  `| SD · min · max | ${f1(SO.sd)} · ${SO.min} · ${SO.max} | ${f1(SN.sd)} · ${SN.min} · ${SN.max} |`,
  `| Games < 6,000 | ${SO.below6000} (${f2(SO.below6000Pct)} %) | ${SN.below6000} (${f2(SN.below6000Pct)} %) |`,
  `| Games ≥ 9,000 | ${f2(SO.at9000Pct)} % | ${f2(SN.at9000Pct)} % |`,
  `| Perfect (no bust) | ${f2(SO.perfectPct)} % | ${f2(SN.perfectPct)} % |`,
  `| Completed | ${f2(SO.completedPct)} % | ${f2(SN.completedPct)} % |`,
  `| Busts / game (forced) · avoidable total | ${f2(SO.bustsPerGame)} (${f2(SO.forcedBustsPerGame)}) · ${SO.avoidableBusts} | ${f2(SN.bustsPerGame)} (${f2(SN.forcedBustsPerGame)}) · ${SN.avoidableBusts} |`,
  `| Holds / game | ${f2(SO.holdsPerGame)} | ${f2(SN.holdsPerGame)} |`,
  `| Failed · fallbacks | ${SO.failed} · ${SO.fallbacks} | ${SN.failed} · ${SN.fallbacks} |`,
  `| Simulator ms / decision · max decision ms | ${f2(SO.msPerDecision)} · ${f1(SO.maxDecisionMs)} | ${f2(SN.msPerDecision)} · ${f1(SN.maxDecisionMs)} |`,
  '',
  `**Paired (new − old):** mean ${f1(result.paired.meanDiff)}, 95 % bootstrap [${f1(ciLo)}, ${f1(ciHi)}] (SE ${f1(result.paired.seDiff)}, per-deck SD ${f1(result.paired.sdDiff)}) · median ${f1(result.paired.medianDiff)} · higher ${result.paired.higher} / tied ${result.paired.tied} / lower ${result.paired.lower}.`,
  `Below-6,000 increase ${f2(result.paired.below6000IncreasePp.point)} pp [${f2(bLo * pp)}, ${f2(bHi * pp)}] · Perfect difference ${f2(result.paired.perfectDiffPp.point)} pp [${f2(pLo * pp)}, ${f2(pHi * pp)}] · ≥ 9,000 difference ${f2(result.paired.at9000DiffPp.point)} pp [${f2(nLo * pp)}, ${f2(nHi * pp)}].`,
  '',
  '| criterion (PLAN §8) | value | verdict |',
  '|---|---|---|',
  `| 1. mean difference 95 % interval entirely above 0 | [${f1(ciLo)}, ${f1(ciHi)}] | ${criteria.c1_meanLowerBoundAboveZero.pass ? 'PASS' : 'FAIL'} |`,
  `| 2. 0 avoidable busts, 0 failed games (new) | ${SN.avoidableBusts} · ${SN.failed} | ${criteria.c2_noAvoidableBustsFailuresNew.pass ? 'PASS' : 'FAIL'} (invalid moves: verifyReplays.ts) |`,
  `| 3. P10 ≥ old P10 − 100 | ${f1(SN.p10Linear)} vs ${f1(SO.p10Linear)} − 100 | ${criteria.c3_p10NotBelowOldMinus100.pass ? 'PASS' : 'FAIL'} |`,
  `| 4. upper bound of the below-6,000 increase ≤ 0.5 pp | ${f2(bHi * pp)} pp | ${criteria.c4_below6000IncreaseUpperBoundAtMost0_5pp.pass ? 'PASS' : 'FAIL'} |`,
  `| 5. lower bound of the Perfect difference ≥ −1 pp | ${f2(pLo * pp)} pp | ${criteria.c5_perfectDiffLowerBoundAtLeastMinus1pp.pass ? 'PASS' : 'FAIL'} |`,
  '',
  `**All five: ${allPass ? 'PASS' : 'NOT all passed'}.**`,
  '',
].join('\n');
console.log(md);
if (out) {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(`${out}.json`, JSON.stringify(result, null, 2) + '\n');
  writeFileSync(`${out}.md`, md);
  console.log(`→ ${out}.json / .md`);
}
