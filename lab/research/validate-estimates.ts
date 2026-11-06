/**
 * Verification-only check: compare the shared sampled continuation estimate
 * with the exact expectimax value in late decisions.
 *
 * This is NOT a scoring path. With `forceSample`, the analysis bypasses the
 * exact solver and uses 128 shared without-replacement continuations under the
 * fixed safe-greedy policy. The exact solver uses the same rules but an optimal
 * continuation, so a difference measures both sampling noise and the
 * continuation-policy gap. It cannot be used to rank candidates.
 *
 *   npx tsx lab/research/validate-estimates.ts --out lab/evidence/late-sample-check.json
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { performance } from 'node:perf_hooks';
import { BASELINE } from './candidates';
import { playDeck } from './play';
import { analyseDecision, moveLabel } from './analysis';
import { ROLE_SEEDS } from './decks';

interface Row {
  readonly seed: number;
  readonly index: number;
  readonly turn: number;
  readonly cardsLeft: number;
  readonly actions: number;
  readonly exactBest: string;
  readonly sampledBest: string;
  readonly agree: boolean;
  readonly exactRegret: number;
  readonly sampledRegret: number;
  readonly maxAbsError: number;
  readonly meanAbsError: number;
  readonly rows: Array<{ move: string; exact: number; sampled: number; error: number; se: number }>;
}

function main(): void {
  const argv = process.argv.slice(2);
  const arg = (key: string, fallback: string): string => {
    const i = argv.indexOf(`--${key}`);
    return i >= 0 && argv[i + 1] ? argv[i + 1]! : fallback;
  };
  const out = arg('out', 'lab/evidence/late-sample-check.json');
  const decks = Number(arg('decks', '4'));
  const limit = Number(arg('decisions', '10'));
  const rollouts = Number(arg('rollouts', '128'));
  const seed = ROLE_SEEDS.smoke;
  const results: Row[] = [];
  const started = performance.now();
  for (let index = 0; index < decks && results.length < limit; index++) {
    const record = playDeck(BASELINE, seed, index, true);
    for (const decision of record.decisions) {
      if (results.length >= limit) break;
      const left = decision.state.n + 1;
      if (left > 12) continue;
      const exact = analyseDecision(decision, seed, index, BASELINE, { rollouts: 2, sampleSeed: 7 });
      if (!exact.exact) continue;
      const sampled = analyseDecision(decision, seed, index, BASELINE, { rollouts, sampleSeed: 7, forceSample: true });
      if (sampled.actions.length < 2) continue;
      const byMove = new Map(sampled.actions.map((a) => [a.move, a]));
      const rows = exact.actions
        .filter((a) => byMove.has(a.move))
        .map((a) => {
          const s = byMove.get(a.move)!;
          return { move: moveLabel(decision.state, decision.rank, a.move), exact: a.mean, sampled: s.mean, error: s.mean - a.mean, se: s.se };
        });
      if (!rows.length) continue;
      const abs = rows.map((r) => Math.abs(r.error));
      results.push({
        seed,
        index,
        turn: decision.turn,
        cardsLeft: left,
        actions: rows.length,
        exactBest: moveLabel(decision.state, decision.rank, exact.best),
        sampledBest: moveLabel(decision.state, decision.rank, sampled.best),
        agree: exact.best === sampled.best,
        exactRegret: exact.regret,
        sampledRegret: sampled.regret,
        maxAbsError: Math.max(...abs),
        meanAbsError: abs.reduce((a, b) => a + b, 0) / abs.length,
        rows,
      });
    }
  }
  const agrees = results.filter((r) => r.agree).length;
  const payload = {
    kind: 'late-sample-check',
    generatedAt: new Date().toISOString(),
    engine: { id: BASELINE.id, label: BASELINE.label },
    method: `exact expectimax vs ${rollouts} shared without-replacement continuations under the fixed safe-greedy policy`,
    warning: 'Differences include continuation-policy bias, not only sampling error; verification only, never a benchmark.',
    decisions: results.length,
    bestActionAgreement: results.length ? agrees / results.length : 0,
    maxAbsError: results.length ? Math.max(...results.map((r) => r.maxAbsError)) : 0,
    meanAbsError: results.length ? results.reduce((a, r) => a + r.meanAbsError, 0) / results.length : 0,
    meanRegretDifference: results.length ? results.reduce((a, r) => a + (r.sampledRegret - r.exactRegret), 0) / results.length : 0,
    elapsedMs: performance.now() - started,
    rows: results,
  };
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(payload, null, 2) + '\n');
  console.log(
    `${results.length} late decisions; best-action agreement ${(payload.bestActionAgreement * 100).toFixed(1)}%; ` +
      `mean max abs error ${payload.maxAbsError.toFixed(0)}; mean abs error ${payload.meanAbsError.toFixed(0)}; ` +
      `mean regret difference ${payload.meanRegretDifference.toFixed(0)}; ${(payload.elapsedMs / 1000).toFixed(1)} s`,
  );
  for (const r of results) console.log(`  index ${r.index} turn ${r.turn} left ${r.cardsLeft}: exact ${r.exactBest} / sampled ${r.sampledBest}, max |err| ${r.maxAbsError.toFixed(0)}`);
  console.log(`wrote ${out}`);
}

main();
