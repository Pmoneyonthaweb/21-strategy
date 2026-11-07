/**
 * Checkpointed paired experiments.
 *
 * One shard writes one JSONL file: a manifest line followed by one line per
 * completed deck pair. The manifest contains a compatibility hash over the
 * code, rules, deck set and both candidates. A resume recomputes that hash and
 * refuses to continue if anything that can change a score has moved: a silent
 * protocol change is worse than a lost run.
 *
 * Shards never share a file, so concurrent workers cannot interleave or
 * duplicate work. Changing the shard count changes the index mapping and is
 * therefore part of the compatibility hash.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { rulesVersion } from '../../src/config/gameRules';
import { BASELINE, candidateHash, type CandidateSpec } from './candidates';
import { deckFor, deckHash, ROLE_SEEDS, type DeckSet } from './decks';
import { hash, IDENTITY_VERSION, sourceIdentity, type SourceIdentity } from './hash';
import { playDeck, type GameRecord } from './play';

export const EXPERIMENT_SCHEMA = 'decision-lab-paired-v1';

export interface Acceptance {
  /** Minimum paired mean gain that would matter in practice (points/game). */
  readonly minimumGain: number;
  /** A candidate may not lose more than this many points at the 10th percentile. */
  readonly maxP10Loss: number;
  /** A candidate may not raise the share of games below 6,000 by more than this. */
  readonly maxBelow6000Increase: number;
  /** Number of complete pairs the screening / validation / holdout stage requires. */
  readonly pairs: number;
  /** One-sided? Both are two-sided 95% intervals in this lab. */
  readonly confidence: number;
}

export interface ExperimentPlan {
  readonly id: string;
  readonly purpose: 'smoke' | 'screen' | 'validate' | 'holdout';
  readonly role: DeckSet['role'];
  readonly pairs: number;
  readonly shards: number;
  readonly acceptance: Acceptance;
  readonly candidateIds: readonly string[];
  readonly primaryComparison: string;
  readonly notes: readonly string[];
}

export interface ArmScore {
  readonly score: number;
  readonly busts: number;
  readonly holdsUsed: number;
  readonly completed: boolean;
  readonly perfect: boolean;
  readonly twentyOnes: number;
  readonly threeSevens: number;
  readonly fiveCards: number;
  readonly fiveCard21s: number;
  readonly longestStreak: number;
  readonly decisionMs: readonly number[];
  readonly elapsedMs: number;
  readonly policyMs: number;
  /** Search nodes used by the policy (exact-endgame expansions excluded). */
  readonly nodes: number;
  /** Close-decision budget boosts applied by the searcher. */
  readonly closeBoosts: number;
}

export interface PairRecord {
  readonly type: 'pair';
  readonly index: number;
  readonly deckHash: string;
  readonly base: ArmScore;
  readonly cand: ArmScore;
  readonly elapsedMs: number;
}

export interface ManifestLine {
  readonly type: 'manifest';
  readonly schema: string;
  readonly compatibility: string;
  /** Identity scheme used for `compatibility`; absent means v1 (historical). */
  readonly identityVersion: number;
  readonly experimentId: string;
  readonly purpose: ExperimentPlan['purpose'];
  readonly candidateId: string;
  readonly candidateHash: string;
  readonly baselineHash: string;
  readonly rulesVersion: string;
  readonly source: SourceIdentity;
  readonly decks: DeckSet;
  readonly deckHashRoot: string;
  readonly shard: number;
  readonly shards: number;
  readonly acceptance: Acceptance;
  readonly createdAt: string;
}

export interface ShardFile {
  readonly path: string;
  readonly manifest: ManifestLine;
  readonly pairs: PairRecord[];
}

export function armOf(record: GameRecord): ArmScore {
  const r = record.result;
  return {
    score: r.score,
    busts: r.busts,
    holdsUsed: r.holdsUsed,
    completed: r.completed,
    perfect: r.perfect,
    twentyOnes: r.twentyOnes,
    threeSevens: r.threeSevens,
    fiveCards: r.fiveCards,
    fiveCard21s: r.fiveCard21s,
    longestStreak: r.longestStreak,
    decisionMs: record.decisionMs.map((x) => Math.round(x * 1000) / 1000),
    elapsedMs: Math.round(record.elapsedMs * 1000) / 1000,
    policyMs: Math.round(record.policyMs * 1000) / 1000,
    nodes: record.policyNodes,
    closeBoosts: record.telemetry.closeBoosts,
  };
}

export function deckHashRoot(set: DeckSet): string {
  const hashes: string[] = [];
  for (let i = 0; i < set.count; i++) hashes.push(deckHash(deckFor(set.seed, set.startIndex + i)));
  return hash(hashes);
}

export function compatibility(input: {
  plan: ExperimentPlan;
  candidate: CandidateSpec;
  set: DeckSet;
  shard: number;
  identityVersion?: number;
  /** Test hook: override the source hash to prove an incompatible resume is refused. */
  sourceHash?: string;
}): string {
  const identityVersion = input.identityVersion ?? IDENTITY_VERSION;
  return hash({
    schema: EXPERIMENT_SCHEMA,
    identityVersion,
    source: input.sourceHash ?? sourceIdentity(identityVersion).filesHash,
    rules: rulesVersion(),
    deck: { role: input.set.role, seed: input.set.seed, startIndex: input.set.startIndex, count: input.set.count },
    deckRoot: deckHashRoot(input.set),
    baseline: candidateHash(BASELINE),
    candidate: candidateHash(input.candidate),
    shards: input.plan.shards,
    shard: input.shard,
    acceptance: input.plan.acceptance,
  });
}

export function shardPath(outDir: string, plan: ExperimentPlan, candidate: CandidateSpec, shard: number): string {
  return join(outDir, `${plan.id}-${plan.purpose}-${candidate.id}-s${shard}of${plan.shards}.jsonl`);
}

/** Indexes this shard owns for a 0-based pair position. */
export function ownsIndex(position: number, shard: number, shards: number): boolean {
  return position % shards === shard;
}

/**
 * Read a shard file and verify it against the recomputed identity. Returns an
 * empty state for a missing file. Throws on a corrupt line, a duplicate index
 * or any identity mismatch – never silently repairs.
 *
 * `expectedFor` is called with the identity version stored in the file, so a
 * historical v1 checkpoint is verified against the frozen v1 file list while a
 * new run is verified against the full policy closure.
 */
export function loadShard(path: string, expectedFor: (version: number) => ManifestLine): ShardFile {
  const fresh = expectedFor(IDENTITY_VERSION);
  if (!existsSync(path)) return { path, manifest: fresh, pairs: [] };
  const lines = readFileSync(path, 'utf8').split('\n').filter((l) => l.trim().length > 0);
  if (!lines.length) return { path, manifest: fresh, pairs: [] };
  const first = JSON.parse(lines[0]!) as ManifestLine;
  if (first.type !== 'manifest' || first.schema !== EXPERIMENT_SCHEMA) throw new Error(`${path}: missing manifest line`);
  const version = first.identityVersion ?? 1;
  const expected = expectedFor(version);
  if (first.compatibility !== expected.compatibility) {
    throw new Error(
      `${path}: incompatible checkpoint (code, rules, deck set, shard count or candidate changed). ` +
        `Stored ${first.compatibility.slice(0, 12)}, now ${expected.compatibility.slice(0, 12)}. ` +
        'Start a new output directory; do not merge protocols.',
    );
  }
  const pairs: PairRecord[] = [];
  const seen = new Set<number>();
  for (let i = 1; i < lines.length; i++) {
    let pair: PairRecord;
    try {
      pair = JSON.parse(lines[i]!) as PairRecord;
    } catch {
      throw new Error(`${path}: corrupt checkpoint line ${i + 1} (partial write); inspect before resuming`);
    }
    if (pair.type !== 'pair' || !Number.isInteger(pair.index)) throw new Error(`${path}: invalid pair line ${i + 1}`);
    if (seen.has(pair.index)) throw new Error(`${path}: duplicate deck index ${pair.index}`);
    seen.add(pair.index);
    pairs.push(pair);
  }
  return { path, manifest: first, pairs };
}

export interface RunOptions {
  plan: ExperimentPlan;
  candidate: CandidateSpec;
  set: DeckSet;
  shard: number;
  outDir: string;
  /** Called after every completed pair (progress / interruption). */
  onPair?: (record: PairRecord, done: number, total: number) => void;
  /** Return false to stop before starting the next pair (SIGINT, budget). */
  keepGoing?: () => boolean;
}

export interface ShardResult {
  path: string;
  completed: number;
  total: number;
  skipped: number;
  pairs: PairRecord[];
}

export function manifestFor(input: {
  plan: ExperimentPlan;
  candidate: CandidateSpec;
  set: DeckSet;
  shard: number;
  identityVersion: number;
  createdAt: string;
}): ManifestLine {
  const { plan, candidate, set, shard, identityVersion } = input;
  return {
    type: 'manifest',
    schema: EXPERIMENT_SCHEMA,
    compatibility: compatibility({ plan, candidate, set, shard, identityVersion }),
    identityVersion,
    experimentId: plan.id,
    purpose: plan.purpose,
    candidateId: candidate.id,
    candidateHash: candidateHash(candidate),
    baselineHash: candidateHash(BASELINE),
    rulesVersion: rulesVersion(),
    source: sourceIdentity(identityVersion),
    decks: set,
    deckHashRoot: deckHashRoot(set),
    shard,
    shards: plan.shards,
    acceptance: plan.acceptance,
    createdAt: input.createdAt,
  };
}

export function runShard(options: RunOptions): ShardResult {
  const { plan, candidate, set, shard, outDir } = options;
  if (!Number.isInteger(shard) || shard < 0 || shard >= plan.shards) throw new Error('Invalid shard');
  if (set.role !== plan.role) throw new Error(`Plan role ${plan.role} does not match deck role ${set.role}`);
  const expectedFor = (identityVersion: number): ManifestLine =>
    manifestFor({ plan, candidate, set, shard, identityVersion, createdAt: new Date().toISOString() });
  mkdirSync(dirname(options.outDir), { recursive: true });
  const path = shardPath(outDir, plan, candidate, shard);
  const loaded = loadShard(path, expectedFor);
  if (!existsSync(path)) {
    appendFileSync(path, JSON.stringify(expectedFor(IDENTITY_VERSION)) + '\n');
  }
  const done = new Set(loaded.pairs.map((p) => p.index));
  const total = Array.from({ length: set.count }, (_, n) => n).filter((n) => ownsIndex(n, shard, plan.shards)).length;
  let completed = loaded.pairs.length;
  let skipped = 0;
  const pairs = [...loaded.pairs];
  for (let position = 0; position < set.count; position++) {
    if (!ownsIndex(position, shard, plan.shards)) continue;
    if (options.keepGoing && !options.keepGoing()) break;
    const index = set.startIndex + position;
    if (done.has(index)) {
      skipped++;
      continue;
    }
    const started = Date.now();
    const base = playDeck(BASELINE, set.seed, index, false);
    const cand = playDeck(candidate, set.seed, index, false);
    if (base.deckHash !== cand.deckHash) throw new Error(`Deck mismatch at index ${index}`);
    const record: PairRecord = {
      type: 'pair',
      index,
      deckHash: base.deckHash,
      base: armOf(base),
      cand: armOf(cand),
      elapsedMs: Date.now() - started,
    };
    appendFileSync(path, JSON.stringify(record) + '\n');
    pairs.push(record);
    done.add(index);
    completed++;
    options.onPair?.(record, completed, total);
  }
  return { path, completed, total, skipped, pairs };
}

/** Load every shard of one plan/candidate; throws on gaps, duplicates or mixed identities. */
export function loadRun(outDir: string, plan: ExperimentPlan, candidate: CandidateSpec, set: DeckSet): ShardFile[] {
  const shards: ShardFile[] = [];
  const seen = new Set<number>();
  for (let shard = 0; shard < plan.shards; shard++) {
    const expectedFor = (identityVersion: number): ManifestLine =>
      manifestFor({ plan, candidate, set, shard, identityVersion, createdAt: '' });
    const file = loadShard(shardPath(outDir, plan, candidate, shard), expectedFor);
    for (const p of file.pairs) {
      if (seen.has(p.index)) throw new Error(`Deck ${p.index} appears in two shards`);
      seen.add(p.index);
    }
    shards.push(file);
  }
  return shards;
}

/** Write a plan file and refuse to overwrite one with different contents. */
export function persistPlan(path: string, plan: ExperimentPlan): void {
  const body = JSON.stringify(plan, null, 2) + '\n';
  if (existsSync(path)) {
    const current = readFileSync(path, 'utf8');
    if (current !== body) throw new Error(`${path} already exists with different contents; use a new experiment id`);
    return;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
}

export function defaultSet(role: DeckSet['role'], count: number, startIndex = 0): DeckSet {
  return { role, seed: ROLE_SEEDS[role], startIndex, count };
}
