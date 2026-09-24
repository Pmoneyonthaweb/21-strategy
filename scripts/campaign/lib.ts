/**
 * ENGINE-IMPROVEMENT CAMPAIGN – shared machinery: configuration, checkpoint, deck batches, runs, statistics.
 *
 * Everything the campaign decides is recorded in sim-results/campaign/checkpoint.json, so a stopped campaign resumes
 * where it stopped (`npx tsx scripts/campaign/campaign.ts status`). Simulated games never touch the app's personal
 * game history: they live in these files and in the exported ZIP only.
 */
import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import { RECORD_FIELDS, RECORD_SIZE } from '../../src/engine/simulator';
import { rulesVersion } from '../../src/config/gameRules';
import { runParallel } from '../simulate';
import { engineSpec, REAL_RULES } from '../engines';

export const CAMPAIGN_DIR = 'sim-results/campaign';
export const CHECKPOINT = join(CAMPAIGN_DIR, 'checkpoint.json');

// ---------------------------------------------------------------------------------------------------------------
// Configuration (the brief's parameter table – every value configurable, the effective values recorded)
// ---------------------------------------------------------------------------------------------------------------

export interface CampaignConfig {
  readonly minMean: number;
  readonly stretchMean: number;
  /** Share of games with zero busts the campaign aims for (a target, reported; the promotion rule is "not below baseline"). */
  readonly zeroBustTarget: number;
  /** Decision latency limit: 95th percentile per decision, ms (idle endgame pre-solve excluded, see simulator.ts). */
  readonly latencyP95MaxMs: number;
  readonly baselineGames: number;
  readonly devGamesPerRound: number;
  readonly validationGames: number;
  readonly finalGames: number;
  readonly maxRounds: number;
  /** Stop after this many consecutive completed rounds without an accepted improvement. */
  readonly plateauRounds: number;
  readonly budgetHours: number;
  /** Wall-clock reserved for the final evaluation + export; no round starts that would eat into it. */
  readonly finalReserveMinutes: number;
  readonly threads: number;
  readonly bootstrapResamples: number;
  readonly bootstrapSeed: number;
  /** The frozen current strategy (benchmark engine name – see scripts/engines.ts). */
  readonly baselineEngine: string;
  /** Master seeds of the deck batches. The final one is fixed here, but its decks are generated only after the freeze. */
  readonly seeds: { readonly baseline: number; readonly validation: number; readonly devBase: number; readonly final: number };
}

export const DEFAULT_CONFIG: CampaignConfig = {
  minMean: 8750,
  stretchMean: 9500,
  zeroBustTarget: 0.95,
  latencyP95MaxMs: 1000,
  baselineGames: 1000,
  devGamesPerRound: 1000,
  validationGames: 1000,
  finalGames: 1000,
  maxRounds: 10,
  plateauRounds: 3,
  budgetHours: 6,
  finalReserveMinutes: 45,
  threads: 7,
  bootstrapResamples: 10_000,
  bootstrapSeed: 20_260_924,
  baselineEngine: 'p4',
  // deck i of a batch uses seed splitmix32(master + i): master seeds are spaced 1,000,000 apart so batches never share one
  seeds: { baseline: 924_000_000, validation: 925_000_000, devBase: 926_000_000, final: 940_000_000 },
};

// ---------------------------------------------------------------------------------------------------------------
// Checkpoint
// ---------------------------------------------------------------------------------------------------------------

export interface BatchInfo {
  readonly name: string;
  readonly file: string;
  readonly masterSeed: number;
  readonly count: number;
  readonly setHash: string;
}

export interface RunInfo {
  readonly engine: string;
  readonly batch: string;
  readonly file: string;
  readonly seconds: number;
  readonly source: Provenance;
  /** Content hash of every file that decides moves (see `engineCodeHash`) when the run started. */
  readonly codeHash?: string;
  readonly specHash?: string;
}

export interface RoundLog {
  readonly round: number;
  /** Wall-clock seconds of the runs this round had to play (runs reused from earlier rounds excluded). */
  readonly seconds?: number;
  /** True for a round that was started, interrupted and then abandoned for another candidate. */
  readonly abandoned?: boolean;
  readonly candidate: string;
  readonly hypothesis: string;
  readonly change: string;
  readonly devBatch: string;
  readonly against: string;
  readonly results: unknown;
  readonly promoted: boolean;
  readonly reasons: readonly string[];
  readonly finishedAt: string;
}

export interface Checkpoint {
  readonly version: 1;
  readonly createdAt: string;
  /** Campaign wall clock (ms since epoch) when the budget clock started. */
  clockStartMs: number;
  config: CampaignConfig;
  provenance: Provenance;
  baseline: { engine: string; spec: unknown; rulesVersion: string };
  batches: Record<string, BatchInfo>;
  runs: Record<string, RunInfo>;
  rounds: RoundLog[];
  currentBest: string;
  /** Consecutive completed rounds without an accepted improvement. */
  plateau: number;
  /** The frozen candidate, pinned to the engine code and definition it was frozen under (the final refuses anything else). */
  frozen: { engine: string; frozenAt: string; reason: string; promoted: boolean; codeHash?: string; specHash?: string } | null;
  /** The round being played right now, with the fingerprint of the candidate it was started with (cleared when logged). */
  inProgress?: { round: number; candidate: string; startedAt: string; code?: string; spec?: string } | null;
  final: unknown;
  stopReason: string | null;
  notes: string[];
}

export function loadCheckpoint(): Checkpoint | null {
  return existsSync(CHECKPOINT) ? (JSON.parse(readFileSync(CHECKPOINT, 'utf8')) as Checkpoint) : null;
}

export function saveCheckpoint(cp: Checkpoint): void {
  mkdirSync(CAMPAIGN_DIR, { recursive: true });
  writeFileSync(CHECKPOINT, JSON.stringify(cp, null, 2));
}

export function elapsedMinutes(cp: Checkpoint): number {
  return (Date.now() - cp.clockStartMs) / 60_000;
}

export function remainingMinutes(cp: Checkpoint): number {
  return cp.config.budgetHours * 60 - elapsedMinutes(cp);
}

// ---------------------------------------------------------------------------------------------------------------
// Provenance
// ---------------------------------------------------------------------------------------------------------------

export interface Provenance {
  readonly commit: string;
  /** SHA-256 of `git diff HEAD` (uncommitted source changes at run time), null when clean. */
  readonly workingTreeDiff: string | null;
  readonly rulesVersion: string;
  /** Content hashes (see engineCodeHash / toolCodeHash); absent in runs made before 2026-09-24 15:40 UTC. */
  readonly engineCode?: string;
  readonly toolCode?: string;
  readonly node: string;
  readonly machine: string;
  readonly at: string;
}

/** Files whose contents decide the engine's moves (and the simulator that plays them). */
const ENGINE_CODE_ROOTS = ['src/engine', 'src/config', 'src/strategies', 'src/types', 'scripts/engines.ts', 'scripts/simulate.ts'];
/** Files that decide how a run is measured and judged (the campaign tooling – untracked files included). */
const TOOL_CODE_ROOTS = ['scripts/campaign'];

function contentHash(roots: readonly string[]): string {
  const files: string[] = [];
  const walk = (p: string): void => {
    if (!existsSync(p)) return;
    if (statSync(p).isDirectory()) for (const e of readdirSync(p).sort()) walk(join(p, e));
    else if (/\.(ts|tsx|js|json)$/.test(p)) files.push(p);
  };
  for (const r of roots) walk(r);
  const h = createHash('sha256');
  for (const f of files) h.update(f).update('\0').update(readFileSync(f)).update('\0');
  return h.digest('hex');
}

/** SHA-256 over the contents of every engine-code file (tracked or not) – what a run's moves depend on. */
export const engineCodeHash = (): string => contentHash(ENGINE_CODE_ROOTS);
/** SHA-256 over the campaign tooling (measurement and decision code). */
export const toolCodeHash = (): string => contentHash(TOOL_CODE_ROOTS);

/** What identifies an engine configuration: label, policy, model name and every search parameter. */
export function specHash(engine: string): string {
  const spec = engineSpec(engine);
  const model = spec.model as { name?: string; version?: string } | undefined;
  return sha256(JSON.stringify({ label: spec.label, policy: spec.policy, model: model ? `${model.name ?? ''}|${model.version ?? ''}` : null, search: spec.search ?? null, dynamic: spec.dynamic ? true : null }, (_k, v) => (v === Infinity ? 'Infinity' : v)));
}

export function provenance(): Provenance {
  const sh = (cmd: string) => {
    try {
      return execSync(cmd, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).trim();
    } catch {
      return '';
    }
  };
  const diff = sh('git diff HEAD -- src scripts');
  return {
    commit: sh('git rev-parse HEAD') || 'unknown',
    workingTreeDiff: diff ? sha256(diff) : null,
    rulesVersion: rulesVersion(REAL_RULES),
    engineCode: engineCodeHash(),
    toolCode: toolCodeHash(),
    node: process.version,
    machine: `${cpus()[0]?.model ?? 'cpu'} · ${cpus().length} cores · ${Math.round(totalmem() / 2 ** 30)} GB · ${process.platform}`,
    at: new Date().toISOString(),
  };
}

export const sha256 = (x: string) => createHash('sha256').update(x).digest('hex');

// ---------------------------------------------------------------------------------------------------------------
// Deck batches: xoshiro128** seeded splitmix32(masterSeed + i), Fisher–Yates without modulo bias, 52 identities
// (the same generator as scripts/genSafeDecks.ts, with the master seed as a parameter)
// ---------------------------------------------------------------------------------------------------------------

function splitmix32(x: number): number {
  let z = (x + 0x9e3779b9) >>> 0;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
  return (z ^ (z >>> 16)) >>> 0;
}

function xoshiro128ss(seed: number): () => number {
  let a = splitmix32(seed),
    b = splitmix32(a),
    c = splitmix32(b),
    d = splitmix32(c);
  if ((a | b | c | d) === 0) a = 1;
  return () => {
    const result = Math.imul(((Math.imul(b, 5) << 7) | (Math.imul(b, 5) >>> 25)) >>> 0, 9) >>> 0;
    const t = (b << 9) >>> 0;
    c ^= a;
    d ^= b;
    b ^= c;
    a ^= d;
    c ^= t;
    d = ((d << 11) | (d >>> 21)) >>> 0;
    return result >>> 0;
  };
}

function unbiased(next: () => number, k: number): number {
  const limit = Math.floor(4294967296 / k) * k;
  for (;;) {
    const u = next();
    if (u < limit) return u % k;
  }
}

const FACES = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUITS = ['S', 'H', 'D', 'C'];
const rankOf = (face: string) => (face === 'A' ? 0 : face === '10' || face === 'J' || face === 'Q' || face === 'K' ? 9 : Number(face) - 1);

export interface Deck {
  readonly index: number;
  readonly seed: number;
  readonly cards: string[];
  readonly ranks: number[];
  readonly sha256: string;
}

export function generateDeck(masterSeed: number, index: number): Deck {
  const seed = splitmix32((masterSeed + index) >>> 0);
  const next = xoshiro128ss(seed);
  const cards: string[] = [];
  for (const f of FACES) for (const s of SUITS) cards.push(`${f}${s}`);
  for (let i = cards.length - 1; i > 0; i--) {
    const j = unbiased(next, i + 1);
    const t = cards[i]!;
    cards[i] = cards[j]!;
    cards[j] = t;
  }
  return { index, seed, cards, ranks: cards.map((c) => rankOf(c.slice(0, -1))), sha256: sha256(cards.join(',')) };
}

export interface DeckBatch {
  readonly name: string;
  readonly masterSeed: number;
  readonly setHash: string;
  readonly decks: Deck[];
}

/** Generate (or load) a batch; refuses a batch sharing a rank order with any other campaign batch. */
export function ensureBatch(cp: Checkpoint, name: string, masterSeed: number, count: number): DeckBatch {
  const file = join(CAMPAIGN_DIR, 'decks', `${name}.json`);
  if (cp.batches[name] && existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')) as DeckBatch;
  const decks = Array.from({ length: count }, (_, i) => generateDeck(masterSeed, i));
  const setHash = sha256(decks.map((d) => d.sha256).join(''));
  // checks: 52 distinct cards, the rule's rank counts, distinct orders, no overlap with the other campaign batches
  const problems: string[] = [];
  const composition = REAL_RULES.deckComposition.join();
  for (const d of decks) {
    if (new Set(d.cards).size !== 52) problems.push(`${name} deck ${d.index}: not 52 distinct cards`);
    const counts = new Array(10).fill(0);
    for (const r of d.ranks) counts[r]++;
    if (counts.join() !== composition) problems.push(`${name} deck ${d.index}: rank counts differ from the rules`);
  }
  const keys = new Set(decks.map((d) => d.ranks.join('')));
  if (keys.size !== count) problems.push(`${name}: two decks share a rank order`);
  for (const other of Object.values(cp.batches)) {
    const o = JSON.parse(readFileSync(other.file, 'utf8')) as DeckBatch;
    for (const d of o.decks) if (keys.has(d.ranks.join(''))) problems.push(`${name} shares a rank order with ${other.name} deck ${d.index}`);
  }
  if (problems.length) throw new Error(`deck batch ${name} failed its checks: ${problems.slice(0, 5).join('; ')}`);
  const batch: DeckBatch = { name, masterSeed, setHash, decks };
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(batch));
  cp.batches[name] = { name, file, masterSeed, count, setHash };
  saveCheckpoint(cp);
  return batch;
}

// ---------------------------------------------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------------------------------------------

export interface GameRow {
  readonly score: number;
  readonly busts: number;
  readonly holds: number;
  readonly cards: number;
  readonly completed: boolean;
  readonly perfect: boolean;
  readonly avoidableBusts: number;
  readonly unavoidableBusts: number;
  readonly firstBustCard: number;
  /** Sum of this game's decision latencies (ms, idle endgame pre-solve excluded). */
  readonly computeMs: number;
  readonly maxLatencyMs: number;
  readonly fallbacks: number;
  readonly failed: boolean;
  readonly reason: 'DECK_COMPLETE' | 'OUT_OF_LIVES' | 'ENGINE_FAILED';
}

export interface RunResult {
  readonly engine: string;
  readonly label: string;
  readonly batch: string;
  readonly batchHash: string;
  readonly spec: unknown;
  readonly seconds: number;
  readonly threads: number;
  readonly source: Provenance;
  readonly games: GameRow[];
  /** Every decision's latency in ms (idle endgame pre-solve excluded), game order. */
  readonly latencyMs: number[];
  readonly moves: number[][] | null;
  /** Engine-code hash when the run STARTED (the workers load the code then) and the spec hash. */
  readonly codeHash?: string;
  readonly specHash?: string;
  /** Later engine-code hashes under which a full re-run reproduced every game exactly (`recheck`). */
  readonly equivalentCode?: string[];
}

export function runFile(engine: string, batch: string): string {
  return join(CAMPAIGN_DIR, 'runs', `${safeName(engine)}__${batch}.json`);
}

const safeName = (s: string) => s.replace(/[^A-Za-z0-9._=-]+/g, '_');

export function loadRun(cp: Checkpoint, engine: string, batch: string): RunResult | null {
  const info = cp.runs[`${engine}@${batch}`];
  if (!info || !existsSync(info.file)) return null;
  return JSON.parse(readFileSync(info.file, 'utf8')) as RunResult;
}

/** Plays `engine` on every deck of `batch` (resumable: a finished run is loaded, not replayed). */
/** Why a saved run may not be reused under the current code / engine definition (null: it may). */
export function staleReason(run: RunResult, engine: string): string | null {
  const spec = specHash(engine);
  if (run.specHash && run.specHash !== spec) return `the definition of "${engine}" changed since this run was made`;
  const code = engineCodeHash();
  const accepted = [run.codeHash, ...(run.equivalentCode ?? [])].filter(Boolean);
  if (accepted.length === 0) return 'the run predates code fingerprints';
  if (!accepted.includes(code)) return 'the engine code changed since this run was made';
  return null;
}

export async function ensureRun(cp: Checkpoint, engine: string, batch: DeckBatch, captureMoves = false): Promise<RunResult> {
  const existing = loadRun(cp, engine, batch.name);
  if (existing && (!captureMoves || existing.moves)) {
    const stale = staleReason(existing, engine);
    if (stale) throw new Error(`saved run ${engine}@${batch.name} cannot be reused: ${stale}. Re-run it with \`campaign.ts recheck --engine ${engine} --batch ${batch.name}\` (it keeps the run only if every game is reproduced).`);
    return existing;
  }
  return playRun(cp, engine, batch, captureMoves);
}

/** Plays `engine` on every deck of `batch` NOW (no reuse) and saves the run. */
export async function playRun(cp: Checkpoint, engine: string, batch: DeckBatch, captureMoves = false, save = true): Promise<RunResult> {
  const spec = engineSpec(engine);
  const codeBefore = engineCodeHash();
  const specH = specHash(engine);
  const t0 = performance.now();
  const acc = await runParallel(
    { games: batch.decks.length, seed: 0, startIndex: 0, rules: REAL_RULES, keepRecords: true, captureMoves, decks: batch.decks.map((d) => d.ranks), ...spec },
    cp.config.threads,
  );
  const seconds = (performance.now() - t0) / 1000;
  if (!acc.records) throw new Error('run returned no per-game records');
  const f = (name: string) => RECORD_FIELDS.indexOf(name as (typeof RECORD_FIELDS)[number]);
  const games: GameRow[] = [];
  const latencyMs = acc.latencyUs.map((us) => us / 1000);
  let cursor = 0;
  for (let g = 0; g < acc.games; g++) {
    const o = g * RECORD_SIZE;
    const r = (name: string) => acc.records![o + f(name)]!;
    const cards = r('cards');
    const slice = latencyMs.slice(cursor, cursor + cards);
    cursor += cards;
    const failed = r('failed') === 1;
    const completed = r('completed') === 1;
    games.push({
      score: r('score'),
      busts: r('busts'),
      holds: r('holds'),
      cards,
      completed,
      perfect: r('perfect') === 1,
      avoidableBusts: r('avoidableBusts'),
      unavoidableBusts: r('unavoidableBusts'),
      firstBustCard: r('firstBustCard'),
      computeMs: slice.reduce((a, b) => a + b, 0),
      maxLatencyMs: slice.length ? Math.max(...slice) : 0,
      fallbacks: r('fallbacks'),
      failed,
      reason: failed ? 'ENGINE_FAILED' : completed ? 'DECK_COMPLETE' : 'OUT_OF_LIVES',
    });
  }
  if (cursor !== latencyMs.length) throw new Error(`latency samples (${latencyMs.length}) do not match the cards played (${cursor})`);
  if (acc.moves && acc.moves.length !== acc.games) throw new Error(`captured moves (${acc.moves.length}) do not match the games (${acc.games})`);
  if (engineCodeHash() !== codeBefore) throw new Error(`engine code changed while ${engine}@${batch.name} was running – the run is discarded`);
  const result: RunResult = {
    engine,
    label: spec.label,
    batch: batch.name,
    batchHash: batch.setHash,
    spec: spec.search ?? null,
    seconds,
    threads: cp.config.threads,
    source: provenance(),
    games,
    latencyMs,
    moves: acc.moves,
    codeHash: codeBefore,
    specHash: specH,
  };
  if (!save) return result; // a reproduction: compared, never stored
  const file = runFile(engine, batch.name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(result));
  cp.runs[`${engine}@${batch.name}`] = { engine, batch: batch.name, file, seconds, source: result.source, codeHash: codeBefore, specHash: specH };
  saveCheckpoint(cp);
  return result;
}

// ---------------------------------------------------------------------------------------------------------------
// Statistics – whole games are the unit of resampling (cards within a game are not independent)
// ---------------------------------------------------------------------------------------------------------------

function rng(seed: number): () => number {
  const next = xoshiro128ss(seed >>> 0);
  return () => next() / 4294967296;
}

export function mean(xs: readonly number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;
}

/** Percentile, linear interpolation between order statistics (type 7). */
export function percentile(xs: readonly number[], p: number): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const h = (s.length - 1) * p;
  const lo = Math.floor(h);
  return s[lo]! + (h - lo) * ((s[Math.min(lo + 1, s.length - 1)] ?? s[lo]!) - s[lo]!);
}

/** Two-sided percentile bootstrap CI of a statistic of whole games. */
export function bootstrapCI(values: readonly number[], stat: (xs: number[]) => number, resamples: number, seed: number, level = 0.95): [number, number] {
  const r = rng(seed);
  const n = values.length;
  const out: number[] = [];
  const buf = new Array<number>(n);
  for (let b = 0; b < resamples; b++) {
    for (let i = 0; i < n; i++) buf[i] = values[Math.floor(r() * n)]!;
    out.push(stat(buf));
  }
  out.sort((a, b) => a - b);
  const a = (1 - level) / 2;
  return [out[Math.floor(a * resamples)]!, out[Math.min(resamples - 1, Math.floor((1 - a) * resamples))]!];
}

export interface Summary {
  readonly games: number;
  readonly failed: number;
  readonly mean: number;
  readonly meanCI: [number, number];
  readonly median: number;
  readonly p10: number;
  readonly p90: number;
  readonly zeroBustShare: number;
  readonly zeroBustCI: [number, number];
  readonly meanBusts: number;
  readonly atLeastMin: number;
  readonly atLeastStretch: number;
  readonly avoidableBusts: number;
  readonly forcedBusts: number;
  readonly fallbacks: number;
  readonly latency: { readonly p50: number; readonly p95: number; readonly p99: number; readonly max: number };
}

export function summarise(cfg: CampaignConfig, games: readonly GameRow[], latencyMs: readonly number[]): Summary {
  const scores = games.map((g) => g.score);
  const zero = games.map((g) => (g.busts === 0 && !g.failed ? 1 : 0));
  return {
    games: games.length,
    failed: games.filter((g) => g.failed).length,
    mean: mean(scores),
    meanCI: bootstrapCI(scores, mean, cfg.bootstrapResamples, cfg.bootstrapSeed),
    median: percentile(scores, 0.5),
    p10: percentile(scores, 0.1),
    p90: percentile(scores, 0.9),
    zeroBustShare: mean(zero),
    zeroBustCI: bootstrapCI(zero, mean, cfg.bootstrapResamples, cfg.bootstrapSeed + 1),
    meanBusts: mean(games.map((g) => g.busts)),
    atLeastMin: mean(scores.map((s) => (s >= cfg.minMean ? 1 : 0))),
    atLeastStretch: mean(scores.map((s) => (s >= cfg.stretchMean ? 1 : 0))),
    avoidableBusts: games.reduce((a, g) => a + g.avoidableBusts, 0),
    forcedBusts: games.reduce((a, g) => a + g.unavoidableBusts, 0),
    fallbacks: games.reduce((a, g) => a + g.fallbacks, 0),
    latency: { p50: percentile(latencyMs, 0.5), p95: percentile(latencyMs, 0.95), p99: percentile(latencyMs, 0.99), max: latencyMs.length ? Math.max(...latencyMs) : NaN },
  };
}

export interface Paired {
  readonly games: number;
  readonly meanDiff: number;
  readonly ci: [number, number];
  readonly wins: number;
  readonly ties: number;
  readonly losses: number;
}

/** Paired whole-game differences a − b on the same decks. */
export function paired(cfg: CampaignConfig, a: readonly GameRow[], b: readonly GameRow[], seedOffset = 0): Paired {
  if (a.length !== b.length) throw new Error('paired comparison needs the same decks');
  const d = a.map((g, i) => g.score - b[i]!.score);
  return {
    games: d.length,
    meanDiff: mean(d),
    ci: bootstrapCI(d, mean, cfg.bootstrapResamples, cfg.bootstrapSeed + 17 + seedOffset),
    wins: d.filter((x) => x > 0).length,
    ties: d.filter((x) => x === 0).length,
    losses: d.filter((x) => x < 0).length,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------------------------------------------

export const f0 = (x: number) => (Number.isFinite(x) ? Math.round(x).toLocaleString('en-US') : '–');
export const f1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : '–');
export const pct = (x: number) => (Number.isFinite(x) ? `${(x * 100).toFixed(1)} %` : '–');
export const sgn = (x: number) => (x >= 0 ? `+${x.toFixed(1)}` : x.toFixed(1));
export const ms = (x: number) => (Number.isFinite(x) ? (x < 10 ? x.toFixed(2) : x.toFixed(0)) : '–');
