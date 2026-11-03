/**
 * PERFECT-FORESIGHT CEILING for "use all 52 cards": for each deck, what a player who knew the whole order in
 * advance could do (src/engine/foresight.ts):
 *   - full clear: can every card end in a scoring clear with no STAY and no bust (all lanes empty at the end)?
 *   - max cards scored with no STAY + no bust, with 2 STAYs + no bust, and with the real resources (2 STAYs,
 *     the 3rd bust ends the game).
 * Decks are dealt EXACTLY as the simulator deals them (deck i of a set = shuffledDeckIndices(createRng(deriveSeed(
 * set.seed, i)))), so results pair deck-for-deck with engine runs on the same set/start.
 * Every full-clear line found is replayed through the production game engine (gameEngine.applyCard) and must score
 * all 52 cards with no bust.
 *
 *   npx tsx scripts/fullClear.ts --set validation --start 460000 --games 300 \
 *        --out sim-results/fullclear-phase11/foresight-validation-460000.json [--resume] [--max-minutes 12] [--cross-check]
 *
 * --resume       keep the decks already in --out and continue with the missing ones (same set/seed/start/rules
 *                required; refused when a solver or dealing source file changed since the previous run)
 * --allow-source-change  resume anyway after such a change (the change is recorded in the run's provenance)
 * --max-minutes  stop cleanly after the deck that crosses this much wall time (results so far are saved)
 * --cross-check  also run the no-STAY/no-bust DP on full-clear decks and assert it scores every card
 * Single-threaded by design.
 *
 * PROVENANCE: the JSON keeps one entry per invocation in provenance.runs (the exact command, git HEAD, and the git
 * blob id + git state of every source file that determines the numbers), and each row names the run that computed it.
 * A blob id equals `git hash-object <file>` and can be found in history with `git log --all --find-object=<blob>`, so
 * the code behind every number is identified even when it was not committed yet.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cpus } from 'node:os';
import { execFileSync } from 'node:child_process';
import type { RankIndex } from '../src/types/game';
import { GAME_RULES, rulesVersion } from '../src/config/gameRules';
import { createRng, deriveSeed, rankAt, shuffledDeckIndices } from '../src/engine/cards';
import { applyCard, createInitialState } from '../src/engine/gameEngine';
import { analyseDeck, minBustLoss, orderText, type VariantResult } from '../src/engine/foresight';
import { deckSetByName } from '../src/training/seeds';

function arg(name: string, def?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}
const flag = (name: string): boolean => process.argv.includes(`--${name}`);

const set = deckSetByName(arg('set', 'validation')!);
const start = Number(arg('start', '0'));
const games = Number(arg('games', '10'));
const out = arg('out');
const resume = flag('resume');
const allowSourceChange = flag('allow-source-change');
const crossCheck = flag('cross-check');
const maxMinutes = Number(arg('max-minutes', 'Infinity'));
if (!Number.isInteger(start) || start < 0 || !Number.isInteger(games) || games <= 0) throw new Error('--start and --games must be non-negative integers');

const VARIANTS = ['noStayNoBust', 'noBust', 'real'] as const;
type Variant = (typeof VARIANTS)[number];
const VARIANT_LABEL: Record<Variant, string> = {
  noStayNoBust: 'no STAY, no bust',
  noBust: '2 STAYs, no bust',
  real: 'real (2 STAYs, 3rd bust ends)',
};

interface Row {
  index: number;
  order: string;
  fullClear: boolean;
  /** first card index after which no full-clear line survives (−1 = full clear possible) */
  fullClearDiesAt: number;
  /** one full-clearing line: the lane (0–3) of each card, verified through gameEngine.applyCard */
  fullClearLine: string | null;
  maxCards: Record<Variant, number>;
  method: Record<Variant, VariantResult['method']>;
  maxLayer: Record<Variant | 'fullClear', number>;
  passes: Record<Variant, number>;
  ms: Record<Variant | 'fullClear' | 'total', number>;
  /** index into provenance.runs of the invocation that computed this deck */
  run: number;
}

// ---------------------------------------------------------------------------
// Provenance
// ---------------------------------------------------------------------------

/** Repository root (this script lives in <root>/scripts). */
const ROOT = fileURLToPath(new URL('..', import.meta.url));

/**
 * Source files whose contents determine the saved numbers, by role. On --resume a change to a 'solver' or 'dealing'
 * file is refused (the file would mix results of two different programs); other changes are recorded and reported.
 */
const SOURCES = {
  'src/engine/foresight.ts': 'solver',
  'src/engine/compactGame.ts': 'solver',
  'src/engine/columnTable.ts': 'solver',
  'src/engine/scoringEngine.ts': 'solver',
  'src/engine/cards.ts': 'dealing',
  'src/training/seeds.ts': 'dealing',
  'src/config/gameRules.ts': 'rules',
  'src/engine/gameEngine.ts': 'replay check',
  'scripts/fullClear.ts': 'cli',
} as const;
type SourcePath = keyof typeof SOURCES;
const STRICT_ROLES = new Set<string>(['solver', 'dealing']);

interface SourceStamp {
  role: string;
  /** git blob id of the file's contents (= `git hash-object <file>`); null if unreadable */
  blob: string | null;
  /** 'committed' = identical to HEAD; 'modified' = differs from HEAD (changed or staged); 'untracked' = not in git */
  git: 'committed' | 'modified' | 'untracked' | 'unknown';
}

interface Run {
  run: number;
  command: string | null;
  startedAt: string | null;
  /** time of this run's last save */
  savedAt: string | null;
  /** false while the run is in progress (or if it died before its final save) */
  finished: boolean;
  /** git HEAD (full hash) when the run started; null outside a git checkout */
  commit: string | null;
  /** true when some source file is modified or untracked, i.e. `commit` alone does NOT reproduce this run */
  sourcesDifferFromCommit: boolean | null;
  sources: Partial<Record<SourcePath, SourceStamp>>;
  /** source files whose blob differs from the previous run's (resumed runs only) */
  changedSincePreviousRun: string[];
  decksAdded: number;
  firstIndex: number | null;
  lastIndex: number | null;
  stoppedEarly: boolean;
  note?: string;
}

function git(args: string[]): string | null {
  try {
    return execFileSync('git', args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  } catch {
    return null;
  }
}

/** git blob id: sha1("blob <bytes>\0" + contents). */
function blobId(path: string): string | null {
  try {
    const buf = readFileSync(join(ROOT, path));
    return createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
  } catch {
    return null;
  }
}

function stampSources(): { commit: string | null; sources: Record<SourcePath, SourceStamp>; differ: boolean | null } {
  const commit = git(['rev-parse', 'HEAD'])?.trim() || null;
  const paths = Object.keys(SOURCES) as SourcePath[];
  const status = git(['status', '--porcelain', '--untracked-files=all', '--', ...paths]);
  const tracked = git(['ls-files', '--', ...paths]);
  const state = new Map<string, SourceStamp['git']>();
  if (status !== null) for (const line of status.split('\n')) if (line.length > 3) state.set(line.slice(3).trim(), line.startsWith('??') ? 'untracked' : 'modified');
  const inIndex = new Set((tracked ?? '').split('\n').map((l) => l.trim()).filter(Boolean));
  const sources = {} as Record<SourcePath, SourceStamp>;
  for (const p of paths) {
    const g: SourceStamp['git'] = status === null || tracked === null ? 'unknown' : (state.get(p) ?? (inIndex.has(p) ? 'committed' : 'untracked'));
    sources[p] = { role: SOURCES[p], blob: blobId(p), git: g };
  }
  const differ = status === null ? null : paths.some((p) => sources[p].git !== 'committed');
  return { commit, sources, differ };
}

/** Replays a lane-per-card line through the production game engine: cards scored, busts, lanes empty at the end. */
function replayLine(order: Uint8Array, line: readonly number[]): { scored: number; busts: number; empty: boolean } {
  let state = createInitialState(GAME_RULES);
  let scored = 0;
  let busts = 0;
  for (let i = 0; i < order.length; i++) {
    const res = applyCard(state, rankAt(order[i]! as RankIndex), { type: 'PLAY', column: line[i]! });
    if (!res.ok) throw new Error(`replay failed at card ${i}: ${res.error.message}`);
    for (const ev of res.events) {
      if (ev.type === 'SCORE') scored += ev.cards.length;
      if (ev.type === 'BUST') busts++;
    }
    state = res.state;
  }
  return { scored, busts, empty: state.columns.every((c) => c.length === 0) };
}

function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

/** Wilson 95 % interval for a proportion. */
function wilson(k: number, n: number): [number, number] {
  if (n === 0) return [NaN, NaN];
  const z = 1.959964;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}

function summarise(rows: readonly Row[]) {
  const n = rows.length;
  const full = rows.filter((r) => r.fullClear).length;
  const perVariant = Object.fromEntries(
    VARIANTS.map((v) => {
      const xs = rows.map((r) => r.maxCards[v]).sort((a, b) => a - b);
      const hist: Record<string, number> = {};
      for (const x of xs) hist[x] = (hist[x] ?? 0) + 1;
      const mean = xs.reduce((a, b) => a + b, 0) / Math.max(1, n);
      const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1));
      const dp = rows.filter((r) => r.method[v] === 'dp');
      return [
        v,
        {
          label: VARIANT_LABEL[v],
          mean,
          sd,
          median: quantile(xs, 0.5),
          min: xs[0] ?? NaN,
          max: xs[n - 1] ?? NaN,
          meanUnused: 52 - mean,
          histogram: hist,
          decksSolvedByOwnDp: dp.length,
          largestLayer: Math.max(0, ...rows.map((r) => r.maxLayer[v])),
          msPerDeck: { mean: rows.reduce((a, r) => a + r.ms[v], 0) / Math.max(1, n), max: Math.max(0, ...rows.map((r) => r.ms[v])) },
        },
      ];
    }),
  );
  const totals = rows.map((r) => r.ms.total).sort((a, b) => a - b);
  const diesAt: Record<string, number> = {};
  for (const r of rows) if (!r.fullClear) diesAt[r.fullClearDiesAt] = (diesAt[r.fullClearDiesAt] ?? 0) + 1;
  return {
    decks: n,
    fullClear: { decks: full, rate: n ? full / n : NaN, ci95: wilson(full, n), diesAtHistogram: diesAt },
    variants: perVariant,
    staysHelp: rows.filter((r) => r.maxCards.noBust > r.maxCards.noStayNoBust).length,
    bustsHelp: rows.filter((r) => r.maxCards.real > r.maxCards.noBust).length,
    largestFullClearLayer: Math.max(0, ...rows.map((r) => r.maxLayer.fullClear)),
    msPerDeck: { mean: totals.reduce((a, b) => a + b, 0) / Math.max(1, n), median: quantile(totals, 0.5), max: totals[n - 1] ?? NaN, total: totals.reduce((a, b) => a + b, 0) },
  };
}

// ---------------------------------------------------------------------------

let rows: Row[] = [];
let runs: Run[] = [];
const stamp = stampSources();
const thisRun: Run = {
  run: 0,
  command: `npx tsx scripts/fullClear.ts ${process.argv.slice(2).join(' ')}`,
  startedAt: new Date().toISOString(),
  savedAt: null,
  finished: false,
  commit: stamp.commit,
  sourcesDifferFromCommit: stamp.differ,
  sources: stamp.sources,
  changedSincePreviousRun: [],
  decksAdded: 0,
  firstIndex: null,
  lastIndex: null,
  stoppedEarly: false,
};
if (resume && out && existsSync(out)) {
  const prev = JSON.parse(readFileSync(out, 'utf8')) as {
    set: string;
    seed?: number;
    startIndex: number;
    rulesVersion: string;
    rows: (Omit<Row, 'run'> & { run?: number })[];
    provenance?: { runs: Run[] };
    // files written before provenance.runs existed
    commit?: string | null;
    command?: string;
    generatedAt?: string;
    stoppedEarly?: boolean;
  };
  if (prev.set !== set.name || (prev.seed !== undefined && prev.seed !== set.seed) || prev.startIndex !== start || prev.rulesVersion !== rulesVersion(GAME_RULES)) {
    throw new Error(`--resume: ${out} holds ${prev.set} (seed ${prev.seed}) from ${prev.startIndex} (rules ${prev.rulesVersion}), not ${set.name} (seed ${set.seed}) from ${start} (rules ${rulesVersion(GAME_RULES)})`);
  }
  runs = prev.provenance?.runs ?? [
    {
      run: 0,
      command: prev.command ?? null,
      startedAt: null,
      savedAt: prev.generatedAt ?? null,
      finished: true,
      commit: prev.commit ?? null,
      sourcesDifferFromCommit: null,
      sources: {},
      changedSincePreviousRun: [],
      decksAdded: prev.rows.length,
      firstIndex: prev.rows.length ? Math.min(...prev.rows.map((r) => r.index)) : null,
      lastIndex: prev.rows.length ? Math.max(...prev.rows.map((r) => r.index)) : null,
      stoppedEarly: prev.stoppedEarly ?? false,
      note: 'written before provenance was recorded: only git HEAD and the LAST command of possibly several runs are known; source contents unknown',
    },
  ];
  rows = prev.rows.filter((r) => r.index >= start && r.index < start + games).map((r) => ({ ...r, run: r.run ?? 0 }));
  thisRun.run = runs.length;
  // Which result-determining sources changed since the previous run?
  const last = runs[runs.length - 1];
  const changed: string[] = [];
  for (const p of Object.keys(SOURCES) as SourcePath[]) {
    const before = last?.sources[p]?.blob;
    if (before === undefined) changed.push(`${p} (not recorded by run ${last?.run})`);
    else if (before !== stamp.sources[p].blob) changed.push(p);
  }
  thisRun.changedSincePreviousRun = changed;
  const strict = changed.filter((c) => STRICT_ROLES.has(SOURCES[c.split(' ')[0] as SourcePath]));
  if (strict.length > 0 && !allowSourceChange) {
    throw new Error(`--resume: solver/dealing sources differ from the run that wrote ${out} (${strict.join(', ')}); its decks would mix two programs. Start a new file, or pass --allow-source-change (recorded in provenance).`);
  }
  if (changed.length > 0) console.log(`  note: sources changed since run ${last?.run}: ${changed.join(', ')}${strict.length ? ' (--allow-source-change)' : ''}`);
  console.log(`Resuming: ${rows.length} decks already in ${out} (run ${thisRun.run})`);
}
runs.push(thisRun);
const done = new Set(rows.map((r) => r.index));

function save(stoppedEarly: boolean, finished: boolean): void {
  if (!out) return;
  rows.sort((a, b) => a.index - b.index);
  mkdirSync(dirname(out), { recursive: true });
  thisRun.savedAt = new Date().toISOString();
  thisRun.finished = finished;
  thisRun.stoppedEarly = stoppedEarly;
  const doc = {
    generatedAt: thisRun.savedAt,
    tool: 'scripts/fullClear.ts (perfect-foresight card usage, src/engine/foresight.ts)',
    provenance: {
      note: "one entry per invocation; row.run names the run that computed the deck. A source's blob equals `git hash-object <file>`; find it in history with `git log --all --find-object=<blob>`. sourcesDifferFromCommit = true means the commit alone does not hold the code that ran.",
      runs,
    },
    set: set.name,
    seed: set.seed,
    startIndex: start,
    gamesRequested: games,
    stoppedEarly,
    dealing: 'deck i = shuffledDeckIndices(createRng(deriveSeed(seed, i)), GAME_RULES) — identical to the simulator',
    rulesVersion: rulesVersion(GAME_RULES),
    machine: { cpu: cpus()[0]?.model ?? 'unknown', cores: cpus().length, node: process.version, threads: 1 },
    definitions: {
      scored: 'a card counts when its placement clears the lane with points (the lane cards + the card); STAY-discarded, busted, stranded and never-dealt cards do not',
      fullClear: 'every card ends in a scoring clear with no STAY and no bust (all lanes empty after the last card)',
      noStayNoBust: 'no STAY; the first bust ends the game (cards scored before it still count)',
      noBust: '2 STAYs; the first bust ends the game',
      real: '2 STAYs; busts allowed, the 3rd bust ends the game and later cards are unused',
      method: "'dp' = own exact DP; 'full-clear' = a full-clearing line exists, so all variants score every card; 'loss-bound' = a more restricted variant already reaches N minus the fewest cards a STAY (1) / bust (" + minBustLoss(GAME_RULES) + ') must throw away',
      maxLayer: 'largest DP layer in states (lanes multiset + STAYs left + busts used), after pruning; 0 when no own DP ran',
      run: 'index into provenance.runs of the invocation that computed the deck',
    },
    summary: summarise(rows),
    rows,
  };
  const tmp = `${out}.tmp`;
  writeFileSync(tmp, JSON.stringify(doc, null, 1));
  renameSync(tmp, out);
}

const t0 = performance.now();
const deck = new Uint8Array(52);
let stoppedEarly = false;
console.log(`Perfect-foresight card usage · ${set.name} decks ${start}…${start + games - 1} · rules ${rulesVersion(GAME_RULES)} · 1 thread`);
for (let g = 0; g < games; g++) {
  const index = start + g;
  if (done.has(index)) continue;
  shuffledDeckIndices(createRng(deriveSeed(set.seed, index)), GAME_RULES, deck);
  const a0 = performance.now();
  const a = analyseDeck(deck, GAME_RULES, { withLine: true, crossCheck });
  const total = performance.now() - a0;
  let lineText: string | null = null;
  if (a.fullClear.possible) {
    const rp = replayLine(deck, a.fullClear.line!);
    if (rp.scored !== 52 || rp.busts !== 0 || !rp.empty) throw new Error(`deck ${index}: full-clear line replays to ${rp.scored} cards scored, ${rp.busts} busts`);
    lineText = a.fullClear.line!.join('');
  }
  const row: Row = {
    index,
    order: orderText(deck),
    fullClear: a.fullClear.possible,
    fullClearDiesAt: a.fullClear.diesAt,
    fullClearLine: lineText,
    maxCards: { noStayNoBust: a.noStayNoBust.maxCards, noBust: a.noBust.maxCards, real: a.real.maxCards },
    method: { noStayNoBust: a.noStayNoBust.method, noBust: a.noBust.method, real: a.real.method },
    maxLayer: { fullClear: a.fullClear.maxLayer, noStayNoBust: a.noStayNoBust.maxLayer, noBust: a.noBust.maxLayer, real: a.real.maxLayer },
    passes: { noStayNoBust: a.noStayNoBust.passes, noBust: a.noBust.passes, real: a.real.passes },
    ms: {
      fullClear: Math.round(a.fullClear.ms),
      noStayNoBust: Math.round(a.noStayNoBust.ms),
      noBust: Math.round(a.noBust.ms),
      real: Math.round(a.real.ms),
      total: Math.round(total),
    },
    run: thisRun.run,
  };
  rows.push(row);
  thisRun.decksAdded++;
  thisRun.firstIndex ??= index;
  thisRun.lastIndex = index;
  save(false, false);
  const elapsed = (performance.now() - t0) / 1000;
  const fcRate = rows.filter((r) => r.fullClear).length / rows.length;
  const mean = (v: Variant) => (rows.reduce((s, r) => s + r.maxCards[v], 0) / rows.length).toFixed(2);
  console.log(
    `  [${rows.length}/${games}] deck ${index}  full clear ${row.fullClear ? 'YES' : `no (dies at card ${row.fullClearDiesAt + 1})`}` +
      `  max cards ${row.maxCards.noStayNoBust}/${row.maxCards.noBust}/${row.maxCards.real}` +
      `  ${(total / 1000).toFixed(1)}s (layer ${Math.max(row.maxLayer.fullClear, row.maxLayer.noStayNoBust, row.maxLayer.noBust, row.maxLayer.real).toLocaleString()})` +
      `  | running: full clear ${(fcRate * 100).toFixed(1)}%, mean ${mean('noStayNoBust')}/${mean('noBust')}/${mean('real')} · ${elapsed.toFixed(0)}s`,
  );
  if (elapsed / 60 >= maxMinutes && g < games - 1) {
    stoppedEarly = true;
    console.log(`  --max-minutes ${maxMinutes} reached: stopping after ${rows.length} decks`);
    break;
  }
}
save(stoppedEarly, true);

// ---------------------------------------------------------------------------
const S = summarise(rows);
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
console.log(`\n=== Perfect-foresight ceiling · ${S.decks} ${set.name} decks (${start}…) ===`);
console.log(`Full clear possible (all 52 cards scored, no STAY, no bust): ${S.fullClear.decks}/${S.decks} = ${pct(S.fullClear.rate)} (95% CI ${pct(S.fullClear.ci95[0])}–${pct(S.fullClear.ci95[1])})`);
if (Object.keys(S.fullClear.diesAtHistogram).length)
  console.log(`  when not: full-clear lines die at card # ${Object.entries(S.fullClear.diesAtHistogram).map(([k, c]) => `${Number(k) + 1}: ${c}`).join(' · ')}`);
console.log(`\nMax cards scored (of 52)        mean    sd  median  min  max  unused`);
for (const v of VARIANTS) {
  const x = S.variants[v]!;
  console.log(`  ${x.label.padEnd(30)}${x.mean.toFixed(2).padStart(6)}${x.sd.toFixed(2).padStart(6)}${String(x.median).padStart(8)}${String(x.min).padStart(5)}${String(x.max).padStart(5)}${x.meanUnused.toFixed(2).padStart(8)}`);
}
console.log(`  decks where STAYs add cards: ${S.staysHelp} · where busts add cards: ${S.bustsHelp}`);
console.log(`\nHistogram of max cards (real resources):`);
const hr = S.variants.real!.histogram as Record<string, number>;
for (const k of Object.keys(hr).map(Number).sort((a, b) => b - a)) console.log(`  ${String(k).padStart(2)} cards  ${String(hr[k]).padStart(4)}  ${'#'.repeat(Math.round((hr[k]! / S.decks) * 60))}`);
console.log(
  `\nTime per deck: mean ${(S.msPerDeck.mean / 1000).toFixed(2)}s · median ${(S.msPerDeck.median / 1000).toFixed(2)}s · max ${(S.msPerDeck.max / 1000).toFixed(2)}s · total ${(S.msPerDeck.total / 1000).toFixed(0)}s` +
    ` · largest layer: full clear ${S.largestFullClearLayer.toLocaleString()}, ${VARIANTS.map((v) => `${v} ${S.variants[v]!.largestLayer.toLocaleString()}`).join(', ')}`,
);
console.log(
  `Provenance: ${runs.length} run(s); this run (#${thisRun.run}) added ${thisRun.decksAdded} decks at commit ${thisRun.commit?.slice(0, 12) ?? 'n/a'}` +
    (thisRun.sourcesDifferFromCommit ? ` + uncommitted sources (${Object.entries(thisRun.sources).filter(([, s]) => s!.git !== 'committed').map(([p, s]) => `${p} ${s!.git}`).join(', ')})` : ''),
);
if (out) console.log(`Saved → ${out}`);
