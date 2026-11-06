import { packSummary, getColumnTable } from '../../src/engine/columnTable';
import { boardSetups, enumerateSetups, formatSetup, pathText } from '../research/setupPaths';

const table = getColumnTable();
const deck = [4, 4, 4, 4, 4, 4, 4, 4, 4, 16];

function code(cards: number, hard: number, ace = false, sevens = false): number {
  const c = packSummary({ cardCount: cards, hardTotal: hard, hasAce: ace, allSevens: sevens });
  if (!table.valid[c]) throw new Error(`invalid code ${c}`);
  return c;
}

const empty = enumerateSetups(0, deck);
console.log('empty', 'targets', empty.targets.length, 'P', empty.targetProbability.toFixed(3), 'fallback', empty.fallbackProbability.toFixed(3), 'nodes', empty.nodes, 'trunc', empty.truncated);
console.log(formatSetup(empty).slice(0, 8).join('\n'));

const eleven = enumerateSetups(code(2, 11), deck, { inHand: 9 });
console.log('\n11:', eleven.immediate.map((p) => `${pathText(p)} ${p.kind} ${p.probability.toFixed(3)}`), 'current', eleven.currentCard?.kind);
console.log('finishers', eleven.finishers.map((f) => `${f.rank}:${f.copies}:${f.probability.toFixed(3)}`));

const eighteen = enumerateSetups(code(4, 18), deck, { inHand: 3 });
console.log('\n18/4:', eighteen.immediate.map((p) => `${pathText(p)} ${p.kind} ${p.points}`), 'current', eighteen.currentCard?.kind, 'fallbacks', eighteen.fallbacks.map((p) => `${pathText(p)} ${p.kind}`));
console.log('finishers', eighteen.finishers.map((f) => `${f.rank}:${f.copies}:${f.probability.toFixed(3)}`));

const eighteenNo3 = enumerateSetups(code(4, 18), [4, 4, 4, 4, 4, 4, 4, 4, 4, 16].map((v, i) => (i === 2 ? 0 : v)));
console.log('\n18/4 no 3s: immediate', eighteenNo3.immediate.length, 'fallbacks', eighteenNo3.fallbacks.length, 'targetP', eighteenNo3.targetProbability);

const seven = enumerateSetups(code(2, 14, false, true), deck, { inHand: 7 });
console.log('\n777:', seven.currentCard?.kind, seven.immediate.map((p) => p.kind));

const board = boardSetups([0, 0, 0, 0], deck, 9, 3);
console.log('\nboard', board.targetLanes, board.flexibility, board.columns.map((c) => c.targets.length), board.truncated);
