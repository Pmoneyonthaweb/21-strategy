/**
 * 21 Blitz UNDO-RECOVERY STRESS CORPUS: real game positions in which every placement of the card busts and the
 * previous placement can be undone – the situations the live recovery planner is invoked in. Positions come from the
 * deterministic simulator (BLITZ_SIM_SEARCH, the audit's shipping arm) played over a fixed deck file, re-played
 * through the app's own rules engine (`applyCard`) so that each item is a genuine `GameState`. The corpus is committed
 * so that latency measurements on different machines use IDENTICAL inputs.
 *
 *   npx tsx scripts/blitzRecoveryCorpus.ts [--decks product-audit/decks/undo-final-1000.json] [--count 100]
 *       [--out docs/blitz-undo-reliability/stress-corpus.json]
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { execSync } from 'node:child_process';
import type { CardMove, GameState } from '../src/types/game';
import { BLITZ_RULES, blitzRulesVersion } from '../src/config/blitzRules';
import { BLITZ_SIM_SEARCH, blitzEvaluator } from '../src/config/blitzEngine';
import { rankAt } from '../src/engine/cards';
import { getCompactRules, moveHold, moveTarget } from '../src/engine/compactGame';
import { applyCard, createInitialState } from '../src/engine/gameEngine';
import { createSearchV2 } from '../src/engine/strategyEngineV2';
import { loadValueModel } from '../src/engine/valueModel';
import { DEFAULT_BLITZ_SIM, simulateBlitzGame, type BlitzSimConfig, type BlitzTraceStep } from '../src/engine/blitzPlanning';

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i >= 0 ? process.argv[i + 1]! : d;
};
const decksPath = arg('decks', 'product-audit/decks/undo-final-1000.json');
const count = Number(arg('count', '100'));
const outPath = arg('out', 'docs/blitz-undo-reliability/stress-corpus.json');

export interface CorpusItem {
  readonly deckId: string;
  /** 1-based index of the busting card in the deal. */
  readonly step: number;
  /** Cards still in the deck when the busting card was dealt (after the previous placement). */
  readonly cardsLeft: number;
  /** Inside the live exact-endgame window (OPTIMAL_ENDGAME_CARDS = 12 cards including the busting card). */
  readonly inEndgameWindow: boolean;
  /** The position the previous card was decided on (actionHistory stripped – the planner does not read it). */
  readonly prevState: GameState;
  readonly prevCard: string;
  readonly prevMove: CardMove;
  readonly card: string;
  /** The simulator's value of accepting the bust (its acceptValue) – the live path uses the live recommendation's value. */
  readonly acceptValue: number;
  /** What the simulator decided (audit): the best alternative's value and its gain after the time cost. */
  readonly simBestAlternative: number | null;
  readonly simGain: number | null;
  readonly simRecovered: boolean;
}

const ARM_NONE: BlitzSimConfig = { ...DEFAULT_BLITZ_SIM, peek: 'none', recovery: true };
const toMove = (m: number): CardMove => (moveHold(m) >= 0 ? { type: 'HOLD_AND_PLAY', holdColumn: moveHold(m), column: moveTarget(m) } : { type: 'PLAY', column: moveTarget(m) });
const strip = (g: GameState): GameState => ({ ...g, actionHistory: [] });

function mustApply(g: GameState, card: string, move: CardMove): GameState {
  const r = applyCard(g, card as GameState['cardsSeen'][number], move, {}, BLITZ_RULES);
  if (!r.ok) throw new Error(r.error.message);
  return r.state;
}

/** Re-play one simulated deck through the rules engine and collect every position where a recovery was considered. */
function collect(deckId: string, order: readonly number[], trace: readonly BlitzTraceStep[]): CorpusItem[] {
  const out: CorpusItem[] = [];
  let g = createInitialState(BLITZ_RULES);
  let prevBefore: GameState | null = null;
  let prevCard = '';
  let prevMove: CardMove | null = null;
  for (let k = 0; k < trace.length; k++) {
    const st = trace[k]!;
    const card = rankAt(order[k]!);
    if (st.recovery) {
      if (!prevBefore || !prevMove) throw new Error(`${deckId} step ${k + 1}: recovery considered without a previous placement`);
      const cardsLeft = g.remainingDeck.reduce((a, b) => a + b, 0);
      out.push({
        deckId,
        step: k + 1,
        cardsLeft,
        inEndgameWindow: cardsLeft <= 12,
        prevState: strip(prevBefore),
        prevCard,
        prevMove,
        card,
        acceptValue: st.recovery.acceptValue,
        simBestAlternative: st.recovery.bestAlternative,
        simGain: st.recovery.gain,
        simRecovered: st.recovered,
      });
    }
    if (st.recovered) {
      if (st.replaceMove === undefined || !prevBefore) throw new Error(`${deckId} step ${k + 1}: recovered step without a re-placement`);
      g = mustApply(prevBefore, prevCard, toMove(st.replaceMove));
    }
    const before = g;
    g = mustApply(g, card, toMove(st.move));
    prevBefore = before;
    prevCard = card;
    prevMove = toMove(st.move);
  }
  return out;
}

const file = JSON.parse(readFileSync(decksPath, 'utf8')) as { name: string; setHash: string; decks: { id: string; ranks: number[] }[] };
const search = createSearchV2(loadValueModel(blitzEvaluator().model), getCompactRules(BLITZ_RULES), BLITZ_SIM_SEARCH);
const items: CorpusItem[] = [];
let decksPlayed = 0;
const t0 = performance.now();
for (const d of file.decks) {
  if (items.length >= count) break;
  const trace: BlitzTraceStep[] = [];
  const r = simulateBlitzGame(Uint8Array.from(d.ranks), search, ARM_NONE, trace);
  decksPlayed++;
  if (r.recoveriesConsidered === 0) continue;
  const got = collect(d.id, d.ranks, trace);
  if (got.length !== r.recoveriesConsidered) throw new Error(`${d.id}: ${got.length} positions collected, simulator considered ${r.recoveriesConsidered}`);
  for (const it of got) if (items.length < count) items.push(it);
  process.stdout.write(`\r${decksPlayed} decks → ${items.length} positions (${((performance.now() - t0) / 1000).toFixed(0)} s)   `);
}
process.stdout.write('\n');
const commit = (() => {
  try {
    return execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
})();
const inWindow = items.filter((i) => i.inEndgameWindow).length;
const out = {
  purpose: 'Fixed stress corpus for the 21 Blitz live undo-recovery planner: forced-bust positions with an undoable previous placement',
  generated: new Date().toISOString(),
  commit,
  deckSet: { file: decksPath, name: file.name, setHash: file.setHash, decksPlayed },
  configuration: { simulator: 'BLITZ_SIM_SEARCH', arm: 'none (recovery on, no peeks)', model: blitzEvaluator().model.name, rulesVersion: blitzRulesVersion() },
  count: items.length,
  inEndgameWindow: inWindow,
  simRecovered: items.filter((i) => i.simRecovered).length,
  items,
};
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(out) + '\n');
console.log(`${items.length} positions from ${decksPlayed} decks (${inWindow} inside the 12-card endgame window, ${out.simRecovered} recovered by the simulator) → ${outPath}`);
