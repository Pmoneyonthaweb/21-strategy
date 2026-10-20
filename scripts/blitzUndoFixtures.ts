/**
 * 21 Blitz UNDO-SIMULATOR REGRESSION FIXTURES: replays the audit decks whose breakdown counters were mis-recorded
 * (product-audit/report/02-undo-results.md §5, FIXES.md F5) through `simulateBlitzGame` under the ORIGINAL audit
 * configuration (BLITZ_SIM_SEARCH, arm `none` = recovery on, no peeks) and writes the per-game record, the recovery
 * steps and an independent re-tally of the trace to a SEPARATE file. The historical audit files are never touched.
 *
 *   npx tsx scripts/blitzUndoFixtures.ts [--decks product-audit/decks/undo-final-1000.json]
 *       [--ids undo-final-0287,undo-final-0985] [--out docs/blitz-undo-reliability/fixtures-verification.json]
 *
 * Expected after the fix (reference scorer, verify-final.csv lines 4289 / 4987):
 *   undo-final-0287  score 8,400  ptsHands 6,800  clears 15   (recorded before the fix: 6,400 / 14)
 *   undo-final-0985  score 7,750  ptsHands 6,400  clears 16   (recorded before the fix: 5,800 / 15)
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { execSync } from 'node:child_process';
import { BLITZ_RULES, blitzRulesVersion } from '../src/config/blitzRules';
import { BLITZ_SIM_SEARCH, blitzEvaluator } from '../src/config/blitzEngine';
import { compactApply, createCompactState, getCompactRules, moveHold, moveTarget, STEP } from '../src/engine/compactGame';
import { createSearchV2 } from '../src/engine/strategyEngineV2';
import { loadValueModel } from '../src/engine/valueModel';
import { BLITZ_RECORD_FIELDS, DEFAULT_BLITZ_SIM, simulateBlitzGame, type BlitzSimConfig, type BlitzTraceStep } from '../src/engine/blitzPlanning';

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i >= 0 ? process.argv[i + 1]! : d;
};
const decksPath = arg('decks', 'product-audit/decks/undo-final-1000.json');
const ids = arg('ids', 'undo-final-0287,undo-final-0985').split(',');
const outPath = arg('out', 'docs/blitz-undo-reliability/fixtures-verification.json');

/** The audit's shipping arm (`none`): recovery on, no peeks (product-audit/scripts/blitzRun.ts ARMS.none). */
const ARM_NONE: BlitzSimConfig = { ...DEFAULT_BLITZ_SIM, peek: 'none', recovery: true };

/** Reference values from product-audit/reference/verify-final.csv (independent Python scorer, 2026-10-07). */
const REFERENCE: Record<string, { score: number; displayed: number; ptsHands: number; clears: number; recordedBeforeFix: { ptsHands: number; clears: number } }> = {
  'undo-final-0287': { score: 8400, displayed: 9147, ptsHands: 6800, clears: 15, recordedBeforeFix: { ptsHands: 6400, clears: 14 } },
  'undo-final-0985': { score: 7750, displayed: 8497, ptsHands: 6400, clears: 16, recordedBeforeFix: { ptsHands: 5800, clears: 15 } },
};

/**
 * Independent re-tally of a trace with the rules engine only (no planner): plays every step as recorded – a step
 * flagged `recovered` first takes the previous card back and re-places it on `replaceMove` – and counts hand points and
 * clears from the rules engine's own step results. Returns null when a recovered step carries no `replaceMove`.
 */
function retally(order: readonly number[], trace: readonly BlitzTraceStep[]) {
  const cr = getCompactRules(BLITZ_RULES);
  const s = createCompactState(BLITZ_RULES.columnCount);
  s.deck.fill(0);
  for (let r = 0; r < cr.nr; r++) s.deck[r] = BLITZ_RULES.deckComposition[r]!;
  s.n = cr.deckSize;
  let ptsHands = 0;
  let clears = 0;
  type Snap = { cols: Int32Array; deck: Int32Array; n: number; holds: number; holdsUsed: number; busts: number; streak: number; score: number; ptsHands: number; clears: number };
  let prevSnapshot: Snap | null = null;
  const snap = (): Snap => ({ cols: Int32Array.from(s.cols), deck: Int32Array.from(s.deck), n: s.n, holds: s.holds, holdsUsed: s.holdsUsed, busts: s.busts, streak: s.streak, score: s.score, ptsHands, clears });
  const restore = (p: Snap) => {
    s.cols.set(p.cols);
    s.deck.set(p.deck);
    s.n = p.n;
    s.holds = p.holds;
    s.holdsUsed = p.holdsUsed;
    s.busts = p.busts;
    s.streak = p.streak;
    s.score = p.score;
    ptsHands = p.ptsHands;
    clears = p.clears;
  };
  const apply = (r: number, m: number) => {
    compactApply(s, r, moveHold(m), moveTarget(m), cr);
    ptsHands += STEP.basePoints;
    if (STEP.scored) clears++;
  };
  for (let k = 0; k < trace.length; k++) {
    const st = trace[k]!;
    const r = order[k]!;
    if (st.card !== r) throw new Error(`trace step ${k}: card ${st.card} but deck has ${r}`);
    if (st.recovered) {
      if (st.replaceMove === undefined || st.replaceMove < 0 || !prevSnapshot) return null;
      // UNDO: back to the position the previous card was decided on (that card in hand, counters as they were), then
      // re-place it where the trace says
      restore(prevSnapshot);
      apply(order[k - 1]!, st.replaceMove);
    }
    s.deck[r]!--;
    s.n--;
    prevSnapshot = snap(); // what the next step's recovery would undo into
    apply(r, st.move);
  }
  return { ptsHands, clears, score: s.score, busts: s.busts };
}

const file = JSON.parse(readFileSync(decksPath, 'utf8')) as { name: string; setHash: string; decks: { id: string; ranks: number[] }[] };
const commit = (() => {
  try {
    return execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim() + (execSync('git status --porcelain --untracked-files=no', { encoding: 'utf8' }).trim() ? '+dirty' : '');
  } catch {
    return 'unknown';
  }
})();
const search = createSearchV2(loadValueModel(blitzEvaluator().model), getCompactRules(BLITZ_RULES), BLITZ_SIM_SEARCH);
const games = [];
let allOk = true;
for (const id of ids) {
  const d = file.decks.find((x) => x.id === id);
  if (!d) throw new Error(`deck ${id} not in ${decksPath}`);
  const trace: BlitzTraceStep[] = [];
  const t0 = performance.now();
  const r = simulateBlitzGame(Uint8Array.from(d.ranks), search, ARM_NONE, trace);
  const ms = performance.now() - t0;
  const record = Object.fromEntries(BLITZ_RECORD_FIELDS.map((f) => [f, r[f]]));
  const recoveries = trace.map((st, k) => ({ step: k + 1, ...st })).filter((st) => st.recovered);
  const tally = retally(d.ranks, trace);
  const ref = REFERENCE[id];
  const checks = ref
    ? {
        score: r.score === ref.score,
        displayed: Math.round(r.displayed) === ref.displayed,
        ptsHands: r.ptsHands === ref.ptsHands,
        clears: r.clears === ref.clears,
        retallyAgrees: tally !== null && tally.ptsHands === r.ptsHands && tally.clears === r.clears && tally.score === r.score,
      }
    : null;
  const ok = checks ? Object.values(checks).every(Boolean) : tally !== null && tally.ptsHands === r.ptsHands && tally.clears === r.clears && tally.score === r.score;
  if (!ok) allOk = false;
  games.push({ id, reference: ref ?? null, record, recoveries, retally: tally, checks, ok, simulationMs: Math.round(ms) });
  console.log(`${id}: score ${r.score} displayed ${Math.round(r.displayed)} ptsHands ${r.ptsHands} clears ${r.clears} recoveries ${r.recoveries}${ref ? ` → expected ptsHands ${ref.ptsHands} clears ${ref.clears} score ${ref.score}: ${ok ? 'OK' : 'MISMATCH'}` : ''}`);
}
const out = {
  purpose: 'Undo-simulator breakdown fixtures (audit decks whose ptsHands/clears were under-counted): corrected verification output, written separately from the historical audit',
  generated: new Date().toISOString(),
  commit,
  node: process.version,
  platform: `${process.platform} ${process.arch}`,
  deckSet: { file: decksPath, name: file.name, setHash: file.setHash },
  configuration: { search: 'BLITZ_SIM_SEARCH', arm: 'none (recovery on, no peeks)', model: blitzEvaluator().model.name, rulesVersion: blitzRulesVersion() },
  allOk,
  games,
};
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(out, null, 2) + '\n');
console.log(`${allOk ? 'ALL OK' : 'MISMATCHES'} → ${outPath}`);
process.exitCode = allOk ? 0 : 1;
