/**
 * PREDECLARED STEP (BENCHMARK_METHOD.md §4, §6): re-play every saved Bust replay through the APP's rules engine
 * (src/engine/gameEngine.ts applyCard on a GameState – not the compact simulator that produced the games). Same checks
 * as the repository's scripts/verifyReplays.ts (legal moves, final score = recorded score, every bust classified as
 * avoidable or locally forced), but the dealt cards are checked against the AUDIT's deck files (the repository's
 * checker compares with its own seeded deck streams, which these decks are deliberately not part of).
 *
 *   npx tsx product-audit/scripts/appReplay.ts --replays product-audit/replays/final/bust --decks product-audit/decks/bust-final-1000.json \
 *       --out product-audit/reference/appReplay-final.json
 * Exit 1 on any problem.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GAME_RULES } from '../../src/config/gameRules';
import { applyCard, createInitialState } from '../../src/engine/gameEngine';
import { moveHold, moveTarget } from '../../src/engine/compactGame';
import { RANKS, type CardMove, type GameState } from '../../src/types/game';

const arg = (k: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const dir = arg('replays')!;
const decks = (JSON.parse(readFileSync(arg('decks')!, 'utf8')) as { decks: { id: string; ranks: number[] }[] }).decks;
const toMove = (code: number): CardMove => {
  const h = moveHold(code);
  const t = moveTarget(code);
  return h >= 0 ? ({ type: 'HOLD_AND_PLAY', holdColumn: h, column: t } as CardMove) : ({ type: 'PLAY', column: t } as CardMove);
};
function legalMoves(state: GameState): CardMove[] {
  const out: CardMove[] = [];
  const nc = GAME_RULES.columnCount;
  for (let t = 0; t < nc; t++) out.push({ type: 'PLAY', column: t } as CardMove);
  if (state.holdsRemaining > 0) for (let h = 0; h < nc; h++) if (state.columns[h]!.length > 0) for (let t = 0; t < nc; t++) out.push({ type: 'HOLD_AND_PLAY', holdColumn: h, column: t } as CardMove);
  return out;
}

const summary: Record<string, unknown> = {};
let problems = 0;
for (const f of readdirSync(dir).filter((x) => x.endsWith('.jsonl')).sort()) {
  const rows = readFileSync(join(dir, f), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as { engine: string; index: number; score: number; cards: string; moves: string });
  let games = 0, scoreMismatch = 0, deckMismatch = 0, illegal = 0, endMismatch = 0, avoidable = 0, forced = 0;
  const bad: unknown[] = [];
  for (const row of rows) {
    games++;
    const cards = row.cards.split(',').map(Number);
    const moves = row.moves.split(',').map(Number);
    const deck = decks[row.index]!.ranks;
    if (cards.some((c, i) => c !== deck[i]) || moves.length !== cards.length) {
      deckMismatch++;
      bad.push({ index: row.index, problem: 'cards differ from the deck file or moves/cards length differ' });
    }
    let state = createInitialState(GAME_RULES);
    let played = 0;
    for (let i = 0; i < cards.length; i++) {
      const rank = RANKS[cards[i]!]!;
      const before = state.bustsUsed;
      const res = applyCard(state, rank, toMove(moves[i]!), {}, GAME_RULES);
      if (!res.ok) {
        illegal++;
        bad.push({ index: row.index, card: i + 1, problem: 'illegal move' });
        break;
      }
      if (res.state.bustsUsed > before) {
        const safe = legalMoves(state).some((m) => {
          const r = applyCard(state, rank, m, {}, GAME_RULES);
          return r.ok && r.state.bustsUsed === before;
        });
        if (safe) avoidable++;
        else forced++;
      }
      state = res.state;
      played = i + 1;
      if (state.gameOver) break;
    }
    // the game must end exactly where the replay ends: at the 3rd bust or after the 52nd card
    if (played !== cards.length || (cards.length < 52 && !state.gameOver)) {
      endMismatch++;
      bad.push({ index: row.index, problem: `replay has ${cards.length} cards, app ended after ${played} (gameOver ${state.gameOver})` });
    }
    if (state.currentScore !== row.score) {
      scoreMismatch++;
      bad.push({ index: row.index, problem: `score app ${state.currentScore} vs recorded ${row.score}` });
    }
  }
  const engine = rows[0]?.engine ?? f;
  summary[f] = { engine, games, scoreMismatch, deckMismatch, illegal, endMismatch, avoidableBusts: avoidable, locallyForcedBusts: forced, problems: bad.slice(0, 20) };
  problems += scoreMismatch + deckMismatch + illegal + endMismatch;
  console.log(`${f.padEnd(34)} games ${games} · score mismatches ${scoreMismatch} · deck mismatches ${deckMismatch} · illegal ${illegal} · end mismatches ${endMismatch} · busts: avoidable ${avoidable}, locally forced ${forced}`);
}
const out = arg('out');
if (out) writeFileSync(out, JSON.stringify({ generatedAt: new Date().toISOString(), dir, deckFile: arg('decks'), rules: 'GAME_RULES (Triumph 21)', summary }, null, 1));
process.exit(problems > 0 ? 1 : 0);
