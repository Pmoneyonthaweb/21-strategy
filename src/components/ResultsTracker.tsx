/**
 * Real-game results tracker (performance analysis only – never feeds the
 * strategy). Stored in localStorage. New games are tagged with the production
 * engine; games recorded by earlier builds keep their old strategy-mode string
 * and are listed as "Legacy · <mode>". The simulation comparison uses ONLY the
 * games played with the current Optimal engine (all data logic: hooks/realResults.ts).
 */
import { useMemo, useState } from 'react';
import { usePreset } from '../hooks/presetStore';
import { OPTIMAL_ENGINE } from '../config/optimalEngine';
import { MAZE_SIM } from '../config/mazeEngine';
import { DEFAULT_PRESET, PRESETS } from '../config/presets';
import {
  engineTagLabel,
  filterResults,
  isGameForEngine,
  loadResults,
  newOptimalGame,
  parseScoreLines,
  saveResults,
  summariseResults,
  zTest,
  type RealGame,
  type ResultsFilter,
} from '../hooks/realResults';

const f0 = (x: number) => Math.round(x).toLocaleString('en-US');
const pct = (x: number) => `${(x * 100).toFixed(0)}%`;

function browserStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** Stored dates are free text as far as this view is concerned. */
function dateLabel(at: string): string {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString();
}

export function ResultsTracker({ onBack }: { onBack: () => void }) {
  const preset = usePreset();
  const comparisonPreset = preset.game === 'triumph' ? preset : PRESETS[DEFAULT_PRESET];
  const comparisonEngineId = comparisonPreset.engineId;
  const comparisonLabel = comparisonPreset.engineLabel;
  const [games, setGames] = useState<RealGame[]>(() => {
    const store = browserStorage();
    return store ? loadResults(store) : [];
  });
  const [score, setScore] = useState('');
  const [opponent, setOpponent] = useState('');
  const [notes, setNotes] = useState('');
  const [filter, setFilter] = useState<ResultsFilter>('ALL');
  const [pasted, setPasted] = useState('');
  const [pasteNote, setPasteNote] = useState<string | null>(null);

  const commit = (next: RealGame[]) => {
    setGames(next);
    const store = browserStorage();
    if (store) saveResults(store, next);
  };
  const add = () => {
    const sc = Number(score);
    if (!Number.isFinite(sc) || sc < 0) return;
    const op = opponent.trim() === '' ? null : Number(opponent);
    commit([...games, newOptimalGame(sc, op !== null && Number.isFinite(op) ? op : null, notes.trim(), new Date(), preset.engineId)]);
    setScore('');
    setOpponent('');
    setNotes('');
  };
  const remove = (id: number) => commit(games.filter((g) => g.id !== id));
  const parsedPaste = useMemo(() => parseScoreLines(pasted), [pasted]);
  const importPasted = () => {
    if (parsedPaste.games.length === 0) return;
    // one id per game: ids key the list, so they must differ even when many games are added in the same millisecond
    const base = Date.now();
    const added = parsedPaste.games.map((g, i) => newOptimalGame(g.score, g.opponent, 'pasted', new Date(base + i), preset.engineId));
    commit([...games, ...added]);
    const s = summariseResults(added);
    setPasteNote(`Added ${added.length} game${added.length === 1 ? '' : 's'}: ${s.wins}–${s.losses}${s.ties ? `–${s.ties}` : ''}${parsedPaste.skipped.length ? ` · ${parsedPaste.skipped.length} line${parsedPaste.skipped.length === 1 ? '' : 's'} skipped` : ''}.`);
    setPasted('');
  };

  const stats = useMemo(() => summariseResults(filterResults(games, filter, comparisonEngineId)), [games, filter, comparisonEngineId]);
  // Simulation vs reality: ONLY games played with the current production engine, whatever the filter shows.
  const optimal = useMemo(() => summariseResults(games.filter((g) => isGameForEngine(g, comparisonEngineId))), [games, comparisonEngineId]);
  const legacyCount = games.length - optimal.n;
  const sim = comparisonPreset.id === 'triumph' ? OPTIMAL_ENGINE.sim : MAZE_SIM;
  const test = optimal.n > 0 ? zTest(optimal.mean, sim.mean, sim.sd, optimal.n) : null;

  return (
    <div className="lab">
      {preset.game !== 'triumph' && (
        <p className="lab__hint">
          The results tracker and its simulated distribution describe the Triumph 21 engine. You are playing {preset.label}: record Blitz scores here only for your own notes – the comparison below is Triumph-only.
        </p>
      )}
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
            Notes
            <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. mis-tapped twice" />
          </label>
        </div>
        <p className="lab__hint">
          Saved as played with the {preset.engineLabel} engine. Tip: the game-over screen has the same box – enter the opponent's score there and the
          game is recorded as a win or loss straight away.
        </p>
        <div className="lab__actions">
          <button type="button" className="btn btn--primary" disabled={score.trim() === ''} onClick={add}>
            Save game
          </button>
        </div>
      </section>

      <section className="lab__card">
        <h3>Paste a list of games</h3>
        <p className="lab__hint">One game per line, my score first: "6050 - 8950" (or "6050 vs 8950", or just "6050"). Oldest at the top.</p>
        <textarea
          className="lab__paste"
          rows={5}
          value={pasted}
          onChange={(e) => {
            setPasted(e.target.value);
            setPasteNote(null);
          }}
          placeholder={'6050 - 8950\n9650 - 9750\n8200 - 7850'}
          aria-label="Pasted scores"
        />
        <div className="lab__actions">
          <button type="button" className="btn btn--primary" disabled={parsedPaste.games.length === 0} onClick={importPasted}>
            {parsedPaste.games.length === 0 ? 'Add games' : `Add ${parsedPaste.games.length} game${parsedPaste.games.length === 1 ? '' : 's'}`}
          </button>
          {parsedPaste.skipped.length > 0 && <span className="lab__hint">{parsedPaste.skipped.length} line{parsedPaste.skipped.length === 1 ? '' : 's'} not understood: {parsedPaste.skipped.slice(0, 3).join(' · ')}</span>}
          {pasteNote && <span className="lab__hint">{pasteNote}</span>}
        </div>
      </section>

      <section className="lab__card">
        <h3>Performance</h3>
        <div className="lab__form">
          <label>
            Show
            <select value={filter} onChange={(e) => setFilter(e.target.value === 'OPTIMAL' ? 'OPTIMAL' : e.target.value === 'LEGACY' ? 'LEGACY' : 'ALL')}>
              <option value="ALL">All</option>
              <option value="OPTIMAL">{comparisonLabel}</option>
              <option value="LEGACY">Other engines / legacy</option>
            </select>
          </label>
        </div>
        {stats.n === 0 ? (
          <p className="lab__hint">{games.length === 0 ? 'No games recorded yet.' : 'No games in this selection.'}</p>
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
                <>
                  <tr>
                    <td>Record (W–L{stats.ties ? '–T' : ''})</td>
                    <td>
                      <b>
                        {stats.wins}–{stats.losses}
                        {stats.ties ? `–${stats.ties}` : ''}
                      </b>{' '}
                      · win rate <b>{pct(stats.winRate ?? 0)}</b> ({stats.withOpp} games with an opponent)
                    </td>
                  </tr>
                  <tr>
                    <td>Last 10 with an opponent</td>
                    <td>{stats.roll10WinRate === null ? '—' : `${pct(stats.roll10WinRate)} won`}</td>
                  </tr>
                  <tr>
                    <td>Opponent average · my margin</td>
                    <td>
                      {f0(stats.oppMean)} · {stats.avgMargin === null ? '—' : `${stats.avgMargin >= 0 ? '+' : ''}${f0(stats.avgMargin)}`} per game
                    </td>
                  </tr>
                </>
              )}
            </tbody>
          </table>
        )}
      </section>

      <section className="lab__card">
        <h3>Simulation vs reality · {comparisonLabel}</h3>
        <p className="lab__hint">
          Compares only the games recorded with the {comparisonLabel} engine against its simulated distribution ({sim.set}).
          {legacyCount > 0 && ` ${legacyCount} game${legacyCount === 1 ? ' was' : 's were'} played with another engine or without a matching tag and ${legacyCount === 1 ? 'is' : 'are'} left out.`}
        </p>
        {optimal.n === 0 ? (
          <p className="lab__hint">No {comparisonLabel} games recorded yet – record a game to compare it with the simulation.</p>
        ) : (
          <>
            <table className="lab__table">
              <thead>
                <tr>
                  <th />
                  <th>Simulated ({sim.games.toLocaleString('en-US')} decks)</th>
                  <th>Real ({optimal.n})</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Average</td>
                  <td>{f0(sim.mean)}</td>
                  <td>{f0(optimal.mean)}</td>
                </tr>
                <tr>
                  <td>Median</td>
                  <td>{f0(sim.median)}</td>
                  <td>{f0(optimal.median)}</td>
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
                  <td>
                    {pct(optimal.ge8)} / {pct(optimal.ge9)} / {pct(optimal.ge10)}
                  </td>
                </tr>
              </tbody>
            </table>
            {test && (
              <p className="lab__hint">
                Real mean − simulated mean = <b>{(optimal.mean - sim.mean >= 0 ? '+' : '') + f0(optimal.mean - sim.mean)}</b> points · z = {test.z.toFixed(2)}, p = {test.p.toFixed(3)}.{' '}
                {optimal.n < 10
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
                    {[engineTagLabel(g), dateLabel(g.at), g.notes].filter(Boolean).join(' · ')}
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
