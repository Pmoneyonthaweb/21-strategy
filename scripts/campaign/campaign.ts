/**
 * ENGINE-IMPROVEMENT CAMPAIGN – the command line. Every step is resumable from sim-results/campaign/checkpoint.json.
 *
 *   npx tsx scripts/campaign/campaign.ts init [--config <json>]        budget clock starts; baseline + validation decks
 *   npx tsx scripts/campaign/campaign.ts verify-rules [--games 200]    simulator vs the app's game engine, move by move
 *   npx tsx scripts/campaign/campaign.ts pilot [--engines a,b] [--games 50]   runtime estimate (not campaign data)
 *   npx tsx scripts/campaign/campaign.ts baseline                       frozen baseline on the baseline + validation decks
 *   npx tsx scripts/campaign/campaign.ts round --candidate <engine> --hypothesis "…" --change "…"
 *   npx tsx scripts/campaign/campaign.ts analyze --engine <e> --batch <b> [--vs <e2>]
 *   npx tsx scripts/campaign/campaign.ts leakage --engine <e> [--pairs 12]
 *   npx tsx scripts/campaign/campaign.ts freeze [--engine <e>] --reason "…"
 *   npx tsx scripts/campaign/campaign.ts final                          the ONE final evaluation (decks generated now)
 *   npx tsx scripts/campaign/campaign.ts export                         the downloadable ZIP
 *   npx tsx scripts/campaign/campaign.ts status
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CardMove, GameState, Rank } from '../../src/types/game';
import { rulesVersion } from '../../src/config/gameRules';
import { rankAt } from '../../src/engine/cards';
import { moveHold, moveTarget, createCompactState } from '../../src/engine/compactGame';
import { applyCard, createInitialState } from '../../src/engine/gameEngine';
import { simulateGame } from '../../src/engine/simulator';
import { resetEndgameSolvers } from '../../src/engine/endgameSolver';
import { buildRecord, journalEntry } from '../../src/replay/recorder';
import { outcomeOf, type JournalEntry, type ReplayRecord } from '../../src/replay/schema';
import { replayDocument, replayFileName } from '../../src/replay/exportBundle';
import { buildZip, type ZipEntry } from '../../src/replay/zip';
import { arg } from '../simulate';
import { chooserFor, engineSpec, REAL_RULES } from '../engines';
import {
  CAMPAIGN_DIR,
  DEFAULT_CONFIG,
  elapsedMinutes,
  ensureBatch,
  ensureRun,
  engineCodeHash,
  staleReason,
  f0,
  f1,
  loadCheckpoint,
  loadRun,
  mean,
  ms,
  paired,
  pct,
  percentile,
  playRun,
  provenance,
  remainingMinutes,
  saveCheckpoint,
  sgn,
  specHash,
  summarise,
  type CampaignConfig,
  type Checkpoint,
  type DeckBatch,
  type GameRow,
  type RunResult,
  type Summary,
} from './lib';

const command = process.argv[2] ?? 'status';
const flag = (name: string): boolean => process.argv.includes(`--${name}`);

function requireCheckpoint(): Checkpoint {
  const cp = loadCheckpoint();
  if (!cp) throw new Error('no campaign yet – run: npx tsx scripts/campaign/campaign.ts init');
  return cp;
}

const batchName = { baseline: 'baseline', validation: 'validation', dev: (k: number) => `dev-r${k}`, final: 'final', pilot: 'pilot' };

function batches(cp: Checkpoint): { baseline: DeckBatch; validation: DeckBatch } {
  return {
    baseline: ensureBatch(cp, batchName.baseline, cp.config.seeds.baseline, cp.config.baselineGames),
    validation: ensureBatch(cp, batchName.validation, cp.config.seeds.validation, cp.config.validationGames),
  };
}

function table(rows: readonly (readonly string[])[]): string {
  const [head, ...body] = rows;
  return [`| ${head!.join(' | ')} |`, `|${head!.map(() => '---').join('|')}|`, ...body.map((r) => `| ${r.join(' | ')} |`)].join('\n');
}

function summaryRows(cfg: CampaignConfig, named: readonly (readonly [string, Summary])[]): string[][] {
  const col = (f: (s: Summary) => string) => named.map(([, s]) => f(s));
  return [
    ['', ...named.map(([n]) => n)],
    ['games (technical failures)', ...col((s) => `${s.games} (${s.failed})`)],
    ['mean (95 % CI)', ...col((s) => `${f0(s.mean)} (${f0(s.meanCI[0])} … ${f0(s.meanCI[1])})`)],
    ['median', ...col((s) => f0(s.median))],
    ['P10 / P90', ...col((s) => `${f0(s.p10)} / ${f0(s.p90)}`)],
    ['zero-bust games (95 % CI)', ...col((s) => `${pct(s.zeroBustShare)} (${pct(s.zeroBustCI[0])} … ${pct(s.zeroBustCI[1])})`)],
    ['busts / game', ...col((s) => s.meanBusts.toFixed(3))],
    [`≥ ${f0(cfg.minMean)} / ≥ ${f0(cfg.stretchMean)}`, ...col((s) => `${pct(s.atLeastMin)} / ${pct(s.atLeastStretch)}`)],
    ['avoidable / forced busts (total)', ...col((s) => `${s.avoidableBusts} / ${s.forcedBusts}`)],
    ['decision latency p50 / p95 / p99 / max (ms)', ...col((s) => `${ms(s.latency.p50)} / ${ms(s.latency.p95)} / ${ms(s.latency.p99)} / ${ms(s.latency.max)}`)],
  ];
}

function summaryOf(cfg: CampaignConfig, runs: readonly RunResult[]): Summary {
  return summarise(
    cfg,
    runs.flatMap((r) => r.games),
    runs.flatMap((r) => r.latencyMs),
  );
}

// ---------------------------------------------------------------------------------------------------------------

async function init(): Promise<void> {
  if (loadCheckpoint()) throw new Error(`a campaign already exists (${CAMPAIGN_DIR}/checkpoint.json) – resume it, or move it away first`);
  const file = arg('config');
  const cfg: CampaignConfig = file ? { ...DEFAULT_CONFIG, ...(JSON.parse(readFileSync(file, 'utf8')) as Partial<CampaignConfig>) } : DEFAULT_CONFIG;
  const spec = engineSpec(cfg.baselineEngine);
  const cp: Checkpoint = {
    version: 1,
    createdAt: new Date().toISOString(),
    clockStartMs: Date.now(),
    config: cfg,
    provenance: provenance(),
    baseline: { engine: cfg.baselineEngine, spec: { label: spec.label, model: spec.model?.name ?? null, search: spec.search ?? null }, rulesVersion: rulesVersion(REAL_RULES) },
    batches: {},
    runs: {},
    rounds: [],
    currentBest: cfg.baselineEngine,
    plateau: 0,
    frozen: null,
    final: null,
    stopReason: null,
    notes: [],
  };
  saveCheckpoint(cp);
  batches(cp);
  writeFileSync(join(CAMPAIGN_DIR, 'config.effective.json'), JSON.stringify(cfg, null, 2));
  console.log(`campaign initialised · budget clock started ${new Date(cp.clockStartMs).toISOString()} · baseline ${cfg.baselineEngine} · rules ${cp.baseline.rulesVersion}`);
  console.log(`commit ${cp.provenance.commit} · uncommitted diff ${cp.provenance.workingTreeDiff ?? 'none'}`);
  for (const b of Object.values(cp.batches)) console.log(`  batch ${b.name}: ${b.count} decks, master seed ${b.masterSeed}, set hash ${b.setHash}`);
}

/** Simulator vs the app's canonical game engine: the same moves must give the same game, card by card. */
function toCardMove(m: number): CardMove {
  const h = moveHold(m);
  const t = moveTarget(m);
  return h >= 0 ? { type: 'HOLD_AND_PLAY', holdColumn: h, column: t } : { type: 'PLAY', column: t };
}

function replayThroughApp(ranks: readonly number[], moves: readonly number[], t0: number, latencies?: readonly number[]): { state: GameState; error: string | null } {
  let state = createInitialState(REAL_RULES);
  for (let i = 0; i < moves.length; i++) {
    const card = rankAt(ranks[i]! as Parameters<typeof rankAt>[0]) as Rank;
    const res = applyCard(state, card, toCardMove(moves[i]!), { recommendedMove: toCardMove(moves[i]!), reason: 'simulation', decisionTimeMs: latencies?.[i] ?? null, timestamp: t0 + i * 1000 }, REAL_RULES);
    if (!res.ok) return { state, error: `card ${i + 1}: ${res.error.message}` };
    state = res.state;
  }
  return { state, error: null };
}

function verifyRules(): void {
  const games = Number(arg('games', '200'));
  const engines = (arg('engines', 'p4,p4safe') ?? '').split(',');
  const problems: string[] = [];
  let checked = 0;
  for (const engine of engines) {
    const { choose, ctx } = chooserFor(engineSpec(engine));
    for (let g = 0; g < games; g++) {
      const deck = generateVerifyDeck(g);
      const moves: number[] = [];
      const scores: number[] = [];
      const s = createCompactState(4);
      const res = simulateGame(Uint8Array.from(deck), choose, ctx, s, (_r, m, st) => {
        moves.push(m);
        scores.push(st.score);
      });
      const app = replayThroughApp(deck, moves, 0);
      checked++;
      if (app.error) problems.push(`${engine} game ${g}: the app engine refused ${app.error}`);
      else {
        const st = app.state;
        const same = st.currentScore === res.score && st.bustsUsed === res.busts && st.holdsUsed === res.holdsUsed && st.cardsProcessed === res.cardsProcessed;
        const endSame = (st.gameOver && st.gameOverReason === (res.completed ? 'DECK_COMPLETE' : 'OUT_OF_LIVES')) || (!st.gameOver && res.cardsProcessed === deck.length);
        const perfectSame = st.perfectBonusAwarded === res.perfect;
        if (!same || !endSame || !perfectSame) problems.push(`${engine} game ${g}: sim ${res.score}/${res.busts} busts/${res.holdsUsed} holds/${res.cardsProcessed} cards vs app ${st.currentScore}/${st.bustsUsed}/${st.holdsUsed}/${st.cardsProcessed} (${st.gameOverReason})`);
        // score after every card
        let s2 = createInitialState(REAL_RULES);
        for (let i = 0; i < moves.length; i++) {
          const r = applyCard(s2, rankAt(deck[i]! as Parameters<typeof rankAt>[0]) as Rank, toCardMove(moves[i]!), {}, REAL_RULES);
          if (!r.ok) break;
          s2 = r.state;
          if (s2.currentScore !== scores[i]) {
            problems.push(`${engine} game ${g} card ${i + 1}: sim score ${scores[i]} vs app ${s2.currentScore}`);
            break;
          }
        }
      }
    }
  }
  const out = { checkedGames: checked, engines, problems, rulesVersion: rulesVersion(REAL_RULES), rules: REAL_RULES, at: new Date().toISOString() };
  mkdirSync(CAMPAIGN_DIR, { recursive: true });
  writeFileSync(join(CAMPAIGN_DIR, 'verify-rules.json'), JSON.stringify(out, null, 2));
  console.log(`${checked} games replayed through the app engine card by card · ${problems.length} mismatch(es)${problems.length ? `:\n  ${problems.slice(0, 10).join('\n  ')}` : ''}`);
  if (problems.length) process.exit(1);
}

function generateVerifyDeck(g: number): number[] {
  // a separate stream (not a campaign batch): verification games are not campaign data
  const cards: number[] = [];
  REAL_RULES.deckComposition.forEach((n, r) => {
    for (let i = 0; i < n; i++) cards.push(r);
  });
  let x = (0x9e3779b9 ^ (g * 2654435761)) >>> 0;
  const next = () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x / 4294967296;
  };
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [cards[i], cards[j]] = [cards[j]!, cards[i]!];
  }
  return cards;
}

async function pilot(): Promise<void> {
  const cp = requireCheckpoint();
  const games = Number(arg('games', '50'));
  const engines = (arg('engines', `${cp.config.baselineEngine},p4safe`) ?? '').split(',').filter(Boolean);
  const batch = ensureBatch(cp, `${batchName.pilot}-${games}`, 923_000_000, games);
  for (const engine of engines) {
    const run = await ensureRun(cp, engine, batch);
    const s = summaryOf(cp.config, [run]);
    const perGame = run.seconds / games;
    console.log(`${engine.padEnd(40)} ${f1(run.seconds)} s for ${games} games → ≈ ${f0((perGame * 1000) / 60)} min per 1,000 games · mean ${f0(s.mean)} · latency p95 ${ms(s.latency.p95)} ms (pilot only, not campaign data)`);
  }
}

async function baseline(): Promise<void> {
  const cp = requireCheckpoint();
  const b = batches(cp);
  const runA = await ensureRun(cp, cp.config.baselineEngine, b.baseline);
  const runV = await ensureRun(cp, cp.config.baselineEngine, b.validation);
  const cfg = cp.config;
  console.log(`\nBaseline ${cp.config.baselineEngine} (frozen current strategy) · elapsed ${f0(elapsedMinutes(cp))} min\n`);
  console.log(table(summaryRows(cfg, [['baseline batch', summaryOf(cfg, [runA])], ['validation batch (development data)', summaryOf(cfg, [runV])]])));
}

interface RoundResult {
  readonly candidate: Summary;
  readonly best: Summary;
  readonly baseline: Summary;
  readonly vsBest: ReturnType<typeof paired>;
  readonly vsBaseline: ReturnType<typeof paired>;
  readonly perBatch: Record<string, { candidate: Summary; vsBest: ReturnType<typeof paired>; vsBaseline: ReturnType<typeof paired> }>;
}

async function round(): Promise<void> {
  const cp = requireCheckpoint();
  const cfg = cp.config;
  const candidate = arg('candidate');
  if (!candidate) throw new Error('--candidate <engine> is required');
  if (cp.frozen) throw new Error('the candidate is frozen – no more rounds');
  let k = cp.rounds.length + 1;
  engineSpec(candidate); // fails fast on a bad name
  const code = engineCodeHash();
  const spec = specHash(candidate);
  const ip = cp.inProgress?.round === k ? cp.inProgress : null;
  if (ip && (ip.candidate !== candidate || (ip.code !== undefined && ip.code !== code) || (ip.spec !== undefined && ip.spec !== spec))) {
    // An interrupted round: its development decks have been looked at, so they are never reused for another candidate –
    // nor for the same name under changed engine code or a changed definition.
    if (!flag('abandon'))
      throw new Error(`round ${k} was started with ${ip.candidate}${ip.candidate === candidate ? ' under other engine code or another definition' : ''} and not finished. Resume it unchanged, or pass --abandon (or run \`abandon\`) to log it as abandoned and start round ${k + 1} with fresh decks.`);
    abandonInProgress(cp);
    k++;
  }
  if (k > cfg.maxRounds) stopWith(cp, `round cap (${cfg.maxRounds}) reached`);
  if (cp.plateau >= cfg.plateauRounds) stopWith(cp, `plateau: ${cp.plateau} consecutive completed rounds without an accepted improvement`);
  const best = cp.currentBest;
  const base = cfg.baselineEngine;
  const devName = batchName.dev(k);
  // Every saved run this round would REUSE must still be valid under the current code – checked before anything is played.
  const planned: [string, string, boolean][] = [[base, devName, false], ...(best === base ? [] : [[best, devName, false] as [string, string, boolean]]), [candidate, devName, true], [base, batchName.validation, false], ...(best === base ? [] : [[best, batchName.validation, false] as [string, string, boolean]]), [candidate, batchName.validation, true]];
  const missing: [string, string][] = [];
  for (const [engine, batch, needMoves] of planned) {
    const saved = loadRun(cp, engine, batch);
    if (!saved || (needMoves && !saved.moves)) {
      missing.push([engine, batch]);
      continue;
    }
    const stale = staleReason(saved, engine);
    if (stale) throw new Error(`saved run ${engine}@${batch} cannot be reused: ${stale}. Run \`campaign.ts recheck --engine ${engine} --batch ${batch}\` first.`);
  }
  // Budget: only the runs still to play are estimated (the baseline by its own past runs, anything else by the slowest
  // candidate run so far); a round may start only if it still leaves the final reserve.
  const pastBase = Object.values(cp.runs).filter((r) => r.engine === base && r.batch !== batchName.final).map((r) => r.seconds);
  const pastOther = Object.values(cp.runs).filter((r) => r.engine !== base && !r.batch.startsWith('pilot')).map((r) => r.seconds);
  const estimate = Math.max(5, missing.reduce((a, [engine]) => a + (engine === base ? Math.max(0, ...pastBase) : Math.max(0, ...pastOther)) / 60, 0));
  if (remainingMinutes(cp) - estimate < cfg.finalReserveMinutes)
    throw new Error(`only ${f0(remainingMinutes(cp))} min of budget left – the ${missing.length} run(s) still to play (≈ ${f0(estimate)} min) would eat into the ${cfg.finalReserveMinutes}-min final reserve`);
  cp.inProgress = { round: k, candidate, startedAt: ip && ip.candidate === candidate ? ip.startedAt : new Date().toISOString(), code, spec };
  saveCheckpoint(cp);
  const b = batches(cp);
  const dev = ensureBatch(cp, devName, cfg.seeds.devBase + k * 1_000_000, cfg.devGamesPerRound);
  console.log(`round ${k}: ${candidate} vs current best ${best} (baseline ${base}) · dev batch ${dev.name} · elapsed ${f0(elapsedMinutes(cp))} min · ≈ ${f0(estimate)} min to play`);
  const runs = {
    baseDev: await ensureRun(cp, base, dev),
    bestDev: best === base ? null : await ensureRun(cp, best, dev),
    candDev: await ensureRun(cp, candidate, dev, true),
    baseVal: await ensureRun(cp, base, b.validation),
    bestVal: best === base ? null : await ensureRun(cp, best, b.validation),
    candVal: await ensureRun(cp, candidate, b.validation, true),
  };
  const roundSeconds = roundSecondsFromRuns(cp, { candidate, devBatch: dev.name, against: best });
  // legality: every candidate game replayed through the app's game engine
  const legality = [replayCheck(runs.candDev, dev), replayCheck(runs.candVal, b.validation)];
  const illegal = legality.flatMap((l) => l.problems);
  const bestDev = runs.bestDev ?? runs.baseDev;
  const bestVal = runs.bestVal ?? runs.baseVal;
  const pooled = (a: RunResult, c: RunResult) => [...a.games, ...c.games];
  const result: RoundResult = {
    candidate: summaryOf(cfg, [runs.candDev, runs.candVal]),
    best: summaryOf(cfg, [bestDev, bestVal]),
    baseline: summaryOf(cfg, [runs.baseDev, runs.baseVal]),
    vsBest: paired(cfg, pooled(runs.candDev, runs.candVal), pooled(bestDev, bestVal)),
    vsBaseline: paired(cfg, pooled(runs.candDev, runs.candVal), pooled(runs.baseDev, runs.baseVal), 1),
    perBatch: {
      [dev.name]: { candidate: summaryOf(cfg, [runs.candDev]), vsBest: paired(cfg, runs.candDev.games, bestDev.games, 2), vsBaseline: paired(cfg, runs.candDev.games, runs.baseDev.games, 3) },
      validation: { candidate: summaryOf(cfg, [runs.candVal]), vsBest: paired(cfg, runs.candVal.games, bestVal.games, 4), vsBaseline: paired(cfg, runs.candVal.games, runs.baseVal.games, 5) },
    },
  };
  // PROMOTION RULE (predeclared in sim-results/campaign/PLAN.md, applied mechanically)
  const reasons: string[] = [];
  const c = result.candidate;
  if (!(result.vsBest.ci[0] > 0)) reasons.push(`average vs current best not supported: ${sgn(result.vsBest.meanDiff)} (95 % CI ${sgn(result.vsBest.ci[0])} … ${sgn(result.vsBest.ci[1])})`);
  if (c.zeroBustShare < result.baseline.zeroBustShare) reasons.push(`zero-bust games ${pct(c.zeroBustShare)} below baseline ${pct(result.baseline.zeroBustShare)}`);
  if (c.p10 < result.baseline.p10) reasons.push(`P10 ${f0(c.p10)} below baseline ${f0(result.baseline.p10)}`);
  if (c.failed > 0) reasons.push(`${c.failed} technical failure(s)`);
  if (illegal.length > 0) reasons.push(`${illegal.length} game(s) not reproduced by the app's game engine (illegal move or rule mismatch): ${illegal.slice(0, 3).join('; ')}`);
  if (c.latency.p95 > cfg.latencyP95MaxMs) reasons.push(`latency p95 ${ms(c.latency.p95)} ms above ${cfg.latencyP95MaxMs} ms`);
  if (c.avoidableBusts > 0) reasons.push(`${c.avoidableBusts} avoidable (deliberate) bust(s)`);
  const promoted = reasons.length === 0;
  if (promoted) {
    cp.currentBest = candidate;
    cp.plateau = 0;
  } else cp.plateau++;
  cp.rounds.push({
    round: k,
    candidate,
    hypothesis: arg('hypothesis') ?? '',
    change: arg('change') ?? '',
    devBatch: dev.name,
    against: best,
    results: result,
    promoted,
    reasons: promoted ? ['all promotion criteria met'] : reasons,
    finishedAt: new Date().toISOString(),
    seconds: roundSeconds,
  });
  cp.inProgress = null;
  if (cp.plateau >= cfg.plateauRounds) cp.stopReason = `plateau: ${cp.plateau} consecutive completed rounds without an accepted improvement`;
  else if (cp.rounds.length >= cfg.maxRounds) cp.stopReason = `round cap (${cfg.maxRounds}) reached`;
  saveCheckpoint(cp);
  const md = [
    `## Round ${k}: ${candidate}`,
    `Hypothesis: ${arg('hypothesis') ?? ''}`,
    `Change: ${arg('change') ?? ''}`,
    '',
    table(summaryRows(cfg, [['candidate', result.candidate], [`current best (${best})`, result.best], [`baseline (${base})`, result.baseline]])),
    '',
    `Paired vs current best (${result.vsBest.games} games): ${sgn(result.vsBest.meanDiff)} (95 % CI ${sgn(result.vsBest.ci[0])} … ${sgn(result.vsBest.ci[1])}) · W/T/L ${result.vsBest.wins}/${result.vsBest.ties}/${result.vsBest.losses}`,
    `Paired vs baseline: ${sgn(result.vsBaseline.meanDiff)} (95 % CI ${sgn(result.vsBaseline.ci[0])} … ${sgn(result.vsBaseline.ci[1])}) · W/T/L ${result.vsBaseline.wins}/${result.vsBaseline.ties}/${result.vsBaseline.losses}`,
    ...Object.entries(result.perBatch).map(([n, p]) => `  ${n}: mean ${f0(p.candidate.mean)} · vs best ${sgn(p.vsBest.meanDiff)} (${sgn(p.vsBest.ci[0])} … ${sgn(p.vsBest.ci[1])}) · vs baseline ${sgn(p.vsBaseline.meanDiff)}`),
    '',
    `Legality: ${legality.reduce((a, l) => a + l.games, 0)} candidate games replayed through the app's game engine – ${illegal.length} problem(s)`,
    '',
    `**Decision: ${promoted ? 'PROMOTED' : 'rejected'}** – ${promoted ? 'all promotion criteria met' : reasons.join('; ')}`,
    `Elapsed ${f0(elapsedMinutes(cp))} min of ${cfg.budgetHours * 60}; plateau counter ${cp.plateau}/${cfg.plateauRounds}${cp.stopReason ? `; STOP: ${cp.stopReason}` : ''}`,
    '',
  ].join('\n');
  mkdirSync(join(CAMPAIGN_DIR, 'rounds'), { recursive: true });
  writeFileSync(join(CAMPAIGN_DIR, 'rounds', `round-${k}.md`), md);
  appendLog(md);
  console.log(`\n${md}`);
}

/**
 * Log the interrupted round as ABANDONED: it uses up its round number (and its development decks are never reused), but
 * it is not a completed round, so it does not move the plateau counter (PLAN: "3 consecutive completed rounds").
 */
function abandonInProgress(cp: Checkpoint): void {
  const ip = cp.inProgress;
  if (!ip) throw new Error('no round is in progress');
  cp.rounds.push({ round: ip.round, candidate: ip.candidate, hypothesis: '', change: '', devBatch: batchName.dev(ip.round), against: cp.currentBest, results: null, promoted: false, reasons: ['abandoned before completion – not a completed round (plateau unchanged); its development decks are not reused'], finishedAt: new Date().toISOString(), abandoned: true });
  appendLog(`## Round ${ip.round}: ${ip.candidate}\n\n**Abandoned** before completion (started ${ip.startedAt}) – not a completed round; its development decks are not reused.\n`);
  cp.inProgress = null;
  if (cp.rounds.length >= cp.config.maxRounds && !cp.stopReason) cp.stopReason = `round cap (${cp.config.maxRounds}) reached`;
  saveCheckpoint(cp);
}

/** Record why tuning stops (if not recorded yet) and refuse to start another round. */
function stopWith(cp: Checkpoint, reason: string): never {
  if (!cp.stopReason) {
    cp.stopReason = reason;
    saveCheckpoint(cp);
  }
  throw new Error(`no more rounds: ${cp.stopReason}`);
}

function abandon(): void {
  const cp = requireCheckpoint();
  const round = cp.inProgress?.round;
  abandonInProgress(cp);
  console.log(`round ${round} logged as abandoned`);
}

/** Seconds of the runs a round had to play: baseline + candidate on its dev batch, candidate on validation (+ best). */
function roundSecondsFromRuns(cp: Checkpoint, r: { candidate: string; devBatch: string; against: string }): number {
  const keys = [`${cp.config.baselineEngine}@${r.devBatch}`, `${r.candidate}@${r.devBatch}`, `${r.candidate}@${batchName.validation}`];
  if (r.against !== cp.config.baselineEngine) keys.push(`${r.against}@${r.devBatch}`);
  return keys.reduce((a, key) => a + (cp.runs[key]?.seconds ?? 0), 0);
}

function appendLog(md: string): void {
  const file = join(CAMPAIGN_DIR, 'ROUNDS.md');
  let prev = '';
  try {
    prev = readFileSync(file, 'utf8');
  } catch {
    prev = '# Campaign rounds (development data only – the final evaluation is reported separately)\n\n';
  }
  writeFileSync(file, prev + md + '\n');
}

function analyze(): void {
  const cp = requireCheckpoint();
  const engine = arg('engine') ?? cp.currentBest;
  const batch = arg('batch') ?? batchName.validation;
  const vs = arg('vs') ?? cp.config.baselineEngine;
  const run = loadRun(cp, engine, batch);
  const ref = loadRun(cp, vs, batch);
  if (!run) throw new Error(`no run of ${engine} on ${batch}`);
  const idx = run.games.map((g, i) => ({ g, i })).filter((x) => !x.g.failed).sort((a, b) => a.g.score - b.g.score);
  const worst = idx.slice(0, Math.ceil(idx.length / 10));
  const lines: string[] = [`# ${engine} on ${batch}${ref ? ` (vs ${vs})` : ''}`, ''];
  lines.push(`Weakest 10 % (${worst.length} games): mean ${f0(mean(worst.map((x) => x.g.score)))}, busts/game ${(mean(worst.map((x) => x.g.busts)) || 0).toFixed(2)}, ended on the 3rd bust ${worst.filter((x) => !x.g.completed).length}, forced busts ${worst.reduce((a, x) => a + x.g.unavoidableBusts, 0)}, avoidable ${worst.reduce((a, x) => a + x.g.avoidableBusts, 0)}, first bust at card (median) ${f0(percentile(worst.filter((x) => x.g.firstBustCard > 0).map((x) => x.g.firstBustCard), 0.5))}, STAYs used ${(mean(worst.map((x) => x.g.holds)) || 0).toFixed(2)}`);
  const all = run.games.filter((g) => !g.failed);
  if (all.length !== run.games.length) lines.push(`Technical failures (excluded below): ${run.games.length - all.length}`);
  lines.push(`All games: busts/game ${mean(all.map((g) => g.busts)).toFixed(3)}, zero-bust ${pct(mean(all.map((g) => (g.busts === 0 ? 1 : 0))))}, STAYs/game ${mean(all.map((g) => g.holds)).toFixed(2)}, first-bust card median ${f0(percentile(all.filter((g) => g.firstBustCard > 0).map((g) => g.firstBustCard), 0.5))}`);
  const byFirst = new Map<string, number>();
  for (const g of all) if (g.firstBustCard > 0) {
    const bucket = g.firstBustCard <= 20 ? 'cards 1–20' : g.firstBustCard <= 35 ? 'cards 21–35' : g.firstBustCard <= 45 ? 'cards 36–45' : 'cards 46–52';
    byFirst.set(bucket, (byFirst.get(bucket) ?? 0) + 1);
  }
  lines.push(`First bust by phase: ${[...byFirst].map(([k, v]) => `${k} ${v}`).join(' · ')}`);
  lines.push('', '| deck | score | busts (forced/avoidable) | first bust | STAYs | ended |', '|---|---|---|---|---|---|');
  for (const { g, i } of worst.slice(0, 25)) lines.push(`| ${i} | ${f0(g.score)} | ${g.busts} (${g.unavoidableBusts}/${g.avoidableBusts}) | ${g.firstBustCard || '–'} | ${g.holds} | ${g.reason} |`);
  if (ref) {
    const d = run.games.map((g, i) => ({ i, d: g.score - ref.games[i]!.score, g, r: ref.games[i]! })).sort((a, b) => a.d - b.d);
    lines.push('', `Largest regressions vs ${vs}:`, '| deck | this | ref | diff | this busts | ref busts |', '|---|---|---|---|---|---|');
    for (const x of d.slice(0, 15)) lines.push(`| ${x.i} | ${f0(x.g.score)} | ${f0(x.r.score)} | ${x.d} | ${x.g.busts} | ${x.r.busts} |`);
  }
  const out = join(CAMPAIGN_DIR, 'analysis', `${engine.replace(/[^A-Za-z0-9._=-]+/g, '_')}__${batch}.md`);
  mkdirSync(join(CAMPAIGN_DIR, 'analysis'), { recursive: true });
  writeFileSync(out, lines.join('\n'));
  console.log(lines.join('\n'));
}

/** Identical observed history, different hidden suffix → identical decisions (fresh chooser per game, no RNG in the search). */
/**
 * LEGALITY + RULES check of a run with captured moves: every game is replayed card by card through the APP's game engine
 * (applyCard validates every move) and must reproduce the simulator's score, busts and STAYs exactly.
 */
function replayCheck(run: RunResult, batch: DeckBatch): { games: number; problems: string[] } {
  if (!run.moves) throw new Error(`${run.engine}@${run.batch} has no captured moves to replay`);
  const problems: string[] = [];
  run.games.forEach((g, i) => {
    if (g.failed) return; // technical failures are reported separately
    const { state, error } = replayThroughApp(batch.decks[i]!.ranks, run.moves![i] ?? [], 0);
    if (error) problems.push(`deck ${i}: illegal move – ${error}`);
    else if (state.currentScore !== g.score || state.bustsUsed !== g.busts || state.holdsUsed !== g.holds || state.actionHistory.length !== g.cards)
      problems.push(`deck ${i}: app replay ${state.currentScore}/${state.bustsUsed} busts/${state.holdsUsed} STAYs/${state.actionHistory.length} cards vs simulator ${g.score}/${g.busts}/${g.holds}/${g.cards}`);
  });
  return { games: run.games.length, problems };
}

function leakage(): void {
  const cp = requireCheckpoint();
  const engine = arg('engine') ?? cp.frozen?.engine ?? cp.currentBest; // the frozen candidate once there is one
  const pairs = Number(arg('pairs', '16'));
  let compared = 0;
  const problems: string[] = [];
  for (let p = 0; p < pairs; p++) {
    const a = generateVerifyDeck(10_000 + p);
    // half the pairs share a prefix into the ENDGAME (≤ 10 cards left: exact solver and idle pre-solve in play)
    const cut = p % 2 === 0 ? 10 + ((p * 7) % 30) : 42 + (p % 9);
    const b = [...a.slice(0, cut), ...a.slice(cut).reverse()];
    const trace = (deck: number[]) => {
      resetEndgameSolvers(); // the shared endgame memo would otherwise carry the first trace's work into the second
      const { choose, ctx } = chooserFor(engineSpec(engine));
      const moves: number[] = [];
      simulateGame(Uint8Array.from(deck), choose, ctx, createCompactState(4), (_r, m) => moves.push(m));
      return moves.slice(0, cut);
    };
    const ta = trace(a);
    const tb = trace(b);
    compared += Math.min(ta.length, tb.length);
    if (JSON.stringify(ta) !== JSON.stringify(tb)) problems.push(`pair ${p}: decisions differ within the shared first ${cut} cards`);
  }
  const out = { engine, pairs, decisionsCompared: compared, problems, at: new Date().toISOString() };
  writeFileSync(join(CAMPAIGN_DIR, `leakage-${engine.replace(/[^A-Za-z0-9._=-]+/g, '_')}.json`), JSON.stringify(out, null, 2));
  cp.notes.push(`leakage check ${engine}: ${pairs} deck pairs, ${compared} decisions compared, ${problems.length} difference(s)`);
  saveCheckpoint(cp);
  console.log(`${engine}: ${pairs} deck pairs sharing a prefix, ${compared} decisions compared, ${problems.length} difference(s)${problems.length ? `: ${problems.join('; ')}` : ''}`);
  if (problems.length) process.exit(1);
}

/** A reference engine on an existing batch (for attribution only – never a candidate, never a promotion). */
async function reference(): Promise<void> {
  const cp = requireCheckpoint();
  const engine = arg('engine');
  const name = arg('batch');
  if (!engine || !name || !cp.batches[name]) throw new Error('--engine <e> --batch <existing batch> are required');
  const batch = JSON.parse(readFileSync(cp.batches[name]!.file, 'utf8')) as DeckBatch;
  const run = await ensureRun(cp, engine, batch);
  const base = loadRun(cp, cp.config.baselineEngine, name);
  const s = summaryOf(cp.config, [run]);
  const vs = base ? paired(cp.config, run.games, base.games, 7) : null;
  const note = `reference ${engine} on ${name}: mean ${f0(s.mean)}, zero-bust ${pct(s.zeroBustShare)}, P10 ${f0(s.p10)}${vs ? `, vs baseline ${sgn(vs.meanDiff)} (${sgn(vs.ci[0])} … ${sgn(vs.ci[1])})` : ''}`;
  cp.notes.push(note);
  saveCheckpoint(cp);
  console.log(note);
}

/**
 * The frozen candidate, by the rule written in PLAN.md before the campaign: the current best if any candidate was
 * promoted; otherwise the strongest SAFE candidate (zero avoidable busts, no technical failure in its round) by pooled
 * development + validation mean. Never the baseline itself.
 */
function frozenByRule(cp: Checkpoint): { engine: string; promoted: boolean; why: string } {
  if (cp.currentBest !== cp.config.baselineEngine) return { engine: cp.currentBest, promoted: true, why: 'the promoted current best' };
  const safe = cp.rounds
    .filter((r) => !r.abandoned && r.results)
    .map((r) => ({ r, s: (r.results as RoundResult).candidate, vs: (r.results as RoundResult).vsBaseline }))
    .filter((x) => x.s.avoidableBusts === 0 && x.s.failed === 0 && x.r.candidate !== cp.config.baselineEngine);
  if (safe.length === 0) throw new Error('no safe candidate completed a round – nothing to freeze');
  const best = safe.reduce((a, b) => (b.s.mean > a.s.mean ? b : a));
  return {
    engine: best.r.candidate,
    promoted: false,
    why: `no candidate was promoted; strongest SAFE candidate by pooled dev+validation mean: ${safe.map((x) => `round ${x.r.round} ${x.r.candidate} ${f0(x.s.mean)} (vs baseline ${sgn(x.vs.meanDiff)})`).join(' · ')}`,
  };
}

/**
 * RECHECK a saved run under the current engine code: play it again (same decks, same threads, same partition) and compare
 * every game. Identical → the run stays valid and the current code is recorded as equivalent. Different → the new run
 * replaces it (completed rounds keep their logged decisions) and the differences are reported.
 */
async function recheck(): Promise<void> {
  const cp = requireCheckpoint();
  const engine = arg('engine');
  const name = arg('batch');
  if (!engine || !name || !cp.batches[name]) throw new Error('--engine <e> --batch <existing batch> are required');
  if (name === batchName.final) throw new Error('the final decks are played once, by `final` – they are never re-run');
  const old = loadRun(cp, engine, name);
  if (!old) throw new Error(`no saved run of ${engine} on ${name}`);
  const batch = JSON.parse(readFileSync(cp.batches[name]!.file, 'utf8')) as DeckBatch;
  const oldFile = cp.runs[`${engine}@${name}`]!;
  const fresh = await playRun(cp, engine, batch, old.moves !== null);
  const diffs = fresh.games.map((g, i) => ({ i, g, o: old.games[i]! })).filter(({ g, o }) => g.score !== o.score || g.busts !== o.busts || g.holds !== o.holds || g.cards !== o.cards || g.avoidableBusts !== o.avoidableBusts || g.failed !== o.failed);
  const movesDiffer = old.moves && fresh.moves ? fresh.moves.filter((m, i) => JSON.stringify(m) !== JSON.stringify(old.moves![i])).length : null;
  let note: string;
  if (diffs.length === 0 && !movesDiffer) {
    // keep the ORIGINAL run (its timing is the one every earlier comparison used) and record the equivalence
    // the definition may have changed without changing play (a label, an explicit default): every game matched, so the
    // run is recorded under the CURRENT definition and code
    const kept: RunResult = { ...old, specHash: specHash(engine), equivalentCode: [...(old.equivalentCode ?? []), engineCodeHash()] };
    writeFileSync(oldFile.file, JSON.stringify(kept));
    cp.runs[`${engine}@${name}`] = { ...oldFile, specHash: kept.specHash, codeHash: old.codeHash };
    note = `recheck ${engine}@${name}: all ${fresh.games.length} games reproduced exactly under engine code ${engineCodeHash().slice(0, 12)} – the saved run stays valid`;
  } else {
    note = `recheck ${engine}@${name}: ${diffs.length} of ${fresh.games.length} games differ (mean ${sgn(mean(diffs.map((d) => d.g.score - d.o.score)))} on those) – the saved run was REPLACED by the re-run; rounds already logged keep their decisions`;
  }
  cp.notes.push(note);
  saveCheckpoint(cp);
  console.log(note);
  if (diffs.length) for (const d of diffs.slice(0, 10)) console.log(`  deck ${d.i}: ${d.o.score} → ${d.g.score} (busts ${d.o.busts} → ${d.g.busts})`);
}

/**
 * REPRODUCE a saved run (any batch, the final included) WITHOUT changing anything: the engine is played again on the same
 * decks with the same thread count, and every game (score, busts, STAYs, cards, avoidable busts, failures, and the moves
 * when both runs captured them) is compared with the saved run. Only a note is added to the checkpoint.
 */
async function reproduce(): Promise<void> {
  const cp = requireCheckpoint();
  const engine = arg('engine');
  const name = arg('batch');
  if (!engine || !name || !cp.batches[name]) throw new Error('--engine <e> --batch <existing batch> are required');
  const saved = loadRun(cp, engine, name);
  if (!saved) throw new Error(`no saved run of ${engine} on ${name}`);
  const batch = JSON.parse(readFileSync(cp.batches[name]!.file, 'utf8')) as DeckBatch;
  const fresh = await playRun(cp, engine, batch, saved.moves !== null, false);
  const diffs = fresh.games.filter((g, i) => {
    const o = saved.games[i]!;
    return g.score !== o.score || g.busts !== o.busts || g.holds !== o.holds || g.cards !== o.cards || g.avoidableBusts !== o.avoidableBusts || g.failed !== o.failed;
  }).length;
  const movesDiffer = saved.moves && fresh.moves ? fresh.moves.filter((m, i) => JSON.stringify(m) !== JSON.stringify(saved.moves![i])).length : null;
  const note = `reproduce ${engine}@${name}: ${fresh.games.length - diffs} of ${fresh.games.length} games identical${movesDiffer === null ? '' : `, move lists identical in ${fresh.games.length - movesDiffer}`} (engine code ${engineCodeHash().slice(0, 12)}; saved run made under ${(saved.codeHash ?? 'no fingerprint').slice(0, 12)}; ${f0(fresh.seconds)} s)`;
  const latest = requireCheckpoint(); // the run above took minutes: add the note to the checkpoint as it is now
  latest.notes.push(note);
  saveCheckpoint(latest);
  console.log(note);
  if (diffs || movesDiffer) process.exit(1);
}

function freeze(): void {
  const cp = requireCheckpoint();
  if (cp.frozen) throw new Error(`already frozen: ${cp.frozen.engine}`);
  if (cp.inProgress) throw new Error(`round ${cp.inProgress.round} (${cp.inProgress.candidate}) is still in progress – finish or abandon it first`);
  const rule = frozenByRule(cp);
  const asked = arg('engine');
  if (asked && asked !== rule.engine) throw new Error(`the predeclared rule freezes ${rule.engine} (${rule.why}); --engine ${asked} is refused`);
  const engine = rule.engine;
  const promoted = rule.promoted;
  // the runs its selection rests on must still describe what this name plays under the current code
  const chosen = [...cp.rounds].reverse().find((r) => r.candidate === engine && !r.abandoned);
  for (const batch of chosen ? [chosen.devBatch, batchName.validation] : []) {
    const saved = loadRun(cp, engine, batch);
    const stale = saved ? staleReason(saved, engine) : 'the run is missing';
    if (stale) throw new Error(`cannot freeze ${engine}: its run on ${batch} ${stale === 'the run is missing' ? 'is missing' : `is not valid under the current code (${stale})`}. Run \`campaign.ts recheck --engine ${engine} --batch ${batch}\` first.`);
  }
  cp.notes.push(`freeze: ${engine} – ${rule.why}`);
  cp.frozen = { engine, frozenAt: new Date().toISOString(), reason: arg('reason') ?? '', promoted, codeHash: engineCodeHash(), specHash: specHash(engine) };
  if (!cp.stopReason) cp.stopReason = arg('stop') ?? 'tuning ended by the operator';
  saveCheckpoint(cp);
  console.log(`frozen: ${engine} (${promoted ? 'the promoted current best' : 'NOT promoted – evaluated for information'}) · ${cp.frozen.reason}`);
}

async function final(): Promise<void> {
  const cp = requireCheckpoint();
  if (!cp.frozen) throw new Error('freeze a candidate first');
  if (cp.final) throw new Error('the final evaluation has already been run – it is run once (see FINAL.md)');
  if (cp.frozen.codeHash && cp.frozen.codeHash !== engineCodeHash()) throw new Error('the engine code changed since the freeze – the final would not measure the frozen candidate');
  if (cp.frozen.specHash && cp.frozen.specHash !== specHash(cp.frozen.engine)) throw new Error(`the definition of ${cp.frozen.engine} changed since the freeze`);
  const cfg = cp.config;
  const batch = ensureBatch(cp, batchName.final, cfg.seeds.final, cfg.finalGames);
  const base = await ensureRun(cp, cfg.baselineEngine, batch);
  const cand = await ensureRun(cp, cp.frozen.engine, batch, true);
  const legality = replayCheck(cand, batch);
  const sc = summaryOf(cfg, [cand]);
  const sb = summaryOf(cfg, [base]);
  const pd = paired(cfg, cand.games, base.games, 99);
  const verdict = {
    minimumObserved: sc.mean >= cfg.minMean,
    minimumSupported: sc.meanCI[0] >= cfg.minMean,
    stretchObserved: sc.mean >= cfg.stretchMean,
    zeroBustTarget: sc.zeroBustShare >= cfg.zeroBustTarget,
    baselineImprovement: pd.ci[0] > 0,
    weakGameProtection: sc.p10 >= sb.p10,
    zeroBustNotBelowBaseline: sc.zeroBustShare >= sb.zeroBustShare,
    legality: sc.failed === 0 && legality.problems.length === 0,
    latency: sc.latency.p95 <= cfg.latencyP95MaxMs,
    noAvoidableBusts: sc.avoidableBusts === 0,
  };
  const elapsed = elapsedMinutes(cp);
  cp.final = { engine: cp.frozen.engine, baseline: cfg.baselineEngine, batch: cp.batches[batchName.final], candidate: sc, baselineSummary: sb, paired: pd, verdict, legality, finishedAt: new Date().toISOString(), elapsedMinutes: elapsed, withinBudget: elapsed <= cfg.budgetHours * 60 };
  saveCheckpoint(cp);
  const md = [
    `# Final evaluation – ${cfg.finalGames} decks generated after the freeze, run once`,
    '',
    `Frozen candidate: ${cp.frozen.engine} (${cp.frozen.promoted ? 'promoted' : 'not promoted'}) · baseline ${cfg.baselineEngine} · deck set hash ${batch.setHash} (master seed ${batch.masterSeed})`,
    '',
    table(summaryRows(cfg, [['candidate', sc], ['baseline', sb]])),
    '',
    `Paired candidate − baseline (${pd.games} decks): ${sgn(pd.meanDiff)} (95 % bootstrap CI ${sgn(pd.ci[0])} … ${sgn(pd.ci[1])}) · W/T/L ${pd.wins}/${pd.ties}/${pd.losses}`,
    `Legality: ${legality.games} candidate games replayed through the app's game engine – ${legality.problems.length} problem(s)${legality.problems.length ? `: ${legality.problems.slice(0, 5).join('; ')}` : ''}`,
    `Finished ${f0(elapsed)} min after the campaign clock started (budget ${cfg.budgetHours * 60} min${elapsed <= cfg.budgetHours * 60 ? '' : ' – OVER BUDGET'})`,
    '',
    ...Object.entries(verdict).map(([k, v]) => `- ${k}: ${v ? 'PASSED' : 'missed'}`),
    '',
  ].join('\n');
  writeFileSync(join(CAMPAIGN_DIR, 'FINAL.md'), md);
  console.log(md);
}

async function exportZip(): Promise<void> {
  const cp = requireCheckpoint();
  const fin = cp.final as { engine: string } | null;
  if (!fin || !cp.frozen) throw new Error('run the final evaluation first');
  const cfg = cp.config;
  const batch = JSON.parse(readFileSync(cp.batches[batchName.final]!.file, 'utf8')) as DeckBatch;
  const cand = loadRun(cp, cp.frozen.engine, batchName.final)!;
  const base = loadRun(cp, cfg.baselineEngine, batchName.final)!;
  if (!cand.moves) throw new Error('the candidate run has no captured moves');
  const at = Date.now();
  const entries: ZipEntry[] = [];
  const csv: string[] = [
    'game_id,deck_index,deck_seed,deck_sha256,candidate_score,baseline_score,paired_difference,candidate_busts,candidate_holds_used,candidate_cards_played,candidate_completion_reason,candidate_compute_ms,candidate_max_decision_ms,human_play_time,baseline_busts,baseline_completion_reason,candidate_strategy,baseline_strategy,rules_version,replay_matches_simulator',
  ];
  let lat = 0;
  let mismatches = 0;
  const T0 = Date.UTC(2026, 0, 1);
  for (let i = 0; i < batch.decks.length; i++) {
    const d = batch.decks[i]!;
    const g: GameRow = cand.games[i]!;
    const bg: GameRow = base.games[i]!;
    const moves = cand.moves[i] ?? [];
    const latencies = cand.latencyMs.slice(lat, lat + moves.length);
    lat += moves.length;
    const gameId = `final-${String(i).padStart(4, '0')}`;
    const t0 = T0 + i * 3_600_000;
    const { state, error } = replayThroughApp(d.ranks, moves, t0, latencies);
    const matches = !error && state.currentScore === g.score && state.bustsUsed === g.busts;
    if (!matches) mismatches++;
    const journal: JournalEntry[] = [journalEntry(1, { type: 'GAME_START', at: t0, note: 'simulated game (synthetic timestamps: the simulator has no human timing)' })];
    state.actionHistory.forEach((a, k) => journal.push(journalEntry(k + 2, { type: 'CARD', at: a.timestamp, moveIndex: k, card: a.incomingCard, move: a.actualMove.type === 'HOLD' ? null : (a.actualMove as CardMove) })));
    const outcome = outcomeOf(state);
    const record: ReplayRecord = buildRecord({
      gameId,
      revision: 1,
      game: state,
      decisions: [],
      journal,
      source: 'imported',
      outcome,
      startedAt: t0,
      endedAt: state.actionHistory.length ? state.actionHistory[state.actionHistory.length - 1]!.timestamp : null,
      savedAt: at,
      provenance: `campaign final evaluation · simulated, NOT personal gameplay · strategy ${cp.frozen.engine} · deck ${i} seed ${d.seed} sha256 ${d.sha256}`,
      corrections: 0,
      engineErrors: g.failed ? 1 : 0,
    });
    entries.push({ path: `replays/${gameId}-${replayFileName(record).replace(/^21-replay-/, '')}`, data: replayDocument(record) });
    csv.push(
      [gameId, i, d.seed, d.sha256, g.score, bg.score, g.score - bg.score, g.busts, g.holds, g.cards, g.reason, g.computeMs.toFixed(2), g.maxLatencyMs.toFixed(2), 'not modelled', bg.busts, bg.reason, cp.frozen.engine, cfg.baselineEngine, cand.source.rulesVersion, matches ? 'yes' : 'NO'].join(','),
    );
  }
  const sc = summaryOf(cfg, [cand]);
  const timing = {
    note: 'decision latency = the engine\'s compute time per card on this machine (simulator, 7 threads), idle endgame pre-solve excluded; human card-entry and placement time is NOT modelled, so all scores are full-deck simulator scores, not timed-play scores',
    candidate: sc.latency,
    baseline: summaryOf(cfg, [base]).latency,
    candidateRunSeconds: cand.seconds,
    baselineRunSeconds: base.seconds,
    threads: cand.threads,
    machine: cand.source.machine,
  };
  const worst = cand.games.map((g, i) => ({ g, i })).sort((a, b) => a.g.score - b.g.score).slice(0, 10);
  const failures = [
    '# Representative failure cases (final evaluation, candidate)',
    '',
    'The ten lowest-scoring games. Busts are split into forced (no legal non-busting action existed) and avoidable.',
    '',
    '| game | deck seed | score | baseline | busts forced/avoidable | first bust at card | STAYs used | ended |',
    '|---|---|---|---|---|---|---|---|',
    ...worst.map(({ g, i }) => `| final-${String(i).padStart(4, '0')} | ${batch.decks[i]!.seed} | ${f0(g.score)} | ${f0(base.games[i]!.score)} | ${g.unavoidableBusts}/${g.avoidableBusts} | ${g.firstBustCard || '–'} | ${g.holds} | ${g.reason} |`),
    '',
    `Technical failures: ${sc.failed}. Replays that did not reproduce the simulator's score through the app engine: ${mismatches}.`,
  ].join('\n');
  entries.unshift(
    {
      path: 'README.txt',
      data: [
        '21 Strategy – engine-improvement campaign: results, configuration, provenance and replays',
        '',
        'final/FINAL.md            the single final evaluation (candidate vs frozen baseline on the same decks)',
        'final/final-games.csv     one row per final deck: ids, seeds, hashes, both scores, busts, STAYs, cards, reasons, compute time',
        'final/timing.json         decision-latency summary (what it measures is stated inside)',
        'final/failure-cases.md    the lowest-scoring games',
        'final/decks.json          the final deck set: seeds, full card order, SHA-256 per deck and of the set',
        'campaign/REPORT.md        the campaign report: results, targets, what helped, weaknesses, integrity, reproduction',
        'campaign/checkpoint.json  every round: candidate, hypothesis, results, promotion decision and reason; provenance; notes',
        'campaign/leakage-*.json   the leakage checks (identical history, different hidden cards -> identical decisions)',
        'campaign/ROUNDS.md        the rounds as a readable log (development and validation data – NOT untouched tests)',
        'campaign/PLAN.md          the predeclared procedure and promotion rule',
        'campaign/config.effective.json  the parameter values in force',
        'replays/                  all final candidate games as replay JSON (schema of src/replay/schema.ts)',
        '',
        'Measured vs unavailable: scores, busts, STAYs, cards, outcomes and engine compute time are measured. Search',
        'telemetry per decision and human timing were not captured for simulated games (null / "not modelled");',
        'timestamps in the replays are synthetic. These are simulated games, not personal gameplay history.',
      ].join('\n'),
    },
    { path: 'final/FINAL.md', data: readFileSync(join(CAMPAIGN_DIR, 'FINAL.md'), 'utf8') },
    { path: 'final/final-games.csv', data: `${csv.join('\n')}\n` },
    { path: 'final/timing.json', data: JSON.stringify(timing, null, 2) },
    { path: 'final/failure-cases.md', data: failures },
    { path: 'final/decks.json', data: JSON.stringify({ name: batch.name, masterSeed: batch.masterSeed, setHash: batch.setHash, decks: batch.decks }) },
    { path: 'campaign/checkpoint.json', data: JSON.stringify(cp, null, 2) },
    { path: 'campaign/config.effective.json', data: JSON.stringify(cfg, null, 2) },
  );
  for (const extra of ['REPORT.md', 'ROUNDS.md', 'PLAN.md', 'verify-rules.json', ...readdirSync(CAMPAIGN_DIR).filter((f) => /^leakage-.*\.json$/.test(f))]) {
    try {
      entries.push({ path: `campaign/${extra}`, data: readFileSync(join(CAMPAIGN_DIR, extra), 'utf8') });
    } catch {
      /* optional */
    }
  }
  const bytes = await buildZip(entries, { at, compress: true });
  const out = join(CAMPAIGN_DIR, `21-campaign-final-${new Date(at).toISOString().slice(0, 10)}.zip`);
  writeFileSync(out, bytes);
  console.log(`${out}: ${entries.length} files, ${(bytes.length / 2 ** 20).toFixed(1)} MB · ${batch.decks.length} replays · ${mismatches} replay mismatch(es)`);
  if (mismatches) process.exit(1);
}

function status(): void {
  const cp = requireCheckpoint();
  console.log(`campaign since ${new Date(cp.clockStartMs).toISOString()} · elapsed ${f0(elapsedMinutes(cp))} of ${cp.config.budgetHours * 60} min · current best ${cp.currentBest} · plateau ${cp.plateau}/${cp.config.plateauRounds} · frozen ${cp.frozen?.engine ?? '–'} · stop ${cp.stopReason ?? '–'}`);
  if (cp.inProgress) console.log(`  round ${cp.inProgress.round} IN PROGRESS: ${cp.inProgress.candidate} (started ${cp.inProgress.startedAt})`);
  for (const r of cp.rounds) {
    if (r.abandoned || !r.results) {
      console.log(`  round ${r.round} ${r.candidate}: abandoned`);
      continue;
    }
    const res = r.results as RoundResult;
    console.log(`  round ${r.round} ${r.candidate}: mean ${f0(res.candidate.mean)} · vs best ${sgn(res.vsBest.meanDiff)} (${sgn(res.vsBest.ci[0])} … ${sgn(res.vsBest.ci[1])}) · ${r.promoted ? 'PROMOTED' : `rejected: ${r.reasons.join('; ')}`}`);
  }
}

const commands: Record<string, () => void | Promise<void>> = { init, 'verify-rules': verifyRules, pilot, baseline, round, abandon, reference, recheck, reproduce, analyze, leakage, freeze, final, export: exportZip, status };
const run = commands[command];
if (!run) throw new Error(`unknown command "${command}" (${Object.keys(commands).join(', ')})`);
await run();
