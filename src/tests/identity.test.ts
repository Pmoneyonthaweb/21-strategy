import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, normalize } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { compatibility, defaultSet, loadShard, manifestFor, type ExperimentPlan } from '../../lab/research/experiment';
import { candidateById } from '../../lab/research/candidates';
import {
  hashFileList,
  IDENTITY_VERSION,
  identityFiles,
  REPO_ROOT,
  sourceIdentity,
} from '../../lab/research/hash';

/** Transitive relative-import closure of the modules that can choose a move. */
function policyClosure(roots: readonly string[]): Set<string> {
  const seen = new Set<string>();
  const stack = roots.map((p) => normalize(p));
  while (stack.length) {
    const path = stack.pop()!;
    if (seen.has(path)) continue;
    seen.add(path);
    const src = readFileSync(join(REPO_ROOT, path), 'utf8');
    for (const match of src.matchAll(/from\s+'([^']+)'/g)) {
      const spec = match[1]!;
      if (!spec.startsWith('.')) continue;
      const base = normalize(join(dirname(path), spec));
      for (const candidate of [`${base}.ts`, `${base}/index.ts`]) {
        if (existsSync(join(REPO_ROOT, candidate))) {
          stack.push(candidate);
          break;
        }
      }
    }
  }
  return seen;
}

const ROOTS = [
  'lab/research/policy.ts',
  'lab/research/candidates.ts',
  'lab/research/play.ts',
  'lab/research/experiment.ts',
];

describe('experiment identity coverage', () => {
  it('covers the transitive policy import closure in v2', () => {
    const closure = policyClosure(ROOTS);
    const covered = new Set(identityFiles(IDENTITY_VERSION));
    const missing = [...closure].filter((path) => !covered.has(path)).sort();
    expect(closure.size).toBeGreaterThan(50);
    expect(missing).toEqual([]);
  });

  it('includes the setup tie-break modules that v1 missed', () => {
    const v2 = identityFiles(2);
    expect(v2).toContain('lab/research/setupFlex.ts');
    expect(v2).toContain('lab/research/setupPaths.ts');
  });

  it('still exposes the frozen v1 list for historical manifests', () => {
    const v1 = identityFiles(1);
    const v2 = identityFiles(2);
    expect(v1.length).toBeLessThan(v2.length);
    expect(v1.every((path) => v2.includes(path))).toBe(true);
    expect(v1).not.toContain('lab/research/setupFlex.ts');
  });

  it('changes the file hash when any single covered file changes', () => {
    const files = sourceIdentity().files;
    const base = hashFileList(files);
    for (const index of [0, Math.floor(files.length / 2), files.length - 1]) {
      const tampered = files.map((file, i) =>
        i === index ? { ...file, sha256: 'f'.repeat(64) } : file,
      );
      expect(hashFileList(tampered)).not.toBe(base);
    }
  });
});

describe('resume compatibility', () => {
  const plan: ExperimentPlan = {
    id: 'identity-test',
    purpose: 'screen',
    role: 'smoke',
    pairs: 1,
    shards: 1,
    acceptance: {
      minimumGain: 25,
      maxP10Loss: 150,
      maxBelow6000Increase: 1.5,
      pairs: 1,
      confidence: 0.95,
    },
    candidateIds: ['setup-completion-300'],
    primaryComparison: 'test',
    notes: [],
  };
  const candidate = candidateById('setup-completion-300');
  const set = defaultSet('smoke', 1);
  const dir = mkdtempSync(join(tmpdir(), 'decision-lab-identity-'));

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('refuses a checkpoint produced by different policy source', () => {
    const path = join(dir, 'tampered.jsonl');
    const stored = {
      ...manifestFor({ plan, candidate, set, shard: 0, identityVersion: 2, createdAt: '' }),
      compatibility: compatibility({ plan, candidate, set, shard: 0, identityVersion: 2, sourceHash: 'a'.repeat(64) }),
    };
    writeFileSync(path, JSON.stringify(stored) + '\n');
    const expectedFor = (version: number) => ({
      ...manifestFor({ plan, candidate, set, shard: 0, identityVersion: version, createdAt: '' }),
      compatibility: compatibility({
        plan,
        candidate,
        set,
        shard: 0,
        identityVersion: version,
        sourceHash: 'b'.repeat(64),
      }),
    });
    expect(() => loadShard(path, expectedFor)).toThrow(/incompatible checkpoint/);
  });

  it('still verifies a historical v1 checkpoint against the frozen v1 list', () => {
    const path = join(dir, 'historical.jsonl');
    const stored = manifestFor({ plan, candidate, set, shard: 0, identityVersion: 1, createdAt: '' });
    writeFileSync(path, JSON.stringify(stored) + '\n');
    const expectedFor = (version: number) =>
      manifestFor({ plan, candidate, set, shard: 0, identityVersion: version, createdAt: '' });
    const loaded = loadShard(path, expectedFor);
    expect(loaded.pairs).toEqual([]);
    expect(loaded.manifest.identityVersion).toBe(1);
  });

  it('writes v2 as the current identity version', () => {
    const manifest = manifestFor({ plan, candidate, set, shard: 0, identityVersion: IDENTITY_VERSION, createdAt: '' });
    expect(manifest.identityVersion).toBe(2);
    expect(manifest.source.files.length).toBe(identityFiles(2).length);
  });
});
