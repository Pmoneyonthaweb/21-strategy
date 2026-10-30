import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { Store } from './store';
import { Controller } from './controller';
import { registry } from './engine';

const here = fileURLToPath(new URL('.', import.meta.url));
const data = resolve(process.env.LAB_DATA_DIR ?? join(process.env.LOCALAPPDATA ?? join(homedir(), '.local', 'share'), '52ResearchLab'));
// Runtime data is outside source by design; override LAB_DATA_DIR for workspace verification.
mkdirSync(data, { recursive: true });
const metadata = JSON.parse(readFileSync(join(here, 'build.json'), 'utf8'));
const store = new Store(data, metadata.sourceCommit);
const controller = new Controller(store, join(here, 'worker.mjs'));
const port = Number(process.env.LAB_PORT ?? 52152), origin = `http://127.0.0.1:${port}`;
const allowedOrigins = new Set([origin, 'tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost']);
const token = process.env.LAB_TOKEN;
const json = (res: import('node:http').ServerResponse, status: number, value: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(JSON.stringify(value)); };
const server = createServer(async (req, res) => {
  try {
    if (req.headers.host !== `127.0.0.1:${port}`) return json(res, 403, { error: 'Invalid host' });
    const requestOrigin = req.headers.origin;
    if (requestOrigin && !allowedOrigins.has(requestOrigin)) return json(res, 403, { error: 'Foreign origin' });
    if (requestOrigin) { res.setHeader('Access-Control-Allow-Origin', requestOrigin); res.setHeader('Vary', 'Origin'); }
    if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Headers': 'Content-Type, X-Lab-Token', 'Access-Control-Allow-Methods': 'GET,POST' }); return res.end(); }
    const url = new URL(req.url ?? '/', origin);
    if (url.pathname === '/api/health') return json(res, 200, { app: '52 Research Lab', sourceCommit: metadata.sourceCommit, database: 'ok', platform: process.platform, pid: process.pid, sourceHash: metadata.sourceHash });
    if (url.pathname.startsWith('/api/')) {
      if (token && req.headers['x-lab-token'] !== token) return json(res, 403, { error: 'Session token required' });
      if (req.method === 'GET' && url.pathname === '/api/state') return json(res, 200, { ...controller.snapshot(), engines: registry, build: metadata });
      if (req.method === 'GET' && url.pathname === '/api/export') { res.setHeader('Content-Disposition', 'attachment; filename="52-research-export.json"'); return json(res, 200, store.export()); }
      if (req.method === 'GET' && url.pathname.startsWith('/api/experiment/')) {
        const id = url.pathname.split('/').pop()!, experiment = store.experiment(id);
        if (experiment.stage === 'final' && experiment.status !== 'COMPLETED') return json(res, 403, { error: 'Final outcomes locked until fixed sample completes' });
        return json(res, 200, { ...experiment, games: store.pairs(id), manifest: store.db.prepare('SELECT * FROM datasets WHERE id=?').get(experiment.dataset) });
      }
      if (req.method !== 'POST') return json(res, 404, { error: 'Not found' });
      // Reject form posts and remote origins; JSON fetches from external origins require denied preflight.
      if (!(req.headers['content-type'] ?? '').startsWith('application/json')) return json(res, 415, { error: 'JSON required' });
      let bytes = 0, chunks: Buffer[] = [];
      for await (const chunk of req) { bytes += chunk.length; if (bytes > 65536) return json(res, 413, { error: 'Request too large' }); chunks.push(chunk); }
      const input = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      if (url.pathname === '/api/shutdown') { json(res, 200, { stopping: true, message: 'Committed work retained; incomplete pairs/training requeued on restart' }); setTimeout(() => void close(), 20); return; }
      if (url.pathname === '/api/preset') return json(res, 200, controller.preset(String(input.name)));
      if (url.pathname === '/api/control') return json(res, 200, { status: controller.control(input.action) });
      if (url.pathname === '/api/settings') return json(res, 200, controller.configure(input));
      if (url.pathname === '/api/campaign-control') { if (typeof input.enabled !== 'boolean') throw new Error('enabled must be boolean'); return json(res, 200, controller.campaignControl(String(input.id), input.enabled)); }
      if (url.pathname === '/api/campaigns') return json(res, 201, store.createCampaign(input));
      if (url.pathname === '/api/restart') { controller.restart(String(input.id)); return json(res, 200, { ok: true }); }
      if (url.pathname === '/api/rollback') { store.rollback(); return json(res, 200, store.champion()); }
      if (url.pathname === '/api/backup') return json(res, 200, { path: await store.backup() });
      return json(res, 404, { error: 'Not found' });
    }
    const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
    const path = resolve(here, 'ui', relative), uiRoot = resolve(here, 'ui');
    if (!path.startsWith(uiRoot + sep) && path !== join(uiRoot, 'index.html')) return json(res, 403, { error: 'Invalid path' });
    if (!existsSync(path)) return json(res, 404, { error: 'Not found' });
    const types: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
    res.writeHead(200, { 'Content-Type': types[extname(path)] ?? 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' http://127.0.0.1:52152; script-src 'self'; object-src 'none'; frame-ancestors 'self'" }); res.end(readFileSync(path));
  } catch (e) { json(res, 400, { error: e instanceof Error ? e.message : String(e) }); }
});
server.on('error', async err => { console.error(err.message); await controller.close(); process.exitCode = 1; });
server.listen(port, '127.0.0.1', () => {
  console.log(JSON.stringify({ app: '52 Research Lab', url: origin, pid: process.pid, data, sourceCommit: metadata.sourceCommit }));
  if (store.settings().autoResume && store.get('wasRunning')) controller.control('resume');
});
let stopping = false;
async function close() { if (stopping) return; stopping = true; server.close(); await controller.close(); process.exit(0); }
process.on('SIGINT', () => void close()); process.on('SIGTERM', () => void close());
