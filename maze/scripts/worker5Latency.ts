/**
 * WORKER 5 — app-path latency with RAW per-decision samples (the measurement PR #13 did not commit).
 *
 *   node --import tsx maze/scripts/worker5Latency.ts --tag idle --games 20 --start 0
 *   node --import tsx maze/scripts/worker5Latency.ts --tag concurrent --games 10 --start 0   (4 of these at once)
 *
 * Plays the app's real recommendation path — the `triumph-maze` preset (B = maze-lin-v1c), OPTIMAL_LIVE_SEARCH and the
 * preset's 28 ms time budget — through the session's manual card-input path, and writes EVERY decision's wall clock
 * (not a summary alone), its card index, cards remaining, source, completed depth, nodes, timeout and fallback flags.
 *
 * The first `--warmup 100` decisions are kept in the file but excluded from the summary (predeclared). One process,
 * no worker threads; `--tag concurrent` runs are four such processes started together, reported separately, never
 * mixed into the idle summary.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, release, totalmem, type as osType } from 'node:os';
import { performance } from 'node:perf_hooks';
import { PRESETS } from '../../src/config/presets';
import { rankAt } from '../../src/engine/cards';
import { createOptimalRecommender } from '../../src/engine/optimalRecommender';
import { createSession, enterCard, type SessionState } from '../../src/engine/session';
import type { Recommendation } from '../../src/types/game';

const argv = process.argv;
const arg = (k: string, d?: string) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : d);
const tag = arg('tag', 'idle')!;
const decksFile = arg('decks', 'maze/decks/worker5-lat-40.json')!;
const games = Number(arg('games', '20'));
const start = Number(arg('start', '0'));
const warmup = Number(arg('warmup', '100'));
const out = arg('out', `maze/results/worker5/latency/${tag}-${start}.json`)!;
const decks = JSON.parse(readFileSync(decksFile, 'utf8')) as { name: string; setHash: string; decks: { ranks: number[] }[] };
const preset = PRESETS['triumph-maze'];

interface Sample {
  game: number;
  cardIndex: number;
  remaining: number;
  warmup: boolean;
  wallMs: number;
  decisionMs: number;
  depth: number;
  nodes: number | null;
  source: string | null;
  timedOut: boolean;
  fellBack: boolean;
  engine: string;
  endgame: boolean;
  scoreAfter: number;
}

mkdirSync('maze/results/worker5/latency', { recursive: true });
let engineErrors = 0;
const recommend = createOptimalRecommender({
  model: preset.model,
  rules: preset.rules,
  search: preset.liveSearch,
  timeBudgetMs: preset.timeBudgetMs,
  engineLabel: `worker5-latency ${tag}`,
  onEngineError: () => engineErrors++,
});
const samples: Sample[] = [];
const scores: number[] = [];
const t0 = performance.now();
for (let g = 0; g < games; g++) {
  const deck = decks.decks[start + g];
  if (!deck) throw new Error(`deck ${start + g} not in ${decksFile}`);
  let s: SessionState = createSession(preset.rules);
  for (let i = 0; i < deck.ranks.length && !s.game.gameOver; i++) {
    const card = rankAt(deck.ranks[i]! as never);
    let rec: Recommendation | null = null;
    const a = performance.now();
    s = enterCard(
      s,
      card,
      (state, incoming, ctx) => {
        const r = recommend(state, incoming, ctx);
        rec = r;
        return r;
      },
      { verify: true },
      preset.rules,
    );
    const wall = performance.now() - a;
    const r = rec as Recommendation | null;
    samples.push({
      game: g,
      cardIndex: i,
      remaining: s.game.cardsProcessed,
      warmup: samples.length < warmup,
      wallMs: +wall.toFixed(3),
      decisionMs: r?.decisionMs ?? -1,
      depth: r?.depth ?? -1,
      nodes: r?.search?.nodes ?? null,
      source: r?.search?.source ?? null,
      timedOut: r?.search?.timedOut ?? false,
      fellBack: r?.fellBack ?? false,
      engine: String(r?.engine ?? 'none'),
      endgame: r?.search?.source === 'endgame',
      scoreAfter: s.game.currentScore,
    });
    if (s.lastError) throw new Error(`game ${g} card ${i}: ${s.lastError.message}`);
  }
  scores.push(s.game.currentScore);
}
const wallTotal = performance.now() - t0;
const used = samples.filter((x) => !x.warmup);
const q = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * p;
  const lo = Math.floor(i);
  return +(s[lo]! + (s[Math.min(s.length - 1, lo + 1)]! - s[lo]!) * (i - lo)).toFixed(3);
};
const summary = {
  samples: used.length,
  warmupExcluded: samples.length - used.length,
  p50: q(used.map((x) => x.wallMs), 0.5),
  p90: q(used.map((x) => x.wallMs), 0.9),
  p95: q(used.map((x) => x.wallMs), 0.95),
  p99: q(used.map((x) => x.wallMs), 0.99),
  max: Math.max(...used.map((x) => x.wallMs)),
  mean: +(used.reduce((a, b) => a + b.wallMs, 0) / Math.max(1, used.length)).toFixed(3),
  engineReportedP50: q(used.map((x) => x.decisionMs).filter((x) => x >= 0), 0.5),
  engineReportedP99: q(used.map((x) => x.decisionMs).filter((x) => x >= 0), 0.99),
  budgetMs: preset.timeBudgetMs,
  depthCounts: Object.fromEntries([...new Set(used.map((x) => x.depth))].sort((a, b) => a - b).map((d) => [String(d), used.filter((x) => x.depth === d).length])),
  sourceCounts: Object.fromEntries([...new Set(used.map((x) => String(x.source)))].map((s) => [s, used.filter((x) => String(x.source) === s).length])),
  endgameSamples: used.filter((x) => x.endgame).length,
  timedOut: used.filter((x) => x.timedOut).length,
  fellBack: used.filter((x) => x.fellBack).length,
  engineErrors,
  meanScore: +(scores.reduce((a, b) => a + b, 0) / Math.max(1, scores.length)).toFixed(1),
  games,
  wallSeconds: +(wallTotal / 1000).toFixed(1),
};
const record = {
  schema: 'maze-worker5-latency/1',
  tag,
  command: `node --import tsx ${process.argv[1]?.replace(/\\/g, '/')} ${argv.slice(2).join(' ')}`,
  node: process.version,
  machine: `${osType()} ${release()} · ${cpus()[0]?.model.trim()} × ${cpus().length} · ${(totalmem() / 2 ** 30).toFixed(1)} GiB`,
  concurrency: tag === 'concurrent' ? '4 processes started together, one per --start offset' : '1 process, idle machine',
  decks: { path: decksFile, name: decks.name, setHash: decks.setHash, start },
  config: { preset: 'triumph-maze', model: preset.model.name, modelVersion: preset.model.version, search: 'OPTIMAL_LIVE_SEARCH', timeBudgetMs: preset.timeBudgetMs, endgameCards: preset.liveSearch.endgame?.maxCards },
  warmupRule: `first ${warmup} decisions excluded`,
  summary,
  samples,
};
writeFileSync(out, JSON.stringify(record, null, 1) + '\n');
console.log(JSON.stringify({ tag, out, ...summary }, null, 1));
