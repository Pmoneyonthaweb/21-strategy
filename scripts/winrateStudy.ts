/**
 * WIN-RATE STUDY – analysis (plan: sim-results/winrate-study/PLAN.md, written before the runs).
 *
 * Reads the per-engine pairedBenchmark files of Stage A (every engine on the SAME 2,000 decks) and Stage B (optimal-8 on
 * 8,000 more), and reports optimal-8's chance of winning a 1-v-1 (higher final score wins, equal scores tie) against:
 * other engines and a human-like mistake ladder on the same deck, the user's real opponents' scores, synthetic opponent
 * pools, fixed target scores – and what that means at a 5/3 payout (60 % break-even). Every interval is 95 %; bootstraps
 * resample WHOLE games with a fixed seed.
 *
 *   npx tsx scripts/winrateStudy.ts [--dir sim-results/winrate-study] [--boot 10000]
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRng } from '../src/engine/cards';
import { arg } from './simulate';

const DIR = arg('dir', 'sim-results/winrate-study')!;
const B = Number(arg('boot', '10000'));
const B2 = Math.min(B, 2000); // two-sample bootstraps over 10,000 × 2,000 games
const OURS = 'optimal';
const PAYOUT = 5 / 3;

interface EngineRun { name: string; label: string; seconds: number; scores: number[]; records: number[] }
interface Bench { set: string; seed: number; startIndex: number; games: number; threads: number; commit: string; rulesVersion: string; recordFields: string[]; engines: EngineRun[] }

// ---- loading ----------------------------------------------------------------------------------------------------
function load(file: string): Bench {
  return JSON.parse(readFileSync(file, 'utf8')) as Bench;
}
const stageA = join(DIR, 'stageA');
const files = existsSync(stageA) ? readdirSync(stageA).filter((f) => f.endsWith('.json')) : [];
if (!files.includes('optimal.json')) throw new Error(`${stageA}/optimal.json is required`);
const oursA = load(join(stageA, 'optimal.json'));
const n = oursA.games;
interface Side { name: string; label: string; seconds: number; scores: number[]; field: (f: string) => number[] }
function side(b: Bench, e: EngineRun): Side {
  const stride = b.recordFields.length;
  return {
    name: e.name,
    label: e.label,
    seconds: e.seconds,
    scores: e.scores,
    field: (f) => {
      const c = b.recordFields.indexOf(f);
      if (c < 0) throw new Error(`field ${f} missing`);
      return Array.from({ length: b.games }, (_, g) => e.records[g * stride + c]!);
    },
  };
}
const ours = side(oursA, oursA.engines[0]!);
const opponents: Side[] = [];
for (const f of files.sort()) {
  if (f === 'optimal.json') continue;
  const b = load(join(stageA, f));
  // same decks or nothing: the set, seed, first deck and count must match optimal's run
  if (b.set !== oursA.set || b.seed !== oursA.seed || b.startIndex !== oursA.startIndex || b.games !== n) throw new Error(`${f}: not the same decks as optimal.json`);
  if (b.threads !== oursA.threads || b.rulesVersion !== oursA.rulesVersion) throw new Error(`${f}: different threads or rules`);
  opponents.push(side(b, b.engines[0]!));
}
// the 10,000-game distribution: Stage A + Stage B (contiguous, same set)
const dist: number[] = [...ours.scores];
const stageB = join(DIR, 'stageB');
const bFiles = existsSync(stageB) ? readdirSync(stageB).filter((f) => f.endsWith('.json')).sort() : [];
let nextStart = oursA.startIndex + n;
const distRanges = [`${oursA.startIndex}–${oursA.startIndex + n - 1}`];
for (const f of bFiles) {
  const b = load(join(stageB, f));
  if (b.set !== oursA.set || b.seed !== oursA.seed || b.startIndex !== nextStart || b.engines[0]!.name !== OURS) throw new Error(`${f}: not the next optimal block`);
  dist.push(...b.engines[0]!.scores);
  distRanges.push(`${b.startIndex}–${b.startIndex + b.games - 1}`);
  nextStart += b.games;
}
const N = dist.length;

// ---- statistics ---------------------------------------------------------------------------------------------------
const mean = (a: readonly number[]): number => a.reduce((s, x) => s + x, 0) / a.length;
const sd = (a: readonly number[]): number => {
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
};
function quantile(a: readonly number[], q: number): number {
  const s = [...a].sort((x, y) => x - y);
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
const pctl = (a: number[], q: number): number => {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * s.length)))]!;
};
function lowerBound(s: readonly number[], x: number): number {
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (s[mid]! < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
function upperBound(s: readonly number[], x: number): number {
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (s[mid]! <= x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

interface WTL { readonly win: number; readonly tie: number; readonly loss: number }
/** Scores from DIFFERENT decks: every one of ours against every one of theirs. */
function otherDeck(a: readonly number[], b: readonly number[]): WTL {
  const s = [...b].sort((x, y) => x - y);
  let w = 0;
  let t = 0;
  for (const x of a) {
    const lo = lowerBound(s, x);
    w += lo;
    t += upperBound(s, x) - lo;
  }
  const tot = a.length * s.length;
  return { win: w / tot, tie: t / tot, loss: 1 - (w + t) / tot };
}
const half = (r: WTL): number => r.win + r.tie / 2;
function resample(a: readonly number[], rng: () => number): number[] {
  return Array.from({ length: a.length }, () => a[Math.floor(rng() * a.length)]!);
}
/** Two-sample bootstrap interval of the other-deck win rate (a tie counted as ½). */
function otherDeckCI(a: readonly number[], b: readonly number[], seed: number): [number, number] {
  const rng = createRng(seed);
  const v: number[] = [];
  for (let i = 0; i < B2; i++) v.push(half(otherDeck(resample(a, rng), resample(b, rng))));
  return [pctl(v, 0.025), pctl(v, 0.975)];
}

interface SameDeck { w: number; t: number; l: number; winCI: [number, number]; halfTie: number; halfCI: [number, number]; decided: number | null; margin: number; marginCI: [number, number] }
/** The SAME decks: deck i against deck i. Intervals: Wilson for the win share, paired bootstrap over decks for the rest. */
function sameDeck(a: readonly number[], b: readonly number[], seed: number): SameDeck {
  let w = 0;
  let t = 0;
  let l = 0;
  const d = a.map((x, i) => x - b[i]!);
  for (const x of d) {
    if (x > 0) w++;
    else if (x === 0) t++;
    else l++;
  }
  const rng = createRng(seed);
  const halves: number[] = [];
  const margins: number[] = [];
  for (let k = 0; k < B; k++) {
    let hw = 0;
    let sum = 0;
    for (let i = 0; i < d.length; i++) {
      const x = d[Math.floor(rng() * d.length)]!;
      hw += x > 0 ? 1 : x === 0 ? 0.5 : 0;
      sum += x;
    }
    halves.push(hw / d.length);
    margins.push(sum / d.length);
  }
  return { w, t, l, winCI: wilson(w, d.length), halfTie: (w + t / 2) / d.length, halfCI: [pctl(halves, 0.025), pctl(halves, 0.975)], decided: w + l ? w / (w + l) : null, margin: mean(d), marginCI: [pctl(margins, 0.025), pctl(margins, 0.975)] };
}

// normal CDF (Abramowitz–Stegun 26.2.17)
function phi(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const dd = 0.3989423 * Math.exp((-x * x) / 2);
  const p = dd * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x >= 0 ? 1 - p : p;
}
/** An opponent pool N(mu, sigma) on the game's 50-point grid (scores ≥ 0): P(opp < x) and P(opp = x) for our score x. */
function normalPool(a: readonly number[], mu: number, sigma: number): WTL {
  const below = (x: number) => (x <= 0 ? 0 : phi((x - 25 - mu) / sigma));
  const at = (x: number) => (x === 0 ? phi((25 - mu) / sigma) : phi((x + 25 - mu) / sigma) - phi((x - 25 - mu) / sigma));
  let w = 0;
  let t = 0;
  for (const x of a) {
    w += below(x);
    t += at(x);
  }
  return { win: w / a.length, tie: t / a.length, loss: 1 - (w + t) / a.length };
}
function normalPoolCI(a: readonly number[], mu: number, sigma: number, seed: number): [number, number] {
  const rng = createRng(seed);
  const v: number[] = [];
  for (let i = 0; i < Math.min(B, 1000); i++) v.push(half(normalPool(resample(a, rng), mu, sigma)));
  return [pctl(v, 0.025), pctl(v, 0.975)];
}

const ev = (r: WTL, tieRefund: boolean): number => r.win * PAYOUT + (tieRefund ? r.tie : 0) - 1;
const f0 = (x: number) => Math.round(x).toLocaleString('en-US');
const p1 = (x: number) => `${(x * 100).toFixed(1)} %`;
const ci = (c: [number, number]) => `${(c[0] * 100).toFixed(1)} – ${(c[1] * 100).toFixed(1)}`;
const sgn = (x: number) => `${x >= 0 ? '+' : '−'}${f0(Math.abs(x))}`;
const money = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1)} %`;

// ---- real data ----------------------------------------------------------------------------------------------------
/** The 43 recorded real games ("me - opponent"), src/tests/resultsLegacy.test.ts / CHAT-README turn 17. */
const REAL43 = `6050-8950 9650-9750 8200-7850 9300-7550 9450-9500 7200-8400 12050-9250 6900-6850 10900-7750 7750-8100
7050-7050 9250-7200 9900-6600 9900-9200 9350-6800 8800-7750 8500-8600 7750-10050 11500-10550 5050-9500
7750-7550 8450-9350 8150-8650 4800-8850 5700-7650 10000-7150 10500-8400 9550-9550 8000-8950 8250-10600
9500-9800 8450-10350 8100-7550 8450-9850 9000-9750 4950-8350 9750-10050 8400-8900 8650-7050 9650-9050
8650-9750 9700-5350 8600-8300`
  .split(/\s+/)
  .map((p) => p.split('-').map(Number) as [number, number]);
/** The user's optimal-8 games recorded in the app on 2026-09-28 (score, opponent). */
const REAL5: [number, number][] = [
  [8500, 5900],
  [8800, 8300],
  [8150, 6300],
  [8700, 9800],
  [7550, 7850],
];
const REGULAR_MEAN = 8799; // the regular opponent's reported 50-game average (main sim-results/opponent/REPORT.md)

function record(pairs: readonly [number, number][]): { w: number; t: number; l: number } {
  let w = 0;
  let t = 0;
  let l = 0;
  for (const [a, b] of pairs) {
    if (a > b) w++;
    else if (a === b) t++;
    else l++;
  }
  return { w, t, l };
}

// ---- report -------------------------------------------------------------------------------------------------------
const out: string[] = [];
const json: Record<string, unknown> = { commit: oursA.commit, rulesVersion: oursA.rulesVersion, set: oursA.set, stageA: `${oursA.startIndex}–${oursA.startIndex + n - 1}`, distRanges, distGames: N };
out.push('# Win-rate study for optimal-8: results', '');
out.push(`Engine code ${oursA.commit} · rules ${oursA.rulesVersion} · ${oursA.set} decks, threads ${oursA.threads}. Plan: PLAN.md (written before the runs).`, '');
const SUMMARY_AT = out.length; // the bottom line is filled in once everything below is computed

// 1. distribution
const distMean = mean(dist);
out.push(`## 1. optimal-8's score distribution (${N.toLocaleString('en-US')} fresh decks: ${distRanges.join(', ')})`, '');
out.push('| mean | SD | P10 | P25 | median | P75 | P90 | ≥ 8,000 | ≥ 9,000 | ≥ 10,000 |', '|---|---|---|---|---|---|---|---|---|---|');
out.push(`| ${f0(distMean)} | ${f0(sd(dist))} | ${f0(quantile(dist, 0.1))} | ${f0(quantile(dist, 0.25))} | ${f0(quantile(dist, 0.5))} | ${f0(quantile(dist, 0.75))} | ${f0(quantile(dist, 0.9))} | ${p1(dist.filter((x) => x >= 8000).length / N)} | ${p1(dist.filter((x) => x >= 9000).length / N)} | ${p1(dist.filter((x) => x >= 10000).length / N)} |`, '');
json.distribution = { mean: distMean, sd: sd(dist), p10: quantile(dist, 0.1), median: quantile(dist, 0.5), p90: quantile(dist, 0.9) };

// 2. same-deck head-to-head
const oppRows = opponents.map((o, i) => {
  const s = sameDeck(ours.scores, o.scores, 1000 + i);
  const od = otherDeck(dist, o.scores);
  return { o, s, od, odCI: otherDeckCI(dist, o.scores, 2000 + i), mean: mean(o.scores), perfect: mean(o.field('perfect')), busts: mean(o.field('busts')) };
});
oppRows.sort((a, b) => b.mean - a.mean);
out.push(`## 2. Against other engines and a human-like mistake ladder – SAME ${n.toLocaleString('en-US')} decks for both players`, '');
out.push(`optimal-8 on these decks: mean ${f0(mean(ours.scores))}, Perfect ${p1(mean(ours.field('perfect')))}, busts/game ${mean(ours.field('busts')).toFixed(2)}.`, '');
out.push('| opponent | its mean | its Perfect | W / T / L | win % (95 %) | win % with a tie as ½ (95 %) | win % of decided | margin per game (95 %) | other-deck win % (tie ½) | money per entry (tie = refund / loss) |', '|---|---|---|---|---|---|---|---|---|---|');
for (const r of oppRows) {
  const same: WTL = { win: r.s.w / n, tie: r.s.t / n, loss: r.s.l / n };
  out.push(
    `| ${r.o.name} | ${f0(r.mean)} | ${p1(r.perfect)} | ${r.s.w} / ${r.s.t} / ${r.s.l} | ${p1(r.s.w / n)} (${ci(r.s.winCI)}) | ${p1(r.s.halfTie)} (${ci(r.s.halfCI)}) | ${r.s.decided === null ? '–' : p1(r.s.decided)} | ${sgn(r.s.margin)} (${sgn(r.s.marginCI[0])} … ${sgn(r.s.marginCI[1])}) | ${p1(half(r.od))} (${ci(r.odCI)}) | ${money(ev(same, true))} / ${money(ev(same, false))} |`,
  );
}
out.push('', 'Same-deck ties are frequent against engines that play almost like ours (identical moves → identical scores); a human opponent will tie far less often.', '');
json.sameDeck = oppRows.map((r) => ({ opponent: r.o.name, mean: r.mean, ...r.s, otherDeck: r.od, otherDeckCI: r.odCI }));

// 3. same deck vs other deck along the mistake ladder
const ladder = oppRows.filter((r) => /^slip\d+:/.test(r.o.name)).sort((a, b) => b.mean - a.mean);
if (ladder.length) {
  out.push('## 3. Does playing the same deck change the odds? (mistake ladder)', '');
  out.push('| opponent | its mean | same deck (tie ½) | different decks (tie ½) | normal pool with the same mean, SD 1,250 |', '|---|---|---|---|---|');
  for (const r of ladder) out.push(`| ${r.o.name} | ${f0(r.mean)} | ${p1(r.s.halfTie)} | ${p1(half(r.od))} | ${p1(half(normalPool(dist, r.mean, 1250)))} |`);
  out.push('', 'On the same deck both players get the same good and bad cards, so the better player wins more often than the averages alone suggest.', '');
}

// 4. fixed scores
out.push(`## 4. The chance optimal-8 beats a given opponent score (${N.toLocaleString('en-US')} games)`, '');
out.push('| opponent scored | optimal-8 wins (95 %) | tie | loses |', '|---|---|---|---|');
const fixed: Record<string, unknown> = {};
for (let t = 5000; t <= 12000; t += 250) {
  const w = dist.filter((x) => x > t).length;
  const tie = dist.filter((x) => x === t).length;
  out.push(`| ${f0(t)} | ${p1(w / N)} (${ci(wilson(w, N))}) | ${p1(tie / N)} | ${p1((N - w - tie) / N)} |`);
  fixed[t] = { win: w / N, tie: tie / N };
}
out.push('');
json.fixed = fixed;

// 5. synthetic pools
out.push('## 5. Synthetic opponent pools ("a bunch of different scores", modelled – not real data)', '');
out.push('Each pool is a normal distribution of opponent scores on the 50-point grid, played against optimal-8 on different decks.', '');
out.push('| opponent average | SD 1,000: win % (tie ½) | SD 1,250 | SD 1,500 | money per entry at SD 1,250 (tie = refund) |', '|---|---|---|---|---|');
const pools: unknown[] = [];
for (let mu = 6500; mu <= 10000; mu += 250) {
  const r1 = normalPool(dist, mu, 1000);
  const r2 = normalPool(dist, mu, 1250);
  const r3 = normalPool(dist, mu, 1500);
  const c2 = normalPoolCI(dist, mu, 1250, 3000 + mu);
  out.push(`| ${f0(mu)} | ${p1(half(r1))} | ${p1(half(r2))} (${ci(c2)}) | ${p1(half(r3))} | ${money(ev(r2, true))} |`);
  pools.push({ mu, sd1000: r1, sd1250: r2, sd1250CI: c2, sd1500: r3 });
}
const self = otherDeck(dist, dist);
out.push('', `An opponent exactly as good as the engine (its own distribution, different decks): ${p1(self.win)} win / ${p1(self.tie)} tie / ${p1(self.loss)} loss.`, '');
json.pools = pools;

// 6. real opponents
out.push('## 6. Against the real opponents\' scores', '');
const r43 = record(REAL43);
const opp43 = REAL43.map((p) => p[1]);
const me43 = REAL43.map((p) => p[0]);
const e43 = otherDeck(dist, opp43);
const r5 = record(REAL5);
const opp5 = REAL5.map((p) => p[1]);
const e5 = otherDeck(dist, opp5);
const shift = Math.round((REGULAR_MEAN - distMean) / 50) * 50;
const reg = otherDeck(dist, dist.map((x) => Math.max(0, x + shift)));
out.push('| opponents | their average | real record | real win % | optimal-8 vs exactly those scores (different decks, tie ½, 95 %) | money per entry |', '|---|---|---|---|---|---|');
out.push(`| 43 recorded real games (older engines, your average ${f0(mean(me43))}) | ${f0(mean(opp43))} | ${r43.w}–${r43.l}–${r43.t} | ${p1(r43.w / REAL43.length)} (${ci(wilson(r43.w, REAL43.length))}) | ${p1(half(e43))} (${ci(otherDeckCI(dist, opp43, 4001))}) | ${money(ev(e43, true))} |`);
out.push(`| 5 games with optimal-8 (2026-09-28) | ${f0(mean(opp5))} | ${r5.w}–${r5.l}–${r5.t} | ${p1(r5.w / REAL5.length)} (${ci(wilson(r5.w, REAL5.length))}) | ${p1(half(e5))} (${ci(otherDeckCI(dist, opp5, 4002))}) | ${money(ev(e5, true))} |`);
out.push(`| the regular opponent (50-game average ${f0(REGULAR_MEAN)}, modelled as the engine's own spread shifted to that average) | ${f0(REGULAR_MEAN)} | 0–5 on 5 recorded same-deck games | – | ${p1(half(reg))} | ${money(ev(reg, true))} |`);
out.push('', 'Real scores come without their decks, so these comparisons are "different decks"; on the same deck a stronger player wins somewhat more often and a weaker one somewhat less (section 3).', '');
json.real = { real43: { record: r43, engine: e43 }, real5: { record: r5, engine: e5 }, regular: { shift, engine: reg } };

// 7. the user's own decks
const realFile = join(DIR, 'real-decks-engines.json');
if (existsSync(realFile)) {
  const rb = load(realFile);
  out.push('## 7. Your own real decks, replayed', '');
  out.push('Your 6 completed real games of 2026-09-28 (cards read from the app\'s History) replayed in the simulator. The simulated optimal-8 made the same move as your live game at every card of 5 games (52/52); in the 6th the only difference follows the one card you placed yourself (same final score). Live play = the engine.', '');
  out.push(`| engine | total on your 6 decks | ${rb.engines[0]!.scores.map((_, i) => `deck ${i + 1}`).join(' | ')} |`);
  out.push(`|---|---|${rb.engines[0]!.scores.map(() => '---').join('|')}|`);
  for (const e of rb.engines) out.push(`| ${e.name} | ${f0(e.scores.reduce((s, x) => s + x, 0))} | ${e.scores.map(f0).join(' | ')} |`);
  out.push('', 'Six decks say nothing about which engine is better; section 2 does.', '');
}

// 8. money
out.push('## 8. What it means for money (5/3 payout → 60 % break-even)', '');
out.push('A 1-v-1 pays 5/3 of the entry to the winner (Triumph\'s own example: each player pays $0.60, the winner gets $1.00 – docs.triumpharcade.com). Expected return per entry = win % × 5/3 − 1 (a tie: refund, or counted as a loss).', '');
const be = (target: number) => {
  for (let mu = 5000; mu <= 10000; mu += 25) if (half(normalPool(dist, mu, 1250)) < target) return mu;
  return null;
};
out.push(`- Break-even (60 %) needs opponents averaging about ${f0(be(0.6) ?? 0)} or less (normal pool, SD 1,250, different decks).`);
out.push(`- 55 % needs about ${f0(be(0.55) ?? 0)} or less; 50 % is reached at about ${f0(be(0.5) ?? 0)}.`);
out.push('- On the SAME deck the stronger player gains about 2–5 points of win rate over these different-deck numbers (section 3), which moves the 60 % line to roughly 8,450–8,500.');
out.push('- Separately from the odds: Triumph\'s Terms of Use §8.1(b) prohibit "utilizing software except for the Triumph Platform and game software, bots or artificial intelligence (AI)", and §8.2 allows disqualification, account termination and forfeiture of the entire account balance.');
out.push('');
json.breakEven = { p60: be(0.6), p55: be(0.55), p50: be(0.5) };

{
  const find = (name: string) => oppRows.find((r) => r.o.name === name);
  const hs = (name: string) => {
    const r = find(name);
    return r ? p1(r.s.halfTie) : '–';
  };
  out.splice(
    SUMMARY_AT,
    0,
    '## Bottom line',
    '',
    `- **Against an opponent as strong as the engine it is a coin flip:** same-deck win rate (tie ½) vs optimal-7 ${hs('optimal7')}, vs optimal-4 ${hs('p4')}, vs optimal-6 ${hs('optimal6')}; the engine against its own score distribution: ${p1(half(self))}.`,
    `- **Against human-like opponents** (optimal-4 with random mistakes, same deck): 1 % mistakes ${hs('slip1:p4')}, 2 % ${hs('slip2:p4')}, 3 % ${hs('slip3:p4')}, 5 % ${hs('slip5:p4')}, 10 % ${hs('slip10:p4')}.`,
    `- **Money:** a 5/3 payout needs 60 %: opponents must average about ${f0(be(0.6) ?? 0)} or less (different decks; a little higher on the same deck). Your real opponents averaged 8,559 (43 games) and 7,630 (5 games with optimal-8); the regular opponent 8,799.`,
    `- **Live play = the engine:** on your 6 real decks the app made exactly the simulator's moves.`,
    '',
  );
}
writeFileSync(join(DIR, 'REPORT.md'), out.join('\n'));
writeFileSync(join(DIR, 'results.json'), JSON.stringify(json, null, 2));
console.log(out.join('\n'));
