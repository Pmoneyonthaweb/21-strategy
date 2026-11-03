/**
 * INDEPENDENT REPLAY VERIFICATION (phase 14). Re-plays every recorded game of a benchmark (pairedBenchmark --replays)
 * through the APP's game engine (gameEngine.applyCard on GameState – not the compact simulator that produced the
 * games) and checks, per game:
 *   · the dealt order is a legal 52-card deck prefix (count conservation) and matches the seeded deck of that index;
 *   · every recorded move is legal and the final score equals the benchmark's recorded score;
 *   · every bust is classified independently: AVOIDABLE when some other legal action (plain play or STAY-then-play)
 *     would not have busted, LOCALLY FORCED otherwise.
 *
 *   npx tsx scripts/verifyReplays.ts --dir sim-results/safe-streak-phase14/replays [--set validation] [--out summary.json]
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { arg } from './simulate';
import { GAME_RULES } from '../src/config/gameRules';
import { applyCard, createInitialState } from '../src/engine/gameEngine';
import { createRng, deriveSeed, shuffledDeckIndices } from '../src/engine/cards';
import { moveHold, moveTarget } from '../src/engine/compactGame';
import { deckSetByName } from '../src/training/seeds';
import { RANKS, type CardMove, type GameState } from '../src/types/game';

const dir = arg('dir')!;
const set = deckSetByName(arg('set', 'validation')!);

function toMove(code: number): CardMove {
  const h = moveHold(code);
  const t = moveTarget(code);
  return h >= 0 ? ({ type: 'HOLD_AND_PLAY', holdColumn: h, column: t } as CardMove) : ({ type: 'PLAY', column: t } as CardMove);
}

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
  let games = 0;
  let scoreMismatch = 0;
  let deckMismatch = 0;
  let illegal = 0;
  let avoidable = 0;
  let forced = 0;
  const deck = new Uint8Array(52);
  for (const row of rows) {
    games++;
    const cards = row.cards.split(',').map(Number);
    const moves = row.moves.split(',').map(Number);
    shuffledDeckIndices(createRng(deriveSeed(set.seed, row.index)), GAME_RULES, deck);
    if (cards.some((c, i) => c !== deck[i])) deckMismatch++;
    let state = createInitialState(GAME_RULES);
    for (let i = 0; i < cards.length; i++) {
      const rank = RANKS[cards[i]!]!;
      const before = state.bustsUsed;
      const res = applyCard(state, rank, toMove(moves[i]!), {}, GAME_RULES);
      if (!res.ok) {
        illegal++;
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
      if (state.gameOver) break;
    }
    if (state.currentScore !== row.score) scoreMismatch++;
  }
  const engine = rows[0]?.engine ?? f;
  summary[engine] = { games, scoreMismatch, deckMismatch, illegal, avoidableBusts: avoidable, locallyForcedBusts: forced };
  problems += scoreMismatch + deckMismatch + illegal;
  console.log(`${engine.padEnd(28)} games ${games} · score mismatches ${scoreMismatch} · deck mismatches ${deckMismatch} · illegal moves ${illegal} · busts: avoidable ${avoidable}, locally forced ${forced}`);
}
const out = arg('out');
if (out) writeFileSync(out, JSON.stringify({ dir, set: set.name, summary }, null, 1));
process.exit(problems > 0 ? 1 : 0);
