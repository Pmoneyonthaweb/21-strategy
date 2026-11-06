/**
 * Canonical hashing for the decision-lab.
 *
 * Every persisted run pins the identity of the thing it measured. A resume is only
 * accepted when the recomputed identity matches the manifest, so a source, rules or
 * candidate change can never silently mix results from two different experiments.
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

/** Source files that can change a decision or a score. Sorted and content-hashed. */
const IDENTITY_FILES = [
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

export interface SourceIdentity {
  readonly gitCommit: string;
  readonly gitDirty: boolean;
  readonly filesHash: string;
  readonly files: ReadonlyArray<{ path: string; sha256: string }>;
}

let cachedSource: SourceIdentity | null = null;

/** Content hash of every decision-relevant source file plus the Git checkout state. */
export function sourceIdentity(): SourceIdentity {
  if (cachedSource) return cachedSource;
  const files = IDENTITY_FILES.map((path) => {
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
  cachedSource = { gitCommit, gitDirty, filesHash: hash(files), files };
  return cachedSource;
}
