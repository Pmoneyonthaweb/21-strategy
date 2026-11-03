/**
 * PRODUCTION BUNDLE AUDIT – fails when any engine implementation, model data or research identifier is found in
 * the built browser assets (dist/). Run after `vite build`: `npm run audit:bundle`. The same check is a test
 * (server/test/bundleAudit.test.ts) so CI catches a regression.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

export const FORBIDDEN_PATTERNS: readonly { readonly name: string; readonly re: RegExp }[] = [
  { name: 'production model name', re: /streak-full-v2/ },
  { name: 'maze model name', re: /maze-lin-v1/ },
  { name: 'any generated model name', re: /optimal-lin-v1|optimal-net-v1|safe-[bc]-v1|highroll-[bd]-v1|blitz-lin-v1|maze-pilot-v0|reranker-v1|score-v[2-4]|streak-(base|cap|chain|exact|lc|long|longexact|pi2)-v1/ },
  { name: 'value-model loader', re: /loadValueModel|ValueModelData|PHASE_BOUNDS/ },
  { name: 'search engine', re: /createSearchV2|recommendMoveV2|OPTIMAL_LIVE_SEARCH|OPTIMAL_SIM_SEARCH|OPTIMAL_WORKER_SEARCH|SAFE_EVERYWHERE|endgameSafeOnly|rootPruneKeep/ },
  { name: 'endgame solver', re: /EndgameSolver|solveEndgame|endgameStats/ },
  { name: 'feature extractor', re: /extractFeatures|chainReadiness|CHAIN_POLICY/ },
  { name: 'fast heuristic weights', re: /STRATEGY_WEIGHTS|boardEvaluator|evalMoveInPlace/ },
  { name: 'ponder worker', re: /ponderSteps|ponderSignature|ponder\.worker/ },
  { name: 'research tooling', re: /SimulationLab|simulation\.worker|CoachView|challengerConfig|oracleCheck|rolloutTieBreak|planUndoRecoveryLive|decidePeek/ },
  { name: 'engine registry / server code', re: /engineRegistry|internalId|SUPABASE_SERVICE_ROLE_KEY|DATABASE_URL/ },
  { name: 'large numeric weight tables', re: /(-?\d+\.\d{6,},){40}/ },
];

export interface AuditResult {
  readonly files: number;
  readonly bytes: number;
  readonly findings: readonly { file: string; pattern: string; sample: string }[];
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const p = path.join(dir, entry);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

export function auditDist(distDir: string): AuditResult {
  const files = walk(distDir).filter((f) => /\.(js|mjs|css|html|json|webmanifest|map|wasm|txt)$/.test(f) || !path.extname(f));
  const findings: { file: string; pattern: string; sample: string }[] = [];
  let bytes = 0;
  for (const file of files) {
    if (file.endsWith('.map')) findings.push({ file, pattern: 'source map shipped', sample: '' });
    if (/\.wasm$/.test(file)) findings.push({ file, pattern: 'WebAssembly shipped', sample: '' });
    const text = readFileSync(file, 'utf8');
    bytes += Buffer.byteLength(text);
    for (const { name, re } of FORBIDDEN_PATTERNS) {
      const m = re.exec(text);
      if (m) findings.push({ file, pattern: name, sample: text.slice(Math.max(0, m.index - 40), m.index + 60).replace(/\s+/g, ' ') });
    }
  }
  return { files: files.length, bytes, findings };
}

const invokedDirectly = process.argv[1] && /auditBundle\.(ts|js)$/.test(process.argv[1]);
if (invokedDirectly) {
  const dist = path.resolve(process.argv[2] ?? 'dist');
  const result = auditDist(dist);
  process.stdout.write(`audited ${result.files} files (${(result.bytes / 1024).toFixed(0)} KB) in ${dist}\n`);
  for (const f of result.findings) process.stdout.write(`  FOUND ${f.pattern} in ${path.relative(dist, f.file)}: …${f.sample}…\n`);
  if (result.findings.length > 0) {
    process.stdout.write('bundle audit FAILED\n');
    process.exit(1);
  }
  process.stdout.write('bundle audit passed: no engine code, model data or research tooling in the browser assets\n');
}
