/**
 * Replay diagnosis: find the decisions worth fixing.
 *
 * For every sampled decision the chosen action is compared with every plausible
 * legal action under common random continuations (or exact endgame values), and
 * the decision is labelled with an actionable board feature. Patterns are ranked
 * by their clustered (per-game) estimated score impact, not by a few vivid
 * outcomes. The real deck suffix is kept in `hindsight` and never contributes to
 * the ranking.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { analyseDecision, moveLabel, type DecisionAnalysis } from './analysis';
import { BASELINE, candidateHash, type CandidateSpec } from './candidates';
import { deckHashes, type DeckSet } from './decks';
import { hash } from './hash';
import { playDeck, type GameRecord } from './play';
import { describe, quantile } from '../stats';

export type PatternId =
  | 'premature-hold'
  | 'missed-hold-reset'
  | 'dead-lane-hold'
  | 'streak-preservation'
  | 'missed-five-card'
  | 'missed-ten-complement'
  | 'missed-complement'
  | 'board-flexibility'
  | 'clogged-columns'
  | 'late-forced-bust'
  | 'endgame-ordering'
  | 'root-ordering'
  | 'avoidable-bust'
  | 'endgame-target-tradeoff';

export interface DecisionEvidence {
  readonly seed: number;
  readonly index: number;
  readonly turn: number;
  readonly pattern: PatternId;
  readonly secondary: readonly PatternId[];
  readonly regret: number;
  readonly regretSe: number;
  readonly regretLower: number;
  readonly exact: boolean;
  readonly chosen: number;
  readonly best: number;
  readonly chosenLabel: string;
  readonly bestLabel: string;
  readonly columns: readonly (readonly string[])[];
  readonly rank: string;
  readonly streak: number;
  readonly holds: number;
  readonly score: number;
  readonly cardsLeft: number;
  readonly bestMean: number;
  readonly chosenMean: number;
  readonly engineGap: number;
  readonly hindsightChosen: number | null;
  readonly hindsightBest: number | null;
  readonly features: DecisionAnalysis['features'];
}

export interface PatternSummary {
  readonly id: PatternId;
  readonly decisions: number;
  readonly games: number;
  readonly perGame: number;
  readonly meanRegret: number;
  readonly medianRegret: number;
  readonly impactPerGame: number;
  readonly impactLower: number;
  readonly impactUpper: number;
  readonly evidence: 'strong' | 'moderate' | 'weak';
  readonly examples: readonly DecisionEvidence[];
}

export interface DiagnosisResult {
  readonly kind: 'decision-diagnosis';
  readonly generatedAt: string;
  readonly engine: { id: string; label: string; hash: string; identity: string };
  readonly deckSet: DeckSet;
  readonly deckHashRoot: string;
  readonly settings: { rollouts: number; every: number; maxDecisionsPerGame: number | null; clearMargin: number; sampleSeed: number };
  readonly games: number;
  readonly decisions: number;
  readonly analysedDecisions: number;
  readonly baseStats: ReturnType<typeof describe>;
  readonly patterns: readonly PatternSummary[];
  readonly observed: Readonly<Record<string, { decisions: number; games: number }>>;
  readonly all: readonly DecisionEvidence[];
  readonly notes: readonly string[];
}

export interface DiagnoseOptions {
  readonly deckSet: DeckSet;
  readonly candidate?: CandidateSpec;
  readonly rollouts: number;
  readonly every?: number;
  readonly maxDecisionsPerGame?: number | null;
  readonly clearMargin?: number;
  readonly sampleSeed?: number;
  readonly outDir: string;
  readonly heartbeat?: (done: number, total: number) => void;
}

export function classify(a: DecisionAnalysis): PatternId {
  const f = a.features;
  if (f.targetTradeoff) return 'endgame-target-tradeoff';
  if (f.forcedBust) return 'late-forced-bust';
  if (f.chosenBust) return 'avoidable-bust';
  if (a.regretLower <= 0) return 'root-ordering';
  if (f.holdChosen && f.bestHold === false) return 'premature-hold';
  if (!f.holdChosen && f.bestHold && f.deadLanesBest < f.deadLanesChosen) return 'dead-lane-hold';
  if (!f.holdChosen && f.bestHold) return 'missed-hold-reset';
  if (f.streakBefore >= 2 && !f.chosenScored && f.bestScored) return 'streak-preservation';
  if (f.fiveCardAvailable && !f.fiveCardChosen && f.bestFive) return 'missed-five-card';
  if (f.tenComplementAvailable && bestCompletes(a, 10)) return 'missed-ten-complement';
  if (f.complementAvailable && bestCompletes(a, null)) return 'missed-complement';
  if (f.cloggedChosen > f.cloggedBest) return 'clogged-columns';
  if (f.coverChosen + 0.08 < f.coverBest) return 'board-flexibility';
  if (f.late) return 'endgame-ordering';
  return 'root-ordering';
}

function bestCompletes(a: DecisionAnalysis, need: number | null): boolean {
  const best = a.actions.find((x) => x.move === a.best);
  if (!best) return false;
  // A best action that scores is a completion by definition; the specific lane is in `target`.
  if (best.scored) return true;
  if (need === null) return false;
  // Ten complement: the target lane total is 11 and the incoming rank is a ten.
  const ten = a.rank === 9;
  return ten && need === 10 && best.scored;
}

/** Secondary labels are diagnostics; only the primary label ranks impact. */
function secondaryLabels(a: DecisionAnalysis): PatternId[] {
  const out: PatternId[] = [];
  if (a.features.holdChosen) out.push('premature-hold');
  if (!a.features.holdChosen && a.features.bestHold) out.push('missed-hold-reset');
  if (a.features.streakBefore >= 2 && !a.features.chosenScored) out.push('streak-preservation');
  if (a.features.fiveCardAvailable && !a.features.fiveCardChosen) out.push('missed-five-card');
  if (a.features.coverChosen + 0.08 < a.features.coverBest) out.push('board-flexibility');
  if (a.features.cloggedChosen > a.features.cloggedBest) out.push('clogged-columns');
  return [...new Set(out)];
}

export function runDiagnosis(options: DiagnoseOptions): DiagnosisResult {
  const candidate = options.candidate ?? BASELINE;
  const every = options.every ?? 1;
  if (!Number.isInteger(every) || every < 1) throw new Error('every must be a positive integer');
  const rollouts = options.rollouts;
  if (!Number.isInteger(rollouts) || rollouts < 4) throw new Error('diagnosis needs at least 4 rollouts');
  const sampleSeed = options.sampleSeed ?? 20261106;
  const clearMargin = options.clearMargin ?? 50;
  const games: GameRecord[] = [];
  const all: DecisionEvidence[] = [];
  const observed: Record<string, { decisions: number; games: Set<string> }> = {};
  let analysed = 0;
  const started = performance.now();

  for (let i = 0; i < options.deckSet.count; i++) {
    const index = options.deckSet.startIndex + i;
    const record = playDeck(candidate, options.deckSet.seed, index, true);
    games.push(record);
    let perGame = 0;
    for (let d = 0; d < record.decisions.length; d++) {
      if (d % every !== 0) continue;
      if (options.maxDecisionsPerGame !== null && options.maxDecisionsPerGame !== undefined && perGame >= options.maxDecisionsPerGame) break;
      perGame++;
      const decision = record.decisions[d]!;
      const analysis = analyseDecision(decision, record.seed, record.index, candidate, {
        rollouts,
        sampleSeed,
        hindsight: record.cards.slice(decision.turn),
      });
      const pattern = classify(analysis);
      const flags = analysis.features;
      const observedRow = observed[pattern] ?? { decisions: 0, games: new Set<string>() };
      observedRow.decisions++;
      observedRow.games.add(`${record.seed}:${record.index}`);
      observed[pattern] = observedRow;
      const actionable =
        analysis.regretLower > 0 &&
        analysis.regret >= clearMargin &&
        pattern !== 'endgame-target-tradeoff' &&
        pattern !== 'late-forced-bust';
      if (!actionable && pattern !== 'endgame-target-tradeoff') continue;
      const chosen = analysis.actions.find((a) => a.move === analysis.chosen)!;
      const best = analysis.actions.find((a) => a.move === analysis.best)!;
      all.push({
        seed: record.seed,
        index: record.index,
        turn: decision.turn,
        pattern,
        secondary: secondaryLabels(analysis),
        regret: analysis.regret,
        regretSe: analysis.regretSe,
        regretLower: analysis.regretLower,
        exact: analysis.exact,
        chosen: analysis.chosen,
        best: analysis.best,
        chosenLabel: moveLabel(decision.state, decision.rank, analysis.chosen),
        bestLabel: moveLabel(decision.state, decision.rank, analysis.best),
        columns: decision.columns.map((c) => [...c]),
        rank: rankAtLabel(decision.rank),
        streak: decision.streakBefore,
        holds: decision.holdsBefore,
        score: decision.scoreBefore,
        cardsLeft: analysis.cardsLeft,
        bestMean: best.mean,
        chosenMean: chosen.mean,
        engineGap: analysis.engine.gap,
        hindsightChosen: analysis.hindsightChosen,
        hindsightBest: analysis.hindsightBest,
        features: flags,
      });
      analysed++;
    }
    options.heartbeat?.(i + 1, options.deckSet.count);
  }

  const patterns = summarizePatterns(all, games.length);
  const baseStats = describe(games.map((g) => g.result.score));
  const result: DiagnosisResult = {
    kind: 'decision-diagnosis',
    generatedAt: new Date().toISOString(),
    engine: {
      id: candidate.id,
      label: candidate.label,
      hash: candidateHash(candidate),
      identity: hash({ engine: candidate.engine, model: candidate.model, switch: candidate.switch, params: candidate.params }),
    },
    deckSet: options.deckSet,
    deckHashRoot: hash(deckHashes(options.deckSet)),
    settings: { rollouts, every, maxDecisionsPerGame: options.maxDecisionsPerGame ?? null, clearMargin, sampleSeed },
    games: games.length,
    decisions: games.reduce((a, g) => a + g.moves.length, 0),
    analysedDecisions: analysed,
    baseStats,
    patterns,
    observed: Object.fromEntries(Object.entries(observed).map(([k, v]) => [k, { decisions: v.decisions, games: v.games.size }])),
    all,
    notes: [
      'Values are paired common-random-continuation estimates under the fixed safe-greedy continuation policy, or exact expected scores inside the 12-card window.',
      'A positive regret on one decision is not proof of a bad move; patterns are ranked by clustered per-game impact over all analysed discovery decks.',
      'The production endgame objective includes 1,500 × P(final >= 9,000), so a lower pure-mean move that the target solver also chooses is labelled endgame-target-tradeoff, not an error.',
      `Diagnosis finished in ${((performance.now() - started) / 1000).toFixed(1)} s on ${games.length} decks.`,
    ],
  };
  mkdirSync(options.outDir, { recursive: true });
  writeFileSync(join(options.outDir, 'diagnosis.json'), JSON.stringify(result, null, 2));
  writeFileSync(join(options.outDir, 'diagnosis.md'), diagnosisMarkdown(result));
  return result;
}

/** Human-readable diagnosis. Replay commands are exact and use the same deck role. */
export function diagnosisMarkdown(result: DiagnosisResult): string {
  const f = (x: number) => x.toFixed(0);
  const lines: string[] = [
    '# Decision diagnosis',
    '',
    `Engine **${result.engine.label}** (\`${result.engine.hash.slice(0, 12)}\`) on ${result.games} \`${result.deckSet.role}\` decks ` +
      `(seed ${result.deckSet.seed}, indices ${result.deckSet.startIndex}–${result.deckSet.startIndex + result.deckSet.count - 1}).`,
    '',
    `- ${result.decisions} decisions, ${result.analysedDecisions} with actionable evidence (${result.settings.rollouts} shared without-replacement continuations, or exact expectimax in the 12-card window).`,
    `- Baseline mean ${f(result.baseStats.mean)}, SD ${f(result.baseStats.sd)}, median ${f(result.baseStats.median)}, P10 ${f(result.baseStats.p10)}.`,
    '',
    '## Patterns',
    '',
    '| Pattern | Decisions | Games | Per game | Mean regret | Impact/game (95% cluster interval) | Evidence |',
    '|---|---:|---:|---:|---:|---:|---|',
    ...result.patterns.map(
      (p) =>
        `| \`${p.id}\` | ${p.decisions} | ${p.games} | ${p.perGame.toFixed(2)} | ${f(p.meanRegret)} | ${f(p.impactPerGame)} (${f(p.impactLower)} … ${f(p.impactUpper)}) | ${p.evidence} |`,
    ),
    '',
    'Observed decisions by primary label (including actionably insignificant tails): ' +
      Object.entries(result.observed)
        .map(([k, v]) => `\`${k}\`: ${v.decisions}/${v.games} games`)
        .join(', ') +
      '.',
    '',
    '## Largest examples',
    '',
  ];
  const examples = [...result.all].sort((a, b) => b.regretLower - a.regretLower).slice(0, 8);
  for (const e of examples) {
    lines.push(
      `### seed ${e.seed} index ${e.index} turn ${e.turn} — \`${e.pattern}\``,
      '',
      `Board: ${e.columns.map((c, i) => `[${i + 1}] ${c.length ? c.join(' ') : '—'}`).join('   ')}`,
      '',
      `Card ${e.rank}; score ${e.score}; streak ${e.streak}; holds ${e.holds}; ${e.cardsLeft} cards left.`,
      `Chosen **${e.chosenLabel}**; best sampled **${e.bestLabel}**; regret ${f(e.regret)} (95% lower ${f(e.regretLower)}, exact ${e.exact}).`,
      '',
      '```sh',
      `npx tsx lab/research/cli.ts replay --seed ${e.seed} --index ${e.index} --turn ${e.turn} --rollouts 32 --out lab/evidence/replays/${e.seed}-${e.index}-${e.turn}.json`,
      '```',
      '',
    );
  }
  lines.push(
    '## Reading this',
    '',
    '- `hindsight` values in a replay use the real deck suffix and are diagnosis only. They never enter a ranking, a benchmark, or a live decision.',
    '- A positive regret on one decision is not proof of a bad move. Patterns are ranked by clustered per-game impact, which still does not prove that a fix will raise the mean.',
    '- `endgame-target-tradeoff` is not an error: the production exact endgame deliberately trades mean score for P(final ≥ 9,000).',
    '',
  );
  return lines.join('\n');
}

function rankAtLabel(rank: number): string {
  return ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10'][rank] ?? String(rank + 1);
}

function summarizePatterns(all: readonly DecisionEvidence[], gameCount: number): PatternSummary[] {
  const groups = new Map<PatternId, DecisionEvidence[]>();
  for (const e of all) {
    const list = groups.get(e.pattern) ?? [];
    list.push(e);
    groups.set(e.pattern, list);
  }
  const out: PatternSummary[] = [];
  for (const [id, rows] of groups) {
    const byGame = new Map<string, number>();
    for (const r of rows) byGame.set(`${r.seed}:${r.index}`, (byGame.get(`${r.seed}:${r.index}`) ?? 0) + r.regret);
    const games = [...byGame.values()];
    const boot = clusterBootstrapImpact(rows, byGame, gameCount, 2000, 520026);
    const meanRegret = rows.reduce((a, r) => a + r.regret, 0) / rows.length;
    const medianRegret = quantile([...rows.map((r) => r.regret)].sort((a, b) => a - b), 0.5);
    out.push({
      id,
      decisions: rows.length,
      games: byGame.size,
      perGame: rows.length / gameCount,
      meanRegret,
      medianRegret,
      impactPerGame: games.reduce((a, b) => a + b, 0) / gameCount,
      impactLower: boot[0]!,
      impactUpper: boot[1]!,
      evidence: rows.length >= 30 && boot[0]! > 25 ? 'strong' : rows.length >= 10 && boot[0]! > 0 ? 'moderate' : 'weak',
      examples: [...rows].sort((a, b) => b.regret - a.regret).slice(0, 3),
    });
  }
  return out.sort((a, b) => b.impactLower - a.impactLower || b.impactPerGame - a.impactPerGame);
}

/** Cluster bootstrap by game; returns the 95% interval of total pattern regret per game. */
function clusterBootstrapImpact(
  rows: readonly DecisionEvidence[],
  byGame: Map<string, number>,
  gameCount: number,
  resamples: number,
  seed: number,
): [number, number] {
  const gameIds = [...byGame.keys()];
  if (!gameIds.length) return [0, 0];
  let a = seed >>> 0;
  const rand = () => {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const boot: number[] = [];
  for (let k = 0; k < resamples; k++) {
    let total = 0;
    for (let i = 0; i < gameIds.length; i++) {
      const id = gameIds[Math.floor(rand() * gameIds.length)]!;
      total += byGame.get(id) ?? 0;
    }
    boot.push(total / gameCount);
  }
  boot.sort((x, y) => x - y);
  void rows;
  return [quantile(boot, 0.025), quantile(boot, 0.975)];
}
