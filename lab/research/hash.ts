/**
 * Canonical hashing for the decision-lab.
 *
 * Every persisted run pins the identity of the thing it measured. A resume is only
 * accepted when the recomputed identity matches the manifest, so a source, rules or
 * candidate change can never silently mix results from two different experiments.
 *
 * IDENTITY VERSIONS (audited 2026-11-07)
 *
 * v1 was a curated list. It missed modules on the actual decision path — notably
 * the setup tie-break (`setupFlex.ts` / `setupPaths.ts`) and much of the engine
 * import graph — so a change to those could be silently resumed into an existing
 * checkpoint. v2 adds the transitive import closure of the policy entry points
 * (`lab/research/policy.ts`, `candidates.ts`, `play.ts`, `experiment.ts`).
 *
 * The v1 list is frozen and still used to verify historical manifests: adding
 * files must not make a completed run unreadable. New runs write v2.
 *
 * `src/tests/identity.test.ts` recomputes the closure and fails if a new
 * policy-affecting module is not covered.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    return '[' + Array.from(value as ArrayLike<unknown>, canonical).join(',') + ']';
  }
  return (
    '{' +
    Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => JSON.stringify(k) + ':' + canonical(v))
      .join(',') +
    '}'
  );
}

export function hash(value: unknown): string {
  return createHash('sha256').update(canonical(value)).digest('hex');
}

// hash.ts lives in lab/research: one level up is lab/, two is the repository root.
export const LAB_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_ROOT = join(LAB_ROOT, '..');

/** FROZEN v1 list. Do not edit: historical manifests are verified against it. */
const IDENTITY_FILES_V1 = [
  'src/config/gameRules.ts',
  'src/config/strategyWeights.ts',
  'src/config/strategyProfiles.ts',
  'src/engine/boardEvaluator.ts',
  'src/engine/cards.ts',
  'src/engine/columnTable.ts',
  'src/engine/compactGame.ts',
  'src/engine/endgameSolver.ts',
  'src/engine/features.ts',
  'src/engine/gameEngine.ts',
  'src/engine/handEvaluator.ts',
  'src/engine/scoringEngine.ts',
  'src/engine/simulator.ts',
  'src/engine/strategyEngineV2.ts',
  'src/engine/valueModel.ts',
  'src/training/rollouts.ts',
  'scripts/engines.ts',
  'lab/models/maze-lin-v1c.json',
  'lab/models/maze-lin-v2a.json',
  'lab/models/maze-lin-v3b.json',
  'lab/research/candidates.ts',
  'lab/research/decks.ts',
  'lab/research/experiment.ts',
  'lab/research/lanes.ts',
  'lab/research/play.ts',
  'lab/research/policy.ts',
  'lab/research/rules.ts',
];

/**
 * Modules the policy path imports that v1 missed. Generated from the transitive
 * relative-import closure of policy.ts / candidates.ts / play.ts / experiment.ts;
 * the identity test re-derives it and fails on any omission.
 */
const POLICY_CLOSURE_FILES = [
  'lab/research/hash.ts',
  'lab/research/setupFlex.ts',
  'lab/research/setupInteraction.ts',
  'lab/research/setupPaths.ts',
  'src/engine/chainReadiness.ts',
  'src/engine/dynamicMode.ts',
  'src/engine/laneRules.ts',
  'src/engine/laneTables.ts',
  'src/engine/mlp.ts',
  'src/engine/perfectModel.ts',
  'src/engine/reranker.ts',
  'src/engine/rolloutTieBreak.ts',
  'src/engine/strategyEngine.ts',
  'src/engine/strategyEngineExpectimax.ts',
  'src/engine/strategyEngineFast.ts',
  'src/engine/strategyEngineV2Live.ts',
  'src/engine/streakPlanner.ts',
  'src/engine/transpositionTable.ts',
  'src/engine/valueNet.ts',
  'src/strategies/generated/highroll-b-v1.ts',
  'src/strategies/generated/highroll-d-v1.ts',
  'src/strategies/generated/index.ts',
  'src/strategies/generated/optimal-lin-v1.ts',
  'src/strategies/generated/optimal-net-v1.ts',
  'src/strategies/generated/perfectModel.ts',
  'src/strategies/generated/reranker-v1.ts',
  'src/strategies/generated/safe-b-v1.ts',
  'src/strategies/generated/safe-c-v1.ts',
  'src/strategies/generated/score-streak-esc200-v1.ts',
  'src/strategies/generated/score-v2.ts',
  'src/strategies/generated/score-v3-d1.ts',
  'src/strategies/generated/score-v3.ts',
  'src/strategies/generated/score-v4.ts',
  'src/strategies/generated/streak-base-v1.ts',
  'src/strategies/generated/streak-cap-v1.ts',
  'src/strategies/generated/streak-chain-v1.ts',
  'src/strategies/generated/streak-exact-v1.ts',
  'src/strategies/generated/streak-full-v1.ts',
  'src/strategies/generated/streak-full-v2.ts',
  'src/strategies/generated/streak-full-v3.ts',
  'src/strategies/generated/streak-lc-v1.ts',
  'src/strategies/generated/streak-long-v1.ts',
  'src/strategies/generated/streak-longexact-v1.ts',
  'src/strategies/generated/streak-pi2-v1.ts',
  'src/strategies/index.ts',
  'src/types/game.ts',
];

const IDENTITY_FILES_V2 = [...new Set([...IDENTITY_FILES_V1, ...POLICY_CLOSURE_FILES])].sort();

export const IDENTITY_VERSION = 2;

/** The file list an identity version hashes. v1 is frozen for historical manifests. */
export function identityFiles(version: number): readonly string[] {
  return version >= 2 ? IDENTITY_FILES_V2 : IDENTITY_FILES_V1;
}

/** Hash an explicit `{path, sha256}` list. Exported for the identity tests. */
export function hashFileList(files: ReadonlyArray<{ path: string; sha256: string }>): string {
  return hash(files);
}

export interface SourceIdentity {
  readonly version: number;
  readonly gitCommit: string;
  readonly gitDirty: boolean;
  readonly filesHash: string;
  readonly files: ReadonlyArray<{ path: string; sha256: string }>;
}

const sourceCache = new Map<number, SourceIdentity>();

/** Content hash of every decision-relevant source file plus the Git checkout state. */
export function sourceIdentity(version: number = IDENTITY_VERSION): SourceIdentity {
  const cached = sourceCache.get(version);
  if (cached) return cached;
  const files = identityFiles(version).map((path) => {
    const bytes = readFileSync(join(REPO_ROOT, path));
    return { path, sha256: createHash('sha256').update(bytes).digest('hex') };
  });
  let gitCommit = 'unknown';
  let gitDirty = true;
  try {
    gitCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
    gitDirty =
      execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
      }).trim().length > 0;
  } catch {
    // An exported tree without Git still runs; the file hashes pin the code.
  }
  const identity: SourceIdentity = { version, gitCommit, gitDirty, filesHash: hashFileList(files), files };
  sourceCache.set(version, identity);
  return identity;
}
