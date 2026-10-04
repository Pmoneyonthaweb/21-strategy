import { describe, expect, it } from 'vitest';
import type { Rank } from '../types/game';
import { RANKS } from '../types/game';
import { GAME_RULES, withRules, type GameRules } from '../config/gameRules';
import { evaluateColumn } from '../engine/scoringEngine';
import { evaluateHand } from '../engine/handEvaluator';
import {
  F_BUST,
  F_CLEARS,
  F_SCORED,
  columnToCode,
  getColumnTable,
  scoreTypesFromFlags,
  RANK_STRIDE,
} from '../engine/columnTable';

function checkTable(rules: GameRules) {
  const table = getColumnTable(rules);
  const seen = new Map<number, Rank[]>();
  const queue: Rank[][] = [[]];
  seen.set(0, []);
  let checked = 0;
  while (queue.length) {
    const col = queue.shift()!;
    const code = columnToCode(col);
    expect(table.valid[code]).toBe(1);
    const hv = evaluateHand(col);
    expect(table.total[code]).toBe(hv.total);
    expect(table.count[code]).toBe(col.length);
    for (let r = 0; r < table.nr; r++) {
      const next = [...col, RANKS[r]!];
      const ev = evaluateColumn(next, rules);
      const i = code * RANK_STRIDE + r;
      const f = table.flags[i]!;
      expect(!!(f & F_BUST)).toBe(ev.busted);
      expect(!!(f & F_CLEARS)).toBe(ev.clears);
      expect(!!(f & F_SCORED)).toBe(ev.points > 0);
      expect(table.points[i]).toBe(ev.points);
      expect(scoreTypesFromFlags(f)).toEqual(ev.scores);
      const expectedNext = ev.clears ? 0 : columnToCode(next);
      expect(table.next[i]).toBe(expectedNext);
      checked++;
      if (!ev.clears && !ev.busted && !seen.has(expectedNext)) {
        seen.set(expectedNext, next);
        queue.push(next);
      }
    }
  }
  return { checked, states: seen.size, table };
}

describe('compact column transition table', () => {
  it('matches the canonical scoring engine for every reachable column (default rules)', () => {
    const { checked, states, table } = checkTable(GAME_RULES);
    expect(states).toBe(table.reachable.length + 1); // + empty column
    expect(checked).toBe(states * 10);
  });

  it('matches under ADDITIVE stacking and non-clearing busts', () => {
    checkTable(withRules({ stacking: { mode: 'ADDITIVE' } }));
    checkTable(withRules({ stacking: { mode: 'CUSTOM', threeSevensPlus21: true, fiveCard21PlusFiveCard: true } }));
    checkTable(withRules({ bustClearsColumn: false }));
  });

  it('distinct summaries → distinct codes; code 0 is empty', () => {
    expect(columnToCode([])).toBe(0);
    expect(columnToCode(['7', '7'])).not.toBe(columnToCode(['6', '8']));
    expect(columnToCode(['A', '5'])).not.toBe(columnToCode(['6']));
    expect(columnToCode(['2', '5'])).toBe(columnToCode(['5', '2']));
  });
});
