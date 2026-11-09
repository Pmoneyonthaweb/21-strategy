/**
 * Automated discovery campaign.
 *
 * One bounded cycle:
 *   diagnose saved discovery decisions -> seed generation 1 -> screen on the
 *   development role -> select the measured winner -> refine generation 2 from
 *   that result -> screen again -> validate the best candidate on a disjoint
 *   validation role -> (only if it passes) open the untouched confirmation role.
 *
 * Design constraints:
 *   - every candidate is a declarative genome from `genome.ts`; the search space
 *     is finite and each parameter is bounded;
 *   - candidates run through the existing shard runner and checkpoints, so a
 *     resume cannot duplicate or lose completed deck pairs;
 *   - state is written atomically after every transition and carries the source
 *     identity, config hash, RNG counter and every job result;
 *   - the budget is checked before each job; games and search nodes are counted
 *     from the checkpoints, not estimated;
 *   - selection is predeclared, validation is used once, confirmation is opened
 *     only for a validated finalist with an alpha that accounts for the number
 *     of candidates screened.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { rulesVersion } from '../../../src/config/gameRules';
import { createRng } from '../../../src/engine/cards';
import { finalAlpha, paired, quantile } from '../../stats';
import { BASELINE } from '../candidates';
import { ROLE_SEEDS, type DeckRole } from '../decks';
import { defaultSet, loadRun, type ArmScore, type ExperimentPlan, type PairRecord } from '../experiment';
import { hash, hashFileList, IDENTITY_VERSION, REPO_ROOT, sourceIdentity } from '../hash';
import { playDeck } from '../play';
import { extractDecisionFeatures, summarizeDiagnosis, type DiagnosisSummary } from './features';
import {
  makeGenome,
  PARAM_BOUNDS,
  refineGeneration,
  seedGeneration,
  SWITCH_PARAMS,
  toSpec,
  type Genome,
} from './genome';

export type Phase = 'screen' | 'refine' | 'validate' | 'confirm' | 'done';
export type CampaignStatus = 'initializing' | 'running' | 'stopped' | 'budget-exhausted' | 'complete' | 'champion';

export interface DiscoveryConfig {
  readonly id: string;
  readonly seed: number;
  /** Continue generating until maxGenerations or the budget binds. */
  readonly continuous: boolean;
  readonly maxGenerations: number;
  readonly population: number;
  readonly diagnosisDecks: number;
  readonly screenPairs: number;
  readonly screenShards: number;
  readonly validationPairs: number;
  readonly validationShards: number;
  readonly confirmationPairs: number;
  readonly confirmationShards: number;
  /**
   * Hard resource limits, checked before every job. Games and nodes are counted
   * from completed checkpoints; wall clock runs from campaign creation; storage
   * is measured on disk. `maxWallClockMs` and `maxStoredBytes` are optional so
   * historical campaign configs remain readable.
   */
  readonly budget: {
    readonly maxGames: number;
    readonly maxSearchNodes: number;
    readonly maxWallClockMs?: number;
    readonly maxStoredBytes?: number;
  };
  /** Generations without a new best screen before a progress warning is recorded. */
  readonly stagnationWindow?: number;
  readonly selection: { readonly advance: number };
  readonly validationGate: {
    readonly minGain: number;
    readonly maxP10Loss: number;
    readonly maxBelow6000Increase: number;
    readonly alpha: number;
  };
  readonly confirmationGate: { readonly minGain: number; readonly alpha: number };
}

export interface JobResult {
  readonly key: string;
  readonly genomeId: string;
  readonly genomeHash: string;
  readonly generation: number;
  readonly phase: 'screen' | 'validate' | 'confirm';
  readonly role: DeckRole;
  readonly pairs: number;
  readonly shards: number;
  readonly alpha: number;
  readonly complete: boolean;
  readonly completedPairs: number;
  readonly baseMean: number;
  readonly candMean: number;
  readonly mean: number;
  readonly ci: readonly [number, number];
  readonly sd: number;
  readonly baseP10: number;
  readonly candP10: number;
  readonly p10Loss: number;
  readonly below6000Increase: number;
  readonly baseBustRate: number;
  readonly candBustRate: number;
  readonly basePerfect: number;
  readonly candPerfect: number;
  readonly games: number;
  readonly nodes: number;
  readonly ms: number;
  readonly gainPer1000Games: number;
  readonly gainPerMillionNodes: number;
  readonly startedAt: string;
  readonly finishedAt: string;
}

export interface JobSpec {
  readonly key: string;
  readonly genome: Genome;
  readonly phase: JobResult['phase'];
  readonly role: DeckRole;
  readonly pairs: number;
  readonly shards: number;
  readonly generation: number;
  readonly alpha: number;
}

/** Runs one screen/validate/confirm job; injectable only for deterministic fixtures. */
export type JobRunner = (outDir: string, state: CampaignState, job: JobSpec) => JobResult | null;

export interface CampaignDeps {
  readonly runJob?: JobRunner;
  readonly diagnose?: (state: CampaignState, outDir: string) => DiagnosisSummary;
}

export interface GenerationRecord {
  readonly index: number;
  readonly createdAt: string;
  readonly genomes: readonly Genome[];
  readonly derivation?: {
    readonly parentId: string;
    readonly parentMean: number;
    readonly parentCi: readonly [number, number];
    readonly reason: string;
    readonly childIds: readonly string[];
  };
  readonly ranking?: readonly {
    readonly genomeId: string;
    readonly mean: number;
    readonly ci: readonly [number, number];
    readonly guardrailsPass: boolean;
  }[];
  readonly winnerId?: string;
  readonly note?: string;
}

export interface ProgressState {
  bestScreenMean: number | null;
  bestGenomeId?: string;
  bestGeneration?: number;
  lastImprovementGeneration: number;
  stagnantGenerations: number;
  noPositiveScreenGenerations: number;
  /** Genomes proposed by mutation that duplicated an already-seen genome. */
  duplicateCandidates: number;
  families: Record<string, number>;
  warning?: string;
  updatedAt: string;
}

export interface CampaignState {
  readonly schema: 'decision-lab-discovery-v1';
  readonly id: string;
  readonly config: DiscoveryConfig;
  readonly configHash: string;
  readonly createdAt: string;
  updatedAt: string;
  status: CampaignStatus;
  phase: Phase;
  readonly identity: {
    readonly sourceHash: string;
    readonly rulesVersion: string;
    readonly identityVersion: number;
    /** Content hash of the discovery machinery itself (not part of the policy identity). */
    readonly discoveryHash: string;
  };
  mutationCounter: number;
  nextSeq: number;
  diagnosis?: { readonly path: string; readonly summary: DiagnosisSummary };
  generations: GenerationRecord[];
  jobs: Record<string, JobResult>;
  spent: { games: number; nodes: number; ms: number };
  progress?: ProgressState;
  stopReason?: string;
  champion?: {
    readonly genomeId: string;
    readonly artifactPath: string;
    readonly validation: JobResult;
    readonly confirmation: JobResult;
  };
  events: { readonly at: string; readonly message: string }[];
}

const STATE = 'campaign.json';
/**
 * Durable stop request. The status field alone is not enough: a running
 * campaign holds an in-memory copy and would overwrite it on its next
 * checkpoint. The marker is checked between jobs and between generations.
 */
const STOP_MARKER = 'STOP';

function now(): string {
  return new Date().toISOString();
}

function writeJson(path: string, value: unknown): void {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  renameSync(tmp, path);
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

export function loadConfig(path: string): DiscoveryConfig {
  const raw = readJson<DiscoveryConfig>(path);
  const int = (x: unknown): x is number => Number.isInteger(x) && (x as number) > 0;
  if (!raw || typeof raw.id !== 'string' || !/^[a-z0-9][a-z0-9-]{2,63}$/.test(raw.id)) throw new Error('config: invalid id');
  if (!int(raw.seed)) throw new Error('config: invalid seed');
  if (!int(raw.maxGenerations) || raw.maxGenerations > 5000) throw new Error('config: maxGenerations must be 1..5000');
  if (!int(raw.population) || raw.population < 2 || raw.population > 6) throw new Error('config: population must be 2..6');
  if (!int(raw.diagnosisDecks) || raw.diagnosisDecks > 200) throw new Error('config: diagnosisDecks');
  for (const [name, v] of [
    ['screenPairs', raw.screenPairs],
    ['screenShards', raw.screenShards],
    ['validationPairs', raw.validationPairs],
    ['validationShards', raw.validationShards],
    ['confirmationPairs', raw.confirmationPairs],
    ['confirmationShards', raw.confirmationShards],
  ] as const) {
    if (!int(v)) throw new Error(`config: ${name}`);
  }
  if (raw.screenPairs < 8 || raw.validationPairs < 20 || raw.confirmationPairs < 40) throw new Error('config: sample too small');
  for (const s of [raw.screenShards, raw.validationShards, raw.confirmationShards]) {
    if (s > 8) throw new Error('config: at most 8 shards');
  }
  if (!int(raw.budget?.maxGames) || !int(raw.budget?.maxSearchNodes)) throw new Error('config: budget');
  for (const [name, v] of [
    ['budget.maxWallClockMs', raw.budget?.maxWallClockMs],
    ['budget.maxStoredBytes', raw.budget?.maxStoredBytes],
    ['stagnationWindow', raw.stagnationWindow],
  ] as const) {
    if (v !== undefined && !int(v)) throw new Error(`config: ${name}`);
  }
  if (!int(raw.selection?.advance)) throw new Error('config: selection.advance');
  const g = raw.validationGate;
  if (!g || typeof g.minGain !== 'number' || g.maxP10Loss < 0 || g.maxBelow6000Increase < 0) throw new Error('config: validationGate');
  if (!(g.alpha > 0 && g.alpha < 1)) throw new Error('config: validation alpha');
  if (!raw.confirmationGate || !(raw.confirmationGate.alpha > 0 && raw.confirmationGate.alpha < 1)) {
    throw new Error('config: confirmationGate');
  }
  return Object.freeze({ ...raw, budget: Object.freeze({ ...raw.budget }), selection: Object.freeze({ ...raw.selection }),
    validationGate: Object.freeze({ ...g }), confirmationGate: Object.freeze({ ...raw.confirmationGate }) });
}

export function configHash(config: DiscoveryConfig): string {
  return hash(config);
}

/**
 * Files whose content changes what a campaign *generates or selects*, as opposed
 * to how a candidate plays. A resume must reject changes here too, otherwise two
 * protocols could be silently merged even though every game was self-consistent.
 *
 * `play.ts`, `experiment.ts`, `policy.ts`, `candidates.ts`, the engine and the
 * models are already inside `sourceIdentity`.
 */
const DISCOVERY_IDENTITY_FILES = [
  'lab/stats.ts',
  'lab/research/decks.ts',
  'lab/research/discovery/features.ts',
  'lab/research/discovery/genome.ts',
  'lab/research/discovery/campaign.ts',
  'lab/research/discovery/cli.ts',
];

function discoveryIdentityHash(): string {
  return createHash('sha256')
    .update(
      hashFileList(
        DISCOVERY_IDENTITY_FILES.map((path) => ({
          path,
          sha256: createHash('sha256').update(readFileSync(join(REPO_ROOT, path))).digest('hex'),
        })),
      ),
    )
    .digest('hex');
}

function campaignIdentity(): CampaignState['identity'] {
  return {
    sourceHash: sourceIdentity(IDENTITY_VERSION).filesHash,
    rulesVersion: rulesVersion(),
    identityVersion: IDENTITY_VERSION,
    discoveryHash: discoveryIdentityHash(),
  };
}

export function statePath(outDir: string): string {
  return join(outDir, STATE);
}

export function loadState(outDir: string): CampaignState {
  const path = statePath(outDir);
  if (!existsSync(path)) throw new Error(`No campaign state at ${path}; run discover-start first`);
  return readJson<CampaignState>(path);
}

export function saveState(outDir: string, state: CampaignState): void {
  writeJson(statePath(outDir), { ...state, updatedAt: now() });
  writeHeartbeat(outDir, state);
}

function initialProgress(): ProgressState {
  return {
    bestScreenMean: null,
    lastImprovementGeneration: 0,
    stagnantGenerations: 0,
    noPositiveScreenGenerations: 0,
    duplicateCandidates: 0,
    families: {},
    updatedAt: now(),
  };
}

function ensureProgress(state: CampaignState): ProgressState {
  if (!state.progress) state.progress = initialProgress();
  return state.progress;
}

export function wallClockMs(state: CampaignState): number {
  const started = Date.parse(state.createdAt);
  return Number.isFinite(started) ? Math.max(0, Date.now() - started) : 0;
}

/** Recursive byte count; a concurrent atomic rename may remove a path mid-walk. */
export function directoryBytes(dir: string): number {
  let total = 0;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    try {
      if (entry.isDirectory()) total += directoryBytes(path);
      else if (entry.isFile()) total += statSync(path).size;
    } catch {
      // raced with a rename/delete; the next checkpoint will measure again
    }
  }
  return total;
}

const storageCache = new Map<string, { at: number; bytes: number }>();

/** Cached storage measurement so heartbeats do not rescan thousands of files. */
export function storedBytes(outDir: string, maxAgeMs = 15_000): number {
  const hit = storageCache.get(outDir);
  const at = Date.now();
  if (hit && at - hit.at < maxAgeMs) return hit.bytes;
  const bytes = directoryBytes(outDir);
  storageCache.set(outDir, { at, bytes });
  return bytes;
}

function heartbeatPath(outDir: string): string {
  return join(outDir, 'heartbeat.json');
}

/** Written on every state transition; the supervisor and operators poll it. */
export function writeHeartbeat(outDir: string, state: CampaignState): void {
  const best = bestScreen(state);
  const cpu = process.cpuUsage();
  writeJson(heartbeatPath(outDir), {
    schema: 'decision-lab-discovery-heartbeat-v1',
    campaignId: state.id,
    pid: process.pid,
    host: hostname(),
    updatedAt: now(),
    startedAt: state.createdAt,
    status: state.status,
    phase: state.phase,
    generation: state.generations.length,
    maxGenerations: state.config.maxGenerations,
    spent: state.spent,
    wallClockMs: wallClockMs(state),
    maxWallClockMs: state.config.budget.maxWallClockMs ?? null,
    storageBytes: storedBytes(outDir),
    maxStoredBytes: state.config.budget.maxStoredBytes ?? null,
    bestScreen: best
      ? { genomeId: best.genomeId, mean: best.mean, ci: best.ci, generation: best.generation }
      : null,
    champion: state.champion ? { genomeId: state.champion.genomeId, artifactPath: state.champion.artifactPath } : null,
    progress: state.progress ?? null,
    stopReason: state.stopReason ?? null,
    process: { rssBytes: process.memoryUsage().rss, cpuMs: Math.round((cpu.user + cpu.system) / 1000) },
  });
}

function updateProgress(
  state: CampaignState,
  generation: number,
  rows: readonly { genomeId: string; mean: number; ci: readonly [number, number]; guardrailsPass: boolean }[],
): void {
  const p = ensureProgress(state);
  const window = state.config.stagnationWindow ?? 12;
  const best = rows[0]!;
  const improved = p.bestScreenMean === null || best.mean > p.bestScreenMean + 1e-9;
  if (improved) {
    p.bestScreenMean = best.mean;
    p.bestGenomeId = best.genomeId;
    p.bestGeneration = generation;
    p.lastImprovementGeneration = generation;
    p.stagnantGenerations = 0;
  } else {
    p.stagnantGenerations += 1;
  }
  if (rows.some((r) => r.mean > 0 && r.guardrailsPass)) p.noPositiveScreenGenerations = 0;
  else p.noPositiveScreenGenerations += 1;
  for (const genome of state.generations.find((g) => g.index === generation)?.genomes ?? []) {
    p.families[genome.family] = (p.families[genome.family] ?? 0) + 1;
  }
  p.updatedAt = now();
  const warning =
    p.stagnantGenerations >= window
      ? `no new best screen for ${p.stagnantGenerations} generations (best ${String(p.bestGenomeId)} at ${String(p.bestScreenMean)}); expand strategy families`
      : p.noPositiveScreenGenerations >= window
        ? `${p.noPositiveScreenGenerations} generations without a positive guardrail-passing screen; expand strategy families`
        : undefined;
  if (warning && warning !== p.warning) event(state, `progress warning: ${warning}`);
  p.warning = warning;
}

function event(state: CampaignState, message: string): void {
  state.events.push({ at: now(), message });
  if (state.events.length > 500) state.events.splice(0, state.events.length - 500);
}

function ensureDirs(outDir: string): void {
  for (const d of ['runs', 'plans', 'diagnosis']) mkdirSync(join(outDir, d), { recursive: true });
}

function stopRequested(outDir: string): boolean {
  return existsSync(join(outDir, STOP_MARKER));
}

/** Stop before the next job; never interrupts a pair, so checkpoints stay valid. */
function inspectStop(state: CampaignState, outDir: string): boolean {
  if (!stopRequested(outDir)) return false;
  state.status = 'stopped';
  event(state, 'stop marker observed; no new job started');
  saveState(outDir, state);
  return true;
}

function specsPath(outDir: string): string {
  return join(outDir, 'candidates.json');
}

function allGenomes(state: CampaignState): Genome[] {
  return state.generations.flatMap((g) => g.genomes);
}

function writeSpecs(outDir: string, state: CampaignState): string {
  const path = specsPath(outDir);
  writeJson(path, allGenomes(state).map(toSpec));
  return path;
}

function genomeById(state: CampaignState, id: string): Genome {
  const found = allGenomes(state).find((g) => g.id === id);
  if (!found) throw new Error(`Unknown genome ${id}`);
  return found;
}

function planFor(state: CampaignState, job: { key: string; genome: Genome; phase: JobResult['phase']; role: DeckRole; pairs: number; shards: number; generation: number }): ExperimentPlan {
  const acceptance =
    job.phase === 'screen'
      ? { minimumGain: 0, maxP10Loss: 150, maxBelow6000Increase: 1.5, pairs: job.pairs, confidence: 0.95 }
      : job.phase === 'validate'
        ? {
            minimumGain: state.config.validationGate.minGain,
            maxP10Loss: state.config.validationGate.maxP10Loss,
            maxBelow6000Increase: state.config.validationGate.maxBelow6000Increase,
            pairs: job.pairs,
            confidence: 0.95,
          }
        : {
            minimumGain: state.config.confirmationGate.minGain,
            maxP10Loss: 150,
            maxBelow6000Increase: 1.5,
            pairs: job.pairs,
            confidence: 0.95,
          };
  return {
    id: `${state.id}-g${job.generation}-${job.phase}`,
    purpose: job.phase === 'screen' ? 'screen' : job.phase === 'validate' ? 'validate' : 'holdout',
    role: job.role,
    pairs: job.pairs,
    shards: job.shards,
    acceptance,
    candidateIds: [job.genome.id],
    primaryComparison: `${job.genome.id} vs baseline-B on ${job.role}`,
    notes: [`generated by ${state.id}; genome ${job.genome.hash}; method ${job.genome.method}`],
  };
}

export type JobSummary = Omit<
  JobResult,
  'key' | 'genomeId' | 'genomeHash' | 'generation' | 'phase' | 'role' | 'pairs' | 'shards' | 'alpha' | 'startedAt' | 'finishedAt' | 'baseMean' | 'candMean'
>;

/** Exported so the acceptance fixture can feed deterministic pairs through the real statistics. */
export function analyzeJobPairs(pairs: readonly PairRecord[], alpha: number): JobSummary {
  const base = pairs.map((p) => p.base.score);
  const cand = pairs.map((p) => p.cand.score);
  const stats = paired(base, cand, alpha);
  const baseP10 = quantile([...base].sort((a, b) => a - b), 0.1);
  const candP10 = quantile([...cand].sort((a, b) => a - b), 0.1);
  const share = (xs: number[], f: (x: number) => boolean) => xs.filter(f).length / xs.length;
  const shareArms = (xs: ArmScore[], f: (x: ArmScore) => boolean) => xs.filter(f).length / xs.length;
  const games = pairs.length * 2;
  const nodes = pairs.reduce((a, p) => a + p.base.nodes + p.cand.nodes, 0);
  const ms = pairs.reduce((a, p) => a + p.elapsedMs, 0);
  return {
    complete: true,
    completedPairs: pairs.length,
    mean: stats.mean,
    ci: stats.ci,
    sd: stats.sd,
    baseP10,
    candP10,
    p10Loss: Math.max(0, baseP10 - candP10),
    below6000Increase: (share(cand, (x) => x < 6000) - share(base, (x) => x < 6000)) * 100,
    baseBustRate: shareArms(pairs.map((p) => p.base), (a) => a.busts > 0),
    candBustRate: shareArms(pairs.map((p) => p.cand), (a) => a.busts > 0),
    basePerfect: shareArms(pairs.map((p) => p.base), (a) => a.perfect),
    candPerfect: shareArms(pairs.map((p) => p.cand), (a) => a.perfect),
    games,
    nodes,
    ms,
    gainPer1000Games: stats.mean / (games / 1000),
    gainPerMillionNodes: nodes > 0 ? stats.mean / (nodes / 1_000_000) : 0,
  };
}

function withMeans(pairs: readonly PairRecord[], alpha: number) {
  const base = pairs.map((p) => p.base.score);
  const cand = pairs.map((p) => p.cand.score);
  const s = analyzeJobPairs(pairs, alpha);
  return { ...s, baseMean: base.reduce((a, b) => a + b, 0) / base.length, candMean: cand.reduce((a, b) => a + b, 0) / cand.length };
}

function runJob(outDir: string, state: CampaignState, job: JobSpec): JobResult | null {
  const plan = planFor(state, job);
  const planPath = resolve(outDir, 'plans', `${job.key.replace(/[^a-zA-Z0-9-]/g, '-')}.json`);
  writeJson(planPath, plan);
  const specPath = resolve(writeSpecs(outDir, state));
  const runsDir = resolve(outDir, 'runs');
  const startedAt = now();
  const tsx = join(REPO_ROOT, 'node_modules', '.bin', 'tsx');
  const cli = join(REPO_ROOT, 'lab', 'research', 'cli.ts');
  const result = spawnSync(tsx, [cli, 'run', '--plan', planPath, '--candidate', job.genome.id, '--out', runsDir], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    env: { ...process.env, DECISION_LAB_CANDIDATES: specPath },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`runner exited ${String(result.status)} for ${job.key}`);
  const set = defaultSet(job.role, job.pairs);
  const shards = loadRun(runsDir, plan, toSpec(job.genome), set);
  const pairs = shards.flatMap((s) => s.pairs);
  if (pairs.length !== job.pairs) return null; // interrupted: leave incomplete for resume
  const stats = withMeans(pairs, job.alpha);
  return {
    key: job.key,
    genomeId: job.genome.id,
    genomeHash: job.genome.hash,
    generation: job.generation,
    phase: job.phase,
    role: job.role,
    pairs: job.pairs,
    shards: job.shards,
    alpha: job.alpha,
    startedAt,
    finishedAt: now(),
    ...stats,
  };
}

function budgetLeft(state: CampaignState, pairs: number, outDir: string): { ok: boolean; reason?: string } {
  const games = state.spent.games + pairs * 2;
  if (games > state.config.budget.maxGames) {
    return { ok: false, reason: `game budget: ${state.spent.games} spent, ${pairs * 2} needed, ${state.config.budget.maxGames} allowed` };
  }
  if (state.spent.nodes >= state.config.budget.maxSearchNodes) {
    return { ok: false, reason: `search-node budget exhausted: ${state.spent.nodes}/${state.config.budget.maxSearchNodes}` };
  }
  const wallLimit = state.config.budget.maxWallClockMs;
  if (wallLimit !== undefined) {
    const wall = wallClockMs(state);
    if (wall >= wallLimit) {
      return { ok: false, reason: `wall-clock budget: ${(wall / 3_600_000).toFixed(2)} h of ${(wallLimit / 3_600_000).toFixed(2)} h` };
    }
  }
  const storageLimit = state.config.budget.maxStoredBytes;
  if (storageLimit !== undefined) {
    const bytes = storedBytes(outDir);
    if (bytes >= storageLimit) {
      return { ok: false, reason: `storage budget: ${(bytes / 1_048_576).toFixed(1)} MB of ${(storageLimit / 1_048_576).toFixed(1)} MB` };
    }
  }
  return { ok: true };
}

function stopForBudget(state: CampaignState, outDir: string, where: string, reason: string): void {
  state.status = 'budget-exhausted';
  state.stopReason = reason;
  event(state, `stopped ${where}: ${reason}`);
  saveState(outDir, state);
}

function addSpend(state: CampaignState, job: JobResult): void {
  state.spent.games += job.games;
  state.spent.nodes += job.nodes;
  state.spent.ms += job.ms;
}

function jobKey(phase: JobResult['phase'], generation: number, genome: Genome): string {
  return `${phase}:g${generation}:${genome.hash.slice(0, 16)}`;
}

function guardrails(state: CampaignState, job: JobResult): boolean {
  return job.p10Loss <= state.config.validationGate.maxP10Loss && job.below6000Increase <= state.config.validationGate.maxBelow6000Increase;
}

function bestScreen(state: CampaignState): JobResult | null {
  const screens = Object.values(state.jobs).filter((j) => j.phase === 'screen' && j.complete);
  if (!screens.length) return null;
  return screens.reduce((a, b) => (b.mean > a.mean ? b : a));
}

/**
 * The candidate a validation run may open on next.
 *
 * Only complete screens with a positive mean and passing guardrails qualify,
 * and a genome is validated at most once per campaign: a failed validation
 * retires that genome instead of letting it re-enter the queue.
 */
function pickFinalist(state: CampaignState): JobResult | null {
  const validated = new Set(
    Object.values(state.jobs).filter((j) => j.phase === 'validate' && j.complete).map((j) => j.genomeHash),
  );
  const screens = Object.values(state.jobs).filter(
    (j) => j.phase === 'screen' && j.complete && j.mean > 0 && guardrails(state, j) && !validated.has(j.genomeHash),
  );
  if (!screens.length) return null;
  return screens.reduce((a, b) => (b.mean > a.mean ? b : a));
}

function screenedCount(state: CampaignState): number {
  return new Set(Object.values(state.jobs).filter((j) => j.phase === 'screen' && j.complete).map((j) => j.genomeHash)).size;
}

function adjustedAlpha(base: number, attempt: number, screened: number): number {
  const family = base / Math.max(1, screened);
  return Math.max(1e-4, Math.min(base, attempt > 0 ? finalAlpha(attempt, family) : family));
}

function screenGeneration(state: CampaignState, outDir: string, generation: number, deps: CampaignDeps): void {
  const gen = state.generations[generation - 1];
  if (!gen) throw new Error(`Missing generation ${generation}`);
  for (const genome of gen.genomes) {
    if (inspectStop(state, outDir)) return;
    const key = jobKey('screen', generation, genome);
    if (state.jobs[key]?.complete) continue;
    const left = budgetLeft(state, state.config.screenPairs, outDir);
    if (!left.ok) {
      stopForBudget(state, outDir, `before screen ${genome.id}`, left.reason!);
      return;
    }
    console.log(`[discover] screen ${genome.id} (${state.config.screenPairs} pairs)`);
    const job = (deps.runJob ?? runJob)(outDir, state, {
      key,
      genome,
      phase: 'screen',
      role: 'discover-development',
      pairs: state.config.screenPairs,
      shards: state.config.screenShards,
      generation,
      alpha: 0.05,
    });
    if (!job) {
      event(state, `screen ${genome.id} interrupted; resume will continue the same checkpoints`);
      return;
    }
    state.jobs[key] = job;
    addSpend(state, job);
    event(state, `screen ${genome.id}: ${job.mean.toFixed(1)} (95% ${job.ci[0].toFixed(1)}…${job.ci[1].toFixed(1)})`);
    saveState(outDir, state);
    if (inspectStop(state, outDir)) return;
  }
  selectGeneration(state, outDir, generation);
}

function selectGeneration(state: CampaignState, outDir: string, generation: number): void {
  const gen = state.generations[generation - 1]!;
  const rows = gen.genomes.map((g) => {
    const job = Object.values(state.jobs).find((j) => j.phase === 'screen' && j.genomeId === g.id && j.complete);
    return job ? { genomeId: g.id, mean: job.mean, ci: job.ci, guardrailsPass: guardrails(state, job) } : null;
  }).filter((x): x is NonNullable<typeof x> => x !== null);
  if (rows.length !== gen.genomes.length) {
    event(state, `generation ${generation} incomplete; not selecting yet`);
    return;
  }
  rows.sort((a, b) => b.mean - a.mean);
  const winner = rows[0]!;
  const idx = state.generations.findIndex((g) => g.index === generation);
  state.generations[idx] = {
    ...gen,
    ranking: rows,
    winnerId: winner.genomeId,
    note: `winner by screening mean: ${winner.genomeId} (${winner.mean.toFixed(1)}); guardrails ${winner.guardrailsPass ? 'pass' : 'FAIL'}`,
  };
  updateProgress(state, generation, rows);
  event(state, `generation ${generation} winner ${winner.genomeId} at ${winner.mean.toFixed(1)}`);
  saveState(outDir, state);
}

function refineFromWinner(state: CampaignState, outDir: string, generation: number): void {
  const gen = state.generations[generation - 1]!;
  const winnerId = gen.winnerId;
  if (!winnerId) throw new Error(`Generation ${generation} has no winner`);
  const parent = genomeById(state, winnerId);
  const parentJob = Object.values(state.jobs).find((j) => j.phase === 'screen' && j.genomeId === winnerId && j.complete)!;
  const rng = createRng(
    parseInt(hash(['discovery-mutation-v1', state.config.seed, generation + 1, state.mutationCounter]).slice(0, 8), 16),
  );
  state.mutationCounter++;
  const seen = new Set(allGenomes(state).map((g) => g.hash));
  const proposed = refineGeneration(parent, parentJob.mean, parentJob.ci, generation + 1, state.nextSeq, rng);
  let children = proposed.filter((c) => !seen.has(c.hash));
  const progress = ensureProgress(state);
  progress.duplicateCandidates += proposed.length - children.length;
  let nudge = 0;
  while (children.length < state.config.population && nudge < 8) {
    nudge++;
    const base = children[children.length - 1] ?? refineGeneration(parent, parentJob.mean, parentJob.ci, generation + 1, state.nextSeq, rng)[0]!;
    const bumped = makeGenome({
      ...base,
      id: `d${String(state.nextSeq + children.length).padStart(2, '0')}-g${generation + 1}-nudge${nudge}`,
      params: { ...base.params, epsilon: Math.min(1200, (base.params.epsilon ?? 300) + 50 * nudge) },
      method: 'refine/dedup-epsilon-nudge',
      hypothesis: `${base.hypothesis} Nudged to avoid a duplicate genome.`,
    });
    if (!seen.has(bumped.hash) && !children.some((c) => c.hash === bumped.hash)) children.push(bumped);
    else progress.duplicateCandidates += 1;
  }
  if (children.length < 2) throw new Error('Could not generate enough distinct children');
  state.nextSeq += children.length;
  state.generations.push({
    index: generation + 1,
    createdAt: now(),
    genomes: children.slice(0, state.config.population),
    derivation: {
      parentId: parent.id,
      parentMean: parentJob.mean,
      parentCi: parentJob.ci,
      reason:
        `generation ${generation} winner by screening mean; ` +
        (parentJob.mean > 0 ? 'positive, so the band is widened and weights amplified' : 'non-positive, so the band is narrowed and the family crossed'),
      childIds: children.slice(0, state.config.population).map((c) => c.id),
    },
  });
  state.phase = 'screen';
  event(state, `generation ${generation + 1} created from ${parent.id}`);
  saveState(outDir, state);
}

function validateFinalist(state: CampaignState, outDir: string, deps: CampaignDeps): void {
  const best = pickFinalist(state);
  if (!best) {
    if (state.config.continuous && state.generations.length < state.config.maxGenerations) {
      state.phase = 'refine';
      event(state, 'no unvalidated positive finalist; continuing discovery with the next generation');
      saveState(outDir, state);
      return;
    }
    state.phase = 'done';
    event(state, 'no finalist with a positive, guardrail-passing screen remains');
    saveState(outDir, state);
    return;
  }
  const genome = genomeById(state, best.genomeId);
  const key = jobKey('validate', best.generation, genome);
  if (state.jobs[key]?.complete) {
    finishAfterValidation(state, outDir, state.jobs[key]!, deps);
    return;
  }
  const left = budgetLeft(state, state.config.validationPairs, outDir);
  if (!left.ok) {
    stopForBudget(state, outDir, 'before validation', left.reason!);
    return;
  }
  if (inspectStop(state, outDir)) return;
  const screened = screenedCount(state);
  const alpha = adjustedAlpha(state.config.validationGate.alpha, 0, screened);
  console.log(`[discover] validate ${genome.id} (${state.config.validationPairs} pairs, alpha ${alpha.toFixed(4)} over ${screened} screened)`);
  const job = (deps.runJob ?? runJob)(outDir, state, {
    key,
    genome,
    phase: 'validate',
    role: 'discover-validation',
    pairs: state.config.validationPairs,
    shards: state.config.validationShards,
    generation: best.generation,
    alpha,
  });
  if (!job) {
    event(state, `validation ${genome.id} interrupted; resume will continue`);
    saveState(outDir, state);
    return;
  }
  state.jobs[key] = job;
  addSpend(state, job);
  saveState(outDir, state);
  finishAfterValidation(state, outDir, job, deps);
}

function finishAfterValidation(state: CampaignState, outDir: string, job: JobResult, deps: CampaignDeps): void {
  const pass =
    job.mean >= state.config.validationGate.minGain &&
    job.ci[0] > 0 &&
    job.p10Loss <= state.config.validationGate.maxP10Loss &&
    job.below6000Increase <= state.config.validationGate.maxBelow6000Increase;
  event(
    state,
    `validation ${job.genomeId}: ${job.mean.toFixed(1)} (95% ${job.ci[0].toFixed(1)}…${job.ci[1].toFixed(1)}), ` +
      `alpha ${job.alpha.toFixed(4)} -> ${pass ? 'PASS' : 'FAIL'}`,
  );
  if (!pass) {
    // The genome is now retired (pickFinalist excludes validated genomes).
    // Continuous campaigns keep searching; a bounded campaign stops here.
    if (state.config.continuous && state.generations.length < state.config.maxGenerations) {
      state.phase = 'refine';
      event(state, 'validation failed; candidate retired, continuing discovery');
    } else {
      state.phase = 'done';
    }
    saveState(outDir, state);
    return;
  }
  state.phase = 'confirm';
  saveState(outDir, state);
  confirmChampion(state, outDir, job, deps);
}

function confirmChampion(state: CampaignState, outDir: string, validation: JobResult, deps: CampaignDeps): void {
  const genome = genomeById(state, validation.genomeId);
  const key = jobKey('confirm', validation.generation, genome);
  if (state.jobs[key]?.complete) {
    finishCampaign(state, outDir, validation, state.jobs[key]!);
    return;
  }
  const left = budgetLeft(state, state.config.confirmationPairs, outDir);
  if (!left.ok) {
    stopForBudget(state, outDir, 'after validation, before confirmation', left.reason!);
    return;
  }
  if (inspectStop(state, outDir)) return;
  const alpha = Math.max(1e-4, Math.min(state.config.confirmationGate.alpha, finalAlpha(1, state.config.confirmationGate.alpha)));
  console.log(`[discover] confirm ${genome.id} (${state.config.confirmationPairs} pairs, alpha ${alpha.toFixed(4)})`);
  const job = (deps.runJob ?? runJob)(outDir, state, {
    key,
    genome,
    phase: 'confirm',
    role: 'discover-confirmation',
    pairs: state.config.confirmationPairs,
    shards: state.config.confirmationShards,
    generation: validation.generation,
    alpha,
  });
  if (!job) {
    event(state, `confirmation ${genome.id} interrupted; resume will continue`);
    saveState(outDir, state);
    return;
  }
  state.jobs[key] = job;
  addSpend(state, job);
  saveState(outDir, state);
  finishCampaign(state, outDir, validation, job);
}

function finishCampaign(state: CampaignState, outDir: string, validation: JobResult, confirmation: JobResult): void {
  const pass =
    confirmation.mean >= state.config.confirmationGate.minGain &&
    confirmation.ci[0] > 0 &&
    confirmation.p10Loss <= 150 &&
    confirmation.below6000Increase <= 1.5;
  event(
    state,
    `confirmation ${confirmation.genomeId}: ${confirmation.mean.toFixed(1)} ` +
      `(95% ${confirmation.ci[0].toFixed(1)}…${confirmation.ci[1].toFixed(1)}) -> ${pass ? 'PASS' : 'FAIL'}`,
  );
  if (!pass) {
    state.phase = 'done';
    saveState(outDir, state);
    return;
  }
  const genome = genomeById(state, confirmation.genomeId);
  const artifactPath = join(outDir, 'champion.json');
  const artifact = {
    schema: 'decision-lab-champion-v1',
    campaign: state.id,
    createdAt: now(),
    candidate: toSpec(genome),
    genome,
    identity: state.identity,
    configHash: state.configHash,
    validation,
    confirmation,
    load: 'Set DECISION_LAB_CANDIDATES=<campaign>/candidates.json and use the existing cli run/report commands, or copy the candidate object into lab/research/candidates.ts after review.',
    promotion: 'Manual review only: this artifact does not change the default or live engine.',
  };
  writeJson(artifactPath, artifact);
  state.champion = { genomeId: genome.id, artifactPath, validation, confirmation };
  state.status = 'champion';
  state.phase = 'done';
  event(state, `CHAMPION ${genome.id}; artifact ${artifactPath}`);
  saveState(outDir, state);
  writeReport(outDir, state);
}

function diagnose(state: CampaignState, outDir: string): DiagnosisSummary {
  const path = join(outDir, 'diagnosis', 'diagnosis.json');
  if (existsSync(path)) {
    const saved = readJson<{ summary: DiagnosisSummary }>(path);
    return saved.summary;
  }
  const role: DeckRole = 'discover-diagnosis';
  const seed = ROLE_SEEDS[role];
  const rows = [];
  const scores: number[] = [];
  let decisions = 0;
  for (let index = 0; index < state.config.diagnosisDecks; index++) {
    const record = playDeck(BASELINE, seed, index, true);
    scores.push(record.result.score);
    for (const d of record.decisions) {
      decisions++;
      const row = extractDecisionFeatures(d, seed, index);
      if (row) rows.push(row);
    }
  }
  const summary = summarizeDiagnosis({
    role,
    seed,
    decks: state.config.diagnosisDecks,
    rows,
    decisions,
    scores,
  });
  writeJson(path, { summary, rows });
  writeFileSync(
    join(outDir, 'diagnosis', 'DIAGNOSIS.md'),
    diagnosisMarkdown(summary) + '\n',
  );
  return summary;
}

function diagnosisMarkdown(d: DiagnosisSummary): string {
  const rows = d.patterns.slice(0, 12).map(
    (p) =>
      `| ${p.event} | ${p.bucket.cards}/${p.bucket.streak}/${p.bucket.holds}/${p.bucket.cover}/${p.bucket.clogged}/${p.bucket.tens} | ${p.count} | ${p.games} | ${p.meanSeverity.toFixed(0)} | ${p.suggestedFamily} | seed ${p.example.seed}/${p.example.index}/t${p.example.turn} |`,
  );
  return [
    '# Discovery diagnosis',
    '',
    `Role **${d.role}** (seed ${d.seed}), ${d.decks} decks, ${d.decisions} decisions (${d.actionable} with ≥2 legal actions). Base mean ${d.baseMean.toFixed(1)} (SD ${d.baseSd.toFixed(1)}).`,
    '',
    `Events: ${Object.entries(d.events).map(([k, v]) => `${k}=${v}`).join(', ')}.`,
    '',
    `Board means: empty lanes ${d.board.meanEmptyLanes.toFixed(2)}, clogged ${d.board.meanClogged.toFixed(2)}, cover ${d.board.meanCover.toFixed(3)}, tens left ${d.board.meanTensLeft.toFixed(2)}, aces left ${d.board.meanAcesLeft.toFixed(2)}.`,
    '',
    '| Event | cards/streak/holds/cover/clogged/tens | Count | Decks | Severity | Family | Example |',
    '|---|---|---:|---:|---:|---|---|',
    ...rows,
    '',
  ].join('\n');
}

export function startCampaign(configPath: string, outDir: string, deps: CampaignDeps = {}): CampaignState {
  if (existsSync(statePath(outDir))) throw new Error(`Campaign state already exists at ${statePath(outDir)}; use discover-run to resume`);
  ensureDirs(outDir);
  rmSync(join(outDir, STOP_MARKER), { force: true });
  const config = loadConfig(configPath);
  const state: CampaignState = {
    schema: 'decision-lab-discovery-v1',
    id: config.id,
    config,
    configHash: configHash(config),
    createdAt: now(),
    updatedAt: now(),
    status: 'initializing',
    phase: 'screen',
    identity: campaignIdentity(),
    mutationCounter: 0,
    nextSeq: 1,
    generations: [],
    jobs: {},
    spent: { games: 0, nodes: 0, ms: 0 },
    progress: initialProgress(),
    events: [],
  };
  writeJson(join(outDir, 'config.json'), config);
  saveState(outDir, state);
  console.log(`[discover] diagnosis on ${config.diagnosisDecks} decks`);
  const summary = (deps.diagnose ?? diagnose)(state, outDir);
  state.diagnosis = { path: join(outDir, 'diagnosis', 'diagnosis.json'), summary };
  const genomes = seedGeneration(summary, 1, state.nextSeq);
  state.nextSeq += genomes.length;
  state.generations.push({ index: 1, createdAt: now(), genomes: genomes.slice(0, config.population) });
  state.status = 'running';
  event(state, `campaign started; generation 1 seeded from diagnosis (${genomes.length} genomes)`);
  saveState(outDir, state);
  return runCampaign(outDir, deps);
}

export function runCampaign(outDir: string, deps: CampaignDeps = {}): CampaignState {
  let state = loadState(outDir);
  if (state.status === 'complete' || state.status === 'champion') {
    console.log(`[discover] already ${state.status}`);
    return state;
  }
  if (state.status === 'stopped') {
    console.log('[discover] campaign is stopped; use discover-resume');
    return state;
  }
  if (state.status === 'budget-exhausted') {
    console.log('[discover] budget exhausted; raise the budget and start a new campaign');
    return state;
  }
  if (stopRequested(outDir)) {
    state.status = 'stopped';
    event(state, 'stop marker observed before resume; nothing started');
    saveState(outDir, state);
    console.log('[discover] stop marker present; use discover-resume after reviewing');
    return state;
  }
  const identity = campaignIdentity();
  if (
    identity.sourceHash !== state.identity.sourceHash ||
    identity.rulesVersion !== state.identity.rulesVersion ||
    identity.discoveryHash !== state.identity.discoveryHash
  ) {
    throw new Error(
      'Incompatible campaign resume: source, rules or discovery code changed since the campaign started. ' +
        'Start a new output directory; do not merge protocols.',
    );
  }
  const configOnDisk = existsSync(join(outDir, 'config.json')) ? configHash(loadConfig(join(outDir, 'config.json'))) : state.configHash;
  if (configOnDisk !== state.configHash) throw new Error('Incompatible campaign resume: config changed');
  state.status = 'running';
  saveState(outDir, state);

  const started = performance.now();
  let guard = 0;
  while (guard++ < 200) {
    state = loadState(outDir);
    if (state.status !== 'running') break;
    if (stopRequested(outDir)) {
      state.status = 'stopped';
      event(state, 'stop marker observed; campaign stopped between phases');
      saveState(outDir, state);
      break;
    }
    if (state.phase === 'done') break;
    if (state.phase === 'screen') {
      const gen = state.generations.length;
      screenGeneration(state, outDir, gen, deps);
      state = loadState(outDir);
      if (state.status === 'budget-exhausted') break;
      // screenGeneration selects when complete; decide the next phase here.
      const genRecord = state.generations[state.generations.length - 1]!;
      if (!genRecord.winnerId) break;
      // Continuous campaigns open validation as soon as a positive
      // guardrail-passing candidate exists, and otherwise keep generating
      // until the generation cap or the resource budget binds. Bounded
      // campaigns run every allowed generation and then validate once.
      const continuous = state.config.continuous;
      const finalist = continuous ? pickFinalist(state) : null;
      if (finalist) {
        state.phase = 'validate';
      } else if (state.generations.length < state.config.maxGenerations) {
        const left = budgetLeft(state, state.config.screenPairs, outDir);
        if (!left.ok) {
          stopForBudget(state, outDir, `before generation ${state.generations.length + 1}`, left.reason!);
          break;
        }
        state.phase = 'refine';
      } else {
        state.phase = continuous ? 'done' : 'validate';
      }
      saveState(outDir, state);
      continue;
    }
    if (state.phase === 'refine') {
      refineFromWinner(state, outDir, state.generations.length);
      continue;
    }
    if (state.phase === 'validate') {
      validateFinalist(state, outDir, deps);
      continue;
    }
    if (state.phase === 'confirm') {
      const validation = Object.values(state.jobs).find((j) => j.phase === 'validate' && j.complete);
      if (!validation) {
        state.phase = 'done';
        saveState(outDir, state);
        continue;
      }
      confirmChampion(state, outDir, validation, deps);
      continue;
    }
    break;
  }
  state = loadState(outDir);
  if (state.phase === 'done' && state.status !== 'champion') {
    state.status = 'complete';
    saveState(outDir, state);
  }
  writeReport(outDir, state);
  console.log(`[discover] ${state.status} in ${((performance.now() - started) / 1000).toFixed(1)} s; report ${join(outDir, 'REPORT.md')}`);
  return state;
}

export function stopCampaign(outDir: string): CampaignState {
  const state = loadState(outDir);
  if (state.status === 'running' || state.status === 'initializing') {
    // Durable marker: the running process may overwrite the status field, so
    // the next job boundary checks this file instead of relying on the state.
    writeFileSync(join(outDir, STOP_MARKER), `${now()}\n`);
    state.status = 'stopped';
    event(state, 'stop requested; will stop before the next job');
    saveState(outDir, state);
    console.log('[discover] stop requested; completes the current job, then stops');
  } else {
    console.log(`[discover] status ${state.status}; nothing to stop`);
  }
  return state;
}

/** Clear the stop marker and mark the campaign runnable; does not execute jobs. */
export function requestResume(outDir: string): CampaignState {
  const state = loadState(outDir);
  if (state.status === 'champion' || state.status === 'complete') return state;
  if (state.status === 'budget-exhausted') {
    throw new Error('Budget exhausted; start a new campaign with a larger budget (results are preserved).');
  }
  rmSync(join(outDir, STOP_MARKER), { force: true });
  state.status = 'running';
  delete state.stopReason;
  event(state, 'resumed by request');
  saveState(outDir, state);
  return state;
}

export function resumeCampaign(outDir: string, deps: CampaignDeps = {}): CampaignState {
  const state = loadState(outDir);
  if (state.status === 'champion' || state.status === 'complete') {
    console.log(`[discover] already ${state.status}`);
    return state;
  }
  requestResume(outDir);
  return runCampaign(outDir, deps);
}

export function statusCampaign(outDir: string): void {
  const state = loadState(outDir);
  const jobs = Object.values(state.jobs);
  const screens = jobs.filter((j) => j.phase === 'screen');
  const validates = jobs.filter((j) => j.phase === 'validate');
  const confirms = jobs.filter((j) => j.phase === 'confirm');
  console.log(`campaign ${state.id}  status ${state.status}  phase ${state.phase}  generations ${state.generations.length}/${state.config.maxGenerations}`);
  console.log(`screened ${screens.length} candidates, validated ${validates.length}, confirmed ${confirms.length}`);
  console.log(`spent ${state.spent.games} games, ${state.spent.nodes.toLocaleString()} nodes, ${(state.spent.ms / 1000).toFixed(0)} s player time`);
  const budget = state.config.budget;
  const limits = [
    `${budget.maxGames} games`,
    `${budget.maxSearchNodes.toLocaleString()} nodes`,
    budget.maxWallClockMs ? `${(budget.maxWallClockMs / 3_600_000).toFixed(1)} h` : null,
    budget.maxStoredBytes ? `${(budget.maxStoredBytes / 1_048_576).toFixed(0)} MB` : null,
  ].filter(Boolean).join(', ');
  console.log(`limits ${limits}`);
  console.log(
    `used ${(directoryBytes(outDir) / 1_048_576).toFixed(1)} MB storage, ` +
      `${(wallClockMs(state) / 3_600_000).toFixed(2)} h elapsed` +
      (state.stopReason ? `; stop reason: ${state.stopReason}` : ''),
  );
  if (state.progress) {
    const p = state.progress;
    console.log(
      `progress best ${p.bestGenomeId ?? '—'} ${p.bestScreenMean === null ? '—' : p.bestScreenMean.toFixed(1)} ` +
        `(generation ${p.bestGeneration ?? '—'}); stagnant ${p.stagnantGenerations}; ` +
        `duplicate candidates ${p.duplicateCandidates}; families ${Object.entries(p.families).map(([k, v]) => `${k}:${v}`).join(', ') || '—'}`,
    );
    if (p.warning) console.log(`PROGRESS WARNING: ${p.warning}`);
  }
  const best = bestScreen(state);
  if (best) console.log(`best screen: ${best.genomeId} ${best.mean.toFixed(1)} (95% ${best.ci[0].toFixed(1)}…${best.ci[1].toFixed(1)})`);
  if (state.champion) console.log(`champion: ${state.champion.genomeId} -> ${state.champion.artifactPath}`);
  for (const g of state.generations) console.log(`generation ${g.index}: ${g.genomes.length} genomes, winner ${g.winnerId ?? 'pending'}`);
  const last = state.events.slice(-5);
  for (const e of last) console.log(`  ${e.at} ${e.message}`);
}

export function writeReport(outDir: string, state: CampaignState): string {
  const path = join(outDir, 'REPORT.md');
  const jobs = Object.values(state.jobs);
  const screens = jobs.filter((j) => j.phase === 'screen').sort((a, b) => b.mean - a.mean);
  const validates = jobs.filter((j) => j.phase === 'validate');
  const confirms = jobs.filter((j) => j.phase === 'confirm');
  const champion = state.champion;
  const totalGames = state.spent.games;
  const totalNodes = state.spent.nodes;
  const budget = state.config.budget;
  const limits = [
    `${budget.maxGames} games`,
    `${budget.maxSearchNodes.toLocaleString()} search nodes`,
    budget.maxWallClockMs ? `${(budget.maxWallClockMs / 3_600_000).toFixed(1)} h wall clock` : null,
    budget.maxStoredBytes ? `${(budget.maxStoredBytes / 1_048_576).toFixed(0)} MB stored` : null,
  ].filter(Boolean).join(', ');
  const progress = state.progress;
  const format = (j: JobResult) =>
    `| ${j.genomeId} | ${j.phase} | ${j.pairs} | ${j.mean.toFixed(1)} | ${j.ci[0].toFixed(1)}…${j.ci[1].toFixed(1)} | ` +
    `${j.p10Loss.toFixed(0)} | ${j.below6000Increase.toFixed(2)} | ${j.gainPer1000Games.toFixed(1)} | ${Math.round(j.nodes / j.pairs).toLocaleString()} |`;
  const lines = [
    `# Discovery campaign ${state.id}`,
    '',
    `Status **${state.status}**, phase **${state.phase}**, ${state.generations.length}/${state.config.maxGenerations} generations, mode **${state.config.continuous ? 'continuous' : 'bounded'}**.`,
    `Spent **${totalGames} games** and **${totalNodes.toLocaleString()} search nodes** of explicit limits: ${limits}.`,
    state.stopReason ? `Stopped because: ${state.stopReason}.` : '',
    champion ? `\n**Champion: \`${champion.genomeId}\`** — artifact \`${champion.artifactPath}\`.` : '\nNo candidate passed independent confirmation.',
    '',
    '## Identity',
    '',
    `- campaign \`${state.id}\`, seed \`${state.config.seed}\`, config hash \`${state.configHash.slice(0, 16)}\``,
    `- source identity v${state.identity.identityVersion} \`${state.identity.sourceHash.slice(0, 16)}\`, rules \`${state.identity.rulesVersion}\`, discovery code \`${state.identity.discoveryHash?.slice(0, 16) ?? 'legacy'}\``,
    `- RNG: counter \`${state.mutationCounter}\` (mutation seeds are derived from campaign seed + generation + counter), next candidate sequence \`${state.nextSeq}\``,
    '',
    '## Resources and progress',
    '',
    `- storage: ${(directoryBytes(outDir) / 1_048_576).toFixed(1)} MB` +
      (budget.maxStoredBytes ? ` of a ${(budget.maxStoredBytes / 1_048_576).toFixed(0)} MB limit` : ' (no storage limit)'),
    `- elapsed: ${(wallClockMs(state) / 3_600_000).toFixed(2)} h` +
      (budget.maxWallClockMs ? ` of a ${(budget.maxWallClockMs / 3_600_000).toFixed(1)} h limit` : ' (no wall-clock limit)'),
    progress
      ? `- best screen: \`${String(progress.bestGenomeId)}\` ${progress.bestScreenMean === null ? '—' : progress.bestScreenMean.toFixed(1)} ` +
        `(generation ${String(progress.bestGeneration)}); last improvement generation ${progress.lastImprovementGeneration}; ` +
        `stagnant generations ${progress.stagnantGenerations}; duplicate genomes rejected ${progress.duplicateCandidates}`
      : '- progress: not recorded (legacy campaign)',
    progress
      ? `- families generated: ${Object.entries(progress.families).map(([k, v]) => `${k}:${v}`).join(', ') || '—'}`
      : '',
    progress?.warning ? `- **PROGRESS WARNING:** ${progress.warning}` : '- no progress warning',
    '',
    '## Search space',
    '',
    `Switches and their parameters: ${Object.entries(SWITCH_PARAMS).map(([s, p]) => `${s}(${p.join(', ')})`).join('; ')}.`,
    '',
    `Bounds: ${Object.entries(PARAM_BOUNDS).map(([k, b]) => `${k} ∈ [${b.min}, ${b.max}] step ${b.step}`).join('; ')}.`,
    'Every generated genome is clamped into these bounds and validated, so the space is finite. Mutations are derived from the measured winner only; there is no random global search.',
    '',
    '## Diagnosis',
    '',
    state.diagnosis
      ? `\`${state.diagnosis.path}\` — ${state.diagnosis.summary.actionable} actionable decisions; ` +
        `top patterns: ${state.diagnosis.summary.patterns.slice(0, 5).map((p) => `${p.event}(${p.count})`).join(', ')}.`
      : 'Diagnosis missing.',
    '',
    '## Generations and selection',
    '',
  ];
  for (const g of state.generations) {
    lines.push(`### Generation ${g.index}`, '');
    if (g.derivation) {
      lines.push(
        `Parent **${g.derivation.parentId}** screened ${g.derivation.parentMean.toFixed(1)} ` +
          `(95% ${g.derivation.parentCi[0].toFixed(1)}…${g.derivation.parentCi[1].toFixed(1)}). ${g.derivation.reason}.`,
        '',
      );
    }
    lines.push(
      '| Candidate | Parent | Method | Switch | Settings | Hypothesis | Screen mean | 95% CI | Guardrails |',
      '|---|---|---|---|---|---|---:|---|---|',
    );
    for (const genome of g.genomes) {
      const job = screens.find((j) => j.genomeId === genome.id);
      lines.push(
        `| ${genome.id} | ${genome.parentId} | ${genome.method} | ${genome.switch} | ` +
          `${Object.entries(genome.params).map(([k, v]) => `${k}=${v}`).join(', ') || 'defaults'} | ` +
          `${genome.hypothesis.replace(/\|/g, '/')} | ` +
          (job ? `${job.mean.toFixed(1)} | ${job.ci[0].toFixed(1)}…${job.ci[1].toFixed(1)} | ${guardrails(state, job) ? 'pass' : 'FAIL'}` : 'pending | — | —') +
          ' |',
      );
    }
    if (g.winnerId) lines.push('', `Winner: **${g.winnerId}**. ${g.note ?? ''}`);
    lines.push('');
  }
  lines.push(
    '## Screened candidates (all phases)',
    '',
    '| Candidate | Phase | Pairs | Mean Δ | 95% CI | P10 loss | <6,000 Δpp | Gain/1,000 games | Nodes/pair |',
    '|---|---|---:|---:|---|---:|---:|---:|---:|',
    ...jobs.sort((a, b) => b.phase.localeCompare(a.phase) || b.mean - a.mean).map(format),
    '',
    '## Validation and confirmation',
    '',
    validates.length
      ? validates
          .map(
            (v) =>
              `- Validation ${v.genomeId}: ${v.mean.toFixed(1)} (95% ${v.ci[0].toFixed(1)}…${v.ci[1].toFixed(1)}), ` +
              `alpha ${v.alpha.toFixed(4)}, P10 loss ${v.p10Loss.toFixed(0)}, below-6,000 ${v.below6000Increase.toFixed(2)} pp → ` +
              `${v.mean >= state.config.validationGate.minGain && v.ci[0] > 0 ? 'candidate advanced' : 'rejected'}.`,
          )
          .join('\n')
      : '- Validation not opened (no screening candidate with a positive mean and passing guardrails).',
    '',
    confirms.length
      ? confirms
          .map(
            (c) =>
              `- Confirmation ${c.genomeId}: ${c.mean.toFixed(1)} (95% ${c.ci[0].toFixed(1)}…${c.ci[1].toFixed(1)}), ` +
              `alpha ${c.alpha.toFixed(4)} → ${c.mean >= state.config.confirmationGate.minGain && c.ci[0] > 0 ? 'PASS' : 'FAIL'}.`,
          )
          .join('\n')
      : '- Confirmation set untouched (0 pairs).',
    '',
    '## Reading this',
    '',
    '- Screening is small and selects a parent; it is not confirmation. The validation interval uses an alpha divided by the number of screened candidates, and the confirmation interval is stricter still.',
    '- `Gain/1,000 games` is the paired mean gain per 1,000 games played (both arms); it makes campaigns of different sizes comparable.',
    '- A negative result is a result: the campaign records the rejected candidates and their intervals instead of silently retrying them.',
    '',
    '## Resume',
    '',
    `\`npx tsx lab/research/discovery/cli.ts status --out ${outDir}\``,
    '',
    `\`npx tsx lab/research/discovery/cli.ts resume --out ${outDir}\``,
    '',
  );
  writeFileSync(path, lines.join('\n'));
  return path;
}
