import { spawn } from 'node:child_process';
import { mkdirSync, openSync, closeSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const port = Number(process.env.LAB_PORT ?? 52152), origin = `http://127.0.0.1:${port}`;
const directory = resolve(process.env.LAB_DATA_DIR ?? join(root, 'lab/runtime'));
const action = process.argv[2] ?? 'status';
const token = process.env.LAB_TOKEN;
async function api(path, data) {
  const response = await fetch(origin + '/api/' + path, { method: data === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Lab-Token': token } : {}) }, ...(data === undefined ? {} : { body: JSON.stringify(data) }), signal: AbortSignal.timeout(10000) });
  const value = await response.json(); if (!response.ok) throw new Error(value.error ?? response.statusText); return value;
}
try {
  if (action === 'launch') {
    try { const health = await api('health'); console.log(JSON.stringify({ alreadyRunning: true, health, origin }, null, 2)); }
    catch {
      if (!existsSync(join(root, 'lab/dist/server.mjs'))) throw new Error('Build first: node lab/build.mjs');
      mkdirSync(directory, { recursive: true }); const log = openSync(join(directory, 'controller.log'), 'a');
      const child = spawn(process.execPath, [join(root, 'lab/dist/server.mjs')], { cwd: root, detached: true, stdio: ['ignore', log, log], env: { ...process.env, LAB_DATA_DIR: directory, LAB_PORT: String(port) }, windowsHide: true });
      child.on('error', error => { console.error(error.message); process.exitCode = 1; }); child.unref(); closeSync(log);
      writeFileSync(join(directory, 'launched.json'), JSON.stringify({ pid: child.pid, directory, origin, launched: new Date().toISOString() }));
      let ready = false;
      for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 250)); try { const state = await api('state'); if (state.controller.pid !== child.pid) throw new Error('Another controller answered on this port'); ready = true; break; } catch {} }
      if (!ready) throw new Error('Controller not ready. Inspect ' + join(directory, 'controller.log'));
      console.log(JSON.stringify({ pid: child.pid, directory, origin, status: 'STOPPED unless opt-in autoResume was configured', independentOfBrowser: true }, null, 2));
    }
  } else if (action === 'status') console.log(JSON.stringify(await api('state'), null, 2));
  else if (['start', 'pause', 'stop', 'resume', 'cancel'].includes(action)) console.log(JSON.stringify(await api('control', { action }), null, 2));
  else if (action === 'restart') console.log(JSON.stringify(await api('restart', { id: process.argv[3] }), null, 2));
  else if (action === 'backup') console.log(JSON.stringify(await api('backup', {}), null, 2));
  else if (action === 'shutdown') console.log(JSON.stringify(await api('shutdown', {}), null, 2));
  else if (action === 'settings') console.log(JSON.stringify(await api('settings', JSON.parse(process.argv[3] ?? '{}')), null, 2));
  else if (action === 'preset') console.log(JSON.stringify(await api('preset', { name: process.argv[3] ?? 'Balanced' }), null, 2));
  else if (action === 'campaign') {
    const input = process.argv[3] ? JSON.parse(readFileSync(resolve(process.argv[3]), 'utf8')) : { name: 'Conservative continuous mean-score development', games: 32, validationGames: 256, finalGames: 2048, confirmationLimit: 0, trainingIterations: 2 };
    console.log(JSON.stringify(await api('campaigns', input), null, 2));
  } else if (action === 'export') {
    const path = resolve(process.argv[3] ?? join(directory, 'review-export.json')); mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, JSON.stringify(await api('export'), null, 2)); console.log(path);
  } else if (action === 'campaign-control') console.log(JSON.stringify(await api('campaign-control', { id: process.argv[3], enabled: process.argv[4] === 'enable' }), null, 2));
  else if (action === 'candidate') {
    const e = await api('experiment/' + process.argv[3]); const path = resolve(process.argv[4] ?? join(directory, e.id + '-candidate.json')); mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, JSON.stringify({ candidate: e.candidate, manifest: e.manifest, result: e.result, sourceCommit: e.sourceCommit, warning: 'Review artifact only; not production deployment or proof of superiority' }, null, 2)); console.log(path);
  } else throw new Error('Commands: launch, status, settings JSON, preset [Balanced|Maximum-throughput], campaign [plan.json], campaign-control ID [enable|disable], start, pause, stop, resume, cancel, restart ID, backup, export [path], candidate ID [path], shutdown');
} catch (error) { console.error(error.message); process.exitCode = 1; }
