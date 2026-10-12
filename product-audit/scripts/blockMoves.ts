/**
 * MOVES OF ONE BENCHMARK THREAD BLOCK at any revision (the 6c036de benchmark cannot write replays): plays decks
 * [start, start+count) in order with ONE chooser – the same carry-over of the endgame memo as a pairedBenchmark worker
 * whose block starts at `start` – and prints {deck, score, moves} per deck. The code is imported from --root.
 *
 *   npx tsx product-audit/scripts/blockMoves.ts --root /Users/alexirafael/21-strategy-lastgen-6c036de --engine optimal \
 *       --decks product-audit/decks/bust-final-1000.json --start 143 --count 11
 */
import { readFileSync } from 'node:fs';

const arg = (k: string, d?: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i >= 0 ? process.argv[i + 1]! : d!;
};
const root = arg('root');
const engine = arg('engine');
const start = Number(arg('start'));
const count = Number(arg('count'));
const decks = (JSON.parse(readFileSync(arg('decks'), 'utf8')) as { decks: { id: string; ranks: number[] }[] }).decks;
const { engineSpec, chooserFor } = (await import(`${root}/scripts/engines.ts`)) as typeof import('../../scripts/engines');
const { simulateGame } = (await import(`${root}/src/engine/simulator.ts`)) as typeof import('../../src/engine/simulator');
const { createCompactState } = (await import(`${root}/src/engine/compactGame.ts`)) as typeof import('../../src/engine/compactGame');
const { choose, ctx } = chooserFor(engineSpec(engine));
const s = createCompactState(ctx.cr.rules.columnCount);
for (let i = start; i < start + count; i++) {
  const moves: number[] = [];
  const r = simulateGame(Uint8Array.from(decks[i]!.ranks), choose, ctx, s, (_r, m) => moves.push(m));
  console.log(JSON.stringify({ deck: decks[i]!.id, score: r.score, moves: moves.join(',') }));
}
