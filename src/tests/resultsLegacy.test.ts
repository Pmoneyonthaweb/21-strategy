/**
 * Recorded real games across the move to ONE production engine: entries stored by earlier builds
 * (tagged with whatever strategy MODE string was selectable then) keep loading, are shown as
 * "Legacy · <mode>", and never enter the simulation-vs-reality comparison. Whatever is in storage,
 * loading must not throw.
 */
import { describe, expect, it } from 'vitest';
import { OPTIMAL_ENGINE } from '../config/optimalEngine';
import {
  RESULTS_KEY,
  engineTagLabel,
  filterResults,
  isOptimalGame,
  loadResults,
  newOptimalGame,
  normaliseResults,
  saveResults,
  outcomeOf,
  parseScoreLines,
  summariseResults,
  zTest,
  type RealGame,
} from '../hooks/realResults';
import { MemoryStorage, THROWING_STORAGE } from './memoryStorage';

/** An entry exactly as the build with strategy modes wrote it. */
function legacy(id: number, score: number, mode: unknown, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id, at: '2026-09-01T18:00:00.000Z', score, opponent: null, mode, notes: '', ...extra };
}

describe('normaliseResults (pure)', () => {
  it.each([null, '', '{', 'null', '42', '"SCORE"', 'true', '{"score":8000}', 'undefined'])('stored text %j → an empty list, no throw', (raw) => {
    expect(normaliseResults(raw)).toEqual([]);
  });

  it('legacy entries keep their mode string – every mode an earlier build could store', () => {
    const modes = ['CLASSIC', 'SCORE', 'SAFE', 'HIGH_ROLL', 'DYNAMIC'];
    const games = normaliseResults(JSON.stringify(modes.map((m, i) => legacy(i + 1, 8000 + i, m))));
    expect(games.map((g) => g.mode)).toEqual(modes);
    expect(games.map((g) => g.score)).toEqual([8000, 8001, 8002, 8003, 8004]);
    expect(games.every((g) => g.engine === undefined)).toBe(true);
    expect(games.some(isOptimalGame)).toBe(false);
    expect(games.map(engineTagLabel)).toEqual(['Legacy · Classic', 'Legacy · SCORE', 'Legacy · SAFE', 'Legacy · HIGH-ROLL', 'Legacy · DYNAMIC']);
  });

  it('ANY mode string is tolerated – prototype keys, empty, very long – and a missing or mistyped one is just "Legacy"', () => {
    const long = 'X'.repeat(500);
    const stored = [
      legacy(1, 7000, '__proto__'),
      legacy(2, 7100, 'constructor'),
      legacy(3, 7200, 'toString'),
      legacy(4, 7300, 'hasOwnProperty'),
      legacy(5, 7400, ''),
      legacy(6, 7500, '   '),
      legacy(7, 7600, long),
      legacy(8, 7700, 42),
      legacy(9, 7800, null),
      legacy(10, 7900, { nested: true }),
      { id: 11, score: 8000 }, // no mode, no date, no notes, no opponent
    ];
    const games = normaliseResults(JSON.stringify(stored));
    expect(games).toHaveLength(stored.length);
    const labels = games.map(engineTagLabel);
    expect(labels.slice(0, 4)).toEqual(['Legacy · __proto__', 'Legacy · constructor', 'Legacy · toString', 'Legacy · hasOwnProperty']);
    expect(labels[4]).toBe('Legacy');
    expect(labels[5]).toBe('Legacy');
    expect(labels[6]!.length).toBeLessThan(40); // shortened for display …
    expect(games[6]!.mode).toBe(long); // … but stored untouched
    expect(labels.slice(7)).toEqual(['Legacy', 'Legacy', 'Legacy', 'Legacy']);
    for (const g of games) expect(isOptimalGame(g)).toBe(false);
    expect(games[10]).toEqual({ id: 11, at: '', score: 8000, opponent: null, notes: '' });
    expect(({} as Record<string, unknown>).mode).toBeUndefined();
  });

  it('non-objects and entries without a numeric score are dropped; every other field is repaired on its own', () => {
    const stored = [
      null,
      7,
      'SCORE',
      [1, 2],
      true,
      { id: 1, score: '8000', mode: 'SAFE' }, // score is text
      { id: 2, score: NaN },
      { id: 3, mode: 'SCORE' }, // no score
      { id: 4, at: 12345, score: 8100, opponent: '7000', mode: 'SAFE', notes: { a: 1 } },
      { id: 5, at: 'not a date', score: 8200, opponent: 7000, engine: 99, notes: 'kept' },
    ];
    const games = normaliseResults(JSON.stringify(stored));
    expect(games).toEqual([
      { id: 4, at: '', score: 8100, opponent: null, mode: 'SAFE', notes: '' },
      { id: 5, at: 'not a date', score: 8200, opponent: 7000, notes: 'kept' },
    ]);
  });

  it('ids are unique afterwards (they key the list and address deletions)', () => {
    const games = normaliseResults(JSON.stringify([legacy(5, 8000, 'SAFE'), legacy(5, 8100, 'SAFE'), { score: 8200 }, { id: 'x', score: 8300 }, legacy(1, 8400, 'SCORE')]));
    expect(games.map((g) => g.score)).toEqual([8000, 8100, 8200, 8300, 8400]);
    expect(new Set(games.map((g) => g.id)).size).toBe(games.length);
    expect(games[0]!.id).toBe(5);
  });
});

describe('Optimal-tagged entries', () => {
  it('a new game is tagged { engine: OPTIMAL_ENGINE.id } and carries no mode', () => {
    const at = new Date('2026-09-21T09:30:00.000Z');
    const g = newOptimalGame(9100, 8700, 'close one', at);
    expect(g).toEqual({ id: at.getTime(), at: at.toISOString(), score: 9100, opponent: 8700, engine: OPTIMAL_ENGINE.id, notes: 'close one' });
    expect(g).not.toHaveProperty('mode');
    expect(isOptimalGame(g)).toBe(true);
    expect(engineTagLabel(g)).toBe(OPTIMAL_ENGINE.label);
  });

  it('only the CURRENT engine id counts as Optimal; another engine tag is legacy', () => {
    const [current, other, both] = normaliseResults(
      JSON.stringify([
        { id: 1, score: 9000, engine: OPTIMAL_ENGINE.id },
        { id: 2, score: 9000, engine: 'optimal-0' },
        { id: 3, score: 9000, engine: 'optimal-0', mode: 'SCORE' },
      ]),
    ) as [RealGame, RealGame, RealGame];
    expect(isOptimalGame(current)).toBe(true);
    expect(isOptimalGame(other)).toBe(false);
    expect(engineTagLabel(other)).toBe('Legacy · optimal-0');
    expect(engineTagLabel(both)).toBe('Legacy · SCORE');
  });

  it('save → load round-trips a mixed list unchanged, touching only the results key', () => {
    const storage = new MemoryStorage({ 'twentyone.session.v1': '{"saved":"game"}', 'twentyone.settings.v2': '{"debug":true}' });
    const list = [...normaliseResults(JSON.stringify([legacy(1, 8000, 'HIGH_ROLL', { opponent: 7500, notes: 'old' })])), newOptimalGame(9000, null, '', new Date(2_000_000))];
    saveResults(storage, list);
    expect(loadResults(storage)).toEqual(list);
    expect(storage.touched).toEqual([RESULTS_KEY]);
    expect(storage.getItem('twentyone.session.v1')).toBe('{"saved":"game"}');
    expect(storage.getItem('twentyone.settings.v2')).toBe('{"debug":true}');
  });

  it('a store that throws yields an empty list and a silent save', () => {
    expect(loadResults(THROWING_STORAGE)).toEqual([]);
    expect(() => saveResults(THROWING_STORAGE, [newOptimalGame(1, null, '')])).not.toThrow();
  });
});

describe('filter + statistics: engines are never mixed in the simulation comparison', () => {
  const games: RealGame[] = [
    ...normaliseResults(JSON.stringify([legacy(1, 4000, 'CLASSIC'), legacy(2, 5000, 'SAFE', { opponent: 6000 }), legacy(3, 6000, 'whatever')])),
    newOptimalGame(9000, 8000, '', new Date(10)),
    newOptimalGame(8000, 8500, '', new Date(11)),
  ];

  it('All / Optimal / Legacy', () => {
    expect(filterResults(games, 'ALL')).toEqual(games);
    expect(filterResults(games, 'OPTIMAL').map((g) => g.score)).toEqual([9000, 8000]);
    expect(filterResults(games, 'LEGACY').map((g) => g.score)).toEqual([4000, 5000, 6000]);
    expect(filterResults(games, 'ALL')).not.toBe(games); // a copy: the caller may sort it
  });

  it('the comparison set is the Optimal-tagged games only', () => {
    const optimal = summariseResults(games.filter(isOptimalGame));
    expect(optimal.n).toBe(2);
    expect(optimal.mean).toBe(8500);
    expect(optimal.withOpp).toBe(2);
    expect(optimal.winRate).toBe(0.5);
    const all = summariseResults(games);
    expect(all.n).toBe(5);
    expect(all.mean).toBe(6400);
    expect(all.best).toBe(9000);
    expect(all.worst).toBe(4000);
  });

  it('no Optimal games yet → an empty comparison set (the view shows its empty state)', () => {
    const onlyLegacy = games.filter((g) => !isOptimalGame(g));
    const optimal = summariseResults(onlyLegacy.filter(isOptimalGame));
    expect(optimal).toMatchObject({ n: 0, mean: 0, median: 0, roll10: null, roll20: null, oppMean: null, winRate: null });
    expect(zTest(optimal.mean, OPTIMAL_ENGINE.sim.mean, OPTIMAL_ENGINE.sim.sd, optimal.n)).toEqual({ z: 0, p: 1 });
  });

  it('z-test against OPTIMAL_ENGINE.sim: the simulated mean itself is unremarkable, a far-off mean is not', () => {
    const sim = OPTIMAL_ENGINE.sim;
    const same = zTest(sim.mean, sim.mean, sim.sd, 25);
    expect(same.z).toBe(0);
    expect(same.p).toBeCloseTo(1, 5);
    const low = zTest(sim.mean - sim.sd, sim.mean, sim.sd, 25); // one sd low over 25 games = 5 standard errors
    expect(low.z).toBeCloseTo(-5, 9);
    expect(low.p).toBeLessThan(0.001);
    expect(zTest(9000, sim.mean, 0, 10)).toEqual({ z: 0, p: 1 });
  });
});

describe('win / loss record (outcomeOf, summariseResults)', () => {
  const g = (score: number, opponent: number | null) => newOptimalGame(score, opponent, '', new Date(2026, 8, 26, 12, score));
  it('classifies each game and counts the record, ties apart', () => {
    expect(outcomeOf(g(9000, 8200))).toBe('WIN');
    expect(outcomeOf(g(8000, 8200))).toBe('LOSS');
    expect(outcomeOf(g(8200, 8200))).toBe('TIE');
    expect(outcomeOf(g(8200, null))).toBeNull();
    const s = summariseResults([g(9000, 8200), g(8000, 8200), g(8200, 8200), g(7000, null), g(9500, 9000)]);
    expect(s.withOpp).toBe(4);
    expect([s.wins, s.losses, s.ties]).toEqual([2, 1, 1]);
    expect(s.winRate).toBe(0.5); // a tie is not a win
    expect(s.avgMargin).toBe((800 - 200 + 0 + 500) / 4);
    expect(s.roll10WinRate).toBe(0.5);
  });
  it('the rolling win rate uses the last 10 games that have an opponent', () => {
    const games = [...Array.from({ length: 10 }, () => g(5000, 9000)), ...Array.from({ length: 10 }, () => g(9000, 5000))];
    const s = summariseResults(games);
    expect(s.wins).toBe(10);
    expect(s.losses).toBe(10);
    expect(s.winRate).toBe(0.5);
    expect(s.roll10WinRate).toBe(1);
    expect(summariseResults([g(7000, null)]).roll10WinRate).toBeNull();
  });
});

describe('parseScoreLines (pasted lists)', () => {
  it('reads "me - opponent" lines in the common spellings, skips what it cannot read', () => {
    const { games, skipped } = parseScoreLines('6050 - 8950\n9,650 vs 9750\n8200-7850\n 7050 , 7050\n10000 7150\n8600\nMe vs opponent\n\nabc - 5');
    expect(games).toEqual([
      { score: 6050, opponent: 8950 },
      { score: 9650, opponent: 9750 },
      { score: 8200, opponent: 7850 },
      { score: 7050, opponent: 7050 },
      { score: 10000, opponent: 7150 },
      { score: 8600, opponent: null },
    ]);
    expect(skipped).toEqual(['Me vs opponent', 'abc - 5']);
  });
  it('the 43 real games: 19 wins, 22 losses, 2 ties', () => {
    const text = `6050 - 8950\n9650 - 9750\n8200 - 7850\n9300 - 7550\n9450 - 9500\n7200 - 8400\n12050 - 9250\n6900 - 6850\n10900 - 7750\n7750 - 8100\n7050 - 7050\n9250 - 7200\n9900 - 6600\n9900 - 9200\n9350 - 6800\n8800 - 7750\n8500 - 8600\n7750 - 10050\n11500 - 10550\n5050 - 9500\n7750 - 7550\n8450 - 9350\n8150 - 8650\n4800 - 8850\n5700 - 7650\n10000 - 7150\n10500 - 8400\n9550 - 9550\n8000 - 8950\n8250 - 10600\n9500 - 9800\n8450 - 10350\n8100 - 7550\n8450 - 9850\n9000 - 9750\n4950 - 8350\n9750 - 10050\n8400 - 8900\n8650 - 7050\n9650 - 9050\n8650 - 9750\n9700 - 5350\n8600 - 8300`;
    const { games } = parseScoreLines(text);
    expect(games).toHaveLength(43);
    const s = summariseResults(games.map((g, i) => newOptimalGame(g.score, g.opponent, '', new Date(2026, 8, 27, 8, 0, i))));
    expect([s.wins, s.losses, s.ties]).toEqual([19, 22, 2]);
    expect(Math.round(s.mean)).toBe(8547);
    expect(Math.round(s.oppMean!)).toBe(8559);
  });
});
