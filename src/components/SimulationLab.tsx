/**
 * DEVELOPMENT TOOLING (menu entry only behind the developer toggle). The default engine is the
 * production "Optimal" engine – the one the game screen plays with, run exactly as the benchmarks run
 * it (OPTIMAL_SIM_SEARCH, real rules). The V1 engines – the hand-tuned heuristic and its expectimax –
 * stay available as a RESEARCH BASELINE: their weights can be tuned and compared among themselves,
 * but nothing in this view feeds live play. The paired, published numbers come from scripts/.
 */
import { useEffect, useRef, useState } from 'react';
import type { ActionRecord } from '../types/game';
import { GAME_RULES, STREAK_RULES, type StackingMode, type StreakRuleId } from '../config/gameRules';
import { OPTIMAL_ENGINE, optimalModel } from '../config/optimalEngine';
import { OPTIMAL_LIVE_SEARCH } from '../engine/strategyEngineV2';
import { HAND_SET_WEIGHTS, STRATEGY_WEIGHTS, cloneWeights, parseWeights, type StrategyWeights } from '../config/strategyWeights';
import { finalizeStats, playFullGame, rateAtLeast, type PolicyId, type SimStats } from '../engine/simulator';
import { summarizeLatency, type LatencySummary } from '../engine/benchmark';
import { createRng } from '../engine/cards';
import { mutateWeights } from '../engine/tuning';
import { runPooledSimulation, runWorkerBenchmark, defaultPoolSize, type RunHandle } from '../workers/workerPool';
import type { RuleOverrides } from '../workers/protocol';
import { MAX_DECISION_TIME_MS } from '../engine/strategyEngine';
import { ReplayView } from './ReplayView';

interface Strategy {
  readonly id: number;
  readonly name: string;
  readonly weights: StrategyWeights;
  /** Built-ins are always present and cannot be deleted. */
  readonly builtIn: boolean;
}

interface ResultRow {
  readonly name: string;
  readonly stats: SimStats;
}

type PolicyChoice = 'optimal' | 'fast' | 'exp1' | 'exp2' | 'greedy' | 'random';
/** The V1 expectimax configuration of the one-game auto-play and the latency benchmark. */
const V1_DEPTH = 2;
const V1_BUDGET_MS = MAX_DECISION_TIME_MS;

interface PolicySpec {
  readonly policy: PolicyId;
  readonly depth: number;
  readonly label: string;
  readonly gamesPerSecPerThread: number;
  /** 'optimal' = the production engine (policy / depth / weights are then ignored by the worker). */
  readonly engine?: 'optimal';
}

const POLICY: Record<PolicyChoice, PolicySpec> = {
  // measured in the browser on the PC: 3 games/s on 8 workers (Node: ≈ 0.8 per thread) – value model + search + exact endgame
  optimal: { policy: 'value-search', depth: 0, label: `Optimal – the engine you play with (${OPTIMAL_ENGINE.id})`, gamesPerSecPerThread: 0.4, engine: 'optimal' },
  fast: { policy: 'fast', depth: 0, label: 'V1 fast heuristic', gamesPerSecPerThread: 1800 },
  exp1: { policy: 'expectimax', depth: 1, label: 'V1 expectimax depth 1', gamesPerSecPerThread: 120 },
  exp2: { policy: 'expectimax-live', depth: 2, label: 'V1 expectimax depth 2 (time-capped search)', gamesPerSecPerThread: 9 },
  greedy: { policy: 'greedy', depth: 0, label: 'Naive: closest to 21', gamesPerSecPerThread: 3000 },
  random: { policy: 'random', depth: 0, label: 'Random plays', gamesPerSecPerThread: 3000 },
};

const STORE_KEY = 'twentyone.lab.strategies.v1';
let sid = 1;

function loadStrategies(): Strategy[] {
  const base: Strategy[] = [
    { id: sid++, name: 'Tuned defaults', weights: cloneWeights(STRATEGY_WEIGHTS), builtIn: true },
    { id: sid++, name: 'Hand-set guesses', weights: cloneWeights(HAND_SET_WEIGHTS), builtIn: true },
  ];
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return base;
    const saved = JSON.parse(raw) as { name: string; weights: unknown }[];
    return [...base, ...saved.map((s) => ({ id: sid++, name: s.name, weights: parseWeights(s.weights), builtIn: false }))];
  } catch {
    return base;
  }
}

function saveStrategies(list: Strategy[]) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(list.filter((s) => !s.builtIn).map((s) => ({ name: s.name, weights: s.weights }))));
  } catch {
    /* ignore */
  }
}

function download(name: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const f0 = (x: number) => Math.round(x).toLocaleString('en-US');
const f2 = (x: number) => x.toFixed(2);

const METRICS: { label: string; get: (s: SimStats) => string }[] = [
  { label: 'Games', get: (s) => f0(s.games) },
  { label: 'Average score', get: (s) => `${f0(s.meanScore)} ±${f0(s.meanCi95)}` },
  { label: 'Median score', get: (s) => f0(s.medianScore) },
  { label: 'Highest / lowest', get: (s) => `${f0(s.maxScore)} / ${f0(s.minScore)}` },
  { label: 'P10 / P90', get: (s) => `${f0(s.p10Score)} / ${f0(s.p90Score)}` },
  { label: 'P95 / P99', get: (s) => `${f0(s.p95Score)} / ${f0(s.p99Score)}` },
  { label: 'Score ≥ 8k / 9k / 10k', get: (s) => [8000, 9000, 10000].map((t) => pct(rateAtLeast(s, t))).join(' / ') },
  { label: 'Chains/game (2 / 3 / 4+)', get: (s) => `${f2(s.avgChains2)} / ${f2(s.avgChains3)} / ${f2(s.avgChains4plus)}` },
  { label: 'Isolated scoring events', get: (s) => pct(s.isolatedScoringShare) },
  { label: 'Points per scoring event', get: (s) => f0(s.pointsPerScoringEvent) },
  { label: 'Points from 21s', get: (s) => f0(s.composition.normal21) },
  { label: 'Points from five-card (+5c-21)', get: (s) => `${f0(s.composition.fiveCard)} (+${f0(s.composition.fiveCard21)})` },
  { label: 'Points from streak / perfect', get: (s) => `${f0(s.composition.streak)} / ${f0(s.composition.perfectDeck)}` },
  { label: 'Perfect runs', get: (s) => pct(s.perfectRate) },
  { label: 'Games with a bust', get: (s) => pct(s.bustRate) },
  { label: 'Avg busts', get: (s) => f2(s.avgBusts) },
  { label: 'Deck completed', get: (s) => pct(s.completionRate) },
  { label: 'Avg deck processed', get: (s) => pct(s.avgDeckProcessed) },
  { label: 'Avg Holds used', get: (s) => f2(s.avgHoldsUsed) },
  { label: 'Avg 21s', get: (s) => f2(s.avg21s) },
  { label: 'Avg five-card', get: (s) => f2(s.avgFiveCards) },
  { label: 'Avg five-card 21', get: (s) => f2(s.avgFiveCard21s) },
  { label: 'Avg three-7s', get: (s) => f2(s.avgThreeSevens) },
  { label: 'Avg longest streak', get: (s) => f2(s.avgLongestStreak) },
  { label: 'Speed', get: (s) => `${f0(s.gamesPerSecond)} games/s` },
];

function StatsTable({ rows }: { rows: readonly ResultRow[] }) {
  if (rows.length === 0) return null;
  return (
    <div className="lab__tablewrap">
      <table className="lab__table">
        <thead>
          <tr>
            <th />
            {rows.map((r) => (
              <th key={r.name}>{r.name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {METRICS.map((m) => (
            <tr key={m.label}>
              <td>{m.label}</td>
              {rows.map((r) => (
                <td key={r.name}>{m.get(r.stats)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LatencyTable({ rows }: { rows: readonly { name: string; s: LatencySummary }[] }) {
  if (rows.length === 0) return null;
  return (
    <table className="lab__table">
      <thead>
        <tr>
          <th>Engine</th>
          <th>n</th>
          <th>mean</th>
          <th>median</th>
          <th>p95</th>
          <th>p99</th>
          <th>max</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.name}>
            <td>{r.name}</td>
            <td>{f0(r.s.samples)}</td>
            <td>{r.s.mean.toFixed(3)}ms</td>
            <td>{r.s.median.toFixed(3)}ms</td>
            <td>{r.s.p95.toFixed(3)}ms</td>
            <td>{r.s.p99.toFixed(3)}ms</td>
            <td>{r.s.max.toFixed(3)}ms</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function SimulationLab({ onBack }: { onBack: () => void }) {
  const [strategies, setStrategies] = useState<Strategy[]>(loadStrategies);
  const [games, setGames] = useState(1000);
  const [policy, setPolicy] = useState<PolicyChoice>('optimal');
  const [seed, setSeed] = useState(20260919);
  const [stacking, setStacking] = useState<StackingMode>(GAME_RULES.stacking.mode);
  const [streakRule, setStreakRule] = useState<StreakRuleId>(GAME_RULES.streakFormula);
  const [selected, setSelected] = useState<number[]>(() => []);
  const [running, setRunning] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number; startedAt: number } | null>(null);
  const [results, setResults] = useState<ResultRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [importText, setImportText] = useState('');
  const [tuneLog, setTuneLog] = useState<string[]>([]);
  const [autoGame, setAutoGame] = useState<{ history: readonly ActionRecord[]; title: string } | null>(null);
  const [latency, setLatency] = useState<{ name: string; s: LatencySummary }[]>([]);
  const handle = useRef<RunHandle<unknown> | null>(null);
  const cancelled = useRef(false);

  useEffect(() => saveStrategies(strategies), [strategies]);
  useEffect(() => () => handle.current?.cancel(), []);

  // the real rules travel as "no overrides", so the engine scores with exactly GAME_RULES
  const realRules = stacking === GAME_RULES.stacking.mode && streakRule === GAME_RULES.streakFormula;
  const rules: RuleOverrides | undefined = realRules ? undefined : { stackingMode: stacking, streakFormula: streakRule };
  const pc = POLICY[policy];
  const isOptimal = pc.engine === 'optimal';
  const threads = defaultPoolSize();
  const etaSec = games / (pc.gamesPerSecPerThread * threads);
  /** V1 weights of the single-run tools: the first selected strategy, else the built-in tuned defaults. */
  const baseline = strategies.find((st) => selected.includes(st.id)) ?? strategies[0];
  const baselineWeights = baseline?.weights ?? STRATEGY_WEIGHTS;
  const baselineName = baseline?.name ?? 'Tuned defaults';

  /** Run `n` games with `weights` on the decks of `s` (same seed ⇒ same decks for every strategy). */
  async function simulate(weights: StrategyWeights, n = games, s = seed): Promise<SimStats> {
    const h = runPooledSimulation({ games: n, seed: s, policy: pc.policy, depth: pc.depth, weights, rules, engine: pc.engine }, (done, total) =>
      setProgress((p) => ({ done, total, startedAt: p?.startedAt ?? performance.now() })),
    );
    handle.current = h as RunHandle<unknown>;
    setProgress({ done: 0, total: n, startedAt: performance.now() });
    const acc = await h.promise;
    return finalizeStats(acc);
  }

  async function guarded(label: string, fn: () => Promise<void>) {
    setError(null);
    setRunning(label);
    cancelled.current = false;
    try {
      await fn();
    } catch (e) {
      if (!(e instanceof Error && e.message === 'Cancelled')) setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(null);
      setProgress(null);
      handle.current = null;
    }
  }

  const runOne = () =>
    guarded('Monte Carlo', async () => {
      const stats = await simulate(baselineWeights);
      const weightsLabel = policy === 'fast' || policy.startsWith('exp') ? ` · ${baselineName}` : '';
      const rulesLabel = realRules ? '' : ` · what-if ${stacking} / ${streakRule}`;
      setResults([{ name: isOptimal ? `Optimal (${OPTIMAL_ENGINE.id})${rulesLabel}` : `${pc.label}${weightsLabel}${rulesLabel}`, stats }]);
    });

  const compare = () =>
    guarded('Compare', async () => {
      const list = strategies.filter((s) => selected.includes(s.id));
      if (list.length === 0) throw new Error('Select at least one strategy to compare');
      const rows: ResultRow[] = [];
      for (const s of list) {
        if (cancelled.current) break;
        rows.push({ name: s.name, stats: await simulate(s.weights) });
        setResults([...rows]);
      }
    });

  const autoTune = () =>
    guarded('Auto-tune', async () => {
      const start = strategies.find((s) => selected.includes(s.id)) ?? strategies[0]!;
      const obj = (st: SimStats) => st.meanScore + 250 * st.perfectRate;
      const rng = createRng(seed ^ 0x9e3779b9);
      let best = cloneWeights(start.weights);
      let bestStats = await simulate(best);
      const log = [`search decks (seed ${seed}) · start "${start.name}": mean ${f0(bestStats.meanScore)} · perfect ${pct(bestStats.perfectRate)}`];
      setTuneLog([...log]);
      for (let it = 1; it <= 30 && !cancelled.current; it++) {
        const { weights: cand, changes } = mutateWeights(best, rng, 3);
        if (changes.length === 0) continue;
        const st = await simulate(cand);
        const better = obj(st) > obj(bestStats) + 2;
        log.push(`#${it} ${changes.join(', ')} → mean ${f0(st.meanScore)} · perfect ${pct(st.perfectRate)} ${better ? '✓ kept' : ''}`);
        if (better) {
          best = cand;
          bestStats = st;
        }
        setTuneLog([...log]);
      }
      const s: Strategy = { id: sid++, name: `Auto-tuned from ${start.name}`, weights: best, builtIn: false };
      setStrategies((l) => [...l, s]);
      // The search picked the best of many noisy estimates on ONE deck sample (winner's curse):
      // report both weight sets on fresh decks the search never saw.
      const vSeed = (seed + 99991) >>> 0;
      log.push(`validation on fresh decks (seed ${vSeed})…`);
      setTuneLog([...log]);
      const startV = await simulate(start.weights, games, vSeed);
      const tunedV = await simulate(best, games, vSeed);
      log.push(`fresh decks · ${start.name}: mean ${f0(startV.meanScore)} · perfect ${pct(startV.perfectRate)}   →   tuned: mean ${f0(tunedV.meanScore)} · perfect ${pct(tunedV.perfectRate)}`);
      setTuneLog([...log]);
      setResults([
        { name: `${start.name} · fresh decks`, stats: startV },
        { name: `${s.name} · fresh decks`, stats: tunedV },
      ]);
    });

  const cancel = () => {
    cancelled.current = true;
    handle.current?.cancel();
  };

  const importStrategy = (text: string, name: string) => {
    try {
      const w = parseWeights(JSON.parse(text));
      setStrategies((l) => [...l, { id: sid++, name, weights: w, builtIn: false }]);
      setImportText('');
      setError(null);
    } catch (e) {
      setError(`Import failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const autoPlay = () => {
    const t0 = performance.now();
    // Optimal: exactly what the game screen does when no background pre-search is ready for a card
    const res = isOptimal
      ? playFullGame(seed, {
          engine: 'v2',
          model: optimalModel(),
          timeBudgetMs: OPTIMAL_ENGINE.timeBudgetMs,
          search: OPTIMAL_LIVE_SEARCH,
          engineLabel: OPTIMAL_ENGINE.label,
        })
      : playFullGame(seed, {
          engine: 'expectimax',
          maxDepth: V1_DEPTH,
          timeBudgetMs: V1_BUDGET_MS,
          weights: baselineWeights,
        });
    const g = res.final;
    const ms = performance.now() - t0;
    setAutoGame({
      history: g.actionHistory,
      title: `${isOptimal ? 'Optimal' : 'V1 baseline'} auto game #${seed}: ${f0(g.currentScore)} pts · busts ${g.bustsUsed} · holds ${g.holdsUsed} · 21s ${g.tally.twentyOnes} · five-card ${g.tally.fiveCards} · five-card 21 ${g.tally.fiveCard21s} · three-7s ${g.tally.threeSevens} · ${ms.toFixed(0)}ms`,
    });
  };

  const benchmark = () =>
    guarded('Benchmark', async () => {
      // Both halves run in a worker: the Lab stays responsive and Cancel works throughout.
      const h0 = runWorkerBenchmark({ decisions: 10_000, seed, engine: 'fast', depth: 0, budgetMs: V1_BUDGET_MS, weights: baselineWeights });
      handle.current = h0 as RunHandle<unknown>;
      const rows = [{ name: 'V1 Fast (worker, 10,000)', s: summarizeLatency(await h0.promise) }];
      setLatency([...rows]);
      const h1 = runWorkerBenchmark({ decisions: 2000, seed, engine: 'expectimax', depth: V1_DEPTH, budgetMs: V1_BUDGET_MS, weights: baselineWeights });
      handle.current = h1 as RunHandle<unknown>;
      rows.push({ name: `V1 Expectimax d${V1_DEPTH}, ${V1_BUDGET_MS}ms cap (worker, 2,000)`, s: summarizeLatency(await h1.promise) });
      setLatency([...rows]);
    });

  if (autoGame) return <ReplayView history={autoGame.history} title={autoGame.title} onBack={() => setAutoGame(null)} />;

  const elapsed = progress ? (performance.now() - progress.startedAt) / 1000 : 0;
  const rate = progress && elapsed > 0 ? progress.done / elapsed : 0;
  return (
    <div className="lab">
      <div className="lab__head">
        <button type="button" className="btn btn--sm" onClick={onBack}>
          ← Play
        </button>
        <h2>Simulation Lab</h2>
        <span className="lab__sub">
          Developer tooling · runs in {threads} Web Worker{threads === 1 ? '' : 's'} · the game screen never waits for this
        </span>
      </div>
      <p className="lab__hint">
        The default engine here is Optimal ({OPTIMAL_ENGINE.id}) – the engine the game screen plays with, under the real rules. The V1 research baselines (hand-tuned heuristic / expectimax)
        remain selectable for comparison; weights tuned here are compared among themselves only – they never feed live play.
      </p>

      <section className="lab__card">
        <h3>Monte Carlo</h3>
        <div className="lab__form">
          <label>
            Games
            <select value={games} onChange={(e) => setGames(Number(e.target.value))}>
              {[100, 1000, 10_000, 100_000, 1_000_000].map((g) => (
                <option key={g} value={g}>
                  {f0(g)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Engine
            <select value={policy} onChange={(e) => setPolicy(e.target.value as PolicyChoice)}>
              {(Object.keys(POLICY) as PolicyChoice[]).map((k) => (
                <option key={k} value={k}>
                  {POLICY[k].label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Seed
            <input type="number" value={seed} onChange={(e) => setSeed(Number(e.target.value) >>> 0)} />
          </label>
          <label>
            Combo stacking
            <select value={stacking} onChange={(e) => setStacking(e.target.value as StackingMode)}>
              <option value="HIGHEST_ONLY">Highest award only (real rule)</option>
              <option value="ADDITIVE">Additive (what-if)</option>
            </select>
          </label>
          <label>
            Streak rule
            <select value={streakRule} onChange={(e) => setStreakRule(e.target.value as StreakRuleId)}>
              {(Object.keys(STREAK_RULES) as StreakRuleId[]).map((k) => (
                <option key={k} value={k}>
                  {k === GAME_RULES.streakFormula ? `${k} (real rule)` : `${k} (what-if)`}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="lab__hint">
          Estimated time ≈ {etaSec < 60 ? `${Math.max(1, Math.round(etaSec))}s` : `${(etaSec / 60).toFixed(1)} min`} · identical seeds give
          identical decks, so strategies are compared on exactly the same shuffles.
        </p>
        <div className="lab__actions">
          <button type="button" className="btn btn--primary" disabled={!!running} onClick={runOne}>
            Run {f0(games)} games ({isOptimal ? `Optimal · ${OPTIMAL_ENGINE.id}` : `V1 · ${baselineName}`})
          </button>
          {running && (
            <button type="button" className="btn" onClick={cancel}>
              Cancel {running}
            </button>
          )}
        </div>
        {progress && (
          <div className="lab__progress">
            <div className="lab__bar" style={{ transform: `scaleX(${progress.done / progress.total})` }} />
            <span>
              {running}: {f0(progress.done)} / {f0(progress.total)} · {f0(rate)} games/s
            </span>
          </div>
        )}
        {error && <p className="lab__error">{error}</p>}
        <StatsTable rows={results} />
      </section>

      <section className="lab__card">
        <h3>V1 weight tuner</h3>
        <p className="lab__hint">
          Select V1 weight sets to compare on the same decks. No single metric decides – read the whole table. The first selected set is also the one the single-run tools in this view use.
          {isOptimal && ' The Optimal engine has no weights: pick a V1 engine above to compare or tune weight sets.'}
        </p>
        <ul className="lab__strategies">
          {strategies.map((s) => (
            <li key={s.id}>
              <label>
                <input
                  type="checkbox"
                  checked={selected.includes(s.id)}
                  onChange={(e) => setSelected((sel) => (e.target.checked ? [...sel, s.id] : sel.filter((x) => x !== s.id)))}
                />
                {s.name}
              </label>
              <span className="lab__sactions">
                <button type="button" className="btn btn--sm" onClick={() => download(`${s.name.replace(/\W+/g, '-').toLowerCase()}.json`, s.weights)}>
                  Export
                </button>
                {!s.builtIn && (
                  <button type="button" className="btn btn--sm" onClick={() => setStrategies((l) => l.filter((x) => x.id !== s.id))}>
                    Delete
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
        <div className="lab__actions">
          <button type="button" className="btn btn--primary" disabled={!!running || isOptimal} onClick={compare}>
            Compare selected ({f0(games)} games each)
          </button>
          <button type="button" className="btn" disabled={!!running || isOptimal} onClick={autoTune}>
            Auto-tune from first selected (30 iterations + fresh-deck validation)
          </button>
        </div>
        <details className="lab__import">
          <summary>Import strategy weights (JSON)</summary>
          <textarea value={importText} onChange={(e) => setImportText(e.target.value)} placeholder='{"emptyColumn": 250, …}' rows={5} />
          <div className="lab__actions">
            <button type="button" className="btn btn--sm" disabled={!importText.trim()} onClick={() => importStrategy(importText, `Imported ${new Date().toLocaleTimeString()}`)}>
              Import pasted JSON
            </button>
            <label className="btn btn--sm">
              Import file…
              <input
                type="file"
                accept="application/json,.json"
                hidden
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (file) importStrategy(await file.text(), file.name.replace(/\.json$/i, ''));
                  e.target.value = '';
                }}
              />
            </label>
          </div>
        </details>
        {tuneLog.length > 0 && <pre className="lab__log">{tuneLog.join('\n')}</pre>}
      </section>

      <section className="lab__card">
        <h3>Auto-simulation (one full game)</h3>
        <p className="lab__hint">
          {isOptimal
            ? `The Optimal engine (${OPTIMAL_ENGINE.id}, ${OPTIMAL_ENGINE.timeBudgetMs}ms live search, no background pre-search) plays deck #${seed} through the real game engine, then shows the full move log.`
            : `The V1 research baseline (Expectimax depth ${V1_DEPTH}, ${V1_BUDGET_MS}ms cap, weights: ${baselineName}) plays deck #${seed} through the real game engine, then shows the full move log.`}
        </p>
        <div className="lab__actions">
          <button type="button" className="btn btn--primary" onClick={autoPlay}>
            Play game #{seed}
          </button>
          <button type="button" className="btn" onClick={() => setSeed((s) => (s + 1) >>> 0)}>
            Next seed
          </button>
        </div>
      </section>

      <section className="lab__card">
        <h3>Decision latency benchmark · V1 baseline</h3>
        <p className="lab__hint">
          Times recommendMove() of the V1 research baseline (Fast, then Expectimax depth {V1_DEPTH}) on realistic positions, in a worker. The Optimal engine's per-decision latency is shown in
          the debug panel on the game screen.
        </p>
        <div className="lab__actions">
          <button type="button" className="btn btn--primary" disabled={!!running} onClick={benchmark}>
            Run benchmark
          </button>
          {running === 'Benchmark' && (
            <button type="button" className="btn" onClick={cancel}>
              Cancel
            </button>
          )}
        </div>
        <LatencyTable rows={latency} />
      </section>
    </div>
  );
}
