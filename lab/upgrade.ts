import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { cpus, totalmem } from 'node:os';
import { fork } from 'node:child_process';
import { Store } from './store';
import { Controller } from './controller';
import { baseline, candidateHash, hash, identity, observation, play, playPair, policySeed, specification } from './engine';
import { paired, gate, finalAlpha, rng } from './stats';
import { confirmation, binaryUpper, pairedBinary } from './confirmation';
import { train, ridge, greedy, type TrainingPlan } from './training';
import { createCompactState } from '../src/engine/compactGame';
import { simulateGame } from '../src/engine/simulator';
import { makeEvalContext } from '../src/engine/boardEvaluator';
import { STRATEGY_WEIGHTS } from '../src/config/strategyWeights';
import { GAME_RULES } from '../src/config/gameRules';
import { propose, actionProbe, chooseFamily } from './search';

const output = resolve(process.env.LAB_VERIFY_DIR ?? 'lab/.verify/upgrade-' + Date.now());
mkdirSync(output, { recursive: true });
const measuredAt = new Date().toISOString(), started = performance.now();
const machine = { platform: process.platform, arch: process.arch, cpu: cpus()[0]?.model, logical: cpus().length, ram: totalmem(), node: process.version };
const results: { name: string; ms: number; details: unknown }[] = [];
async function check(name: string, fn: () => unknown | Promise<unknown>) { const t = performance.now(); const details = await fn(); results.push({ name, ms: performance.now() - t, details: details ?? null }); console.log('PASS', name, Math.round(performance.now() - t) + 'ms'); }
const mode = process.argv[2] ?? 'checks';
const plan: TrainingPlan = { seed: 20261030, games: 10, rollouts: 2, sampleEvery: 6, lambda: 10, iteration: 1, parent: baseline() };
if (mode === 'checks') {
  await check('Development action signatures, exact-default equivalence and exploration floor', () => {
    const a = actionProbe(baseline()), b = actionProbe({ ...baseline(), knobs: { nodes: 8000 } });
    assert.equal(a.signature, b.signature); assert.equal(a.changed, 0);
    for (const i of [0, 5, 10, 15]) assert.equal(chooseFamily(i, []), 'random');
    assert.equal(a.count, 16);
    return { a, b };
  });
  await check('Canonical identity and strict declarative model validation', () => {
    assert.equal(candidateHash({ ...baseline(), knobs: { four: 25, gamma: .9 } }), candidateHash({ ...baseline(), knobs: { gamma: .9, four: 25 } }));
    assert.throws(() => specification({ ...baseline(), weights: [NaN] }));
    assert.equal(candidateHash(baseline()), candidateHash({ ...baseline(), id: 'renamed', knobs: { nodes: 8000 } }));
    assert.throws(() => specification({ ...baseline(), knobs: { seed: 1 } }));
    assert.throws(() => specification({ ...baseline(), evaluator: 'evil' } as never));
    assert.equal(policySeed(0), policySeed(0)); assert.notEqual(policySeed(0), policySeed(1));
  });
  await check('Observation clone excludes private fields; shared prefix cannot reveal future suffix', () => {
    const s = createCompactState(); (s as unknown as Record<string, unknown>).secretSeed = 42;
    const visible = observation(s); assert(!('secretSeed' in visible)); visible.cols[0] = 99; assert.equal(s.cols[0], 0);
    const choose = greedy(baseline()), ctx = makeEvalContext(STRATEGY_WEIGHTS, GAME_RULES);
    const prefix = [0, 1, 2, 3, 4, 5, 6, 7], a = Uint8Array.from([...prefix, 8, 9]), b = Uint8Array.from([...prefix, 9, 8]);
    const decisions = (deck: Uint8Array) => { const trace: unknown[] = []; simulateGame(deck, (state, r) => { const o = observation(state); const move = choose(o, r); trace.push({ r, move, observation: hash(o) }); return move; }, ctx); return trace.slice(0, prefix.length); };
    assert.deepEqual(decisions(a), decisions(b));
    return { trust: 'Supported declarative configs only; trusted worker sees seed, policy receives copied public CompactState. Not hostile-code isolation.' };
  });
  await check('Bootstrap tiny/tied/nonfinite/resolution gates and analytic zero-event bound', () => {
    const base = Array(40).fill(8000) as number[];
    assert.equal(gate(paired([8000, 8000], [8000, 8000]), 0, true, true), 'INCONCLUSIVE');
    assert.equal(gate(paired(base, base.map(x => x + 100)), 20, true, true), 'INCONCLUSIVE');
    assert.equal(gate(paired(base, base.map((x, i) => x + 100 + i), 1e-5), 20, true, true), 'INCONCLUSIVE');
    assert.equal(gate(paired(base, base.map(x => x - 100)), 20, true, true), 'REJECTED_WEAKER');
    assert.throws(() => paired(base, base.map(() => NaN)));
    assert.throws(() => paired(base, base, .05, 1, 0));
    assert(Math.abs(binaryUpper(0, 100, .05) - (1 - .05 ** .01)) < 1e-12);
    assert(pairedBinary(Array(100).fill(true), Array(100).fill(true), .05).lower < 0);
    assert.equal(confirmation([8000, 8000], [8500, 8500], [true, true], [true, true], 20, .025).qualified, false);
    assert(Array.from({ length: 10000 }, (_, i) => finalAlpha(i + 1)).reduce((s, a) => s + a, 0) < .05);
  });
  await check('Bounded null calibration (100 deterministic synthetic trials, not just branches)', () => {
    const random = rng(771), n = 40; let promoted = 0;
    for (let trial = 0; trial < 100; trial++) {
      const a = Array(n).fill(8000) as number[], b = a.map(x => x + (random() < .5 ? -1000 : 1000));
      if (confirmation(a, b, a.map(() => true), a.map(() => true), 20, .025).qualified) promoted++;
    }
    assert.equal(promoted, 0);
    return { trials: 100, falsePromotions: promoted, limitation: 'Sanity calibration of conservative locked design, not a proof of universal coverage or power' };
  });
  await check('Ridge independently derivable fit, folded preprocessing, constants and invalid inputs', () => {
    const x = Array.from({ length: 20 }, (_, i) => [1, i - 10, 7]);
    const fit = ridge(x, x.map(r => 3 + 2 * r[1]!), 1e-8);
    assert(Math.abs(fit.weights[0]! - 3) < 1e-6); assert(Math.abs(fit.weights[1]! - 2) < 1e-6); assert.equal(fit.weights[2], 0);
    assert.throws(() => ridge([[1, NaN]], [1], 1)); assert.throws(() => ridge([[1]], [1], 0));
  });
  await check('Exclusive lease before recovery, transaction fault rollback, frozen confirmation and finite allowance', async () => {
    const path = join(output, 'store'); let s = new Store(path, 'upgrade-check');
    try {
      const c = s.createCampaign({ games: 2, confirmationLimit: 1 }); const e = s.enqueue(c, baseline(), 'final'); s.start(e.id);
      assert.throws(() => new Store(path, 'competing-controller'), /already owns/);
      assert.equal(s.experiment(e.id).status, 'RUNNING');
      assert.throws(() => s.transaction(() => { s.set('fault', true); throw Object.assign(new Error('injected ENOSPC'), { code: 'ENOSPC' }); })); assert.equal(s.get('fault'), undefined);
      assert.throws(() => s.enqueue(c, baseline(), 'final'), /allowance/);
      assert.throws(() => s.enqueue({ ...c, confirmationLimit: 3 }, baseline(), 'final'), /Frozen/);
      const second = s.createCampaign({ games: 2, confirmationLimit: 3 });
      s.enqueue(second, baseline(), 'final'); s.enqueue(second, baseline(), 'final');
      assert.throws(() => s.enqueue(second, baseline(), 'final'), /Global confirmation allowance/);
      const manifest = s.get('preregistration-' + e.id); const spent = s.get('global-final-attempt');
      s.close(); s = new Store(path, 'upgrade-check');
      assert.equal(s.experiment(e.id).status, 'QUEUED'); assert.deepEqual(s.get('preregistration-' + e.id), manifest); assert.equal(s.get('global-final-attempt'), spent);
      assert.equal(s.db.prepare('SELECT retired FROM datasets WHERE id=?').get(e.dataset)!.retired, 1);
      const original = s.experiment(e.id).candidate; s.db.prepare('UPDATE experiments SET candidate=? WHERE id=?').run(JSON.stringify({ ...original, knobs: { four: 25 } }), e.id);
      assert.throws(() => s.start(e.id), /Frozen/);
      s.db.prepare('UPDATE experiments SET candidate=? WHERE id=?').run(JSON.stringify(original), e.id);
      await s.backup(); assert.equal(s.db.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok');
      const restored = new (await import('node:sqlite')).DatabaseSync(join(path, 'backup.sqlite'), { readOnly: true });
      try { assert.equal(restored.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok'); assert.equal(restored.prepare('SELECT COUNT(*) AS n FROM experiments').get()!.n, 3); } finally { restored.close(); }
    } finally { s.close(); }
  });
  await check('Deterministic trained artifact, trajectory split, inference agreement and no holdout leakage', () => {
    const a = train(plan), b = train(plan);
    assert.deepEqual(a, b); assert(a.rows.length > 30);
    assert(!a.candidate.artifact!.validation && !a.candidate.artifact!.searchValidation); assert.notDeepEqual(a.candidate.artifact!.weights, specification(baseline()).model.weights);
    assert(a.report.groups.holdout.every(g => !a.report.groups.train.includes(g)));
    writeFileSync(join(output, 'training.json'), JSON.stringify(a));
    return { candidate: identity(a.candidate), report: a.report };
  });
} else if (mode === 'demo') {
  const training = train({ ...plan, games: 20 }); writeFileSync(join(output, 'training.json'), JSON.stringify(training));
  const store = new Store(join(output, 'demo'), 'upgrade-demonstration');
  const campaign = store.createCampaign({ name: 'Engineering demonstration only', games: 2, validationGames: 30, finalGames: 100, trainingIterations: 0, confirmationLimit: 0 });
  const controller = new Controller(store, resolve('lab/dist/worker.mjs'));
  try {
    for (const c of [propose('coordinate', campaign.parent, 0, [], 52), propose('search', campaign.parent, 1, [], 52), training.candidate]) {
      const e = store.enqueue(campaign, c); store.start(e.id);
      const cpu = process.cpuUsage(), start = performance.now();
      for (let i = 0; i < 2; i++) { const pair = playPair(c, e.seed, i); store.savePair(e.id, pair); assert.throws(() => store.savePair(e.id, pair)); }
      controller.complete(e.id);
      results.push({ name: 'Full replay-verified engineering candidate cycle', ms: performance.now() - start, details: { id: e.id, candidate: identity(c), result: store.experiment(e.id).result, cpu: process.cpuUsage(cpu) } });
      console.log('CYCLE', c.id, store.experiment(e.id).result.decision);
    }
    // Fresh A and B anchor on identical new development decks, separate from historical smoke.
    const anchorSeed = 2026103001;
    const anchors = [0, 1].map(i => ({ index: i, A: play(baseline('streak-full-v2'), anchorSeed, i), B: play(baseline(), anchorSeed, i) }));
    writeFileSync(join(output, 'fresh-anchor.json'), JSON.stringify({ label: '2 new engineering decks, not powered baseline strength evidence', seed: anchorSeed, anchors }));
    const probe = propose('coordinate', campaign.parent, 1, [], 52);
    const f = playPair(probe, anchorSeed, 0); const bFirst = play(baseline(), anchorSeed, 0); const cSecond = play(probe, anchorSeed, 0);
    assert.deepEqual(f.baseline.moves, bFirst.moves); assert.deepEqual(f.candidate.moves, cSecond.moves);
    await store.backup(); writeFileSync(join(output, 'export.json'), JSON.stringify(store.export()));
  } finally { await controller.close(); }
} else if (mode === 'scaling') {
  // Fixed identical workload; fork startup included separately, child task CPU measured.
  for (const workers of [1, 2]) for (let repeat = 0; repeat < 2; repeat++) {
    const t = performance.now(); let next = 0, cpuUs = 0; const traces: unknown[] = [];
    const children = Array.from({ length: workers }, () => fork(resolve('lab/dist/worker.mjs'), [], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], execArgv: ['--max-old-space-size=384'] }));
    try {
      await Promise.all(children.map(child => new Promise<void>((done, reject) => {
        const send = () => { if (next >= 2) return done(); const index = next++; child.send({ id: 'scale', candidate: baseline(), seed: 2026103002, index, live: false }); };
        child.on('message', (m: any) => { if (m.heartbeat) return; if (m.error) return reject(new Error(m.error)); cpuUs += m.cpu.user + m.cpu.system; traces[m.index] = { index: m.index, a: m.pair.baseline.moves, b: m.pair.candidate.moves, scores: [m.pair.baseline.result.score, m.pair.candidate.result.score] }; send(); });
        child.on('error', reject); child.on('exit', code => { if (code) reject(new Error('Worker exited ' + code)); }); send();
      })));
    } finally { children.forEach(child => child.kill()); }
    const wallMs = performance.now() - t;
    results.push({ name: 'Worker scaling engineering workload', ms: wallMs, details: { workers, repeat, pairs: 2, completedTaskCpuUs: cpuUs, pairsPerWallHour: 2 * 3600000 / wallMs, gamesPerCompletedTaskCpuHour: 4 * 3600e6 / cpuUs, traceHash: hash(traces), traces } });
    console.log(JSON.stringify(results.at(-1)));
  }
  assert.equal(new Set(results.map(r => (r.details as { traceHash: string }).traceHash)).size, 1);
} else if (mode === 'scheduler') {
  const s = new Store(join(output, 'scheduler'), 'upgrade-scheduler'); const c = s.createCampaign({ games: 2, trainingIterations: 1, confirmationLimit: 0 });
  const ctl = new Controller(s, resolve('lab/dist/worker.mjs'));
  try {
    // Seed scheduler history using explicitly synthetic development-only summaries; actual worker fits and screens next.
    for (let i = 0; i < 3; i++) { const e = s.enqueue(c, propose('coordinate', c.parent, i, [], 52)); s.finish(e.id, 'COMPLETED', { comparison: { mean: -10, standardError: 20 }, decision: 'SYNTHETIC_SCHEDULER_FIXTURE', runtimeMs: 0 }); }
    ctl.configure({ workers: 1, cpuTarget: 100, runMinutes: 2 }); ctl.control('start');
    const t = Date.now();
    while (!s.experiments().some(e => e.candidate.training && e.status === 'COMPLETED')) {
      if (Date.now() - t > 120000) throw new Error('Training scheduler timeout: ' + ctl.lastError);
      await new Promise(r => setTimeout(r, 200));
    }
    ctl.control('stop');
    while (ctl.slots.some(x => x.job) || ctl.trainingJob) await new Promise(r => setTimeout(r, 150));
    ctl.tick();
    const trained = s.experiments().find(e => e.candidate.training && e.status === 'COMPLETED')!;
    assert(s.db.prepare("SELECT id FROM training WHERE status='COMPLETED'").get());
    assert(trained.result); results.push({ name: 'Real process-backed train -> artifact -> screen -> queue continuation', ms: Date.now() - t, details: { experiment: trained, tasks: s.db.prepare('SELECT * FROM training').all(), snapshot: ctl.snapshot(), fixture: 'Three initial screening summaries are synthetic, explicitly labeled; training and fitted candidate games are real.' } });
  } finally { await ctl.close(); }
} else if (mode === 'latency') {
  const s = new Store(join(output, 'latency'), 'sol-live-check'), ctl = new Controller(s, resolve('lab/dist/worker.mjs'));
  try {
    const c = s.createCampaign({ games: 2, confirmationLimit: 0, trainingIterations: 0 });
    const candidate = train({ ...plan, games: 20 }).candidate;
    const e = s.enqueue(c, candidate, 'latency');
    ctl.configure({ workers: 2, cpuTarget: 100, runMinutes: 2 }); ctl.control('start');
    const start = Date.now(); let maxActive = 0;
    while (s.experiment(e.id).status !== 'COMPLETED') { maxActive = Math.max(maxActive, ctl.slots.filter(x => x.job).length); if (Date.now() - start > 120000 || ctl.status !== 'RUNNING') throw new Error('Latency failed: ' + ctl.lastError); await new Promise(r => setTimeout(r, 50)); }
    ctl.control('stop'); assert.equal(maxActive, 1);
    results.push({ name: 'Isolated process-backed live recommendation path, 3 paired development decks', ms: Date.now() - start, details: { maxActive, experiment: s.experiment(e.id), setupMs: s.pairs(e.id).map(p => p.candidate.setupMs), timeouts: s.pairs(e.id).flatMap(p => p.candidate.decisionMs).filter(x => x > 150).length, limitation: 'Engineering latency on M1 only; no simulated between-card pondering, cold startup separated, not Windows eligibility.' } });
  } finally { await ctl.close(); }
} else if (mode === 'faults') {
  const s = new Store(join(output, 'faults'), 'sol-faults'), ctl = new Controller(s, resolve('lab/dist/worker.mjs'));
  try {
    const c = s.createCampaign({ games: 2, confirmationLimit: 0 }); const e = s.enqueue(c, baseline()); s.start(e.id);
    for (let i = 0; i < 3; i++) ctl.failJob(e.id, 'Injected allocation failure fixture');
    assert.equal(s.experiment(e.id).status, 'QUARANTINED');
    const f = s.enqueue(c, baseline()); s.start(f.id);
    ctl.failJob(f.id, 'Independent replay mismatch fixture'); assert.equal(ctl.status, 'FAILED');
    ctl.status = 'RUNNING'; ctl.runStart = performance.now(); ctl.lastBackup = performance.now();
    ctl.storageBytes = () => 1e15; ctl.tick(); assert.equal(ctl.status, 'RESOURCE_LIMITED');
    await s.backup();
    results.push({ name: 'Bounded allocation retry/quarantine, scorer-integrity pause, simulated disk-budget pause', ms: 0, details: { events: s.events(), limitation: 'Injected errors/counters only; no host disk or memory exhausted.' } });
  } finally { await ctl.close(); }
} else if (mode === 'training-benchmark') {
  for (let i = 0; i < 3; i++) { const t = performance.now(), cpu = process.cpuUsage(); const result = train({ ...plan, games: 20 }); results.push({ name: 'Training benchmark', ms: performance.now() - t, details: { cpu: process.cpuUsage(cpu), hash: candidateHash(result.candidate), modelWeightsHash: hash(result.candidate.artifact!.weights), dataHash: result.report.dataHash, rows: result.rows.length, holdout: result.report.holdout } }); }
} else throw new Error('Unknown upgrade mode');
writeFileSync(join(output, mode + '.json'), JSON.stringify({ measuredAt, machine, durationMs: performance.now() - started, mode, results, output, limitations: ['Bounded engineering samples only; no stronger engine established', 'Windows not executed; automatic promotion locked', 'One-hour/overnight soak not passed by these checks'] }, null, 2));
console.log('REPORT', join(output, mode + '.json'));
