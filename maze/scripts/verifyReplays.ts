/**
 * INDEPENDENT RE-SIMULATION of a paired run from its REPLAYS (dealt cards + chosen move per card), using the app's UI
 * game engine (src/engine/gameEngine.ts applyCard) – a different implementation from the compact simulator the
 * benchmark played with. Checks, per engine:
 *   - every deck index of the deck file appears exactly once (no duplicated or missing game across shards),
 *   - the dealt cards are exactly the deck file's order (a prefix of it: the game may end early),
 *   - every move is legal in the UI engine, and the re-simulated final score equals the replay's recorded score,
 *   - the game ends exactly where the replay ends (game over, or the deck is exhausted).
 * Writes a per-deck CSV (deck, engine scores, busts, holds, completed, perfect) from the RE-SIMULATION only, so that the
 * statistics can be recomputed from it without any benchmark helper.
 *   npx tsx maze/scripts/verifyReplays.ts --decks maze/decks/final2-5000.json --replays maze/results/final2/replays \
 *        --engines optimal,optimal@m=maze-lin-v1c --out maze/results/final2/verify-resim.csv
 * --replays may be a directory with <engine>.jsonl files or a directory of shard sub-directories.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { applyCard, createInitialState } from '../../src/engine/gameEngine';
import { rankAt } from '../../src/engine/cards';
import { GAME_RULES } from '../../src/config/gameRules';
import type { CardMove } from '../../src/types/game';

const arg = (k: string, d?: string) => (process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1] : d);
const decks = JSON.parse(readFileSync(arg('decks')!, 'utf8'));
const root = arg('replays')!;
const engines = arg('engines')!.split(',');
const fileName = (e: string) => `${e.replace(/[^A-Za-z0-9=+.-]/g, '_')}.jsonl`;
const dirs = existsSync(`${root}/${fileName(engines[0]!)}`)
  ? [root]
  : readdirSync(root).filter((d) => statSync(`${root}/${d}`).isDirectory()).sort().map((d) => `${root}/${d}`);

interface Row { score: number; busts: number; avoidable: number; holds: number; completed: number; perfect: number; cards: number }
// every move the UI engine accepts for this card (plain placements and Hold-then-place)
function allMoves(): CardMove[] {
  const out: CardMove[] = [];
  for (let t = 0; t < GAME_RULES.columnCount; t++) out.push({ type: 'PLAY', column: t });
  for (let h = 0; h < GAME_RULES.columnCount; h++) for (let t = 0; t < GAME_RULES.columnCount; t++) out.push({ type: 'HOLD_AND_PLAY', holdColumn: h, column: t });
  return out;
}
const ALL = allMoves();
const results = new Map<string, Map<number, Row>>();
let problems = 0;
const problem = (m: string) => {
  problems++;
  if (problems <= 30) console.error('PROBLEM', m);
};
for (const e of engines) {
  const byDeck = new Map<number, Row>();
  results.set(e, byDeck);
  for (const dir of dirs) {
    const f = `${dir}/${fileName(e)}`;
    if (!existsSync(f)) {
      problem(`missing ${f}`);
      continue;
    }
    for (const line of readFileSync(f, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const g = JSON.parse(line) as { index: number; score: number; cards: string; moves: string };
      if (byDeck.has(g.index)) problem(`${e}: deck ${g.index} appears twice`);
      const deck = decks.decks[g.index];
      if (!deck) {
        problem(`${e}: deck ${g.index} not in deck file`);
        continue;
      }
      const cards = g.cards.split(',').map(Number);
      const moves = g.moves.split(',').map(Number);
      if (cards.length !== moves.length) problem(`${e} #${g.index}: ${cards.length} cards but ${moves.length} moves`);
      for (let i = 0; i < cards.length; i++) if (cards[i] !== deck.ranks[i]) { problem(`${e} #${g.index}: card ${i} differs from the deck file`); break; }
      let s = createInitialState(GAME_RULES);
      let ok = true;
      let avoidable = 0;
      for (let i = 0; i < cards.length; i++) {
        if (s.gameOver) { problem(`${e} #${g.index}: replay continues after game over (card ${i})`); ok = false; break; }
        const hold = (moves[i]! >> 3) - 1;
        const target = moves[i]! & 7;
        const mv: CardMove = hold >= 0 ? { type: 'HOLD_AND_PLAY', holdColumn: hold, column: target } : { type: 'PLAY', column: target };
        const r = applyCard(s, rankAt(cards[i]! as never), mv, {}, GAME_RULES);
        if (!r.ok) { problem(`${e} #${g.index}: card ${i} move ${moves[i]} rejected: ${r.error.message}`); ok = false; break; }
        if (r.state.bustsUsed > s.bustsUsed) {
          // AVOIDABLE = some other legal move for this card would not have busted (checked by the UI engine itself)
          const before = s;
          if (ALL.some((alt) => { const q = applyCard(before, rankAt(cards[i]! as never), alt, {}, GAME_RULES); return q.ok && q.state.bustsUsed === before.bustsUsed; })) avoidable++;
        }
        s = r.state;
      }
      if (ok && !s.gameOver && cards.length < deck.ranks.length) problem(`${e} #${g.index}: replay stops at card ${cards.length} but the game is not over`);
      if (ok && s.currentScore !== g.score) problem(`${e} #${g.index}: re-simulated ${s.currentScore} ≠ recorded ${g.score}`);
      byDeck.set(g.index, {
        score: s.currentScore,
        busts: s.bustsUsed,
        avoidable,
        holds: s.holdsUsed,
        completed: s.gameOverReason === 'DECK_COMPLETE' || cards.length === deck.ranks.length ? 1 : 0,
        perfect: s.perfectBonusAwarded ? 1 : 0,
        cards: cards.length,
      });
    }
  }
  for (let i = 0; i < decks.count; i++) if (!byDeck.has(i)) problem(`${e}: deck ${i} has no result`);
  console.log(`${e}: ${byDeck.size} games re-simulated from ${dirs.length} replay director${dirs.length === 1 ? 'y' : 'ies'}`);
}
const header = ['deck', ...engines.flatMap((e) => ['score', 'busts', 'avoidable', 'holds', 'completed', 'perfect'].map((k) => `${e}:${k}`))];
const lines = [header.join(',')];
for (let i = 0; i < decks.count; i++) {
  lines.push([i, ...engines.flatMap((e): (number | string)[] => { const r = results.get(e)!.get(i); return r ? [r.score, r.busts, r.avoidable, r.holds, r.completed, r.perfect] : ['', '', '', '', '', '']; })].join(','));
}
writeFileSync(arg('out')!, lines.join('\n') + '\n');
console.log(`${problems} problems · per-deck re-simulation → ${arg('out')}`);
if (problems) process.exit(1);
