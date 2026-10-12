/**
 * ARTIFACT SIZES: the engine's model file, the transitive closure of engine source files (runtime imports only,
 * `import type` excluded) and – when the repo's own esbuild (a tsx dependency; nothing is installed) can be loaded –
 * the size of a minified single-file bundle of exactly what a server needs for that engine, raw and gzipped.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { Engine } from './engines';

const REPO = resolve(dirname(new URL(import.meta.url).pathname), '../../..');

function resolveImport(fromFile: string, spec: string): string | null {
  const base = resolve(dirname(fromFile), spec);
  for (const c of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) if (existsSync(c) && statSync(c).isFile()) return c;
  return null;
}

/** Runtime import closure of `entries` (repo-relative paths), following relative imports / re-exports only. */
export function importClosure(entries: readonly string[]): { files: number; totalBytes: number; list: { path: string; bytes: number }[] } {
  const seen = new Set<string>();
  const stack = entries.map((e) => resolve(REPO, e));
  const re = /(?:^|[\n;])\s*(import|export)\s+(type\s+)?(?:[^'"`;]*?\sfrom\s+)?['"]([^'"]+)['"]/g;
  while (stack.length) {
    const f = stack.pop()!;
    if (seen.has(f) || !existsSync(f)) continue;
    seen.add(f);
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(re)) {
      if (m[2]) continue; // import type / export type
      const spec = m[3]!;
      if (!spec.startsWith('.')) continue; // node builtins / packages
      const r = resolveImport(f, spec);
      if (r && !seen.has(r)) stack.push(r);
    }
  }
  const list = [...seen].map((p) => ({ path: relative(REPO, p), bytes: statSync(p).size })).sort((a, b) => b.bytes - a.bytes);
  return { files: list.length, totalBytes: list.reduce((a, b) => a + b.bytes, 0), list };
}

export function modelFile(modelName: string): { path: string; bytes: number | null } {
  const p = `src/strategies/generated/${modelName}.ts`;
  const abs = resolve(REPO, p);
  return { path: p, bytes: existsSync(abs) ? statSync(abs).size : null };
}

/** Engine-side entry points of a mode (what a server process must load to decide and apply moves). */
export function engineEntries(e: Engine): string[] {
  const common = ['src/engine/strategyEngineV2.ts', 'src/engine/valueModel.ts', 'src/engine/compactGame.ts', modelFile(e.modelName).path];
  return e.mode === 'bust'
    ? [...common, 'src/engine/boardEvaluator.ts', 'src/config/gameRules.ts', 'src/config/strategyWeights.ts']
    : [...common, 'src/engine/blitzPlanning.ts', 'src/config/blitzEngine.ts', 'src/config/blitzRules.ts'];
}

function bundleEntry(e: Engine): string {
  const m = modelFile(e.modelName).path.replace(/\.ts$/, '');
  if (e.mode === 'bust') {
    return [
      `export { createSearchV2, OPTIMAL_SIM_SEARCH, FROZEN_OPTIMAL7_SIM_SEARCH, SAFE_STREAK } from './src/engine/strategyEngineV2';`,
      `export { loadValueModel } from './src/engine/valueModel';`,
      `export { makeEvalContext } from './src/engine/boardEvaluator';`,
      `export { compactApply, createCompactState, getCompactRules } from './src/engine/compactGame';`,
      `export { GAME_RULES } from './src/config/gameRules';`,
      `export { STRATEGY_WEIGHTS } from './src/config/strategyWeights';`,
      `export { MODEL } from './${m}';`,
    ].join('\n');
  }
  return [
    `export { createSearchV2 } from './src/engine/strategyEngineV2';`,
    `export { loadValueModel } from './src/engine/valueModel';`,
    `export { compactApply, createCompactState, getCompactRules } from './src/engine/compactGame';`,
    `export { BLITZ_RULES } from './src/config/blitzRules';`,
    `export { BLITZ_SIM_SEARCH, BLITZ_TIME_MODEL, blitzEvaluator } from './src/config/blitzEngine';`,
    `export { decidePeek, placementReversible, planUndoRecovery, DEFAULT_BLITZ_SIM } from './src/engine/blitzPlanning';`,
  ].join('\n');
}

export async function bundleSize(e: Engine): Promise<{ bytes: number; gzipBytes: number; tool: string } | { error: string }> {
  try {
    const esbuild = await import('esbuild');
    const res = await esbuild.build({
      stdin: { contents: bundleEntry(e), resolveDir: REPO, loader: 'ts', sourcefile: 'server-engine-entry.ts' },
      bundle: true,
      minify: true,
      write: false,
      platform: 'node',
      format: 'esm',
      logLevel: 'silent',
    });
    const out = res.outputFiles[0]!.contents;
    return { bytes: out.byteLength, gzipBytes: gzipSync(out).byteLength, tool: `esbuild ${esbuild.version} (repo copy), minified ESM, tree-shaken` };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

export async function artifactSizes(e: Engine): Promise<Record<string, unknown>> {
  return {
    model: modelFile(e.modelName),
    engineSourceClosure: importClosure(engineEntries(e)),
    serverHarnessClosure: (() => {
      const c = importClosure(['product-audit/server/lib/engines.ts', 'product-audit/server/lib/game.ts']);
      return { files: c.files, totalBytes: c.totalBytes, note: 'what these tools load: scripts/engines.ts pulls every research engine definition and all 30+ value models (STRATEGY_MODELS)' };
    })(),
    bundle: await bundleSize(e),
  };
}
