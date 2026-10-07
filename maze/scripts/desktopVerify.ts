/**
 * ONE-SHOT DESKTOP VERIFICATION (Windows, macOS or Linux) of the three identities A / B / C – no training, no datasets,
 * no held-out decks. Runs, in order:
 *   1. machine record: OS, CPU, cores, RAM, Node / npm versions, git commit, idle check (load average where available)
 *   2. correctness: the maze tests + the app tests that cover the recommendation path – engine selection / fallback
 *      (mazeEngine, optimalEngine), session (manual card entry, Undo, reset), ponder (stale-result rejection), replay
 *      history / export / zip (history saving, replay downloads); `--full` runs the whole app suite instead
 *   3. app-path benchmark: for each of A (streak-full-v2), B (maze-lin-v1c), C (maze-lin-v2a), `--rounds` FRESH processes
 *      of maze/scripts/appPath.ts (the app's own recommender = live search 28 ms budget + engine-error fallback, driving the
 *      app's session with manual card entry, Undo, reset, replay document, stale-key check), model order rotated every
 *      round to spread machine-load drift; first recommendation (cold: module + model load + searcher build),
 *      p50 / p95 / max, overruns (> budget + 50 ms), fallbacks, engine errors, RSS
 *   4. writes maze/results/desktop/verify-<host>-<date>.json and .md (medians across rounds) and exits 1 on any failure
 *
 *   node --import tsx maze/scripts/desktopVerify.ts [--rounds 3] [--games 20] [--decks maze/decks/dev-400.json] [--full]
 *
 * The decks are the documented DEVELOPMENT set (dev-400, consumed development evidence) – never a held-out set.
 * C has no app-menu entry: it is exercised through the same app recommender with its model (the benchmark adapter
 * `optimal@m=maze-lin-v2a` uses the identical search path).
 */
import { spawnSync } from 'node:child_process';
import { cpus, freemem, hostname, loadavg, platform, release, totalmem, type, arch } from 'node:os';
import { mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';

const arg = (k: string, d?: string) => (process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1] : d);
const rounds = Number(arg('rounds', '3'));
const games = Number(arg('games', '20'));
const decks = arg('decks', 'maze/decks/dev-400.json')!;
const full = process.argv.includes('--full');
const node = process.execPath;
const win = platform() === 'win32';
const run = (cmd: string, args: string[], shell = false) => spawnSync(cmd, args, { encoding: 'utf8', shell, maxBuffer: 64 * 2 ** 20 });
const failures: string[] = [];

// ---- 1. machine -----------------------------------------------------------------------------------------------------
const npmV = run(win ? 'npm.cmd' : 'npm', ['-v'], win).stdout?.trim() ?? '?';
const commit = run('git', ['rev-parse', '--short', 'HEAD']).stdout?.trim() ?? '?';
const dirty = (run('git', ['status', '--short']).stdout ?? '').trim().split('\n').filter(Boolean).length;
const machine = {
  host: hostname(), os: `${type()} ${release()} (${platform()} ${arch()})`, cpu: cpus()[0]?.model.trim(), logicalCores: cpus().length,
  ramGiB: +(totalmem() / 2 ** 30).toFixed(1), freeRamGiB: +(freemem() / 2 ** 30).toFixed(1), node: process.version, npm: npmV,
  commit, uncommittedFiles: dirty, loadAvg1m: win ? null : +loadavg()[0]!.toFixed(2), startedAt: new Date().toISOString(),
  isWindows: win,
};
console.log('MACHINE', JSON.stringify(machine));
if (!win) console.log('NOTE: not Windows – these are NOT desktop measurements.');

// ---- 2. correctness -------------------------------------------------------------------------------------------------
const vitest = 'node_modules/vitest/vitest.mjs';
const appFiles = ['src/tests/mazeEngine.test.ts', 'src/tests/optimalEngine.test.ts', 'src/tests/session.test.ts', 'src/tests/ponder.test.ts', 'src/tests/replayHistory.test.ts', 'src/tests/replayExport.test.ts', 'src/tests/replayZip.test.ts'];
const tests: Record<string, string> = {};
const summary = (out: string) => (out.match(/Tests\s+[^\n]*/g) ?? ['(no summary)']).pop()!.replace(/\x1b\[[0-9;]*m/g, '').trim();
console.log('TESTS maze …');
let r = run(node, [vitest, 'run', '--config', 'maze/vitest.config.ts']);
tests.maze = summary(r.stdout + r.stderr);
if (r.status !== 0) failures.push(`maze tests: ${tests.maze}`);
console.log(`TESTS app ${full ? '(full suite – ~15 min)' : '(recommendation path, engine selection, session, ponder, replay)'} …`);
r = run(node, [vitest, 'run', ...(full ? [] : appFiles)]);
tests.app = summary(r.stdout + r.stderr);
if (r.status !== 0) failures.push(`app tests: ${tests.app}`);
console.log('TESTS', JSON.stringify(tests));

// ---- 3. app-path benchmark ------------------------------------------------------------------------------------------
const ids = [['A', 'streak-full-v2'], ['B', 'maze-lin-v1c'], ['C', 'maze-lin-v2a']] as const;
const outDir = 'maze/results/desktop';
mkdirSync(`${outDir}/tmp`, { recursive: true });
interface Run { round: number; artifact: Record<string, unknown>; play: Record<string, number>; latencyMs: Record<string, number>; failures: string[] }
const runs: Record<string, Run[]> = { A: [], B: [], C: [] };
for (let k = 0; k < rounds; k++) {
  const order = [0, 1, 2].map((i) => ids[(i + k) % 3]!);
  for (const [id, model] of order) {
    const f = `${outDir}/tmp/${id}-${k}.json`;
    if (existsSync(f)) rmSync(f);
    const t0 = Date.now();
    const p = run(node, ['--import', 'tsx', 'maze/scripts/appPath.ts', '--model', model, '--games', String(games), '--decks', decks, '--out', f]);
    if (!existsSync(f)) {
      failures.push(`${id} round ${k}: appPath produced no result (exit ${p.status}) ${(p.stderr ?? '').slice(-400)}`);
      continue;
    }
    const res = JSON.parse(readFileSync(f, 'utf8')) as Run;
    res.round = k;
    runs[id]!.push(res);
    for (const x of res.failures) failures.push(`${id} round ${k}: ${x}`);
    console.log(`BENCH ${id} ${model} round ${k}: first ${res.latencyMs.firstRecommendation} ms · p50 ${res.latencyMs.p50} · p95 ${res.latencyMs.p95} · max ${res.latencyMs.max} · overruns ${res.latencyMs.overrunsOver50ms} · fallbacks ${res.play.fallbacks} · errors ${res.play.engineErrors} · ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
}
rmSync(`${outDir}/tmp`, { recursive: true, force: true });

const med = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[(s.length - 1) >> 1]! : NaN; };
const agg = Object.fromEntries(ids.map(([id, model]) => {
  const rs = runs[id]!;
  const L = (k: string) => med(rs.map((x) => x.latencyMs[k]!));
  const sum = (k: string) => rs.reduce((a, x) => a + (x.play[k] ?? 0), 0);
  return [id, {
    model, runs: rs.length, decisionsPerRun: rs[0]?.play.decisions ?? 0, budgetMs: rs[0]?.latencyMs.budget,
    firstRecommendationMs: L('firstRecommendation'), p50: L('p50'), p95: L('p95'), max: L('max'), maxOfRuns: Math.max(...rs.map((x) => x.latencyMs.max!)),
    overrunsOver50ms: rs.reduce((a, x) => a + x.latencyMs.overrunsOver50ms!, 0), fallbacks: sum('fallbacks'), engineErrors: sum('engineErrors'),
    avoidableBusts: sum('avoidableBusts'), undoChecks: sum('undoChecks'), undoDepthVariations: sum('undoDepthVariations'), replayDocuments: sum('replayDocuments'), rssMiB: med(rs.map((x) => (x.latencyMs.rssMiB as number) ?? NaN)),
    artifact: rs[0]?.artifact,
  }];
}));

// ---- 4. write ---------------------------------------------------------------------------------------------------------
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const base = `${outDir}/verify-${machine.host.replace(/[^A-Za-z0-9-]/g, '_')}-${stamp}`;
const result = { machine, rounds, games, decks, tests, perIdentity: agg, runs, failures, finishedAt: new Date().toISOString() };
writeFileSync(`${base}.json`, JSON.stringify(result, null, 1) + '\n');
const md = [
  `# Desktop verification – ${machine.host} (${machine.isWindows ? 'Windows' : 'NOT Windows'})`, '',
  `${machine.os} · ${machine.cpu} × ${machine.logicalCores} · ${machine.ramGiB} GiB · Node ${machine.node} · npm ${machine.npm} · commit ${machine.commit}${machine.uncommittedFiles ? ` (+${machine.uncommittedFiles} uncommitted files)` : ''} · ${machine.startedAt}`, '',
  `Tests: maze ${tests.maze} · app ${tests.app}`, '',
  `App recommendation path (live search, ${agg.A?.budgetMs} ms budget, engine-error fallback on), ${rounds} alternating fresh-process rounds × ${games} games of ${decks}; medians across rounds:`, '',
  '| | model | first rec. (cold) ms | p50 ms | p95 ms | max ms (worst run) | overruns > budget+50 | fallbacks | errors | avoidable busts | RSS MiB |', '|---|---|---|---|---|---|---|---|---|---|---|',
  ...ids.map(([id]) => { const a = agg[id] as unknown as Record<string, number | string>; return `| ${id} | ${a.model} | ${a.firstRecommendationMs} | ${a.p50} | ${a.p95} | ${a.max} (${a.maxOfRuns}) | ${a.overrunsOver50ms} | ${a.fallbacks} | ${a.engineErrors} | ${a.avoidableBusts} | ${a.rssMiB} |`; }),
  '', `Undo checks ${ids.map(([id]) => `${id} ${(agg[id] as unknown as Record<string, number>).undoChecks}`).join(' · ')} (different search depth on re-entry under the wall-clock budget, not a failure: ${ids.map(([id]) => `${id} ${(agg[id] as unknown as Record<string, number>).undoDepthVariations}`).join(' · ')}) · replay documents ${ids.map(([id]) => `${id} ${(agg[id] as unknown as Record<string, number>).replayDocuments}`).join(' · ')}`,
  '', failures.length ? `**FAILURES (${failures.length}):**\n${failures.map((f) => `* ${f}`).join('\n')}` : '**No failures.**', '',
];
writeFileSync(`${base}.md`, md.join('\n'));
console.log(md.join('\n'));
console.log(`written ${base}.json / .md`);
process.exit(failures.length ? 1 : 0);
