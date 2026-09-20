/**
 * Automated latency benchmark (spec §24 / §43).
 *
 * The Vitest runtime evaluates modules through its own transform/module runner,
 * which measured ~6× slower than plain Node for the very same engine code
 * (fast: 0.016 → 0.038 ms; expectimax d2: 1.26 → 7.4 ms mean on one machine at
 * the same moment). The app never runs in that environment, so the real
 * assertions run `scripts/bench.ts` in a normal Node process – the same runtime
 * class as the browser JIT – and check its numbers. `npm run bench` prints the
 * full 10,000-position table.
 */
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { generateBenchPositions, runDecisionBenchmark, summarizeLatency, type LatencySummary } from '../engine/benchmark';
import { MAX_DECISION_TIME_MS } from '../engine/strategyEngine';

type BenchRow = LatencySummary & { over20: number; over50: number };

describe('decision latency', () => {
  it('generates 10,000 valid positions', () => {
    const positions = generateBenchPositions(10_000, 99);
    expect(positions).toHaveLength(10_000);
    for (const p of positions) expect(p.state.remainingDeck[['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T'].indexOf(p.card)]).toBeGreaterThan(0);
  });

  it('fast engine: p99 well under 20ms even inside the (slow) test runner', () => {
    const s = summarizeLatency(runDecisionBenchmark(generateBenchPositions(3000, 99), { engine: 'fast' }));
    console.log(`[bench/vitest] fast   mean ${s.mean.toFixed(3)}ms  median ${s.median.toFixed(3)}  p95 ${s.p95.toFixed(3)}  p99 ${s.p99.toFixed(3)}  max ${s.max.toFixed(3)}`);
    expect(s.p99).toBeLessThan(20);
  });

  it('real Node process: fast p99 < 5ms, live default (expectimax d2) p99 < 20ms and never far above the cap', () => {
    const out = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/bench.ts', '--n', '4000', '--json'], {
      cwd: process.cwd(),
      encoding: 'utf8',
      timeout: 180_000,
      windowsHide: true,
    });
    const rows = JSON.parse(out.trim().split('\n').pop()!) as Record<string, BenchRow>;
    const fast = rows.fast!;
    const live = rows.expectimax2!;
    const fmt = (s: BenchRow) => `mean ${s.mean.toFixed(3)}ms  median ${s.median.toFixed(3)}  p95 ${s.p95.toFixed(3)}  p99 ${s.p99.toFixed(3)}  max ${s.max.toFixed(3)}  >20ms ${s.over20}  >50ms ${s.over50}`;
    console.log(`[bench/node] fast    ${fmt(fast)}`);
    console.log(`[bench/node] exp d2  ${fmt(live)}`);
    expect(fast.samples).toBe(4000);
    expect(fast.p99).toBeLessThan(5);
    expect(live.samples).toBe(4000);
    expect(live.p99).toBeLessThan(20);
    expect(live.max).toBeLessThan(MAX_DECISION_TIME_MS + 25);
    expect(live.over50).toBe(0);
  });
});
