import { execFile, fork, type ChildProcess } from 'node:child_process';
import { cpus, freemem, totalmem, platform, availableParallelism } from 'node:os';
import { statfsSync, readdirSync, statSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { Store, type Settings } from './store';
import { propose, chooseFamily, actionProbe } from './search';
import { describe, paired, gate } from './stats';
import { confirmation, samplePlan } from './confirmation';
import { baseline, hash, candidateHash, evaluatorVersion } from './engine';
import type { Pair } from './engine';

interface Slot { process: ChildProcess; job?: { experiment: string; index: number; started: number }; rss: number; readyAt: number; heartbeat: number; cpuUs: number }
export class Controller {
  status = 'STOPPED'; slots: Slot[] = []; timer?: ReturnType<typeof setInterval>;
  started = 0; activeMs = 0; runStart = 0; games = 0; lastError: string | null = null; temperature: number | null = null;
  cpuPercent = 0; lastSystem = this.cpuSnapshot(); lastResources = 0; lastBackup = 0; lastCheckpoint = 0;
  closing = false;
  trainingJob?: { process: ChildProcess; id: string; campaign: string; started: number; rss: number; heartbeat: number };
  sessionCpu = process.cpuUsage(); completedWorkerCpuUs = 0; lastPair: string | null = null; lastTick = Date.now();
  workerCpu = new Map<number, number>(); retiredCpuUs = 0; sampling = false; cpuSampleAt: string | null = null;
  recordCpu(pid: number | undefined, cpu: { user: number; system: number } | undefined) { if (pid && cpu && Number.isFinite(cpu.user + cpu.system)) this.workerCpu.set(pid, Math.max(this.workerCpu.get(pid) ?? 0, cpu.user + cpu.system)); }
  sampleProcesses() {
    if (this.sampling || !['darwin', 'linux'].includes(platform())) return;
    const workers = [...this.slots.map(s => s.process.pid), this.trainingJob?.process.pid].filter((p): p is number => !!p);
    if (!workers.length) return;
    this.sampling = true;
    // These owned workers do not spawn descendants. POSIX ps samples CPU even when JS is busy.
    execFile('ps', ['-p', workers.join(','), '-o', 'pid=,rss=,time='], { timeout: 1000 }, (error, stdout) => {
      this.sampling = false; if (error) return;
      for (const line of stdout.trim().split('\n')) {
        const [pidText, rssText, time] = line.trim().split(/\s+/); if (!time) continue;
        const pid = Number(pidText), parts = time.split(':').map(Number);
        const seconds = parts.reduce((n, x) => n * 60 + x, 0);
        if (Number.isFinite(seconds) && (this.slots.some(s => s.process.pid === pid) || this.trainingJob?.process.pid === pid)) this.workerCpu.set(pid, Math.max(this.workerCpu.get(pid) ?? 0, seconds * 1e6));
        const slot = this.slots.find(s => s.process.pid === pid); if (slot) slot.rss = Number(rssText) * 1024;
        if (this.trainingJob?.process.pid === pid) this.trainingJob.rss = Number(rssText) * 1024;
      }
      this.cpuSampleAt = new Date().toISOString();
    });
  }
  heartbeatTimer = setInterval(() => this.store.set('controller-heartbeat', { ...this.store.lease.owner, time: new Date().toISOString(), status: this.status }), 2000);
  constructor(public store: Store, public workerPath: string) {}
  cpuSnapshot() { const all = cpus(); return { idle: all.reduce((s, c) => s + c.times.idle, 0), total: all.reduce((s, c) => s + Object.values(c.times).reduce((a, b) => a + b, 0), 0) }; }
  preset(name: string) {
    if (!['Balanced', 'Maximum-throughput', 'Custom'].includes(name)) throw new Error('Unknown preset');
    if (name === 'Custom') return this.store.settings();
    const maximum = name === 'Maximum-throughput', ram = totalmem() / 1048576;
    return this.configure({ workers: Math.min(availableParallelism(), ram < 12000 ? (maximum ? 2 : 1) : (maximum ? 4 : 2)), cpuTarget: maximum ? 90 : 60, ramMB: Math.floor(Math.min(ram * .4, ram < 12000 ? 2048 : 8192)), lowPower: !maximum, runMinutes: 30, autoResume: false });
  }
  configure(input: Partial<Settings>) {      if (this.status === 'RUNNING' || this.slots.some(s => s.job) || this.trainingJob) throw new Error('Pause and wait for active games before changing resource limits');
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
      if (this.status === 'RUNNING') return this.status;
      this.lastError = null; this.status = 'RUNNING'; this.store.set('wasRunning', true);
      if (!this.started) this.started = performance.now();
      this.runStart = performance.now();
      if (!this.timer) this.timer = setInterval(() => { try { this.tick(); } catch (e) { this.fail(e); } }, 150);
    } else if (action === 'pause') { this.status = 'PAUSED'; this.store.set('wasRunning', false); }
    else if (action === 'stop') { this.status = this.slots.some(s => s.job) || this.trainingJob ? 'STOPPING' : 'STOPPED'; this.store.set('wasRunning', false); }
    else if (action === 'cancel') {
      const active = this.store.experiments().filter(e => e.status === 'RUNNING');
      for (const e of active) this.cancel(e.id, 'CANCELLED', 'User stopped current experiment');
    } else throw new Error('Unknown control');
    this.store.event('CONTROL', `${action}: ${this.status}; in-flight paired game checkpoints finish on pause/stop`);
    this.tick(); return this.status;
  }
  campaignControl(id: string, enabled: boolean) {
    if (this.status === 'RUNNING' || this.slots.some(s => s.job) || this.trainingJob) throw new Error('Pause and drain work before changing campaigns');
    const campaign = this.store.campaigns().find(c => c.id === id); if (!campaign) throw new Error('Unknown campaign');
    campaign.enabled = enabled ? 1 : 0; this.store.saveCampaign(campaign); this.store.event('CAMPAIGN_CONTROL', `${id}: ${enabled ? 'enabled' : 'disabled'}`); return campaign;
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
  fail(e: unknown) { this.lastError = e instanceof Error ? e.message : String(e); this.status = /Resource safety|Storage budget/i.test(this.lastError) ? 'RESOURCE_LIMITED' : /integrity|corrupt|mismatch/i.test(this.lastError) ? 'FAILED' : 'PAUSED'; this.store.event('ERROR', this.lastError); }
  failJob(id: string, reason: string) {
    const retries = (this.store.get<number>('retries-' + id) ?? 0) + 1;
    this.store.set('retries-' + id, retries);
    this.cancel(id, retries <= 2 ? 'QUEUED' : 'QUARANTINED', reason);
    this.store.event(retries <= 2 ? 'TRANSIENT_RETRY' : 'QUARANTINED', `Attempt ${retries}/3: ${reason}`, id);
    if (/replay|scoring bound|corrupt|frozen|mismatch|illegal/i.test(reason)) this.fail(new Error('Evaluator integrity pause: ' + reason));
  }
  queueTraining(campaign: import('./store').Campaign) {
    const tasks = this.store.db.prepare('SELECT * FROM training WHERE campaign=? ORDER BY updated').all(campaign.id);
    if (tasks.some(t => ['QUEUED', 'RUNNING'].includes(String(t.status)))) return true;
    if (tasks.length >= (campaign.trainingIterations ?? 0)) return false;
    const completed = this.store.observations(campaign.id);
    if (completed.length < (tasks.length + 1) * 3) return false;
    const best = completed.filter(o => o.candidate.training && o.fitness > 0).sort((a, b) => b.fitness - a.fitness)[0]?.candidate;
    const iteration = tasks.length + 1, id = hash([campaign.id, 'training', iteration]);
    const plan = { evaluatorVersion, seed: parseInt(hash([campaign.seed, 'training', iteration, campaign.id]).slice(0, 8), 16), games: 20, rollouts: 2, sampleEvery: 6, lambda: 10, iteration, parent: best ?? baseline(campaign.parent) };
    this.store.db.prepare('INSERT INTO training VALUES(?,?,?,?,NULL,NULL,?)').run(id, campaign.id, 'QUEUED', JSON.stringify(plan), new Date().toISOString());
    this.store.event('TRAINING_QUEUED', `Bounded residual-ridge iteration ${iteration}; 20 development trajectories, 2 rollouts/state; reference retained in behavior mixture`);
    return true;
  }
  startTraining() {
    if (this.trainingJob || this.slots.some(s => s.job)) return;
    const task = this.store.db.prepare("SELECT * FROM training WHERE status='QUEUED' ORDER BY updated LIMIT 1").get();
    if (!task) return;
    if (!this.store.campaigns().some(c => c.id === task.campaign && c.enabled)) return;
    const plan = JSON.parse(String(task.payload));
    if (plan.evaluatorVersion !== evaluatorVersion) { this.store.db.prepare("UPDATE training SET status='REVIEW_REQUIRED',error=? WHERE id=?").run('Training evaluator changed; retain artifact/plan and review before rerun', String(task.id)); return; }
    const child = fork(this.workerPath, [], { execArgv: ['--max-old-space-size=384'], stdio: ['ignore', 'ignore', 'pipe', 'ipc'], env: { ...process.env, NODE_OPTIONS: '' } });
    const id = String(task.id);
    this.trainingJob = { process: child, id, campaign: String(task.campaign), started: performance.now(), rss: 0, heartbeat: Date.now() };
    this.store.db.prepare("UPDATE training SET status='RUNNING',updated=? WHERE id=?").run(new Date().toISOString(), id);
    let errorLog = ''; child.stderr?.on('data', x => { errorLog = (errorLog + x).slice(-2000); });
    child.on('message', (m: any) => {
      this.recordCpu(child.pid, m.cumulativeCpu);
      if (m.heartbeat) { if (this.trainingJob?.id === id) { this.trainingJob.rss = m.rss; this.trainingJob.heartbeat = Date.now(); } return; }
      try {
        if (m.error) throw new Error(m.error);
        if (!m.training || m.id !== id) throw new Error('Training IPC mismatch');
        this.completedWorkerCpuUs += Number(m.cpu.user) + Number(m.cpu.system);
        const artifactDir = join(this.store.directory, 'artifacts'); mkdirSync(artifactDir, { recursive: true });
        const path = join(artifactDir, id + '.json'); writeFileSync(path + '.tmp', JSON.stringify(m.training)); renameSync(path + '.tmp', path);
        const campaign = this.store.campaigns().find(c => c.id === task.campaign)!;
        this.store.transaction(() => {
          this.store.db.prepare("UPDATE training SET status='COMPLETED',artifact=?,updated=? WHERE id=?").run(path, new Date().toISOString(), id);
          for (const group of [...m.training.report.groups.train, ...m.training.report.groups.holdout]) {
            const prior = this.store.db.prepare('SELECT role FROM deck_registry WHERE hash=?').get(group);
            if (prior && prior.role !== 'training') throw new Error('Training source deck overlaps evaluation registry');
            this.store.db.prepare('INSERT OR IGNORE INTO deck_registry VALUES(?,?,?)').run(group, id, 'training');
          }
          if (!this.store.seen(campaign.id, m.training.candidate)) this.store.enqueue(campaign, m.training.candidate);
          this.store.event('TRAINED', `Artifact ${path}; held-out RMSE=${m.training.report.holdout.rmse}; not evidence of playing strength`);
        });
      } catch (e) {
        this.store.db.prepare("UPDATE training SET status='FAILED',error=?,updated=? WHERE id=?").run(String(e), new Date().toISOString(), id);
        this.store.event('TRAINING_FAILED', String(e));
      } finally { this.trainingJob = undefined; child.kill(); }
    });
    child.on('exit', () => {
      if (child.pid) { this.retiredCpuUs += this.workerCpu.get(child.pid) ?? 0; this.workerCpu.delete(child.pid); }
      if (this.trainingJob?.id !== id) return;
      this.trainingJob = undefined;
      const retries = (this.store.get<number>('training-retry-' + id) ?? 0) + 1; this.store.set('training-retry-' + id, retries);
      this.store.db.prepare('UPDATE training SET status=?,error=?,updated=? WHERE id=?').run(retries <= 2 ? 'QUEUED' : 'QUARANTINED', 'Worker exit: ' + errorLog, new Date().toISOString(), id);
    });
    child.send({ id, training: plan });
  }
  fillQueue() {
    const campaigns = this.store.campaigns().filter(c => c.enabled);
    for (const campaign of campaigns) {
      const pending = this.store.db.prepare("SELECT id FROM experiments WHERE campaign=? AND status IN ('RUNNING','QUEUED') LIMIT 1").get(campaign.id);
      if (pending) continue;
      if (this.queueTraining(campaign)) continue;
      const observations = this.store.observations(campaign.id);
      let candidate;
      for (let tries = 0; tries < 20; tries++) {
        const method = campaign.method === 'portfolio' ? chooseFamily(campaign.next, observations) : campaign.method;
        candidate = propose(method, campaign.parent, campaign.next++, observations, campaign.seed);
        if (!this.store.seen(campaign.id, candidate)) break;
        candidate = undefined;
      }
      this.store.saveCampaign(campaign);
      if (!candidate) { this.store.event('STAGNATION', 'Region exhausted; campaign paused for review'); campaign.enabled = 0; this.store.saveCampaign(campaign); continue; }
      const recent = observations.slice(-8);
      this.store.event('SCHEDULER', `${candidate.method}: ${recent.length >= 8 && recent.every(o => o.fitness <= 0) ? 'Stagnation detected; portfolio rotates regions/methods rather than expanding failed samples' : 'Explore untested parameter region; exploit conservative fitness (mean minus uncertainty) when evidence exists'}`);
      const probe = actionProbe(candidate), audit = campaign.next % 5 === 0;
      this.store.set('proposal-' + campaign.id + '-' + candidateHash(candidate), { candidate, probe, audit, at: new Date().toISOString(), next: probe.changed === 0 && !audit ? 'APPARENTLY_INACTIVE_SCREENED_OUT' : 'FULL_GAME_SCREEN', reason: 'Development-only probe; 20% deterministic audit floor; no global-equivalence claim' });
      this.store.event('ACTION_PROBE', `${candidate.id}: ${probe.changed}/${probe.count} changed; ${audit ? 'audit full-game screen' : probe.changed ? 'full-game screen' : 'apparently inactive: skip expensive screen'}`);
      if (probe.changed || audit) this.store.enqueue(campaign, candidate);
    }
  }
  spawn(): Slot {
    const s = this.store.settings(), perWorker = Math.max(128, Math.floor((s.ramMB - 192) / s.workers));
    const child = fork(this.workerPath, [], { execArgv: [`--max-old-space-size=${Math.max(96, perWorker - 64)}`], stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true, env: { ...process.env, NODE_OPTIONS: '' } });
    const slot: Slot = { process: child, rss: 0, readyAt: 0, heartbeat: Date.now(), cpuUs: 0 };
    let stderr = '';
    child.stderr?.on('data', x => { stderr = (stderr + String(x)).slice(-4000); });
    child.on('message', (m: any) => {
      this.recordCpu(child.pid, m.cumulativeCpu);
      if (m.heartbeat) { slot.rss = Number(m.rss); slot.heartbeat = Date.now(); return; }
      const job = slot.job;
      if (!job || m.id !== job.experiment || m.index !== job.index) return;
      slot.rss = Number(m.rss ?? 0); slot.job = undefined;
      const settings = this.store.settings();
      const physicalShare = settings.workers / cpus().length * 100;
      const duty = Math.min(1, settings.cpuTarget / Math.max(1, physicalShare), settings.lowPower ? .5 : 1);
      slot.readyAt = performance.now() + Math.max(0, Number(m.elapsedMs ?? 0) * (1 / duty - 1));
      try {
        if (m.error) { this.failJob(job.experiment, String(m.error)); return; }
        const e = this.store.experiment(job.experiment);
        if (e.status !== 'RUNNING') return;
        const cpuUs = Number(m.cpu.user) + Number(m.cpu.system);
        this.completedWorkerCpuUs += cpuUs; slot.cpuUs += cpuUs;
        this.store.savePair(e.id, { ...m.pair, workerCpuUs: cpuUs, workerWallMs: m.elapsedMs } as Pair); this.games += 2; this.lastPair = new Date().toISOString();
        if (this.store.experiment(e.id).completed === e.budget) this.complete(e.id);
      } catch (err) { this.fail(err); }
    });
    child.on('error', err => { this.fail(err); });
    child.on('exit', (code, signal) => {
      if (child.pid) { this.retiredCpuUs += this.workerCpu.get(child.pid) ?? 0; this.workerCpu.delete(child.pid); }
      this.slots = this.slots.filter(s => s !== slot);
      if (slot.job && !this.closing) {
        const e = this.store.experiment(slot.job.experiment);
        if (e.status === 'RUNNING') this.failJob(e.id, `Worker exited ${code ?? signal}; ${stderr}; retained all committed pairs. Restart resumes missing pairs.`);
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
    const latencyByPhase = ['early', 'middle', 'late'].map(phase => { const times = rows.flatMap(p => p.candidate.decisionMs.filter((_, i) => p.candidate.phases?.[i] === phase)); return { phase, n: times.length, summary: times.length ? describe(times) : null, over150ms: times.filter(x => x > 150).length }; });
    const gameplay = (arm: 'baseline' | 'candidate') => Object.fromEntries(['avoidableBusts', 'unavoidableBusts', 'holdsUsed', 'longestStreak', 'chains2', 'chains3', 'chains4', 'ptsStreak'].map(key => [key, rows.reduce((s, p) => s + Number(p[arm].result[key as keyof typeof p.baseline.result]), 0) / rows.length]));
    const safe = rows.every(p => p.baseline.replayVerified && p.candidate.replayVerified && p.candidate.result.avoidableBusts === 0 && !p.candidate.result.failed);
    const tails = candidate.p10 >= base.p10 - 100 && candidate.below6000 <= base.below6000 + .005;
    let decision = e.stage === 'latency' ? (latency.p95 <= 78 && latency.max <= 150 && safe ? 'LATENCY_PASSED' : 'REJECTED_LATENCY') : gate(comparison, campaign.practical, safe, true);
    if (decision === 'QUALIFIED' && !tails) decision = 'REJECTED_TAIL';
    // Automated champion assignment remains locked until the full requested final guardrails
    // (uncertainty-aware tail/Perfect gates and representative Windows live checks) are implemented.
    if (e.stage === 'final' && decision === 'QUALIFIED') decision = 'MANUAL_RESEARCH_REVIEW_REQUIRED';
    if (e.stage === 'screening' && comparison.mean > 0 && safe) decision = 'DEVELOPMENT_WINNER';
    const confirm = e.stage === 'final' ? confirmation(rows.map(p => p.baseline.result.score), rows.map(p => p.candidate.result.score), rows.map(p => p.baseline.result.perfect), rows.map(p => p.candidate.result.perfect), campaign.practical, e.alpha) : null;
    if (confirm) decision = safe ? confirm.decision : 'REJECTED_SAFETY';
    const actionAgreement = rows.reduce((s, p) => s + p.candidate.moves.filter((m, i) => m === p.baseline.moves[i]).length, 0) / rows.reduce((s, p) => s + Math.max(p.candidate.moves.length, p.baseline.moves.length), 0);
    const plan = campaign.practical > 0 ? samplePlan(rows.map(p => p.candidate.result.score - p.baseline.result.score), campaign.practical, e.alpha, campaign.finalGames) : null;
    const result = { latencyByPhase, gameplay: { baseline: gameplay('baseline'), candidate: gameplay('candidate') }, cache: rows.at(-1)?.candidate.cache ?? null, baseline: { ...base, perfectRate: rows.filter(p => p.baseline.result.perfect).length / rows.length }, candidate: { ...candidate, perfectRate: rows.filter(p => p.candidate.result.perfect).length / rows.length }, comparison, confirmation: confirm, samplePlan: plan, actionAgreement, actionAgreementWarning: 'Trajectory agreement only; differing actions change subsequent states, not a global policy-equivalence proof', latency, safe, tails, decision, objective: campaign.objective, completedTaskCpuSeconds: rows.reduce((s, p) => s + ((p as Pair & { workerCpuUs?: number }).workerCpuUs ?? 0), 0) / 1e6, runtimeMs: rows.reduce((s, p) => s + p.baseline.elapsedMs + p.candidate.elapsedMs, 0), replayVerified: rows.length * 2, sourceCommit: e.sourceCommit, dataset: e.dataset, seed: e.seed, fixedSample: e.budget, warning: e.stage === 'screening' ? 'Selection evidence only; not confirmation' : 'Untimed simulator results; live path is a separate gate' };
    this.store.transaction(() => {
      this.store.finish(e.id, 'COMPLETED', result);
      const backlog = this.store.get<any[]>('research-backlog') ?? [];
      backlog.push({ experiment: e.id, candidate: candidateHash(e.candidate), family: e.candidate.method, hypothesis: e.candidate.hypothesis, stage: e.stage, decision, mean: comparison.mean, standardError: comparison.standardError, actionAgreement, cpuSeconds: result.completedTaskCpuSeconds, next: decision === 'DEVELOPMENT_WINNER' ? 'larger development' : decision === 'QUALIFIED' ? 'next frozen gate' : 'retain reference; diversify supported hypotheses', time: new Date().toISOString() });
      this.store.set('research-backlog', backlog.slice(-200));
      if (e.stage === 'screening' && decision === 'DEVELOPMENT_WINNER' && actionAgreement < 1) this.store.enqueue(campaign, e.candidate, 'development');
      else if (e.stage === 'development' && comparison.mean > campaign.practical && safe) this.store.enqueue(campaign, e.candidate, 'validation');
      else if (e.stage === 'validation' && decision === 'QUALIFIED') this.store.enqueue(campaign, e.candidate, 'latency');
      else if (e.stage === 'latency' && decision === 'LATENCY_PASSED') {
        const used = Number(this.store.db.prepare("SELECT COUNT(*) AS n FROM experiments WHERE campaign=? AND stage='final'").get(campaign.id)!.n);
        if (used < (campaign.confirmationLimit ?? 0) && (this.store.get<number>('global-final-attempt') ?? 0) < 3 && this.store.get('campaign-plan-' + campaign.id)) this.store.enqueue(campaign, e.candidate, 'final');
        else this.store.event('CONFIRMATION_EXHAUSTED', 'Development continues; no new final allowance', e.id);
      }
      // No automatic champion assignment while the documented release/statistical gates remain incomplete.
    });
  }
  resources() {
    const current = this.cpuSnapshot(), delta = current.total - this.lastSystem.total;
    if (delta > 0) this.cpuPercent = 100 * (1 - (current.idle - this.lastSystem.idle) / delta);
    this.lastSystem = current;
    this.temperature = null; // No verified CPU-die provider; unrelated ACPI readings are not safety evidence.
    this.sampleProcesses();
    this.lastResources = performance.now();
  }
  storageBytes(path = this.store.directory): number { let total = 0; for (const name of readdirSync(path)) { const p = join(path, name), s = statSync(p); total += s.isDirectory() ? this.storageBytes(p) : s.size; } return total; }
  tick() {
    const now = performance.now(), s = this.store.settings();
    const gap = Date.now() - this.lastTick; this.lastTick = Date.now();
    if (gap > 30000) this.store.event('INTERRUPTION', `Clock gap ${Math.round(gap / 1000)}s; possible sleep/resume or blocked controller. No computation during sleep is claimed.`);
    if (now - this.lastResources > 2000) this.resources();
    if (now - this.lastCheckpoint > s.checkpointSeconds * 1000) { this.store.checkpoint(); this.lastCheckpoint = now; }
    if (now - this.lastBackup > 900000) { this.lastBackup = now; void this.store.backup().catch(e => this.fail(e)); }
    if (this.status === 'STOPPING' && !this.slots.some(x => x.job) && !this.trainingJob) this.status = 'STOPPED';
    if (this.status !== 'RUNNING' || this.closing) return;
    const memory = process.memoryUsage().rss + this.slots.reduce((n, x) => n + x.rss, 0) + (this.trainingJob?.rss ?? 0);
    const disk = statfsSync(this.store.directory);
    if (memory > s.ramMB * 1048576 || process.availableMemory() < 128 * 1048576 || disk.bavail * disk.bsize < 64 * 1048576 || (this.temperature !== null && this.temperature >= s.maxTemperature)) { this.fail(new Error(`Resource safety pause: sampled research RSS=${Math.round(memory / 1048576)}MB/${s.ramMB}MB; OS available=${Math.round(process.availableMemory() / 1048576)}MB; free disk=${Math.round(disk.bavail * disk.bsize / 1048576)}MB; thermal=${this.temperature ?? 'unavailable'}; active games retained`)); return; }
    if (this.storageBytes() > s.storageMB * 1048576) { this.fail(new Error('Storage budget reached')); return; }
    if (s.runMinutes && now - this.runStart >= s.runMinutes * 60000) { this.control('stop'); return; }
    for (const slot of this.slots) if (slot.job && (now - slot.job.started > s.experimentSeconds * 1000 || Date.now() - slot.heartbeat > 15000)) this.failJob(slot.job.experiment, 'Worker timeout/stall exceeded; incomplete pair discarded, committed pairs retained');
    if (this.trainingJob && (now - this.trainingJob.started > s.experimentSeconds * 1000 || Date.now() - this.trainingJob.heartbeat > 15000)) this.trainingJob.process.kill();
    // Recover a crash after the last committed pair but before atomic classification/scheduling.
    for (const e of this.store.experiments().filter(e => e.status === 'RUNNING' && e.completed === e.budget)) this.complete(e.id);
    this.fillQueue();
    // Latency experiments run alone: drain strength workers first and never overlap training.
    const enabled = new Set(this.store.campaigns().filter(c => c.enabled).map(c => c.id));
    const latencyPending = this.store.experiments().some(e => enabled.has(e.campaign) && e.stage === 'latency' && ['QUEUED', 'RUNNING'].includes(e.status));
    if (latencyPending && this.slots.some(slot => slot.job)) return;
    if (!latencyPending) this.startTraining();
    if (this.trainingJob) return; // Serialized training prevents hidden contention with latency/strength work.
    while (this.slots.length < (latencyPending ? 1 : s.workers)) this.spawn();
    for (const slot of this.slots) {
      if (slot.job || slot.readyAt > now || this.cpuPercent > Math.min(100, s.cpuTarget + 10)) continue;
      if (latencyPending && this.slots.some(s => s.job)) break;
      const enabledCampaigns = new Set(this.store.campaigns().filter(c => c.enabled).map(c => c.id));
      let experiment = this.store.experiments().filter(e => enabledCampaigns.has(e.campaign) && e.status === 'RUNNING' && (!latencyPending || e.stage === 'latency')).find(e => e.completed + this.slots.filter(s => s.job?.experiment === e.id).length < e.budget);
      if (!experiment) { experiment = this.store.next(); if (experiment) { this.store.start(experiment.id); experiment = this.store.experiment(experiment.id); if (experiment.completed === experiment.budget) { this.complete(experiment.id); continue; } } }
      if (!experiment) continue;
      const used = this.store.indices(experiment.id);
      for (const busy of this.slots) if (busy.job?.experiment === experiment.id) used.add(busy.job.index);
      let index = 0; while (used.has(index)) index++;
      if (index >= experiment.budget) continue;
      slot.job = { experiment: experiment.id, index, started: now }; slot.heartbeat = Date.now();
      slot.process.send({ id: experiment.id, candidate: experiment.candidate, seed: experiment.seed, index, live: experiment.stage === 'latency' });
    }
  }
  snapshot() {
    const experiments = this.store.experiments(), elapsedSeconds = this.started ? (performance.now() - this.started) / 1000 : 0;
    const completed = experiments.filter(e => e.result), secondsPerPair = completed.length ? completed.reduce((n, e) => n + e.result.runtimeMs, 0) / completed.reduce((n, e) => n + e.budget, 0) / 1000 : null;
    const pendingPairs = experiments.filter(e => ['QUEUED', 'RUNNING'].includes(e.status)).reduce((n, e) => n + e.budget - e.completed, 0);
    const cpu = process.cpuUsage(this.sessionCpu), accountedCpuUs = cpu.user + cpu.system + this.retiredCpuUs + [...this.workerCpu.values()].reduce((s, x) => s + x, 0);
    return { controller: this.store.lease.owner, training: this.store.db.prepare('SELECT id,campaign,status,error,updated,artifact FROM training ORDER BY updated DESC LIMIT 20').all(), bestDevelopment: experiments.filter(e => e.stage === 'screening' && e.result).sort((a, b) => b.result.comparison.mean - a.result.comparison.mean)[0]?.candidate.id ?? null, backlog: this.backlog(), evidenceBacklog: this.store.get('research-backlog') ?? [], status: this.status, settings: this.store.settings(), campaigns: this.store.campaigns(), experiments: experiments.map(e => e.stage === 'final' && e.status !== 'COMPLETED' ? { ...e, result: null } : e), champion: this.store.champion(), events: this.store.events(), metrics: { eta: secondsPerPair === null ? null : { queuedPairs: pendingPairs, minutesRange: [pendingPairs * secondsPerPair / 60 / Math.max(1, this.slots.length), pendingPairs * secondsPerPair / 30], label: 'Rough completed-task estimate; excludes future proposals/training, not a deadline' }, lastPair: this.lastPair ?? this.store.get('lastCheckpoint') ?? null, controllerHeartbeat: this.store.get('controller-heartbeat'), workerHealth: this.slots.map(s => ({ pid: s.process.pid, heartbeat: s.heartbeat, job: s.job, rss: s.rss })), trainingActive: !!this.trainingJob, accountedCpuSeconds: accountedCpuUs / 1e6, gamesPerAccountedCpuHour: accountedCpuUs ? this.games * 3600e6 / accountedCpuUs : 0, cpuAccounting: 'controller exact CPU + owned child cumulative CPU/2s POSIX samples; includes startup/in-flight and sampled interrupted work, but loses unsampled exit tail. Windows: cooperative samples only. Lower-bound accounting, not exact OS job accounting', cpuSampleAt: this.cpuSampleAt, pairsPerWallHour: elapsedSeconds ? this.games / 2 * 3600 / elapsedSeconds : 0, availableMemoryMB: process.availableMemory() / 1048576, freeDiskMB: statfsSync(this.store.directory).bavail * statfsSync(this.store.directory).bsize / 1048576, pairedGames: Number(this.store.db.prepare('SELECT COUNT(*) AS n FROM games').get()!.n), gamesPerSecond: elapsedSeconds ? this.games / elapsedSeconds : 0, elapsedSeconds, cpuPercent: this.cpuPercent, processRamMB: process.memoryUsage().rss / 1048576 + (this.trainingJob?.rss ?? 0) / 1048576 + this.slots.reduce((s, x) => s + x.rss / 1048576, 0), systemUsedRamMB: (totalmem() - freemem()) / 1048576, totalRamMB: totalmem() / 1048576, temperature: this.temperature, temperatureSource: this.temperature === null ? 'Unavailable' : 'ACPI thermal zone (not guaranteed CPU die)', storageMB: this.storageBytes() / 1048576, workers: this.slots.length, activeWorkers: this.slots.filter(s => s.job).length, logicalCpus: cpus().length, cpuModel: cpus()[0]?.model, platform: platform(), lastCheckpoint: this.store.get('lastCheckpoint') ?? null, lastError: this.lastError }, limitations: ['CPU target is best effort, measured system-wide; RSS is sampled after each pair, heap caps do not guarantee RSS cap.', 'Thermal/GPU provider is optional; no GPU acceleration implemented.', 'Mean score is the only selection objective; secondary metrics are diagnostics.', 'Residual ridge training is development-only; no TD/RL or arbitrary code execution. Automatic promotion locked; no production deploy path.'] };
  }
  backlog() { return [{ family: 'value calibration', method: 'training', status: 'implemented bounded residual QR fit', hypothesis: 'Policy-conditional future-value calibration; constants alone may not change actions' }, { family: 'hold/streak/feature shaping', method: 'coordinate', status: 'implemented bounded knobs' }, { family: 'search allocation/endgame reductions', method: 'search', status: 'implemented source algorithms; profile endgame dominant' }, { family: 'new features/TD/RL', status: 'not implemented; require diagnostic evidence' }]; }
  async close() { clearInterval(this.heartbeatTimer); if (this.trainingJob) { this.trainingJob.process.kill(); this.trainingJob = undefined; this.store.db.exec("UPDATE training SET status='QUEUED' WHERE status='RUNNING'"); } this.closing = true; if (this.timer) clearInterval(this.timer); for (const s of this.slots) { s.job = undefined; s.process.kill(); } this.slots = []; this.store.db.exec("UPDATE experiments SET status='QUEUED' WHERE status='RUNNING'"); await this.store.backup(); this.store.close(); }
}
