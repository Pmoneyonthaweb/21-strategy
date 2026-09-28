/**
 * PHASE 14 REPORT – the full metric table of a paired benchmark file, with honest intervals over WHOLE GAMES:
 * Wilson 95 % intervals for single proportions, paired bootstrap 95 % intervals (resampling decks, 10,000 resamples,
 * fixed seed) for every difference against the reference engine – mean score, 9,000+ / 9,500+ / 10,000+ indicators,
 * Perfect rate, P10. Moves within a game are never treated as samples.
 *
 *   npx tsx scripts/phase14Report.ts --file sim-results/safe-streak-phase14/final-1000.json --ref safectl [--baseline optimal7] [--out report.md] [--json out.json]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { arg } from './simulate';
import { createRng } from '../src/engine/cards';

interface EngineRun { name: string; label: string; seconds: number; records: number[]; search?: unknown }
interface BenchFile { generatedAt: string; commit: string; set: string; seed: number; startIndex: number; games: number; rulesVersion: string; threads: number; machine: unknown; recordFields: string[]; engines: EngineRun[] }

const file = arg('file')!;
const refName = arg('ref', 'safectl')!;
const baseName = arg('baseline');
const B = Number(arg('boot', '10000'));
const data = JSON.parse(readFileSync(file, 'utf8')) as BenchFile;
const F = data.recordFields;
const stride = F.length;
const col = (name: string): number => {
  const i = F.indexOf(name);
  if (i < 0) throw new Error(`field ${name} missing`);
  return i;
};

interface Games { name: string; label: string; seconds: number; field: (f: string) => number[] }
const engines: Games[] = data.engines.map((e) => ({
  name: e.name,
  label: e.label,
  seconds: e.seconds,
  field: (f: string) => {
    const c = col(f);
    return Array.from({ length: data.games }, (_, g) => e.records[g * stride + c]!);
  },
}));
const byName = (n: string): Games => {
  const e = engines.find((x) => x.name === n);
  if (!e) throw new Error(`engine ${n} not in ${file}: ${engines.map((x) => x.name).join(', ')}`);
  return e;
};
const ref = byName(refName);
const base = baseName ? byName(baseName) : null;
const n = data.games;

// ---- statistics -------------------------------------------------------------------------------------------------
const mean = (a: number[]): number => a.reduce((s, x) => s + x, 0) / a.length;
function quantile(a: number[], q: number): number {
  const s = [...a].sort((x, y) => x - y);
  // nearest-rank (the convention of the simulator's percentiles)
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1))]!;
}
function wilson(k: number, m: number): [number, number] {
  const z = 1.959964;
  const p = k / m;
  const d = 1 + (z * z) / m;
  const c = p + (z * z) / (2 * m);
  const r = z * Math.sqrt((p * (1 - p)) / m + (z * z) / (4 * m * m));
  return [(c - r) / d, (c + r) / d];
}
/** Paired bootstrap over decks of stat(a) − stat(b). */
function pairedBoot(a: number[], b: number[], stat: (x: number[]) => number, seed: number): { diff: number; lo: number; hi: number } {
  const rng = createRng(seed);
  const diffs: number[] = [];
  const xa = new Array<number>(a.length);
  const xb = new Array<number>(a.length);
  for (let it = 0; it < B; it++) {
    for (let i = 0; i < a.length; i++) {
      const j = Math.floor(rng() * a.length);
      xa[i] = a[j]!;
      xb[i] = b[j]!;
    }
    diffs.push(stat(xa) - stat(xb));
  }
  diffs.sort((x, y) => x - y);
  return { diff: stat(a) - stat(b), lo: diffs[Math.floor(0.025 * B)]!, hi: diffs[Math.ceil(0.975 * B) - 1]! };
}
const rateAtLeast = (t: number) => (x: number[]) => x.filter((v) => v >= t).length / x.length;
const p10 = (x: number[]) => quantile(x, 0.1);

// ---- per-engine metrics ------------------------------------------------------------------------------------------
interface Metrics { [k: string]: number | string }
function metrics(e: Games): Metrics {
  const score = e.field('score');
  const busts = e.field('busts');
  const completed = e.field('completed');
  const perfect = e.field('perfect');
  const cards = e.field('cards');
  const streak = e.field('ptsStreak');
  const out: Metrics = {};
  out.mean = mean(score);
  out.median = quantile(score, 0.5);
  out.p5 = quantile(score, 0.05);
  out.p10 = quantile(score, 0.1);
  out.p90 = quantile(score, 0.9);
  out.worst = Math.min(...score);
  out.best = Math.max(...score);
  for (const t of [9000, 9500, 10000]) {
    const k = score.filter((v) => v >= t).length;
    const [lo, hi] = wilson(k, n);
    out[`ge${t}`] = k / n;
    out[`ge${t}lo`] = lo;
    out[`ge${t}hi`] = hi;
  }
  const kp = perfect.filter((v) => v > 0).length;
  const [plo, phi] = wilson(kp, n);
  out.perfect = kp / n;
  out.perfectlo = plo;
  out.perfecthi = phi;
  out.anyBust = busts.filter((v) => v > 0).length / n;
  out.bustsPerGame = mean(busts);
  out.avoidable = e.field('avoidableBusts').reduce((s, x) => s + x, 0);
  out.unavoidable = e.field('unavoidableBusts').reduce((s, x) => s + x, 0);
  out.completed = completed.filter((v) => v > 0).length / n;
  out.all52 = cards.filter((v) => v >= 52).length / n;
  out.cardsPlayed = mean(cards);
  out.outOfLives = busts.filter((v) => v >= 3).length;
  out.failed = e.field('failed').reduce((s, x) => s + x, 0);
  out.fallbacks = e.field('fallbacks').reduce((s, x) => s + x, 0);
  out.perfectPts = mean(perfect.map((v) => (v > 0 ? 1000 : 0)));
  out.streakPts = mean(streak);
  out.basePts = (out.mean as number) - (out.streakPts as number) - (out.perfectPts as number);
  out.chains2 = mean(e.field('chains2'));
  out.chains3 = mean(e.field('chains3'));
  out.chains4 = mean(e.field('chains4plus'));
  out.holds = mean(e.field('holds'));
  out.cardsScored = mean(e.field('cardsScored'));
  out.cardsHeld = mean(e.field('cardsHeld'));
  out.cardsBusted = mean(e.field('cardsBusted'));
  out.cardsStranded = mean(e.field('cardsStranded'));
  const us = e.field('decisionUs');
  out.decisionMsPerGame = mean(us) / 1000;
  out.maxDecisionMs = Math.max(...e.field('maxDecisionUs')) / 1000;
  out.seconds = e.seconds;
  return out;
}

const M = new Map(engines.map((e) => [e.name, metrics(e)]));
const f0 = (x: number | string) => (typeof x === 'number' ? Math.round(x).toLocaleString('en-US') : x);
const f2 = (x: number | string) => (typeof x === 'number' ? x.toFixed(2) : x);
const pc = (x: number | string) => (typeof x === 'number' ? `${(x * 100).toFixed(1)} %` : x);
const ci = (m: Metrics, k: string) => `${pc(m[k]!)} [${pc(m[`${k}lo`]!)}, ${pc(m[`${k}hi`]!)}]`;
const sg = (x: number, d = 1) => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(d);

// ---- paired comparisons ------------------------------------------------------------------------------------------
interface Paired { [k: string]: { diff: number; lo: number; hi: number } | number }
function paired(e: Games, r: Games, seed: number): Paired {
  const a = e.field('score');
  const b = r.field('score');
  const pa = e.field('perfect').map((v) => (v > 0 ? 1 : 0));
  const pb = r.field('perfect').map((v) => (v > 0 ? 1 : 0));
  let w = 0;
  let t = 0;
  let l = 0;
  for (let i = 0; i < n; i++) (a[i]! > b[i]! ? w++ : a[i]! < b[i]! ? l++ : t++);
  return {
    mean: pairedBoot(a, b, mean, seed),
    ge9000: pairedBoot(a, b, rateAtLeast(9000), seed + 1),
    ge9500: pairedBoot(a, b, rateAtLeast(9500), seed + 2),
    ge10000: pairedBoot(a, b, rateAtLeast(10000), seed + 3),
    perfect: pairedBoot(pa, pb, mean, seed + 4),
    p10: pairedBoot(a, b, p10, seed + 5),
    wins: w,
    ties: t,
    losses: l,
  };
}

const lines: string[] = [];
const push = (s = '') => lines.push(s);
push(`# Metric table — ${data.set} ${data.startIndex.toLocaleString('en-US')}–${(data.startIndex + n - 1).toLocaleString('en-US')} (${n.toLocaleString('en-US')} paired decks)`);
push();
push(`File \`${file}\` · commit ${data.commit} · rules ${data.rulesVersion} · generated ${data.generatedAt} · ${data.threads} threads · ${JSON.stringify(data.machine)}`);
push(`Intervals: Wilson 95 % for single proportions; paired bootstrap 95 % (decks resampled, ${B.toLocaleString('en-US')} resamples, fixed seeds) for differences. Every scheduled game is included.`);
push();
const names = engines.map((e) => e.name);
const row = (label: string, fn: (m: Metrics) => string) => push(`| ${label} | ${names.map((x) => fn(M.get(x)!)).join(' | ')} |`);
push(`| measure | ${names.map((x) => `\`${x}\``).join(' | ')} |`);
push(`|---|${names.map(() => '---:').join('|')}|`);
row('mean score', (m) => f0(m.mean!));
row('median', (m) => f0(m.median!));
row('P5 / P10 / P90', (m) => `${f0(m.p5!)} / ${f0(m.p10!)} / ${f0(m.p90!)}`);
row('worst / best', (m) => `${f0(m.worst!)} / ${f0(m.best!)}`);
row('≥ 9,000 [Wilson 95 %]', (m) => ci(m, 'ge9000'));
row('≥ 9,500', (m) => ci(m, 'ge9500'));
row('≥ 10,000', (m) => ci(m, 'ge10000'));
row('Perfect (completed, zero busts)', (m) => ci(m, 'perfect'));
row('any bust', (m) => pc(m.anyBust!));
row('busts / game', (m) => f2(m.bustsPerGame!));
row('avoidable immediate busts (total)', (m) => String(m.avoidable));
row('locally forced busts (total)', (m) => String(m.unavoidable));
row('deck completed / all 52 cards played', (m) => `${pc(m.completed!)} / ${pc(m.all52!)}`);
row('cards played / game', (m) => f2(m.cardsPlayed!));
row('terminal: out of lives (games)', (m) => String(m.outOfLives));
row('failures / fallbacks', (m) => `${m.failed} / ${m.fallbacks}`);
row('base-hand points / game', (m) => f0(m.basePts!));
row('streak points / game', (m) => f0(m.streakPts!));
row('Perfect points / game', (m) => f0(m.perfectPts!));
row('2- / 3- / 4-clear runs per game', (m) => `${f2(m.chains2!)} / ${f2(m.chains3!)} / ${f2(m.chains4!)}`);
row('STAYs used / game', (m) => f2(m.holds!));
row('cards scored / held / busted / stranded', (m) => `${f2(m.cardsScored!)} / ${f2(m.cardsHeld!)} / ${f2(m.cardsBusted!)} / ${f2(m.cardsStranded!)}`);
row('sim compute: ms per game / slowest decision ms', (m) => `${f0(m.decisionMsPerGame!)} / ${f0(m.maxDecisionMs!)}`);
push();

const json: Record<string, unknown> = { file, commit: data.commit, set: data.set, startIndex: data.startIndex, games: n, metrics: Object.fromEntries(M), paired: {} };
const cmp = (against: Games, seedBase: number) => {
  push(`## Paired differences vs \`${against.name}\` (same decks; engine − ${against.name})`);
  push();
  push('| engine | mean [95 %] | ≥ 9,000 pp [95 %] | ≥ 9,500 pp | ≥ 10,000 pp | Perfect pp [95 %] | P10 [95 %] | W / T / L |');
  push('|---|---:|---:|---:|---:|---:|---:|---:|');
  for (const e of engines) {
    if (e.name === against.name) continue;
    const p = paired(e, against, seedBase);
    (json.paired as Record<string, unknown>)[`${e.name} vs ${against.name}`] = p;
    const b = (k: string, scale = 1, d = 1) => {
      const x = p[k] as { diff: number; lo: number; hi: number };
      return `${sg(x.diff * scale, d)} [${sg(x.lo * scale, d)}, ${sg(x.hi * scale, d)}]`;
    };
    push(`| \`${e.name}\` | ${b('mean')} | ${b('ge9000', 100)} | ${b('ge9500', 100)} | ${b('ge10000', 100)} | ${b('perfect', 100)} | ${b('p10', 1, 0)} | ${p.wins} / ${p.ties} / ${p.losses} |`);
  }
  push();
};
cmp(ref, 14_001);
if (base) cmp(base, 14_101);

// ---- gates (only meaningful on the final test) --------------------------------------------------------------------
push(`## Promotion gates vs \`${ref.name}\` (ACCEPTANCE.md)`);
push();
push('| engine | 0 avoidable busts | 9,000+ lower > 0 | mean lower > −50 | Perfect lower > −2 pp | P10 ≥ control − 100 | all statistical gates |');
push('|---|---|---|---|---|---|---|');
const gates: Record<string, unknown> = {};
for (const e of engines) {
  if (e.name === ref.name || e.name === base?.name) continue;
  const p = paired(e, ref, 14_001);
  const m = M.get(e.name)!;
  const g1 = m.avoidable === 0;
  const g2 = (p.ge9000 as { lo: number }).lo > 0;
  const g3 = (p.mean as { lo: number }).lo > -50;
  const g4 = (p.perfect as { lo: number }).lo > -0.02;
  const g5 = (m.p10 as number) >= (M.get(ref.name)!.p10 as number) - 100;
  const all = g1 && g2 && g3 && g4 && g5;
  gates[e.name] = { g1, g2, g3, g4, g5, all };
  const y = (b: boolean) => (b ? 'pass' : '**fail**');
  push(`| \`${e.name}\` | ${y(g1)} | ${y(g2)} | ${y(g3)} | ${y(g4)} | ${y(g5)} | ${all ? 'PASS' : 'FAIL'} |`);
}
push();
push('Latency (gate 6) is measured separately on the live path (scripts/liveLatency.ts); see the report.');
json.gates = gates;

const out = arg('out');
if (out) writeFileSync(out, lines.join('\n') + '\n');
const jout = arg('json');
if (jout) writeFileSync(jout, JSON.stringify(json, null, 1));
console.log(lines.join('\n'));
