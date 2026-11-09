/**
 * Deterministic fixture for the discovery acceptance path.
 *
 * The campaign state machine, the real `paired()` bootstrap and the real
 * validation/confirmation gates run unchanged. Only the job runner and the
 * diagnosis are injected, so the fixture is fast, offline and reproducible.
 * A second case proves the same gates reject a confirmation below the frozen
 * +25-point margin and produce no champion artifact.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  analyzeJobPairs,
  runCampaign,
  startCampaign,
  type CampaignDeps,
  type CampaignState,
  type JobSpec,
  type JobResult,
} from '../../lab/research/discovery/campaign';
import type { DiagnosisSummary } from '../../lab/research/discovery/features';
import type { ArmScore, PairRecord } from '../../lab/research/experiment';
import { REPO_ROOT } from '../../lab/research/hash';

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seedFrom(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

function arm(score: number): ArmScore {
  return {
    score,
    busts: 0,
    holdsUsed: 0,
    completed: true,
    perfect: score >= 6000,
    twentyOnes: 1,
    threeSevens: 0,
    fiveCards: 0,
    fiveCard21s: 0,
    longestStreak: 2,
    decisionMs: [0.1],
    elapsedMs: 1,
    policyMs: 0.1,
    nodes: 1_000,
    closeBoosts: 0,
  };
}

function pair(index: number, base: number, cand: number): PairRecord {
  return { type: 'pair', index, deckHash: `fixture-${index}`, base: arm(base), cand: arm(cand), elapsedMs: 1 };
}

function fakeJob(_state: CampaignState, job: JobSpec, delta: number, sd: number): JobResult {
  const random = rng(seedFrom(`${job.phase}:${job.genome.hash}:${job.genome.id}`));
  const pairs: PairRecord[] = [];
  for (let i = 0; i < job.pairs; i++) {
    const base = 8_500 + (i % 7) * 20;
    const difference = delta + (random() - 0.5) * 2 * sd;
    pairs.push(pair(i, base, Math.round(base + difference)));
  }
  const summary = analyzeJobPairs(pairs, job.alpha);
  const baseMean = pairs.reduce((a, p) => a + p.base.score, 0) / pairs.length;
  const candMean = pairs.reduce((a, p) => a + p.cand.score, 0) / pairs.length;
  return {
    key: job.key,
    genomeId: job.genome.id,
    genomeHash: job.genome.hash,
    generation: job.generation,
    phase: job.phase,
    role: job.role,
    pairs: job.pairs,
    shards: job.shards,
    alpha: job.alpha,
    startedAt: '1970-01-01T00:00:00.000Z',
    finishedAt: '1970-01-01T00:00:01.000Z',
    ...summary,
    baseMean,
    candMean,
  };
}

const diagnosis: DiagnosisSummary = {
  kind: 'discovery-diagnosis',
  generatedAt: '1970-01-01T00:00:00.000Z',
  role: 'discover-diagnosis',
  seed: 2_111_050,
  decks: 2,
  decisions: 100,
  actionable: 60,
  baseMean: 8_500,
  baseSd: 1_000,
  events: {
    'missed-21': 0,
    'streak-reset': 0,
    'hold-on-healthy': 0,
    'forced-bust': 0,
    'low-cover-choice': 0,
    'clogged-board': 0,
  },
  patterns: [],
  board: {
    meanEmptyLanes: 1,
    meanClogged: 0,
    meanCover: 0.9,
    meanTensLeft: 8,
    meanAcesLeft: 3,
    meanFiveCardLanes: 0,
  },
};

function fixture(
  id: string,
  confirmationDelta: number,
  budget: { maxWallClockMs?: number; maxStoredBytes?: number } = { maxWallClockMs: 3_600_000, maxStoredBytes: 1_000_000_000 },
  evolution: { continuous?: boolean; maxGenerations?: number; stagnationWindow?: number } = {},
  screenDelta?: number,
): { outDir: string; configPath: string; deps: CampaignDeps } {
  mkdirSync(join(REPO_ROOT, 'lab', 'runtime'), { recursive: true });
  const dir = mkdtempSync(join(REPO_ROOT, 'lab', 'runtime', 'fixture-'));
  dirs.push(dir);
  const outDir = join(dir, 'campaign');
  mkdirSync(outDir, { recursive: true });
  const configPath = join(dir, 'config.json');
  writeFileSync(
    configPath,
    JSON.stringify({
      id,
      seed: 2_111_070,
      continuous: evolution.continuous ?? false,
      maxGenerations: evolution.maxGenerations ?? 1,
      population: 2,
      diagnosisDecks: 2,
      screenPairs: 8,
      screenShards: 2,
      validationPairs: 20,
      validationShards: 2,
      confirmationPairs: 40,
      confirmationShards: 2,
      budget: { maxGames: 1_000, maxSearchNodes: 1_000_000_000, ...budget },
      stagnationWindow: evolution.stagnationWindow ?? 12,
      selection: { advance: 1 },
      validationGate: { minGain: 25, maxP10Loss: 300, maxBelow6000Increase: 0.5, alpha: 0.05 },
      confirmationGate: { minGain: 25, alpha: 0.05 },
    }) + '\n',
  );
  const deps: CampaignDeps = {
    diagnose: () => diagnosis,
    runJob: (_outDir, state, job) => {
      if (job.phase === 'screen') {
        return fakeJob(state, job, screenDelta ?? (job.genome.switch === 'setup-completion' ? 120 : -80), 25);
      }
      if (job.phase === 'validate') return fakeJob(state, job, 70, 25);
      return fakeJob(state, job, confirmationDelta, 25);
    },
  };
  return { outDir, configPath, deps };
}

describe('discovery acceptance path', () => {
  it('advances validation -> confirmation -> champion artifact, then pauses', () => {
    const { outDir, configPath, deps } = fixture('fixture-acceptance', 65);
    const state = startCampaign(configPath, outDir, deps);

    expect(state.status).toBe('champion');
    expect(state.phase).toBe('done');
    expect(state.champion).toBeDefined();
    expect(Object.values(state.jobs).filter((j) => j.phase === 'screen')).toHaveLength(2);
    expect(Object.values(state.jobs).filter((j) => j.phase === 'validate')).toHaveLength(1);
    expect(Object.values(state.jobs).filter((j) => j.phase === 'confirm')).toHaveLength(1);

    const artifactPath = join(outDir, 'champion.json');
    expect(existsSync(artifactPath)).toBe(true);
    const artifact = JSON.parse(readFileSync(artifactPath, 'utf8')) as {
      schema: string;
      validation: JobResult;
      confirmation: JobResult;
    };
    expect(artifact.schema).toBe('decision-lab-champion-v1');
    // Real alpha adjustment for two screened genomes: 0.05 / 2.
    expect(artifact.validation.alpha).toBeCloseTo(0.025, 10);
    expect(artifact.validation.mean).toBeGreaterThanOrEqual(25);
    expect(artifact.validation.ci[0]).toBeGreaterThan(0);
    expect(artifact.confirmation.mean).toBeGreaterThanOrEqual(25);
    expect(artifact.confirmation.ci[0]).toBeGreaterThan(0);

    const heartbeat = JSON.parse(readFileSync(join(outDir, 'heartbeat.json'), 'utf8')) as {
      status: string;
      champion: { genomeId: string } | null;
      generation: number;
    };
    expect(heartbeat.status).toBe('champion');
    expect(heartbeat.champion?.genomeId).toBe(state.champion!.genomeId);
    expect(heartbeat.generation).toBe(1);

    // A champion pauses the campaign: another run starts no jobs and spends nothing.
    const spentBefore = state.spent.games;
    const again = runCampaign(outDir, deps);
    expect(again.status).toBe('champion');
    expect(again.spent.games).toBe(spentBefore);
    expect(Object.keys(again.jobs)).toHaveLength(4);
  });

  it('keeps the frozen +25-point confirmation gate: a weaker confirmation produces no champion', () => {
    const { outDir, configPath, deps } = fixture('fixture-acceptance-fail', 10);
    const state = startCampaign(configPath, outDir, deps);

    expect(state.status).toBe('complete');
    expect(state.phase).toBe('done');
    expect(state.champion).toBeUndefined();
    expect(existsSync(join(outDir, 'champion.json'))).toBe(false);
    const confirmation = Object.values(state.jobs).find((j) => j.phase === 'confirm')!;
    expect(confirmation.mean).toBeLessThan(25);
  });

  it('stops at the explicit wall-clock limit before starting a job', () => {
    const { outDir, configPath, deps } = fixture('fixture-wall-limit', 65, {
      maxWallClockMs: 1,
      maxStoredBytes: 1_000_000_000,
    });
    const state = startCampaign(configPath, outDir, deps);
    expect(state.status).toBe('budget-exhausted');
    expect(state.stopReason).toContain('wall-clock budget');
    expect(Object.values(state.jobs)).toHaveLength(0);
  });

  it('stops at the explicit storage limit before starting a job', () => {
    const { outDir, configPath, deps } = fixture('fixture-storage-limit', 65, {
      maxWallClockMs: 3_600_000,
      maxStoredBytes: 1_000,
    });
    const state = startCampaign(configPath, outDir, deps);
    expect(state.status).toBe('budget-exhausted');
    expect(state.stopReason).toContain('storage budget');
    expect(Object.values(state.jobs)).toHaveLength(0);
  });

  it('reports stagnation when continuous generations stop improving', () => {
    const { outDir, configPath, deps } = fixture(
      'fixture-stagnation',
      65,
      { maxWallClockMs: 3_600_000, maxStoredBytes: 1_000_000_000 },
      { continuous: true, maxGenerations: 2, stagnationWindow: 1 },
      -100,
    );
    const state = startCampaign(configPath, outDir, deps);
    expect(state.status).toBe('complete');
    expect(state.generations).toHaveLength(2);
    expect(state.progress?.warning).toMatch(/no new best screen|without a positive guardrail-passing screen/);
    expect(state.champion).toBeUndefined();
  });
});
