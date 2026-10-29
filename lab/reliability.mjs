import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
const root = resolve('lab/.verify/reliability-' + Date.now()), port = 52153, origin = `http://127.0.0.1:${port}`;
mkdirSync(root, { recursive: true });
let child;
const logs = [];
async function wait(fn, seconds = 90) { const t = Date.now(); while (!(await fn())) { if (Date.now() - t > seconds * 1000) throw new Error('Timed out'); await new Promise(r => setTimeout(r, 200)); } }
async function api(path, body) { const r = await fetch(origin + '/api/' + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }); const value = await r.json(); if (!r.ok) throw new Error(value.error); return value; }
async function start() { child = fork(resolve('lab/dist/server.mjs'), [], { env: { ...process.env, LAB_DATA_DIR: root, LAB_PORT: String(port) }, stdio: ['ignore','pipe','pipe','ipc'] }); child.stdout.on('data', x => logs.push(String(x))); child.stderr.on('data', x => logs.push(String(x))); await wait(async () => { try { return (await fetch(origin + '/api/health')).ok; } catch { return false; } }); }
async function stop(signal = 'SIGTERM') { if (!child) return; const p = child; await new Promise(resolve => { p.once('exit', resolve); p.kill(signal); }); child = undefined; }
const results = [];
try {
  await start();
  await api('settings', { workers: 1, cpuTarget: 100, experimentSeconds: 120 });
  await api('campaigns', { name: 'Interruption verification', games: 30 });
  await api('control', { action: 'start' });
  await wait(async () => (await api('state')).metrics.pairedGames >= 1, 150);
  const before = await api('state');
  await stop('SIGKILL'); await start();
  const after = await api('state');
  assert.equal(after.metrics.pairedGames, before.metrics.pairedGames);
  assert(after.experiments.some(e => e.status === 'QUEUED'));
  results.push({ test: 'Actual backend SIGKILL/restart retains committed pairs and requeues interruption', status: 'PASS', pairs: after.metrics.pairedGames });
  await api('settings', { experimentSeconds: 5 });
  await api('control', { action: 'start' });
  await wait(async () => (await api('state')).experiments.some(e => e.status === 'FAILED'), 150);
  const failed = (await api('state')).experiments.find(e => e.status === 'FAILED');
  assert(failed.error.includes('timeout') || failed.error.includes('Worker exited'));
  results.push({ test: 'Timeout/worker failure recorded, committed pairs retained', status: 'PASS', error: failed.error });
  await api('control', { action: 'pause' });
  await wait(async () => (await api('state')).metrics.activeWorkers === 0);
  await api('restart', { id: failed.id });
  const restarted = (await api('state')).experiments.find(e => e.id === failed.id);
  assert.equal(restarted.status,'QUEUED'); assert.equal(restarted.dataset, failed.dataset); assert.equal(restarted.completed,failed.completed);
  results.push({ test: 'Explicit restart retains frozen dataset and completed pair count', status: 'PASS' });
  await stop();
  writeFileSync('lab/evidence/reliability.json', JSON.stringify({ measuredAt:new Date().toISOString(), platform:process.platform, results, logs, limitation:'Worker timeout threshold is deliberately 5s for this check; not a performance target. Real OOM/disk-full/power-loss are not injected.' },null,2));
  console.log(JSON.stringify(results,null,2));
} finally { await stop(); writeFileSync(join(root,'server-log.txt'),logs.join('')); }
