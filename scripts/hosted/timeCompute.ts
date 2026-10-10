// Per-decision compute time of the server engine path (no HTTP, no workers): where does the latency come from?
import { compute } from '../../server/src/engine/compute';
import { createRng, shuffledDeck } from '../../src/engine/cards';
import { GAME_RULES } from '../../src/config/gameRules';
import { applyCard, createInitialState } from '../../src/engine/gameEngine';
import type { GameState } from '../../src/types/game';
const dto = (g: GameState) => ({ columns: g.columns, remainingDeck: g.remainingDeck, cardsProcessed: g.cardsProcessed, currentScore: g.currentScore, currentStreak: g.currentStreak, livesRemaining: g.livesRemaining, bustsUsed: g.bustsUsed, holdsRemaining: g.holdsRemaining, holdsUsed: g.holdsUsed, gameOver: g.gameOver, perfectRunStillPossible: g.perfectRunStillPossible });
const engine = (process.argv[2] ?? 'engine_a') as 'engine_a' | 'engine_b';
const budget = Number(process.argv[3] ?? "80");
const egBudget = Number(process.argv[4] ?? "400");
const rows: { n: number; ms: number; src: string | null }[] = [];
for (let g = 0; g < 2; g++) {
  const deck = shuffledDeck(createRng(4242 + g), GAME_RULES);
  let state = createInitialState(GAME_RULES);
  for (const card of deck) {
    if (state.gameOver) break;
    const t0 = performance.now();
    const r = compute({ engine, state: dto(state), card, knownNext: null, recovery: null, timeBudgetMs: budget, endgameBudgetMs: egBudget });
    rows.push({ n: state.remainingDeck.reduce((a, b) => a + b, 0), ms: performance.now() - t0, src: r.telemetry.source });
    const move = r.action === 'HOLD_AND_PLAY' && r.holdColumn !== null ? { type: 'HOLD_AND_PLAY' as const, holdColumn: r.holdColumn, column: r.column } : { type: 'PLAY' as const, column: r.column };
    const a = applyCard(state, card, move, {}, GAME_RULES);
    if (!a.ok) throw new Error(a.error.message);
    state = a.state;
  }
}
const s = rows.map((r) => r.ms).sort((a, b) => a - b);
const p = (q: number) => s[Math.floor(q * (s.length - 1))]!.toFixed(1);
console.log(`${engine} budget=${budget}/${egBudget}: decisions=${s.length} mean=${(s.reduce((a, b) => a + b, 0) / s.length).toFixed(1)} p50=${p(0.5)} p90=${p(0.9)} p95=${p(0.95)} max=${s[s.length - 1]!.toFixed(1)}`);
const late = rows.filter((r) => r.n <= 13);
const early = rows.filter((r) => r.n > 13);
const mean = (xs: typeof rows) => (xs.reduce((a, b) => a + b.ms, 0) / Math.max(1, xs.length)).toFixed(1);
console.log(`  >13 cards left: n=${early.length} mean=${mean(early)}   <=13 cards (exact endgame window): n=${late.length} mean=${mean(late)} max=${Math.max(...late.map((r) => r.ms)).toFixed(1)}`);
console.log('  sources:', Object.entries(rows.reduce((m, r) => ({ ...m, [r.src ?? 'null']: (m[r.src ?? 'null'] ?? 0) + 1 }), {} as Record<string, number>)).map(([k, v]) => `${k}=${v}`).join(' '));
