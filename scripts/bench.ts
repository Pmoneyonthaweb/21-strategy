/**
 * Decision-latency benchmark (spec §43): 10,000 realistic valid positions,
 * timing the exact recommendMove() call the live UI makes.
 *
 *   npm run bench                 # fast + expectimax (live settings)
 *   npm run bench -- --n 20000
 */
import { generateBenchPositions, runDecisionBenchmark, summarizeLatency, type LatencySummary } from '../src/engine/benchmark';
import type { RecommendOptions } from '../src/engine/strategyEngine';
import { MAX_DECISION_TIME_MS } from '../src/engine/strategyEngine';

function arg(name: string, def: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1]! : def;
}

const n = Number(arg('n', '10000'));
/** --json: print one machine-readable line (used by src/tests/benchmark.test.ts, which runs this in a real Node process). */
const json = process.argv.includes('--json');
const t0 = performance.now();
const positions = generateBenchPositions(n, 424242);
if (!json) console.log(`Generated ${positions.length.toLocaleString()} valid positions in ${(performance.now() - t0).toFixed(0)}ms`);

const configs: { name: string; opts: RecommendOptions; count: number }[] = [
  { name: 'Fast heuristic', opts: { engine: 'fast' }, count: n },
  { name: `Expectimax d1 (${MAX_DECISION_TIME_MS}ms cap)`, opts: { engine: 'expectimax', maxDepth: 1 }, count: n },
  { name: `Expectimax d2 (${MAX_DECISION_TIME_MS}ms cap) [LIVE DEFAULT]`, opts: { engine: 'expectimax', maxDepth: 2 }, count: n },
  { name: `Expectimax d3 adaptive (${MAX_DECISION_TIME_MS}ms cap)`, opts: { engine: 'expectimax', maxDepth: 3 }, count: Math.min(n, 2000) },
];

const row = (name: string, s: LatencySummary, extra = '') =>
  `${name.padEnd(46)} n=${String(s.samples).padStart(6)}  mean ${s.mean.toFixed(3).padStart(7)}  median ${s.median.toFixed(3).padStart(7)}  p95 ${s.p95
    .toFixed(3)
    .padStart(7)}  p99 ${s.p99.toFixed(3).padStart(7)}  max ${s.max.toFixed(3).padStart(7)} ms${extra}`;

const results: Record<string, LatencySummary & { over20: number; over50: number }> = {};
if (!json) console.log('');
for (const c of configs) {
  if (json && c.opts.maxDepth === 3) continue; // the adaptive-depth row is informational only
  const samples = runDecisionBenchmark(positions.slice(0, c.count), c.opts);
  const s = summarizeLatency(samples);
  const over20 = samples.filter((x) => x > 20).length;
  const over50 = samples.filter((x) => x > 50).length;
  const id = c.opts.engine === 'fast' ? 'fast' : `expectimax${c.opts.maxDepth}`;
  results[id] = { ...s, over20, over50 };
  if (!json) console.log(row(c.name, s, `   >20ms: ${over20}  >50ms: ${over50}`));
}
if (json) console.log(JSON.stringify(results));
