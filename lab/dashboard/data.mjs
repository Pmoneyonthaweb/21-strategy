import { readdir, readFile, stat } from 'node:fs/promises';
import { join, basename } from 'node:path';

const number = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
const mean = values => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
const quantile = (values, q) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * q;
  const low = Math.floor(index);
  return sorted[low] + (sorted[Math.ceil(index)] - sorted[low]) * (index - low);
};

async function optionalJson(path) {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

export function armSummary(pairs, arm) {
  const rows = pairs.map(pair => pair[arm]);
  const values = key => rows.map(row => number(row[key])).filter(value => value !== null);
  const score = values('score');
  const decisions = rows.flatMap(row => row.decisionMs ?? []).filter(value => number(value) !== null);
  const share = predicate => rows.length ? rows.filter(predicate).length / rows.length : null;
  return {
    mean: mean(score), median: quantile(score, .5), p10: quantile(score, .1), p05: quantile(score, .05),
    bustRate: share(row => row.busts > 0), perfectRate: share(row => row.perfect === true),
    completionRate: share(row => row.completed === true), below6000: share(row => row.score < 6000),
    holds: mean(values('holdsUsed')), twentyOnes: mean(values('twentyOnes')),
    fiveCard21s: mean(values('fiveCard21s')), fiveCards: mean(values('fiveCards')),
    longestStreak: mean(values('longestStreak')), nodes: mean(values('nodes')),
    decisionP95: quantile(decisions, .95), decisionP99: quantile(decisions, .99),
  };
}

// Reads checkpoints only. The discovery process keeps sole ownership of its files.
export class CampaignReader {
  constructor(directory, options = {}) {
    this.directory = directory;
    this.recorded = options.recorded === true;
    this.shards = new Map();
    this.runs = new Map();
    this.cached = null;
    this.pending = null;
  }

  async shard(path) {
    const info = await stat(path);
    const previous = this.shards.get(path);
    if (previous?.size === info.size && previous?.mtime === info.mtimeMs) return previous;
    // Only changed shards are parsed; complete lines survive an in-progress append.
    const body = await readFile(path, 'utf8');
    const lines = body.split('\n');
    if (!body.endsWith('\n')) lines.pop();
    const records = lines.filter(line => line.trim()).map(line => JSON.parse(line));
    const manifest = records.shift();
    if (!manifest || manifest.type !== 'manifest' || manifest.schema !== 'decision-lab-paired-v1') {
      throw new Error(`Invalid checkpoint manifest in ${basename(path)}`);
    }
    const pairs = records.map(pair => {
      if (pair.type !== 'pair' || !Number.isInteger(pair.index) ||
          number(pair.base?.score) === null || number(pair.cand?.score) === null) {
        throw new Error(`Invalid completed pair in ${basename(path)}`);
      }
      return pair;
    });
    const result = { size: info.size, mtime: info.mtimeMs, manifest, pairs };
    this.shards.set(path, result);
    return result;
  }

  async snapshot() {
    if (this.pending) return this.pending;
    if (this.cached && Date.now() - this.cached.at < 1500) return this.cached.value;
    this.pending = this.load();
    try {
      const value = await this.pending;
      this.cached = { at: Date.now(), value };
      return value;
    } finally { this.pending = null; }
  }

  async load() {
    const state = await optionalJson(join(this.directory, 'campaign.json'));
    if (!state || state.schema !== 'decision-lab-discovery-v1') {
      throw new Error('Campaign not found. Start the dashboard with --campaign pointing to the directory containing campaign.json.');
    }
    const heartbeat = await optionalJson(join(this.directory, 'heartbeat.json'));
    const warnings = [];
    const jobs = Object.values(state.jobs ?? {});
    const genomes = (state.generations ?? []).flatMap(generation => generation.genomes ?? []);
    let entries = [];
    try { entries = await readdir(join(this.directory, 'runs'), { withFileTypes: true }); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const groups = new Map();
    const files = entries.filter(entry => entry.isFile() && entry.name.endsWith('.jsonl'));
    for (const entry of files) {
      try {
        const shard = await this.shard(join(this.directory, 'runs', entry.name));
        const m = shard.manifest;
        const id = `${m.experimentId}::${m.candidateId}`;
        const identity = JSON.stringify([m.candidateHash, m.baselineHash, m.source?.filesHash,
          m.rulesVersion, m.deckHashRoot, m.purpose, m.shards, m.decks]);
        if (!groups.has(id)) groups.set(id, { id, manifest: m, identity, shards: [], invalid: false });
        const group = groups.get(id);
        if (identity !== group.identity || group.shards.some(row => row.manifest.shard === m.shard)) {
          group.invalid = true;
          warnings.push(`Checkpoint identity or shard conflict for ${m.candidateId}`);
        }
        group.shards.push(shard);
      } catch (error) { warnings.push(error.message); }
    }
    this.runs.clear();
    const runs = [];
    for (const group of groups.values()) {
      const m = group.manifest;
      const phase = m.purpose === 'holdout' ? 'confirm' : m.purpose;
      const job = jobs.find(row => row.genomeId === m.candidateId && row.phase === phase &&
        `${state.id}-g${row.generation}-${row.phase}` === m.experimentId);
      const pairs = group.shards.flatMap(shard => shard.pairs).sort((a, b) => a.index - b.index);
      const unique = new Set(pairs.map(pair => pair.index));
      const invalid = group.invalid || unique.size !== pairs.length;
      if (unique.size !== pairs.length) warnings.push(`Duplicate deck pairs for ${m.candidateId}; comparison hidden.`);
      const complete = Boolean(job?.complete);
      // A confirmation result becomes visible only after the campaign commits it.
      const locked = phase === 'confirm' && !complete;
      const visible = !locked && !invalid;
      const summary = {
        id: group.id, genomeId: m.candidateId, phase, role: m.decks?.role,
        generation: genomes.find(genome => genome.id === m.candidateId)?.generation ?? job?.generation,
        pairs: m.decks?.count ?? m.acceptance?.pairs ?? 0, completedPairs: unique.size,
        complete, locked, invalid, updatedAt: this.recorded && job?.finishedAt ? job.finishedAt : new Date(Math.max(...group.shards.map(shard => shard.mtime))).toISOString(),
        shards: group.shards.map(shard => ({ index: shard.manifest.shard,
          completed: shard.pairs.length, expected: Math.ceil(((m.decks?.count ?? 0) - shard.manifest.shard) / m.shards),
          updatedAt: new Date(shard.mtime).toISOString() })),
        mean: visible ? (job?.mean ?? mean(pairs.map(pair => pair.cand.score - pair.base.score))) : null,
        ci: visible && complete ? job?.ci ?? null : null,
        alpha: visible && complete ? job?.alpha ?? null : null,
      };
      runs.push(summary);
      this.runs.set(group.id, { ...summary, pairs: visible ? pairs : [], manifest: {
        rulesVersion: m.rulesVersion, candidateHash: m.candidateHash, baselineHash: m.baselineHash,
        sourceHash: m.source?.filesHash, seed: m.decks?.seed, startIndex: m.decks?.startIndex,
        role: m.decks?.role, acceptance: m.acceptance,
      }, job: visible ? job ?? null : null });
    }
    const newestWrite = Math.max(Date.parse(state.updatedAt) || 0, Date.parse(heartbeat?.updatedAt) || 0,
      ...(this.recorded ? [] : runs.map(run => Date.parse(run.updatedAt) || 0)));
    const ageMs = Math.max(0, Date.now() - newestWrite);
    return {
      schema: '52-observatory-v1', servedAt: new Date().toISOString(),
      source: { mode: this.recorded ? 'recorded' : 'local', label: this.recorded ? 'Recorded campaign · GitHub 7249fdf' : basename(this.directory),
        updatedAt: new Date(newestWrite || Date.now()).toISOString(), ageMs,
        freshness: this.recorded ? 'recorded' : state.status === 'running' && ageMs > 120000 ? 'quiet' : state.status,
        cadence: 'Checkpoints update after each completed deck pair.' },
      campaign: { id: state.id, status: state.status, phase: state.phase, createdAt: state.createdAt,
        updatedAt: state.updatedAt, config: state.config, spent: state.spent, progress: state.progress,
        stopReason: state.stopReason, champion: state.champion ? { genomeId: state.champion.genomeId,
          validation: state.champion.validation, confirmation: state.champion.confirmation } : null,
        identity: state.identity, generations: state.generations, jobs, events: state.events },
      heartbeat: heartbeat ? { updatedAt: heartbeat.updatedAt, storageBytes: heartbeat.storageBytes,
        wallClockMs: heartbeat.wallClockMs, process: heartbeat.process } : null,
      runs, warnings,
    };
  }

  async detail(id) {
    await this.snapshot();
    const run = this.runs.get(id);
    if (!run) return null;
    const pairs = run.pairs;
    return { ...run,
      base: armSummary(pairs, 'base'), candidate: armSummary(pairs, 'cand'),
      wins: pairs.filter(pair => pair.cand.score > pair.base.score).length,
      ties: pairs.filter(pair => pair.cand.score === pair.base.score).length,
      losses: pairs.filter(pair => pair.cand.score < pair.base.score).length,
      pairs: pairs.map(pair => ({ index: pair.index, deckHash: pair.deckHash,
        delta: pair.cand.score - pair.base.score,
        base: { ...pair.base, decisionMs: undefined }, cand: { ...pair.cand, decisionMs: undefined } })),
    };
  }
}
