/**
 * Decision-latency benchmark. Generates realistic, VALID positions (by
 * playing real games with a mix of recommended and random moves) and times
 * the full `recommendMove` call the live UI makes (candidates, breakdowns,
 * reasons, optional expectimax).
 */
import type { CardMove, GameState, Rank } from '../types/game';
import { GAME_RULES } from '../config/gameRules';
import { applyCard, createInitialState } from './gameEngine';
import { createRng, rankAt, shuffledDeckIndices } from './cards';
import { recommendMove, type RecommendOptions } from './strategyEngine';

export interface BenchPosition {
  readonly state: GameState;
  readonly card: Rank;
}

export function generateBenchPositions(count: number, seed = 424242): BenchPosition[] {
  const out: BenchPosition[] = [];
  const rng = createRng(seed);
  let g = 0;
  while (out.length < count) {
    const order = shuffledDeckIndices(createRng(seed * 31 + g++), GAME_RULES);
    let state = createInitialState();
    for (let i = 0; i < order.length && !state.gameOver && out.length < count; i++) {
      const card = rankAt(order[i]!);
      out.push({ state, card });
      // Mostly follow the engine, sometimes play randomly to create messy boards.
      let move: CardMove;
      if (rng() < 0.2) {
        move = { type: 'PLAY', column: Math.floor(rng() * GAME_RULES.columnCount) };
      } else {
        move = recommendMove(state, card).move;
      }
      const res = applyCard(state, card, move);
      if (!res.ok) break;
      state = res.state;
    }
  }
  return out;
}

export interface LatencySummary {
  readonly samples: number;
  readonly mean: number;
  readonly median: number;
  readonly p95: number;
  readonly p99: number;
  readonly max: number;
  readonly min: number;
}

export function summarizeLatency(samples: readonly number[]): LatencySummary {
  const s = [...samples].sort((a, b) => a - b);
  const at = (p: number) => s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))] ?? 0;
  const mean = s.reduce((a, b) => a + b, 0) / Math.max(1, s.length);
  return { samples: s.length, mean, median: at(0.5), p95: at(0.95), p99: at(0.99), max: s[s.length - 1] ?? 0, min: s[0] ?? 0 };
}

const now: () => number =
  typeof performance !== 'undefined' && typeof performance.now === 'function' ? () => performance.now() : () => Date.now();

/** Time `recommendMove` on every position (after a short warm-up). Returns per-decision ms. */
export function runDecisionBenchmark(positions: readonly BenchPosition[], options: RecommendOptions = {}): number[] {
  const warm = Math.min(200, positions.length);
  for (let i = 0; i < warm; i++) recommendMove(positions[i]!.state, positions[i]!.card, options);
  const samples: number[] = new Array(positions.length);
  for (let i = 0; i < positions.length; i++) {
    const p = positions[i]!;
    const t = now();
    recommendMove(p.state, p.card, options);
    samples[i] = now() - t;
  }
  return samples;
}
