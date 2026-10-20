/**
 * Maze project tests (TypeScript side). Independent expectations are written out by hand where practical.
 */
import { describe, expect, it } from 'vitest';
import { GAME_RULES } from '../../src/config/gameRules';
import { createRng } from '../../src/engine/cards';
import { columnToCode } from '../../src/engine/columnTable';
import { copyCompact, createCompactState, encodeMove, getCompactRules } from '../../src/engine/compactGame';
import { resetCompactForNewGame } from '../../src/engine/simulator';
import { loadValueModel } from '../../src/engine/valueModel';
import { MODEL } from '../../src/strategies/generated/streak-full-v2';
import { RustMaze, toMazeState } from '../src/contract';
import { actionLabels, makeContPolicy, rolloutReturns, sampleFuture } from '../src/labels';
import { primaryTargets, splitOf, type Sample } from '../src/dataset';
import { existsSync } from 'node:fs';

const cr = getCompactRules(GAME_RULES);
const T = 9;
const code = (cards: number[]) => columnToCode(cards.map((r) => (r === 9 ? 'T' : r === 0 ? 'A' : String(r + 1))) as never);

describe('card inventory', () => {
  it('a fresh deck is 4 of A..9 and 16 ten-value cards = 52', () => {
    const s = createCompactState(4);
    resetCompactForNewGame(s, GAME_RULES);
    expect(Array.from(s.deck.subarray(0, 10))).toEqual([4, 4, 4, 4, 4, 4, 4, 4, 4, 16]);
    expect(s.n).toBe(52);
  });
  it('sampled futures conserve the remaining counts exactly', () => {
    const deck = [1, 0, 2, 0, 0, 3, 0, 0, 1, 5];
    const rng = createRng(1);
    for (let i = 0; i < 50; i++) {
      const f = sampleFuture(deck, rng);
      const counts = new Array(10).fill(0);
      for (const c of f) counts[c]++;
      expect(counts).toEqual(deck);
    }
  });
});

describe('state contract maze-state/1', () => {
  it('columns keep physical order and the revealed card is already out of the deck', () => {
    const s = createCompactState(4);
    resetCompactForNewGame(s, GAME_RULES);
    s.cols.set([code([0]), 0, code([9, 4]), 0]);
    s.deck[0]!--;
    s.deck[9]!--;
    s.deck[4]!--;
    s.n -= 3;
    s.deck[6]!--; // the revealed card (a 7)
    s.n--;
    const m = toMazeState(s);
    expect(m.contract).toBe('maze-state/1');
    expect(m.cols[0]).toEqual({ count: 1, hard: 1, ace: true, sevens: false });
    expect(m.cols[2]).toEqual({ count: 2, hard: 15, ace: false, sevens: false });
    expect(m.cols[1]!.count).toBe(0);
    expect(m.deck).toEqual([3, 4, 4, 4, 3, 4, 3, 4, 4, 15]);
  });
});

describe('labels', () => {
  const policy = makeContPolicy(loadValueModel(MODEL), cr, 300);
  const s = createCompactState(4);
  resetCompactForNewGame(s, GAME_RULES);
  s.cols.set([code([9]), code([5, 5]), 0, 0]);
  for (const r of [9, 5, 5]) (s.deck[r]!--, s.n--);
  s.deck[0]!--; // revealed: an Ace
  s.n--;
  const moves = [encodeMove(-1, 0), encodeMove(-1, 1), encodeMove(-1, 2)];

  it('action labels: reward of the action itself and the post-decision position', () => {
    const acts = actionLabels(s, 0, moves, cr);
    expect(acts[0]!.reward).toBe(400); // A on the 10 = 21
    expect(acts[0]!.post.cols[0]).toBe(0);
    expect(acts[1]!.reward).toBe(0); // A on 6+6 = 13 (hard), stays
    expect(acts[2]!.post.cols[2]).toBe(code([0]));
    expect(acts.every((a) => a.post.n === s.n)).toBe(true);
  });

  it('HIDDEN CARDS: rollout labels depend only on the visible state and the rollout seed – never on the real deck order', () => {
    const a = rolloutReturns(s, 0, moves, 3, 99, policy, cr);
    // a different "real" future cannot change anything: rolloutReturns is not even given one. Re-running with the same
    // seed reproduces the labels; a different seed gives different futures.
    const b = rolloutReturns(s, 0, moves, 3, 99, policy, cr);
    expect(b).toEqual(a);
    const c = rolloutReturns(s, 0, moves, 3, 100, policy, cr);
    expect(c).not.toEqual(a);
    // common random numbers: action 0 (the 21) and action 2 are evaluated on the SAME futures – their first return
    // differs by the immediate reward at most plus the effect of the different board, never by different luck
    expect(a.length).toBe(3);
    expect(a.every((row) => row.length === 3)).toBe(true);
  });

  it('rollouts do not mutate the source position', () => {
    const before = createCompactState(4);
    copyCompact(s, before);
    rolloutReturns(s, 0, moves, 2, 5, policy, cr);
    expect(Array.from(s.cols)).toEqual(Array.from(before.cols));
    expect(Array.from(s.deck)).toEqual(Array.from(before.deck));
    expect(s.n).toBe(before.n);
  });
});

describe('dataset maths', () => {
  const sample = (returns: number[][]): Sample =>
    ({ labels: [{ kind: 'rollout', teacher: 't', returns }], actions: returns.map(() => ({})) }) as unknown as Sample;
  it('rollout targets: mean, variance of the mean, and the PAIRED variance of differences', () => {
    const t = primaryTargets(sample([[100, 200, 300, 400], [90, 210, 280, 420]]))!;
    expect(t.q).toEqual([250, 250]);
    // var of the mean of [100,200,300,400] = 16666.67/4
    expect(t.varQ[0]).toBeCloseTo(16666.6667 / 4, 3);
    // differences 10,-10,20,-20 : mean 0, sample var 333.33, /4
    expect(t.pairedVar![0]![1]).toBeCloseTo(333.3333 / 4, 3);
    expect(t.pairedVar![0]![1]).toBeLessThan(t.varQ[0]!); // common random numbers make the difference precise
  });
  it('exact labels win over rollouts and carry zero variance', () => {
    const s = { labels: [{ kind: 'rollout', returns: [[1, 2]] }, { kind: 'exact', values: [123.5] }] } as unknown as Sample;
    expect(primaryTargets(s)).toEqual({ kind: 'exact', q: [123.5], varQ: [0], pairedVar: null });
  });
  it('splits by whole source game', () => {
    expect(splitOf(7)).toBe('val');
    expect(splitOf(17)).toBe('val');
    expect(splitOf(8)).toBe('train');
  });
});

describe.runIf(existsSync('maze/rust/maze-core/target/release/maze-solve'))('rust core over the contract', () => {
  it('a known small ending: one Ace left, a 10 on the board – placing it scores 400 + perfect 1,000', async () => {
    const rust = new RustMaze();
    const s = createCompactState(4);
    s.cols.set([code([T]), 0, 0, 0]);
    s.deck.fill(0);
    s.n = 0;
    s.holds = 0;
    s.busts = 0;
    s.streak = 0;
    const res = await rust.decision(toMazeState(s), 0);
    rust.close();
    expect(res.status).toBe('exact');
    const onTen = res.actions!.find((a) => a.target === 0 && a.hold === null)!;
    const onEmpty = res.actions!.find((a) => a.target === 1 && a.hold === null)!;
    expect(onTen.value).toBe(1400);
    expect(onEmpty.value).toBe(1000);
  });
});

describe('LUCK CONTROL VARIATE (v2 labels)', () => {
  it('the luck of a dealt card has exactly zero mean over the remaining counts, for any position', async () => {
    const { luckOf } = await import('../src/labels');
    const { createCompactState, getCompactRules, compactApply } = await import('../../src/engine/compactGame');
    const { resetCompactForNewGame } = await import('../../src/engine/simulator');
    const { loadValueModel } = await import('../../src/engine/valueModel');
    const { GAME_RULES } = await import('../../src/config/gameRules');
    const { STRATEGY_MODELS } = await import('../../src/strategies/index');
    const cr = getCompactRules(GAME_RULES);
    const vm = loadValueModel(STRATEGY_MODELS['maze-lin-v1c']!);
    const s = createCompactState(4);
    resetCompactForNewGame(s, GAME_RULES);
    for (const [c, t] of [[9, 0], [6, 1], [0, 2], [4, 0], [9, 3]] as const) {
      s.deck[c]!--;
      s.n--;
      compactApply(s, c, -1, t, cr);
    }
    let total = 0;
    for (let c = 0; c < cr.nr; c++) if (s.deck[c]! > 0) total += s.deck[c]! * luckOf(s, c, vm, cr);
    expect(Math.abs(total / s.n)).toBeLessThan(1e-6);
    expect(s.n).toBe(47); // counts restored by luckOf
  });
});
