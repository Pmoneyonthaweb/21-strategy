/**
 * CARD-FLOW REPORT of saved paired benchmarks: how many of the 52 cards each engine turns into points, game by game
 * (the distribution, not only the average), and where the rest went.
 *
 *   npx tsx scripts/cardFlowReport.ts sim-results/paired/x.json [more.json …] [--engines a,b] [--allow-mixed] [--json out.json | --json -]
 *
 * Input: one or more scripts/pairedBenchmark.ts files saved with the per-game card-flow record fields
 * (cardsScored / cardsStranded / cardsHeld / cardsBusted, appended to RECORD_FIELDS in phase 11). Older files lack
 * them and are refused with a clear message. Each engine's records must agree with the file's own `games` and with
 * its saved `scores`, or the file is refused. Games are keyed by deck (set, seed or deck-file hash, deck index), so
 * several files may be shards of one benchmark, or separate runs of different engines on the same decks; an engine
 * name seen in several files pools its games, ONE game per deck: a game the engine completed replaces one it FAILED
 * on (whatever the file order); between two completed games the first file's is kept, and duplicates whose results
 * differ are counted and reported. Games an engine failed on (engine error) and that no other file replaces are left
 * out of its statistics and of every pair that contains them.
 * Pooling is refused (unless --allow-mixed, which pools anyway and prints a warning) when the contributing files
 * were saved under different rules versions, or when one engine name comes from files with a different commit, model
 * or search configuration: those are different games or different engines, not shards of one run.
 *
 * Per engine: histogram of cards scored per game, % of games with all 52 scored, % with nothing stranded,
 * mean / median stranded, held (thrown away by a STAY), busted and never dealt (3rd bust), mean score per
 * cards-scored bucket, and the OLS slope of score on cards scored (points per extra scored card, with its classical
 * and heteroskedasticity-robust HC1 standard errors – an ASSOCIATION across games, not the causal value of a card).
 * For every engine after the first: the paired difference in cards scored per deck (plus stranded / held / busted
 * and score), with a 95 % confidence interval from Student's t with n − 1 degrees of freedom (n = decks paired).
 * Every game is checked: scored + stranded + held + busted + never dealt = 52.
 *
 * --engines a,b    pick and order engines (the first is the paired reference; default: order of first appearance)
 * --allow-mixed    pool files whose rules version, or an engine's commit / model / search config, differ (warns)
 * --json <file>    also write every number as JSON (--json - prints the JSON instead of the text report)
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { savedRecords } from '../src/engine/simulator';
import { GAME_RULES, totalDeckSize } from '../src/config/gameRules';

export const DECK_SIZE = totalDeckSize(GAME_RULES);
export const CARD_FLOW_FIELDS = ['cardsScored', 'cardsStranded', 'cardsHeld', 'cardsBusted'] as const;

/** Buckets of "cards scored in a game". */
export const CARD_BUCKETS: readonly { label: string; lo: number; hi: number }[] = [
  { label: '≤40', lo: 0, hi: 40 },
  { label: '41–42', lo: 41, hi: 42 },
  { label: '43–44', lo: 43, hi: 44 },
  { label: '45–46', lo: 45, hi: 46 },
  { label: '47–48', lo: 47, hi: 48 },
  { label: '49–50', lo: 49, hi: 50 },
  { label: '51', lo: 51, hi: 51 },
  { label: '52', lo: 52, hi: 52 },
];
export function bucketOf(scored: number): number {
  for (let b = 0; b < CARD_BUCKETS.length; b++) if (scored <= CARD_BUCKETS[b]!.hi) return b;
  return CARD_BUCKETS.length - 1;
}

export interface GameFlow {
  /** Deck identity: set | seed-or-deck-file-hash | deck index. */
  readonly deck: string;
  readonly score: number;
  /** Cards processed (dealt and placed). */
  readonly cards: number;
  readonly scored: number;
  readonly stranded: number;
  readonly held: number;
  readonly busted: number;
  /** Cards never dealt: the game ended on the last bust. */
  readonly never: number;
  readonly failed: boolean;
}

export interface EngineFlow {
  readonly name: string;
  readonly labels: string[];
  readonly files: string[];
  /** One game per deck. */
  readonly games: GameFlow[];
  /** Extra games for a deck already loaded for this engine (one game per deck is kept). */
  duplicates: number;
  /** Of those: a game the engine FAILED on, replaced by a completed game of the same deck from another file. */
  failedReplaced: number;
  /** Of those: two completed games of the same deck with different results (the first file's game is kept). */
  conflicts: number;
}

/** Where an engine's games came from: what must match before games of one engine name are pooled. */
export interface Provenance {
  readonly path: string;
  readonly rulesVersion: string | null;
  readonly commit: string | null;
  readonly model: string | null;
  /** JSON of the engine's saved search configuration (null when the file has none). */
  readonly search: string | null;
}

interface SavedEngine {
  name: string;
  label?: string;
  model?: string | null;
  search?: unknown;
  scores?: number[];
  records?: number[];
}
interface SavedPaired {
  set?: string;
  seed?: number | null;
  deckFile?: { path?: string; setHash?: string } | null;
  startIndex?: number;
  games?: number;
  rulesVersion?: string | null;
  commit?: string | null;
  recordFields?: string[];
  engines?: SavedEngine[];
}

/**
 * Per-game card flow of every engine in one saved pairedBenchmark file. Throws a clear error on an old layout, and
 * when an engine's records disagree with the file's `games` or with the engine's saved `scores`.
 */
export function flowsFromSaved(j: SavedPaired, path: string): { name: string; label: string; provenance: Provenance; games: GameFlow[] }[] {
  if (!Array.isArray(j.engines)) throw new Error(`${path}: not a pairedBenchmark file (no "engines" list)`);
  const fields = j.recordFields ?? [];
  const missing = CARD_FLOW_FIELDS.filter((f) => !fields.includes(f));
  if (missing.length > 0) {
    throw new Error(
      `${path}: saved before the per-game card-flow records existed – its recordFields has ${fields.length} fields and lacks ${missing.join(', ')}. ` +
        `Re-run scripts/pairedBenchmark.ts with the current simulator to get them.`,
    );
  }
  const deckSource = j.seed != null ? `seed ${j.seed}` : j.deckFile?.setHash ? `decks ${j.deckFile.setHash}` : 'decks ?';
  const start = j.startIndex ?? 0;
  return j.engines.map((e) => {
    const what = `${path} · engine ${e.name}`;
    const rec = savedRecords(fields, e.records, what);
    if (typeof j.games === 'number' && rec.games !== j.games) {
      throw new Error(`${what}: the records hold ${rec.games} games but the file says games = ${j.games}`);
    }
    if (Array.isArray(e.scores)) {
      if (e.scores.length !== rec.games) throw new Error(`${what}: the records hold ${rec.games} games but "scores" has ${e.scores.length}`);
      for (let g = 0; g < rec.games; g++) {
        if (rec.get(g, 'score') !== e.scores[g]) {
          throw new Error(`${what}: game ${g} (deck ${start + g}) has score ${rec.get(g, 'score')} in the records but ${e.scores[g]} in "scores"`);
        }
      }
    }
    const hasFailed = rec.has('failed');
    const games: GameFlow[] = [];
    for (let g = 0; g < rec.games; g++) {
      const cards = rec.get(g, 'cards');
      games.push({
        deck: `${j.set ?? '?'}|${deckSource}|${start + g}`,
        score: rec.get(g, 'score'),
        cards,
        scored: rec.get(g, 'cardsScored'),
        stranded: rec.get(g, 'cardsStranded'),
        held: rec.get(g, 'cardsHeld'),
        busted: rec.get(g, 'cardsBusted'),
        never: DECK_SIZE - cards,
        failed: hasFailed && rec.get(g, 'failed') !== 0,
      });
    }
    const provenance: Provenance = {
      path,
      rulesVersion: j.rulesVersion ?? null,
      commit: j.commit ?? null,
      model: e.model ?? null,
      search: e.search === undefined || e.search === null ? null : JSON.stringify(e.search),
    };
    return { name: e.name, label: e.label ?? e.name, provenance, games };
  });
}

// ---------------------------------------------------------------------------
// Statistics
// ---------------------------------------------------------------------------

const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
export function median(xs: readonly number[]): number {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}
const sampleSd = (xs: readonly number[]) => {
  if (xs.length < 2) return NaN;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
};

export interface OlsFit {
  readonly n: number;
  readonly slope: number;
  /** Classical OLS standard error of the slope. */
  readonly se: number;
  /** Heteroskedasticity-robust (HC1) standard error of the slope. */
  readonly seHC1: number;
  readonly intercept: number;
  readonly r2: number;
}
/** Least-squares fit y = a + b·x. */
export function ols(x: readonly number[], y: readonly number[]): OlsFit {
  const n = x.length;
  const mx = mean(x);
  const my = mean(y);
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (x[i]! - mx) ** 2;
    sxy += (x[i]! - mx) * (y[i]! - my);
    syy += (y[i]! - my) ** 2;
  }
  if (n < 3 || sxx === 0) return { n, slope: NaN, se: NaN, seHC1: NaN, intercept: NaN, r2: NaN };
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  let ssr = 0;
  let hc = 0;
  for (let i = 0; i < n; i++) {
    const e = y[i]! - intercept - slope * x[i]!;
    ssr += e * e;
    hc += (x[i]! - mx) ** 2 * e * e;
  }
  const se = Math.sqrt(ssr / (n - 2) / sxx);
  const seHC1 = Math.sqrt(((n / (n - 2)) * hc) / (sxx * sxx));
  return { n, slope, se, seHC1, intercept, r2: syy > 0 ? 1 - ssr / syy : NaN };
}

export interface FlowSummary {
  readonly games: number;
  readonly failedExcluded: number;
  readonly meanScore: number;
  readonly histogram: { label: string; lo: number; hi: number; count: number; share: number; meanScore: number | null }[];
  readonly allScoredRate: number;
  readonly zeroStrandedRate: number;
  readonly scored: { mean: number; median: number };
  readonly stranded: { mean: number; median: number };
  readonly held: { mean: number; median: number };
  readonly busted: { mean: number; median: number };
  readonly neverDealt: { mean: number; median: number };
  /** Games where scored + stranded + held + busted + never dealt ≠ the deck size (must be 0). */
  readonly accountingViolations: number;
  readonly scoreOnCardsScored: OlsFit;
}

export function summarizeFlow(all: readonly GameFlow[], deckSize = DECK_SIZE): FlowSummary {
  const g = all.filter((x) => !x.failed);
  const n = g.length;
  const counts = CARD_BUCKETS.map(() => 0);
  const sums = CARD_BUCKETS.map(() => 0);
  for (const x of g) {
    const b = bucketOf(x.scored);
    counts[b]!++;
    sums[b]! += x.score;
  }
  const mm = (f: (x: GameFlow) => number) => {
    const xs = g.map(f);
    return { mean: mean(xs), median: median(xs) };
  };
  return {
    games: n,
    failedExcluded: all.length - n,
    meanScore: mean(g.map((x) => x.score)),
    histogram: CARD_BUCKETS.map((b, i) => ({ ...b, count: counts[i]!, share: n ? counts[i]! / n : NaN, meanScore: counts[i]! ? sums[i]! / counts[i]! : null })),
    allScoredRate: n ? g.filter((x) => x.scored === deckSize).length / n : NaN,
    zeroStrandedRate: n ? g.filter((x) => x.stranded === 0).length / n : NaN,
    scored: mm((x) => x.scored),
    stranded: mm((x) => x.stranded),
    held: mm((x) => x.held),
    busted: mm((x) => x.busted),
    neverDealt: mm((x) => x.never),
    accountingViolations: g.filter((x) => x.scored + x.stranded + x.held + x.busted + x.never !== deckSize).length,
    scoreOnCardsScored: ols(
      g.map((x) => x.scored),
      g.map((x) => x.score),
    ),
  };
}

/**
 * P(|T| ≤ t) for Student's t with an integer number of degrees of freedom df ≥ 1: the exact finite series of
 * Abramowitz & Stegun 26.7.3 (odd df) and 26.7.4 (even df), with θ = atan(t / √df).
 */
export function studentTwoSidedCdf(t: number, df: number): number {
  if (!Number.isInteger(df) || df < 1) return NaN;
  const theta = Math.atan(Math.abs(t) / Math.sqrt(df));
  const sin = Math.sin(theta);
  const cos = Math.cos(theta);
  const c2 = cos * cos;
  let term = 1;
  let sum = 1;
  if (df % 2 === 1) {
    if (df === 1) return (2 / Math.PI) * theta;
    for (let k = 3; k <= df - 2; k += 2) {
      term *= ((k - 1) / k) * c2;
      sum += term;
    }
    return (2 / Math.PI) * (theta + sin * cos * sum);
  }
  for (let k = 2; k <= df - 2; k += 2) {
    term *= ((k - 1) / k) * c2;
    sum += term;
  }
  return sin * sum;
}

const T_CRIT_CACHE = new Map<string, number>();
/** Two-sided critical value of Student's t: the t with P(|T| ≤ t) = level (e.g. 0.95), found by bisection. */
export function studentTCritical(df: number, level = 0.95): number {
  if (!Number.isInteger(df) || df < 1 || !(level > 0 && level < 1)) return NaN;
  const key = `${df}|${level}`;
  const hit = T_CRIT_CACHE.get(key);
  if (hit !== undefined) return hit;
  let lo = 0;
  let hi = 2;
  while (studentTwoSidedCdf(hi, df) < level) hi *= 2;
  for (let i = 0; i < 200 && hi - lo > 1e-12 * hi; i++) {
    const mid = (lo + hi) / 2;
    if (studentTwoSidedCdf(mid, df) < level) lo = mid;
    else hi = mid;
  }
  const t = (lo + hi) / 2;
  T_CRIT_CACHE.set(key, t);
  return t;
}

export interface PairedDiff {
  readonly meanDiff: number;
  readonly se: number;
  /** Student's t critical value used for the CI (df = n − 1). */
  readonly tCrit: number;
  readonly ci95: [number, number];
  readonly medianDiff: number;
}
export function pairedDiff(d: readonly number[]): PairedDiff {
  const m = mean(d);
  const se = sampleSd(d) / Math.sqrt(d.length);
  const tCrit = studentTCritical(d.length - 1);
  return { meanDiff: m, se, tCrit, ci95: [m - tCrit * se, m + tCrit * se], medianDiff: median(d) };
}
export interface PairedFlow {
  readonly engine: string;
  readonly reference: string;
  /** Decks both engines played without an engine failure. */
  readonly decks: number;
  readonly scored: PairedDiff & { more: number; same: number; fewer: number };
  readonly stranded: PairedDiff;
  readonly held: PairedDiff;
  readonly busted: PairedDiff;
  readonly score: PairedDiff;
}
/** Paired per-deck differences (engine − reference) over the decks both played. */
export function pairedFlow(ref: EngineFlow, other: EngineFlow): PairedFlow {
  const byDeck = new Map<string, GameFlow>();
  for (const x of ref.games) if (!x.failed) byDeck.set(x.deck, x);
  const pairs: [GameFlow, GameFlow][] = [];
  for (const y of other.games) {
    const x = byDeck.get(y.deck);
    if (x && !y.failed) pairs.push([x, y]);
  }
  const d = (f: (g: GameFlow) => number) => pairs.map(([a, b]) => f(b) - f(a));
  const ds = d((g) => g.scored);
  const n = ds.length;
  return {
    engine: other.name,
    reference: ref.name,
    decks: n,
    scored: {
      ...pairedDiff(ds),
      more: n ? ds.filter((v) => v > 0).length / n : NaN,
      same: n ? ds.filter((v) => v === 0).length / n : NaN,
      fewer: n ? ds.filter((v) => v < 0).length / n : NaN,
    },
    stranded: pairedDiff(d((g) => g.stranded)),
    held: pairedDiff(d((g) => g.held)),
    busted: pairedDiff(d((g) => g.busted)),
    score: pairedDiff(d((g) => g.score)),
  };
}

const sameResult = (a: GameFlow, b: GameFlow) =>
  a.score === b.score && a.cards === b.cards && a.scored === b.scored && a.stranded === b.stranded && a.held === b.held && a.busted === b.busted;

export interface PoolOptions {
  /** Only pool these engine names (files contributing none of them are ignored, also for the rules check). */
  readonly only?: readonly string[] | null;
  /** Pool across different rules versions / engine commits or configs instead of refusing (adds warnings). */
  readonly allowMixed?: boolean;
}
export interface Pooled {
  readonly engines: EngineFlow[];
  /** Mixing that --allow-mixed let through (empty otherwise: mixing throws). */
  readonly warnings: string[];
}

/**
 * Pool the engines of several files by name (first appearance order), keeping ONE game per deck and engine: a
 * completed game replaces a failed one whatever the file order; between two completed games the first is kept.
 * Refuses (unless allowMixed) to pool files with different rules versions, or one engine name whose files differ in
 * commit, model or search configuration.
 */
export function poolEngines(files: readonly { path: string; json: SavedPaired }[], opts: PoolOptions = {}): Pooled {
  const only = opts.only ? new Set(opts.only) : null;
  const out = new Map<string, EngineFlow & { at: Map<string, number>; prov: Provenance[] }>();
  const contributing: Provenance[] = [];
  for (const f of files) {
    let used = false;
    for (const e of flowsFromSaved(f.json, f.path)) {
      if (only && !only.has(e.name)) continue;
      used = true;
      let x = out.get(e.name);
      if (!x) {
        x = { name: e.name, labels: [], files: [], games: [], duplicates: 0, failedReplaced: 0, conflicts: 0, at: new Map(), prov: [] };
        out.set(e.name, x);
      }
      if (!x.labels.includes(e.label)) x.labels.push(e.label);
      if (!x.files.includes(f.path)) x.files.push(f.path);
      x.prov.push(e.provenance);
      for (const g of e.games) {
        const i = x.at.get(g.deck);
        if (i === undefined) {
          x.at.set(g.deck, x.games.length);
          x.games.push(g);
          continue;
        }
        x.duplicates++;
        const kept = x.games[i]!;
        if (kept.failed && !g.failed) {
          x.games[i] = g;
          x.failedReplaced++;
        } else if (!kept.failed && !g.failed && !sameResult(kept, g)) x.conflicts++;
      }
    }
    if (used) contributing.push({ path: f.path, rulesVersion: f.json.rulesVersion ?? null, commit: f.json.commit ?? null, model: null, search: null });
  }

  const issues: string[] = [];
  const show = (v: string | null) => v ?? 'not recorded';
  const rules = new Set(contributing.map((p) => p.rulesVersion));
  if (rules.size > 1) {
    issues.push(`the files were saved under different rules versions: ${contributing.map((p) => `${p.path} (${show(p.rulesVersion)})`).join(', ')}`);
  }
  for (const x of out.values()) {
    for (const [what, key] of [
      ['commit', (p: Provenance) => p.commit],
      ['model', (p: Provenance) => p.model],
      ['search configuration', (p: Provenance) => p.search],
    ] as const) {
      if (new Set(x.prov.map(key)).size > 1) {
        const detail = what === 'search configuration' ? x.prov.map((p) => p.path).join(', ') : x.prov.map((p) => `${p.path} (${show(key(p))})`).join(', ');
        issues.push(`engine "${x.name}" is pooled from files with a different ${what}: ${detail}`);
      }
    }
  }
  if (issues.length > 0 && !opts.allowMixed) {
    throw new Error(`refusing to pool runs that are not the same game or the same engine:\n  - ${issues.join('\n  - ')}\n  (pass --allow-mixed to pool them anyway)`);
  }
  return { engines: [...out.values()].map(({ at: _at, prov: _prov, ...e }) => e), warnings: issues };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function main(argv: readonly string[]): void {
  const inputs: string[] = [];
  let jsonOut: string | null = null;
  let pick: string[] | null = null;
  let allowMixed = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--allow-mixed') allowMixed = true;
    else if (a === '--json') {
      jsonOut = argv[++i] ?? null;
      if (!jsonOut) throw new Error('--json needs a file path (or - for stdout)');
    } else if (a === '--engines') {
      pick = (argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    } else if (a.startsWith('--')) throw new Error(`unknown option ${a}`);
    else inputs.push(a);
  }
  if (inputs.length === 0) throw new Error('usage: cardFlowReport.ts <pairedBenchmark.json> [more.json …] [--engines a,b] [--allow-mixed] [--json out.json | --json -]');

  const files = inputs.map((path) => ({ path, json: JSON.parse(readFileSync(path, 'utf8')) as SavedPaired & Record<string, unknown> }));
  const pooled = poolEngines(files, { only: pick, allowMixed });
  let engines = pooled.engines;
  if (pick) {
    const byName = new Map(engines.map((e) => [e.name, e]));
    engines = pick.map((p) => {
      const e = byName.get(p);
      if (!e) {
        const all = [...new Set(files.flatMap((f) => (f.json.engines ?? []).map((x) => x.name)))];
        throw new Error(`engine "${p}" not in the input (${all.join(', ')})`);
      }
      return e;
    });
  }
  if (engines.length === 0) throw new Error('no engines in the input');
  const summaries = engines.map((e) => ({ e, s: summarizeFlow(e.games) }));
  const paired = engines.slice(1).map((e) => pairedFlow(engines[0]!, e));

  const report = {
    generatedAt: new Date().toISOString(),
    deckSize: DECK_SIZE,
    files: files.map((f) => ({
      path: f.path,
      set: f.json.set ?? null,
      seed: f.json.seed ?? null,
      startIndex: f.json.startIndex ?? null,
      games: (f.json.games as number | undefined) ?? null,
      rulesVersion: (f.json.rulesVersion as string | undefined) ?? null,
      commit: (f.json.commit as string | undefined) ?? null,
      engines: (f.json.engines ?? []).map((e) => e.name),
    })),
    warnings: pooled.warnings,
    engines: summaries.map(({ e, s }) => ({
      name: e.name,
      labels: e.labels,
      files: e.files,
      duplicateDecksIgnored: e.duplicates,
      failedReplaced: e.failedReplaced,
      duplicateConflicts: e.conflicts,
      ...s,
    })),
    paired,
  };
  if (jsonOut && jsonOut !== '-') {
    mkdirSync(dirname(jsonOut), { recursive: true });
    writeFileSync(jsonOut, JSON.stringify(report, null, 2));
  }
  if (jsonOut === '-') {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  const f2 = (x: number) => (Number.isFinite(x) ? x.toFixed(2) : 'n/a');
  const f1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : 'n/a');
  const f0 = (x: number) => (Number.isFinite(x) ? Math.round(x).toLocaleString('en-US') : 'n/a');
  const pct = (x: number) => (Number.isFinite(x) ? `${(100 * x).toFixed(1)} %` : 'n/a');
  const sgn = (x: number, d = 2) => (Number.isFinite(x) ? `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(d)}` : 'n/a');
  const mm = (v: { mean: number; median: number }) => `${f2(v.mean)} / ${f1(v.median)}`;

  console.log(`\nCARD FLOW · ${files.length} file(s) · deck ${DECK_SIZE} cards · every game checked: scored + stranded + held + busted + never dealt = ${DECK_SIZE}`);
  for (const f of report.files) {
    console.log(`  ${f.path}: ${f.set ?? '?'} from deck ${f.startIndex ?? '?'} · ${f.games ?? '?'} games · engines ${f.engines.join(', ')} · rules ${f.rulesVersion ?? '?'} · commit ${f.commit ?? '?'}`);
  }
  for (const w of pooled.warnings) console.log(`  WARNING (--allow-mixed): ${w}`);
  for (const { e, s } of summaries) {
    console.log(`\n== ${e.name} · ${e.labels.join(' | ')}`);
    console.log(
      `   ${s.games.toLocaleString('en-US')} games${s.failedExcluded ? ` (${s.failedExcluded} failed games left out)` : ''} · mean score ${f0(s.meanScore)} · accounting violations ${s.accountingViolations}`,
    );
    if (e.duplicates) {
      console.log(
        `   ${e.duplicates} duplicate deck(s) across files, one game per deck kept` +
          `${e.failedReplaced ? ` · ${e.failedReplaced} failed game(s) replaced by a completed one` : ''}` +
          `${e.conflicts ? ` · ${e.conflicts} duplicate(s) with a DIFFERENT result (first file's game kept)` : ''}`,
      );
    }
    console.log(
      `   per game, mean / median: scored ${mm(s.scored)} · stranded ${mm(s.stranded)} · held (STAY) ${mm(s.held)} · busted ${mm(s.busted)} · never dealt ${mm(s.neverDealt)}`,
    );
    console.log(`   all ${DECK_SIZE} cards scored: ${pct(s.allScoredRate)} of games · nothing stranded: ${pct(s.zeroStrandedRate)} of games`);
    console.log('   cards scored   games   share   mean score');
    const maxShare = Math.max(...s.histogram.map((h) => h.share || 0));
    for (const h of s.histogram) {
      const bar = maxShare > 0 ? '█'.repeat(Math.round((30 * (h.share || 0)) / maxShare)) : '';
      console.log(`   ${h.label.padEnd(12)} ${String(h.count).padStart(7)} ${pct(h.share).padStart(8)} ${(h.meanScore === null ? '—' : f0(h.meanScore)).padStart(11)}   ${bar}`);
    }
    const o = s.scoreOnCardsScored;
    console.log(
      `   score on cards scored (OLS, across games – an association, not a causal price): ${sgn(o.slope, 1)} points per extra scored card (SE ${f1(o.se)}, robust HC1 SE ${f1(o.seHC1)}) · intercept ${f0(o.intercept)} · R² ${f2(o.r2)} · n ${o.n}`,
    );
  }
  if (paired.length > 0) {
    console.log(
      `\nPaired differences per deck vs ${engines[0]!.name} (engine − reference; decks both played without an engine failure; 95 % CI from Student's t, df = n − 1):`,
    );
    for (const p of paired) {
      const c = p.scored;
      console.log(
        `  ${p.engine}: cards scored ${sgn(c.meanDiff)} per game (SE ${f2(c.se)}, 95 % CI ${sgn(c.ci95[0])} … ${sgn(c.ci95[1])}) · median ${sgn(c.medianDiff, 1)} · more cards on ${pct(c.more)} of decks, same ${pct(c.same)}, fewer ${pct(c.fewer)} · n ${p.decks}`,
      );
      console.log(
        `  ${' '.repeat(p.engine.length)}  stranded ${sgn(p.stranded.meanDiff)} (SE ${f2(p.stranded.se)}) · held ${sgn(p.held.meanDiff)} (SE ${f2(p.held.se)}) · busted ${sgn(p.busted.meanDiff)} (SE ${f2(p.busted.se)}) · score ${sgn(p.score.meanDiff, 1)} (SE ${f1(p.score.se)})`,
      );
    }
  }
  if (jsonOut) console.log(`\nJSON → ${jsonOut}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`cardFlowReport: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}
