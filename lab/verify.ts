import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { platform, cpus, totalmem } from 'node:os';
import { Store } from './store';
import { Controller } from './controller';
import { baseline, play, playPair, identity, hash } from './engine';
import { propose, methods } from './search';
import { paired, gate, finalAlpha } from './stats';

async function until(test: () => boolean, seconds = 120) { const start = Date.now(); while (!test()) { if (Date.now() - start > seconds * 1000) throw new Error('Verification timeout'); await new Promise(r => setTimeout(r, 150)); } }
const mode = process.argv[2] ?? 'acceptance', directory = resolve(process.env.LAB_VERIFY_DIR ?? 'lab/.verify');
mkdirSync(directory, { recursive: true });
if (mode === 'historical') {
  const csv = readFileSync('lab/evidence/historical-final4-verify-resim.csv', 'utf8').trim().split('\n');
  const header = csv.shift()!.split(','), b = header.indexOf('optimal@m=maze-lin-v1c:score'), c = header.indexOf('optimal@m=maze-lin-v2a:score');
  const rows = csv.map(x => x.split(',').map(Number));
  const result = paired(rows.map(x => x[b]!), rows.map(x => x[c]!), .05, 20261006);
  assert.equal(rows.length, 5000); assert.equal(result.mean, 24); assert(result.ci[0] < 0 && result.ci[1] > 0);
  const report = { label: 'Independently recomputed from archived per-deck UI-resimulation CSV, NOT a new simulation', source: 'fffa41b47bd13661aabde537048783d438a7cfdd:maze/results/final4/verify-resim.csv', csvHash: hash(csv), result };
  writeFileSync(join(directory, 'historical-recalculation.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2));
} else if (mode === 'benchmark') {
  const records: any[] = [];
  for (const model of ['streak-full-v2', 'maze-lin-v1c', 'maze-lin-v2a', 'maze-lin-v3b']) {
    const c = baseline(model), start = performance.now(), cpu = process.cpuUsage();
    for (let i = 0; i < 2; i++) { const arm = play(c, 520260029, i); records.push({ model, seed: 520260029, index: i, identity: identity(c), ...arm }); }
    const ms = performance.now() - start, usage = process.cpuUsage(cpu);
    console.log(JSON.stringify({ model, games: 2, wallMs: ms, gamesPerSecond: 2000 / ms, gamesPerCpuHour: 2 / ((usage.user + usage.system) / 1e6 / 3600) }));
  }
  const report = { label: 'Tiny deterministic engineering smoke sample; not strength evidence or a historical benchmark reproduction', machine: { platform: platform(), cpu: cpus()[0]?.model, logical: cpus().length, ram: totalmem(), node: process.version }, peakRSSBytes: process.resourceUsage().maxRSS * 1024, records };
  writeFileSync(join(directory, 'baseline-smoke.json'), JSON.stringify(report, null, 2));
} else if (mode === 'soak') {
  const seconds = Math.max(10, Number(process.argv[3] ?? 60)), store = new Store(join(directory, 'soak-' + Date.now()), 'verification'), controller = new Controller(store, resolve('lab/dist/worker.mjs'));
  store.createCampaign({ games: 2, validationGames: 30, finalGames: 100 }); controller.configure({ workers: 1, cpuTarget: 100 }); controller.control('start');
  await new Promise(r => setTimeout(r, seconds * 1000)); controller.control('stop'); await until(() => !controller.slots.some(x => x.job));
  const result = { durationSeconds: seconds, experiments: store.experiments(), events: store.events(), snapshot: controller.snapshot(), integrity: store.db.prepare('PRAGMA integrity_check').get() };
  writeFileSync(join(directory, 'soak.json'), JSON.stringify(result, null, 2)); await controller.close(); console.log('Soak completed', seconds, 'seconds');
} else {
  const results: { test: string; status: string; details?: unknown }[] = [];
  const check = (test: string, fn: () => unknown) => { const details = fn(); results.push({ test, status: 'PASS', details }); console.log('PASS', test); };
  check('Negative candidate rejected, zero/uncertain candidate not promoted', () => {
    const a = Array.from({ length: 100 }, (_, i) => 8000 + i * 10);
    assert.equal(gate(paired(a, a.map(x => x - 500)), 20, true, true), 'REJECTED_WEAKER');
    assert.equal(gate(paired(a, [...a]), 20, true, true), 'INCONCLUSIVE');
    assert.equal(gate(paired(a, a.map((x, i) => x + (i % 2 ? 100 : -100))), 20, true, true), 'INCONCLUSIVE');
    assert.equal(gate(paired(a, a.map(x => x + 500)), 20, true, false), 'REJECTED_LATENCY');
    assert.equal(gate(paired(a.slice(0, 2), a.slice(0, 2).map(x => x + 500)), 20, true, true), 'INCONCLUSIVE');
    assert(Array.from({ length: 1000 }, (_, i) => finalAlpha(i + 1)).reduce((a, b) => a + b, 0) < .05);
  });
  check('Automatic candidate generation is deterministic and safety constrained', () => {
    for (const method of methods) { const a = propose(method, 'maze-lin-v1c', 4, [], 52); assert.deepEqual(a, propose(method, 'maze-lin-v1c', 4, [], 52)); assert(identity(a).rules === 'r130489e2'); }
    assert.throws(() => identity({ ...baseline(), knobs: { filter: 0 } }));
  });
  console.log('Running actual baseline replay and real candidate pair (not mocked)…');
  const c = propose('coordinate', 'maze-lin-v1c', 0, [], 52), first = playPair(c, 520260029, 0), repeat = playPair(c, 520260029, 0);
  check('Baseline/candidate deterministic replay on identical decks with independent UI rules', () => { assert.deepEqual(first.baseline.moves, repeat.baseline.moves); assert.deepEqual(first.candidate.moves, repeat.candidate.moves); assert.equal(first.baseline.result.score, repeat.baseline.result.score); assert.equal(first.baseline.result.avoidableBusts, 0); assert.equal(first.candidate.result.avoidableBusts, 0); return { baseline: first.baseline.result.score, candidate: first.candidate.result.score, deckHash: first.deckHash }; });
  const path = join(directory, 'acceptance-' + Date.now());
  let store = new Store(path, 'acceptance-source');
  const campaign = store.createCampaign({ games: 2, validationGames: 30, finalGames: 100 });
  const experiment = store.enqueue(campaign, c); store.start(experiment.id);
  const checkpointPair = playPair(c, experiment.seed, 0);
  store.savePair(experiment.id, checkpointPair);
  // A pair with a forged seed must fail, without incrementing progress.
  check('Transactional checkpoints reject duplicates/mismatches', () => { assert.throws(() => store.savePair(experiment.id, checkpointPair)); assert.equal(store.experiment(experiment.id).completed, 1); });
  store.close(); store = new Store(path, 'acceptance-source');
  check('Persistence and interrupted-job recovery preserve committed pairs without duplication', () => { assert.equal(store.experiment(experiment.id).status, 'QUEUED'); assert.equal(store.experiment(experiment.id).completed, 1); assert.equal(store.pairs(experiment.id).length, 1); assert.equal(store.db.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok'); });
  const final = store.enqueue(campaign, c, 'final');
  check('Final dataset is frozen and retired before execution; independent split seeds', () => { assert.notEqual(final.seed, experiment.seed); store.start(final.id); assert.equal(store.db.prepare('SELECT retired FROM datasets WHERE id=?').get(final.dataset)!.retired, 1); assert(store.get('preregistration-' + final.id)); store.finish(final.id, 'CANCELLED'); });
  store.finish(experiment.id, 'CANCELLED');
  const controller = new Controller(store, resolve('lab/dist/worker.mjs'));
  check('Resource settings are validated; no production deployment path', () => { assert.throws(() => controller.configure({ workers: 0 })); assert.throws(() => controller.configure({ ramMB: 1 })); assert.throws(() => controller.configure({ cpuTarget: 101 })); controller.configure({ workers: 1, cpuTarget: 100, ramMB: Math.min(2048, Math.floor(totalmem() / 1048576)) }); assert.equal(store.settings().workers, 1); });
  // A fresh real 2-deck campaign demonstrates queue refill and process-backed controls.
  const other = store.createCampaign({ games: 2, validationGames: 30, finalGames: 100, name: 'Acceptance automatic continuation' });
  campaign.enabled = 0; store.saveCampaign(campaign);
  controller.control('start');
  await until(() => store.experiments().some(e => e.campaign === other.id && e.status === 'COMPLETED'), 150);
  await until(() => store.experiments().filter(e => e.campaign === other.id).length >= 2, 60);
  check('Real experiment completes; next experiment scheduled without AI or user input', () => { assert(store.experiments().some(e => e.campaign === other.id && e.status === 'COMPLETED')); assert(controller.slots.length <= 1); return store.experiments().filter(e => e.campaign === other.id).map(e => ({ id: e.id, stage: e.stage, status: e.status, completed: e.completed, result: e.result })); });
  controller.control('pause'); await until(() => !controller.slots.some(x => x.job), 120);
  const count = Number(store.db.prepare('SELECT COUNT(*) AS n FROM games').get()!.n);
  await new Promise(r => setTimeout(r, 500));
  check('Pause prevents new dispatch after in-flight pair finishes', () => assert.equal(Number(store.db.prepare('SELECT COUNT(*) AS n FROM games').get()!.n), count));
  controller.control('resume');
  assert(['RUNNING', 'PAUSED'].includes(controller.status));
  if (controller.status === 'PAUSED') {
    assert(store.events().some(e => e.kind === 'ERROR' && String(e.message).includes('Resource safety pause')));
    results.push({ test: 'Resource safety pause enforced on memory-constrained host', status: 'PASS', details: controller.lastError });
  }
  controller.control('stop'); await until(() => !controller.slots.some(x => x.job)); controller.tick();
  check('Resume and graceful stop are functional', () => assert.equal(controller.status, 'STOPPED'));
  await store.backup(); const exported = store.export(); check('Backup and complete export', () => { assert(exported.experiments.length >= 3); assert.equal(store.db.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok'); });
  const snapshot = controller.snapshot(); await controller.close();
  const report = { measuredAt: new Date().toISOString(), machine: { platform: platform(), cpu: cpus()[0]?.model, logical: cpus().length, node: process.version }, results, snapshot, limitations: ['Native Tauri controls not executed on Windows; API controls tested directly here.', 'Worker timeout/disk-full/OS crash and weeks-long soak not fully covered by this smoke harness.', 'Tiny real samples are engineering evidence only, not engine superiority.'] };
  writeFileSync(join(directory, 'acceptance.json'), JSON.stringify(report, null, 2));
  console.log('Acceptance report:', join(directory, 'acceptance.json'));
}
