/**
 * Real-game results tracker (performance analysis only – never feeds the
 * strategy). Stored in localStorage. Compares the recorded scores with the
 * simulated distribution of the strategy mode that was used.
 */
import { useMemo, useState } from 'react';
import { LIVE_STRATEGIES, type StrategyMode } from '../config/liveStrategies';
import { useSettings } from '../hooks/settingsStore';

export interface RealGame {
  readonly id: number;
  readonly at: string;
  readonly score: number;
  readonly opponent: number | null;
  readonly mode: StrategyMode;
  readonly notes: string;
}

const KEY = 'twentyone.results.v1';

function load(): RealGame[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as RealGame[];
    return Array.isArray(arr) ? arr.filter((g) => typeof g.score === 'number') : [];
  } catch {
    return [];
  }
}

function save(list: RealGame[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

const f0 = (x: number) => Math.round(x).toLocaleString('en-US');
const pct = (x: number) => `${(x * 100).toFixed(0)}%`;

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)]!;
}

/** Two-sided z-test of the recorded mean against the simulated mean/sd. */
function zTest(realMean: number, simMean: number, simSd: number, n: number): { z: number; p: number } {
  if (n === 0 || simSd <= 0) return { z: 0, p: 1 };
  const z = (realMean - simMean) / (simSd / Math.sqrt(n));
  const p = 2 * (1 - normalCdf(Math.abs(z)));
  return { z, p };
}
function normalCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * x);
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  return 1 - d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
}

export function ResultsTracker({ onBack }: { onBack: () => void }) {
  const settings = useSettings();
  const [games, setGames] = useState<RealGame[]>(load);
  const [score, setScore] = useState('');
  const [opponent, setOpponent] = useState('');
  const [mode, setMode] = useState<StrategyMode>(settings.strategyMode);
  const [notes, setNotes] = useState('');
  const [filterMode, setFilterMode] = useState<StrategyMode | 'ALL'>('ALL');

  const add = () => {
    const sc = Number(score);
    if (!Number.isFinite(sc) || sc < 0) return;
    const op = opponent.trim() === '' ? null : Number(opponent);
    const next = [...games, { id: Date.now(), at: new Date().toISOString(), score: sc, opponent: Number.isFinite(op as number) ? op : null, mode, notes: notes.trim() }];
    setGames(next);
    save(next);
    setScore('');
    setOpponent('');
    setNotes('');
  };
  const remove = (id: number) => {
    const next = games.filter((g) => g.id !== id);
    setGames(next);
    save(next);
  };

  const shown = useMemo(() => (filterMode === 'ALL' ? games : games.filter((g) => g.mode === filterMode)), [games, filterMode]);
  const stats = useMemo(() => {
    const scores = shown.map((g) => g.score);
    const n = scores.length;
    const mean = n ? scores.reduce((a, b) => a + b, 0) / n : 0;
    const last = (k: number) => {
      const s = scores.slice(-k);
      return s.length ? s.reduce((a, b) => a + b, 0) / s.length : null;
    };
    const withOpp = shown.filter((g) => g.opponent !== null);
    const wins = withOpp.filter((g) => g.score > (g.opponent as number)).length;
    return {
      n,
      mean,
      median: median(scores),
      roll10: last(10),
      roll20: last(20),
      best: n ? Math.max(...scores) : 0,
      worst: n ? Math.min(...scores) : 0,
      ge8: n ? scores.filter((s) => s >= 8000).length / n : 0,
      ge9: n ? scores.filter((s) => s >= 9000).length / n : 0,
      ge10: n ? scores.filter((s) => s >= 10000).length / n : 0,
      oppMean: withOpp.length ? withOpp.reduce((a, g) => a + (g.opponent as number), 0) / withOpp.length : null,
      winRate: withOpp.length ? wins / withOpp.length : null,
      withOpp: withOpp.length,
    };
  }, [shown]);

  const simMode: StrategyMode = filterMode === 'ALL' ? settings.strategyMode : filterMode;
  const sim = LIVE_STRATEGIES[simMode].sim;
  const test = sim && stats.n > 0 ? zTest(stats.mean, sim.mean, sim.sd, stats.n) : null;

  return (
    <div className="lab">
      <div className="lab__head">
        <button type="button" className="btn btn--sm" onClick={onBack}>
          ← Play
        </button>
        <h2>Real results</h2>
        <span className="lab__sub">Recorded real games · never used by the strategy</span>
      </div>

      <section className="lab__card">
        <h3>Record a game</h3>
        <div className="lab__form">
          <label>
            My score
            <input type="number" inputMode="numeric" value={score} onChange={(e) => setScore(e.target.value)} placeholder="7400" />
          </label>
          <label>
            Opponent (optional)
            <input type="number" inputMode="numeric" value={opponent} onChange={(e) => setOpponent(e.target.value)} placeholder="6800" />
          </label>
          <label>
            Strategy mode used
            <select value={mode} onChange={(e) => setMode(e.target.value as StrategyMode)}>
              {(Object.keys(LIVE_STRATEGIES) as StrategyMode[]).map((m) => (
                <option key={m} value={m}>
                  {LIVE_STRATEGIES[m].label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Notes
            <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. mis-tapped twice" />
          </label>
        </div>
        <div className="lab__actions">
          <button type="button" className="btn btn--primary" disabled={score.trim() === ''} onClick={add}>
            Save game
          </button>
        </div>
      </section>

      <section className="lab__card">
        <h3>Performance</h3>
        <div className="lab__form">
          <label>
            Show
            <select value={filterMode} onChange={(e) => setFilterMode(e.target.value as StrategyMode | 'ALL')}>
              <option value="ALL">All modes</option>
              {(Object.keys(LIVE_STRATEGIES) as StrategyMode[]).map((m) => (
                <option key={m} value={m}>
                  {LIVE_STRATEGIES[m].label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {stats.n === 0 ? (
          <p className="lab__hint">No games recorded yet.</p>
        ) : (
          <table className="lab__table">
            <tbody>
              <tr>
                <td>Games played</td>
                <td>{stats.n}</td>
              </tr>
              <tr>
                <td>Average / median</td>
                <td>
                  {f0(stats.mean)} / {f0(stats.median)}
                </td>
              </tr>
              <tr>
                <td>Rolling 10 / 20</td>
                <td>
                  {stats.roll10 === null ? '—' : f0(stats.roll10)} / {stats.roll20 === null ? '—' : f0(stats.roll20)}
                </td>
              </tr>
              <tr>
                <td>Best / worst</td>
                <td>
                  {f0(stats.best)} / {f0(stats.worst)}
                </td>
              </tr>
              <tr>
                <td>≥ 8k / 9k / 10k</td>
                <td>
                  {pct(stats.ge8)} / {pct(stats.ge9)} / {pct(stats.ge10)}
                </td>
              </tr>
              {stats.oppMean !== null && (
                <tr>
                  <td>Opponent average · win rate</td>
                  <td>
                    {f0(stats.oppMean)} · {pct(stats.winRate ?? 0)} ({stats.withOpp} games)
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </section>

      <section className="lab__card">
        <h3>Simulation vs reality · {LIVE_STRATEGIES[simMode].label}</h3>
        {!sim ? (
          <p className="lab__hint">No simulated distribution is recorded for this mode yet.</p>
        ) : (
          <>
            <table className="lab__table">
              <thead>
                <tr>
                  <th />
                  <th>Simulated ({sim.games.toLocaleString('en-US')} decks)</th>
                  <th>Real ({stats.n})</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Average</td>
                  <td>{f0(sim.mean)}</td>
                  <td>{stats.n ? f0(stats.mean) : '—'}</td>
                </tr>
                <tr>
                  <td>Median</td>
                  <td>{f0(sim.median)}</td>
                  <td>{stats.n ? f0(stats.median) : '—'}</td>
                </tr>
                <tr>
                  <td>P10 / P90</td>
                  <td>
                    {f0(sim.p10)} / {f0(sim.p90)}
                  </td>
                  <td>—</td>
                </tr>
                <tr>
                  <td>≥ 8k / 9k / 10k</td>
                  <td>
                    {pct(sim.atLeast8k)} / {pct(sim.atLeast9k)} / {pct(sim.atLeast10k)}
                  </td>
                  <td>{stats.n ? `${pct(stats.ge8)} / ${pct(stats.ge9)} / ${pct(stats.ge10)}` : '—'}</td>
                </tr>
              </tbody>
            </table>
            {test && (
              <p className="lab__hint">
                Real mean − simulated mean = <b>{(stats.mean - sim.mean >= 0 ? '+' : '') + f0(stats.mean - sim.mean)}</b> points · z = {test.z.toFixed(2)}, p = {test.p.toFixed(3)}.{' '}
                {stats.n < 10
                  ? 'Record at least 10 games before reading much into this.'
                  : test.p < 0.05
                    ? 'The difference is unlikely to be chance: check for input mistakes, a streak/stacking rule mismatch, or different Hold/bust behaviour in the real game.'
                    : 'Consistent with the simulator so far.'}
              </p>
            )}
          </>
        )}
      </section>

      {games.length > 0 && (
        <section className="lab__card">
          <h3>History</h3>
          <ul className="lab__strategies">
            {[...games].reverse().map((g) => (
              <li key={g.id}>
                <label>
                  <b>{f0(g.score)}</b>
                  {g.opponent !== null && (
                    <span>
                      {' '}
                      vs {f0(g.opponent)} {g.score > g.opponent ? '✓' : g.score < g.opponent ? '✗' : '='}
                    </span>
                  )}{' '}
                  <small>
                    {LIVE_STRATEGIES[g.mode]?.label ?? g.mode} · {new Date(g.at).toLocaleDateString()}
                    {g.notes ? ` · ${g.notes}` : ''}
                  </small>
                </label>
                <span className="lab__sactions">
                  <button type="button" className="btn btn--sm" onClick={() => remove(g.id)}>
                    Delete
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
