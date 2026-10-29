import { fork, type ChildProcess, execFileSync } from 'node:child_process';
import { cpus, freemem, totalmem, platform, availableParallelism } from 'node:os';
import { statfsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { Store, type Settings } from './store';
import { propose, methods } from './search';
import { describe, paired, gate } from './stats';
import type { Pair } from './engine';

interface Slot { process: ChildProcess; job?: { experiment: string; index: number; started: number }; rss: number; readyAt: number }
export class Controller {
  status = 'STOPPED'; slots: Slot[] = []; timer?: ReturnType<typeof setInterval>;
  started = 0; activeMs = 0; runStart = 0; games = 0; lastError: string | null = null; temperature: number | null = null;
  cpuPercent = 0; lastSystem = this.cpuSnapshot(); lastResources = 0; lastBackup = 0; lastCheckpoint = 0;
  closing = false;
  constructor(public store: Store, public workerPath: string) {}
  cpuSnapshot() { const all = cpus(); return { idle: all.reduce((s, c) => s + c.times.idle, 0), total: all.reduce((s, c) => s + Object.values(c.times).reduce((a, b) => a + b, 0), 0) }; }
  configure(input: Partial<Settings>) {      if (this.status === 'RUNNING' || this.slots.some(s => s.job)) throw new Error('Pause and wait for active games before changing resource limits');
    const s = { ...this.store.settings(), ...input };
    const finite = (x: number, lo: number, hi: number, integer = false) => Number.isFinite(x) && x >= lo && x <= hi && (!integer || Number.isInteger(x));
    if (!finite(s.workers, 1, Math.min(64, availableParallelism()), true) || !finite(s.cpuTarget, 5, 100) || !finite(s.ramMB, 512, Math.floor(totalmem() / 1048576), true) || !finite(s.storageMB, 64, 1000000) || !finite(s.maxTemperature, 40, 110) || !finite(s.experimentSeconds, 5, 604800) || !finite(s.runMinutes, 0, 525600) || !finite(s.checkpointSeconds, 1, 3600) || typeof s.lowPower !== 'boolean' || typeof s.autoResume !== 'boolean') throw new Error('Invalid resource settings');
    this.store.set('settings', s); this.store.event('SETTINGS', JSON.stringify(s));
    for (const slot of this.slots) slot.process.kill(); this.slots = [];
    return s;
  }
  control(action: string) {
    if (action === 'start' || action === 'resume') {
      if (!this.store.campaigns().some(c => c.enabled)) this.store.createCampaign();
      this.status = 'RUNNING'; this.store.set('wasRunning', true);
      if (!this.started) this.started = performance.now();
      this.runStart = performance.now();
      if (!this.timer) this.timer = setInterval(() => { try { this.tick(); } catch (e) { this.fail(e); } }, 150);
    } else if (action === 'pause') { this.status = 'PAUSED'; this.store.set('wasRunning', false); }
    else if (action === 'stop') { this.status = this.slots.some(s => s.job) ? 'STOPPING' : 'STOPPED'; this.store.set('wasRunning', false); }
    else if (action === 'cancel') {
      const active = this.store.experiments().filter(e => e.status === 'RUNNING');
      for (const e of active) this.cancel(e.id, 'CANCELLED', 'User stopped current experiment');
    } else throw new Error('Unknown control');
    this.store.event('CONTROL', `${action}: ${this.status}; in-flight paired game checkpoints finish on pause/stop`);
    this.tick(); return this.status;
  }
  restart(id: string) {
    const e = this.store.experiment(id);
    if (!['FAILED', 'CANCELLED', 'INTERRUPTED'].includes(e.status)) throw new Error('Only failed/cancelled experiments can restart');
    // Restart retains frozen candidate/dataset and games: continuation, not a second final test.
    this.store.finish(id, 'QUEUED'); this.store.event('RETRY', 'Resume missing paired games only; dataset and preregistration unchanged', id);
  }
  cancel(id: string, status: string, reason: string) {
    this.store.finish(id, status, null, reason);
    for (const slot of this.slots.filter(s => s.job?.experiment === id)) { slot.job = undefined; slot.process.kill(); }
  }
  fail(e: unknown) { this.lastError = e instanceof Error ? e.message : String(e); this.status = 'PAUSED'; this.store.event('ERROR', this.lastError); }
  fillQueue() {
    const campaigns = this.store.campaigns().filter(c => c.enabled);
    for (const campaign of campaigns) {
      const pending = this.store.db.prepare("SELECT id FROM experiments WHERE campaign=? AND status IN ('RUNNING','QUEUED') LIMIT 1").get(campaign.id);
      if (pending) continue;
      const observations = this.store.observations(campaign.id);
      let candidate;
      for (let tries = 0; tries < 100; tries++) {
        const method = campaign.method === 'portfolio' ? methods[campaign.next % (methods.length - 1)]! : campaign.method;
        candidate = propose(method, campaign.parent, campaign.next++, observations, campaign.seed);
        if (!this.store.seen(campaign.id, candidate)) break;
        candidate = undefined;
      }
      this.store.saveCampaign(campaign);
      if (!candidate) { this.store.event('STAGNATION', 'Region exhausted; campaign paused for review'); campaign.enabled = 0; this.store.saveCampaign(campaign); continue; }
      const recent = observations.slice(-8);
      this.store.event('SCHEDULER', `${candidate.method}: ${recent.length >= 8 && recent.every(o => o.fitness <= 0) ? 'Stagnation detected; portfolio rotates regions/methods rather than expanding failed samples' : 'Explore untested parameter region; exploit conservative fitness (mean minus uncertainty) when evidence exists'}`);
      this.store.enqueue(campaign, candidate);
    }
  }
  spawn(): Slot {
    const s = this.store.settings(), perWorker = Math.max(128, Math.floor((s.ramMB - 192) / s.workers));
    const child = fork(this.workerPath, [], { execArgv: [`--max-old-space-size=${Math.max(96, perWorker - 64)}`], stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true, env: { ...process.env, NODE_OPTIONS: '' } });
    const slot: Slot = { process: child, rss: 0, readyAt: 0 };
    let stderr = '';
    child.stderr?.on('data', x => { stderr = (stderr + String(x)).slice(-4000); });
    child.on('message', (m: any) => {
      const job = slot.job;
      if (!job || m.id !== job.experiment) return;
      slot.rss = Number(m.rss ?? 0); slot.job = undefined;
      const settings = this.store.settings();
      const physicalShare = settings.workers / cpus().length * 100;
      const duty = Math.min(1, settings.cpuTarget / Math.max(1, physicalShare), settings.lowPower ? .5 : 1);
      slot.readyAt = performance.now() + Math.max(0, Number(m.elapsedMs ?? 0) * (1 / duty - 1));
      try {
        if (m.error) { this.cancel(job.experiment, 'FAILED', String(m.error)); return; }
        const e = this.store.experiment(job.experiment);
        if (e.status !== 'RUNNING') return;
        this.store.savePair(e.id, m.pair as Pair); this.games += 2;
        if (this.store.experiment(e.id).completed === e.budget) this.complete(e.id);
      } catch (err) { this.fail(err); }
    });
    child.on('error', err => { this.fail(err); });
    child.on('exit', (code, signal) => {
      this.slots = this.slots.filter(s => s !== slot);
      if (slot.job && !this.closing) {
        const e = this.store.experiment(slot.job.experiment);
        if (e.status === 'RUNNING') this.cancel(e.id, 'FAILED', `Worker exited ${code ?? signal}; ${stderr}; retained all committed pairs. Restart resumes missing pairs.`);
      }
    });
    this.slots.push(slot); return slot;
  }
  complete(id: string) {
    const e = this.store.experiment(id), rows = this.store.pairs(id);
    if (rows.length !== e.budget || rows.some((p, i) => p.index !== i || p.seed !== e.seed)) throw new Error('Incomplete or misaligned experiment');
    const campaign = this.store.campaigns().find(c => c.id === e.campaign)!;
    const base = describe(rows.map(p => p.baseline.result.score)), candidate = describe(rows.map(p => p.candidate.result.score));
    const comparison = paired(rows.map(p => p.baseline.result.score), rows.map(p => p.candidate.result.score), e.alpha);
    const decisionTimes = rows.flatMap(p => p.candidate.decisionMs), latency = describe(decisionTimes);
    const safe = rows.every(p => p.baseline.replayVerified && p.candidate.replayVerified && p.candidate.result.avoidableBusts === 0 && !p.candidate.result.failed);
    const tails = candidate.p10 >= base.p10 - 100 && candidate.below6000 <= base.below6000 + .005;
    let decision = e.stage === 'latency' ? (latency.p95 <= 78 && latency.max <= 150 && safe ? 'LATENCY_PASSED' : 'REJECTED_LATENCY') : gate(comparison, campaign.practical, safe, true);
    if (decision === 'QUALIFIED' && !tails) decision = 'REJECTED_TAIL';
    // Automated champion assignment remains locked until the full requested final guardrails
    // (uncertainty-aware tail/Perfect gates and representative Windows live checks) are implemented.
    if (e.stage === 'final' && decision === 'QUALIFIED') decision = 'MANUAL_RESEARCH_REVIEW_REQUIRED';
    if (e.stage === 'screening' && comparison.mean > 0 && safe) decision = 'DEVELOPMENT_WINNER';
    const result = { baseline: base, candidate, comparison, latency, safe, tails, decision, objective: campaign.objective, runtimeMs: rows.reduce((s, p) => s + p.baseline.elapsedMs + p.candidate.elapsedMs, 0), replayVerified: rows.length * 2, sourceCommit: e.sourceCommit, dataset: e.dataset, seed: e.seed, fixedSample: e.budget, warning: e.stage === 'screening' ? 'Selection evidence only; not confirmation' : 'Untimed simulator results; live path is a separate gate' };
    this.store.transaction(() => {
      this.store.finish(e.id, 'COMPLETED', result);
      if (decision === 'DEVELOPMENT_WINNER') this.store.enqueue(campaign, e.candidate, 'validation');
      else if (e.stage === 'validation' && decision === 'QUALIFIED') this.store.enqueue(campaign, e.candidate, 'latency');
      else if (e.stage === 'latency' && decision === 'LATENCY_PASSED') this.store.enqueue(campaign, e.candidate, 'final');
      // No automatic champion assignment while the documented release/statistical gates remain incomplete.
    });
  }
  resources() {
    const current = this.cpuSnapshot(), delta = current.total - this.lastSystem.total;
    if (delta > 0) this.cpuPercent = 100 * (1 - (current.idle - this.lastSystem.idle) / delta);
    this.lastSystem = current;
    // No made-up thermal values: Windows ACPI provider can be absent or report motherboard rather than CPU temperature.
    if (platform() === 'win32' && performance.now() - this.lastResources > 30000) {
      try { const output = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(Get-CimInstance -Namespace root/wmi -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction Stop | Select-Object -First 1 -ExpandProperty CurrentTemperature)'], { timeout: 2000, encoding: 'utf8', windowsHide: true }); const value = Number(output.trim()) / 10 - 273.15; this.temperature = Number.isFinite(value) && value > 0 && value < 140 ? value : null; } catch { this.temperature = null; }
    }
    this.lastResources = performance.now();
  }
  storageBytes(path = this.store.directory): number { let total = 0; for (const name of readdirSync(path)) { const p = join(path, name), s = statSync(p); total += s.isDirectory() ? this.storageBytes(p) : s.size; } return total; }
  tick() {
    const now = performance.now(), s = this.store.settings();
    if (now - this.lastResources > 2000) this.resources();
    if (now - this.lastCheckpoint > s.checkpointSeconds * 1000) { this.store.checkpoint(); this.lastCheckpoint = now; }
    if (now - this.lastBackup > 900000) { this.lastBackup = now; void this.store.backup().catch(e => this.fail(e)); }
    if (this.status === 'STOPPING' && !this.slots.some(x => x.job)) this.status = 'STOPPED';
    if (this.status !== 'RUNNING' || this.closing) return;
    const memory = process.memoryUsage().rss + this.slots.reduce((n, x) => n + x.rss, 0);
    const disk = statfsSync(this.store.directory);
    if (memory > s.ramMB * 1048576 || process.availableMemory() < 128 * 1048576 || disk.bavail * disk.bsize < 64 * 1048576 || (this.temperature !== null && this.temperature >= s.maxTemperature)) { this.fail(new Error(`Resource safety pause: sampled research RSS=${Math.round(memory / 1048576)}MB/${s.ramMB}MB; OS available=${Math.round(process.availableMemory() / 1048576)}MB; free disk=${Math.round(disk.bavail * disk.bsize / 1048576)}MB; thermal=${this.temperature ?? 'unavailable'}; active games retained`)); return; }
    if (this.storageBytes() > s.storageMB * 1048576) { this.fail(new Error('Storage budget reached')); return; }
    if (s.runMinutes && now - this.runStart >= s.runMinutes * 60000) { this.control('stop'); return; }
    for (const slot of this.slots) if (slot.job && now - slot.job.started > s.experimentSeconds * 1000) this.cancel(slot.job.experiment, 'FAILED', 'Worker timeout exceeded; incomplete pair discarded, committed pairs retained');
    // Recover a crash after the last committed pair but before atomic classification/scheduling.
    for (const e of this.store.experiments().filter(e => e.status === 'RUNNING' && e.completed === e.budget)) this.complete(e.id);
    this.fillQueue();
    while (this.slots.length < s.workers) this.spawn();
    for (const slot of this.slots) {
      if (slot.job || slot.readyAt > now || this.cpuPercent > Math.min(100, s.cpuTarget + 10)) continue;
      let experiment = this.store.experiments().filter(e => e.status === 'RUNNING').find(e => e.completed + this.slots.filter(s => s.job?.experiment === e.id).length < e.budget);
      if (!experiment) { experiment = this.store.next(); if (experiment) { this.store.start(experiment.id); experiment = this.store.experiment(experiment.id); if (experiment.completed === experiment.budget) { this.complete(experiment.id); continue; } } }
      if (!experiment) continue;
      const used = this.store.indices(experiment.id);
      for (const busy of this.slots) if (busy.job?.experiment === experiment.id) used.add(busy.job.index);
      let index = 0; while (used.has(index)) index++;
      if (index >= experiment.budget) continue;
      slot.job = { experiment: experiment.id, index, started: now };
      slot.process.send({ id: experiment.id, candidate: experiment.candidate, seed: experiment.seed, index, live: experiment.stage === 'latency' });
    }
  }
  snapshot() {
    const experiments = this.store.experiments(), elapsedSeconds = this.started ? (performance.now() - this.started) / 1000 : 0;
    return { status: this.status, settings: this.store.settings(), campaigns: this.store.campaigns(), experiments: experiments.map(e => e.stage === 'final' && e.status !== 'COMPLETED' ? { ...e, result: null } : e), champion: this.store.champion(), events: this.store.events(), metrics: { pairedGames: Number(this.store.db.prepare('SELECT COUNT(*) AS n FROM games').get()!.n), gamesPerSecond: elapsedSeconds ? this.games / elapsedSeconds : 0, elapsedSeconds, cpuPercent: this.cpuPercent, processRamMB: process.memoryUsage().rss / 1048576 + this.slots.reduce((s, x) => s + x.rss / 1048576, 0), systemUsedRamMB: (totalmem() - freemem()) / 1048576, totalRamMB: totalmem() / 1048576, temperature: this.temperature, temperatureSource: this.temperature === null ? 'Unavailable' : 'ACPI thermal zone (not guaranteed CPU die)', storageMB: this.storageBytes() / 1048576, workers: this.slots.length, activeWorkers: this.slots.filter(s => s.job).length, logicalCpus: cpus().length, cpuModel: cpus()[0]?.model, platform: platform(), lastCheckpoint: this.store.get('lastCheckpoint') ?? null, lastError: this.lastError }, limitations: ['CPU target is best effort, measured system-wide; RSS is sampled after each pair, heap caps do not guarantee RSS cap.', 'Thermal/GPU provider is optional; no GPU acceleration implemented.', 'Objectives are campaign labels; current promotion always uses mean score with tail/latency constraints.', 'Training/RL and untrusted code execution are not enabled. No production write/deploy path exists.'] };
  }
  async close() { this.closing = true; if (this.timer) clearInterval(this.timer); for (const s of this.slots) { s.job = undefined; s.process.kill(); } this.slots = []; this.store.db.exec("UPDATE experiments SET status='QUEUED' WHERE status='RUNNING'"); await this.store.backup(); this.store.close(); }
}
