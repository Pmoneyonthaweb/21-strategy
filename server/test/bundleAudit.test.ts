/**
 * The production browser assets must contain no engine implementation, model data or research tooling, and no
 * source maps. Runs against dist/ (built by `vite build`); when dist/ is absent the test builds it.
 */
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { auditDist, FORBIDDEN_PATTERNS } from '../../scripts/hosted/auditBundle';

const root = path.resolve(__dirname, '..', '..');
const dist = path.join(root, 'dist');

describe('production bundle', () => {
  it('ships no engine code, models, research tooling or source maps', () => {
    if (!existsSync(path.join(dist, 'index.html'))) execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite', 'build'], { cwd: root, stdio: 'ignore' });
    const result = auditDist(dist);
    expect(result.files).toBeGreaterThan(2);
    expect(result.findings).toEqual([]);
  }, 180_000);

  it('the patterns would catch the research app (sanity check of the audit itself)', () => {
    const sample = 'export const MODEL = { name: "streak-full-v2", weights: [1,2] }; function loadValueModel(){}';
    expect(FORBIDDEN_PATTERNS.some((p) => p.re.test(sample))).toBe(true);
  });
});
