/**
 * APP-PATH CHECK for a leaf model, through the code the app itself runs (not the simulator):
 *   - artifact: rules version, compatibility with the maze engine switch point (mazeEvaluator → 'maze', not fallback),
 *     size, load + first-recommendation time; a corrupted copy falls back to the production model
 *   - play: createOptimalRecommender (the app's recommender: live search, time budget, engine-error fallback) driving
 *     the app's session (enterCard = the manual card input path, invariant checks on) for G games of a deck file
 *   - undo / reset: undo() then re-entering the same card reproduces the same position and – at the same completed search
 *     depth – the same move (a different depth under the wall-clock budget is counted as undoDepthVariations); newGame() resets
 *   - stale results: a pre-searched result keyed for ANOTHER model's signature is never used (ponderCore keys)
 *   - history / replay: the game's record is built and serialised to the downloadable document (replayDocument)
 *   - latency: per-decision wall-clock p50 / p95 / max, deadline overruns (> budget + 50 ms), fallbacks, errors
 *   npx tsx maze/scripts/appPath.ts --model maze-lin-v1c --decks maze/decks/dev-400.json --games 20 [--out file.json]
 * Measurements on the machine that runs it (recorded in `machine`).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { cpus, release, totalmem, type } from 'node:os';
import { performance } from 'node:perf_hooks';
import { GAME_RULES, rulesVersion } from '../../src/config/gameRules';
import { DEFAULT_PRESET, PRESETS } from '../../src/config/presets';
import { mazeEvaluator } from '../../src/config/mazeEngine';
import { optimalModel } from '../../src/config/optimalEngine';
import { rankAt } from '../../src/engine/cards';
import { createOptimalRecommender } from '../../src/engine/optimalRecommender';
import { createSession, enterCard, newGame, undo, type SessionState } from '../../src/engine/session';
import { ponderKey, ponderSignature, ponderStateKey } from '../../src/engine/ponderCore';
import { compactFromGame, getCompactRules } from '../../src/engine/compactGame';
import { STRATEGY_MODELS } from '../../src/strategies/index';
import { buildRecord, environmentSnapshot } from '../../src/replay/recorder';
import { replayDocument } from '../../src/replay/exportBundle';
import type { CardMove, Rank } from '../../src/types/game';
import { applyCard } from '../../src/engine/gameEngine';
const ALL_MOVES: CardMove[] = [];
for (let t = 0; t < 4; t++) ALL_MOVES.push({ type: 'PLAY', column: t });
for (let h = 0; h < 4; h++) for (let t = 0; t < 4; t++) ALL_MOVES.push({ type: 'HOLD_AND_PLAY', holdColumn: h, column: t });

const arg = (k: string, d?: string) => (process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1] : d);
const name = arg('model', 'maze-lin-v1c')!;
const games = Number(arg('games', '20'));
const decks = JSON.parse(readFileSync(arg('decks', 'maze/decks/dev-400.json')!, 'utf8')).decks;
const checks: Record<string, unknown> = {};
const fail: string[] = [];
const check = (ok: boolean, what: string) => { if (!ok) fail.push(what); };

// ---- artifact ------------------------------------------------------------------------------------------------------
const model = STRATEGY_MODELS[name];
if (!model) throw new Error(`unknown model ${name}`);
// A (the production model) is loaded by the app's DEFAULT "triumph" preset; maze models by the "triumph-maze" switch point
const isA = model === optimalModel();
const presetId = isA ? 'triumph' : 'triumph-maze';
const preset = PRESETS[presetId];
check(DEFAULT_PRESET === 'triumph' && PRESETS.triumph.model === optimalModel(), 'app default is still Optimal-8 (A)');
const tLoad = performance.now();
const ev = isA ? { model: preset.model, status: 'default' as const } : mazeEvaluator(model);
const loadMs = performance.now() - tLoad;
if (isA) check(preset.model === model, 'the default preset loads the production model');
else {
  check(ev.status === 'maze', 'model accepted by the maze engine switch point (no fallback)');
  check(model.rulesVersion === rulesVersion(GAME_RULES), 'model carries the app rules version');
}
const corrupt = mazeEvaluator({ ...model, name: `${name}-corrupt`, weights: [1, 2, 3] });
check(corrupt.status === 'fallback' && corrupt.model === optimalModel(), 'corrupted artifact falls back to the production model');
checks.artifact = { name, preset: presetId, rulesVersion: model.rulesVersion, featureCount: model.featureCount, jsonBytes: JSON.stringify(model).length, evaluatorMs: +loadMs.toFixed(1), fallbackOnCorrupt: corrupt.status };

// ---- recommender exactly as the app builds it ----------------------------------------------------------------------
let engineErrors = 0;
const rss0 = process.memoryUsage().rss;
const tFirst = performance.now();
const recommend = createOptimalRecommender({ model: ev.model, rules: preset.rules, search: preset.liveSearch, timeBudgetMs: preset.timeBudgetMs, engineLabel: `app-path · ${name}`, onEngineError: () => engineErrors++ });
const times: number[] = [];
let firstRecMs = -1;
let fallbacks = 0;
let overruns = 0;
const timed: typeof recommend = (state, card, ctx) => {
  const t0 = performance.now();
  const r = recommend(state, card, ctx);
  const dt = performance.now() - t0;
  if (firstRecMs < 0) firstRecMs = performance.now() - tFirst;
  times.push(dt);
  if (dt > preset.timeBudgetMs + 50) overruns++;
  if (/fast|fallback/i.test(r.engine ?? '')) fallbacks++;
  return r;
};

// ---- play games through the session (the manual card-input path) --------------------------------------------------
const scores: number[] = [];
let avoidable = 0;
let undoChecks = 0;
let undoDepthVariations = 0;
let records = 0;
for (let g = 0; g < games; g++) {
  let s: SessionState = createSession(GAME_RULES);
  const order: Rank[] = (decks[g].ranks as number[]).map((r) => rankAt(r as never));
  for (let i = 0; i < order.length && !s.game.gameOver; i++) {
    const before = s;
    s = enterCard(s, order[i]!, timed, { verify: true }, GAME_RULES);
    check(s.lastError === null, `game ${g} card ${i}: session error ${s.lastError?.message}`);
    // AVOIDABLE bust = the UI engine accepts another move for this card that does not bust
    if (s.game.bustsUsed > before.game.bustsUsed) {
      for (const alt of ALL_MOVES) { const q = applyCard(before.game, order[i]!, alt, {}, GAME_RULES); if (q.ok && q.state.bustsUsed === before.game.bustsUsed) { avoidable++; break; } }
    }
    // UNDO: on two cards per game, undo and re-enter – same position and same move expected
    if (i === 5 || i === 30) {
      const u = undo(s);
      check(JSON.stringify(u.game.columns) === JSON.stringify(before.game.columns) && u.game.currentScore === before.game.currentScore, `game ${g} card ${i}: undo restores the position`);
      const again = enterCard(u, order[i]!, timed, { verify: true }, GAME_RULES);
      // The live search is iterative deepening under a WALL-CLOCK deadline: a re-search that completes a different depth
      // may legitimately pick another move (maze/scripts/undoRepeatProbe.ts). Only the same depth must give the same move.
      if (JSON.stringify(again.game.columns) !== JSON.stringify(s.game.columns)) {
        if (again.lastRecommendation?.depth !== s.lastRecommendation?.depth) undoDepthVariations++;
        else check(false, `game ${g} card ${i}: re-entered card gives the same move after undo (same search depth ${s.lastRecommendation?.depth})`);
      }
      s = again;
      undoChecks++;
    }
  }
  scores.push(s.game.currentScore);
  // history / replay document
  const rec = buildRecord({ presetId, gameId: `app-path-${g}`, revision: 1, game: s.game, decisions: [], journal: [], source: 'practice', outcome: s.game.gameOverReason ?? 'IN_PROGRESS', startedAt: null, endedAt: null, savedAt: null, provenance: 'maze/scripts/appPath.ts', corrections: 0, engineErrors });
  check(rec.environment.engineId === environmentSnapshot(GAME_RULES, presetId).engineId, `game ${g}: record names the engine that played`);
  const doc = replayDocument(rec);
  check(typeof doc === 'string' && doc.length > 100 && doc.includes(String(s.game.currentScore)), `game ${g}: replay document built`);
  records++;
  const reset = newGame(s, GAME_RULES);
  check(reset.game.cardsProcessed === 0 && reset.game.currentScore === 0 && !reset.game.gameOver, `game ${g}: new game resets`);
}

// ---- engine-error fallback: a throwing primary engine must still answer the card (built-in fast fallback) -------------
{
  let caught = 0;
  const broken = createOptimalRecommender({ model: ev.model, rules: preset.rules, search: preset.liveSearch, timeBudgetMs: preset.timeBudgetMs, primary: () => { throw new Error('injected engine failure'); }, onEngineError: () => caught++ });
  const s0 = createSession(GAME_RULES);
  const after = enterCard(s0, rankAt(9 as never), broken, { verify: true }, GAME_RULES);
  check(caught === 1 && after.lastError === null && after.game.cardsProcessed === 1, 'a crashing engine is answered by the fallback (card applied, error counted)');
  checks.fallbackOnEngineError = { caught, cardApplied: after.game.cardsProcessed === 1 };
}

// ---- stale pre-search results: keys are model-specific -------------------------------------------------------------
const cr = getCompactRules(GAME_RULES);
const st = compactFromGame(createSession(GAME_RULES).game, null, GAME_RULES);
void cr;
const keyThis = ponderKey(ponderStateKey(ponderSignature(ev.model, GAME_RULES, preset.workerSearch), st), 9);
const keyProd = ponderKey(ponderStateKey(ponderSignature(optimalModel(), GAME_RULES, preset.workerSearch), st), 9);
check(name === 'streak-full-v2' || keyThis !== keyProd, 'pre-search keys differ between models (a stale result of another engine cannot be applied)');

const q = (p: number) => { const x = [...times].sort((a, b) => a - b); return x[Math.min(x.length - 1, Math.floor(p * (x.length - 1)))]!; };
checks.play = { games, decisions: times.length, meanScore: scores.reduce((a, b) => a + b, 0) / games, avoidableBusts: avoidable, undoChecks, undoDepthVariations, replayDocuments: records, engineErrors, fallbacks };
checks.latencyMs = { firstRecommendation: +firstRecMs.toFixed(1), p50: +q(0.5).toFixed(2), p95: +q(0.95).toFixed(2), max: +q(1).toFixed(2), budget: preset.timeBudgetMs, overrunsOver50ms: overruns, rssMiB: +((process.memoryUsage().rss - rss0) / 2 ** 20).toFixed(0) };
checks.failures = fail;
checks.machine = `${type()} ${release()} · ${cpus()[0]?.model.trim()} × ${cpus().length} · ${(totalmem() / 2 ** 30).toFixed(1)} GiB · Node ${process.version}`;
console.log(JSON.stringify(checks, null, 1));
if (arg('out')) writeFileSync(arg('out')!, JSON.stringify(checks, null, 1) + '\n');
if (fail.length) process.exit(1);
