import { createServer } from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CampaignReader } from './data.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const publicFiles = new Map([['/', ['index.html', 'text/html']], ['/app.js', ['app.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']], ['/favicon.svg', ['favicon.svg', 'image/svg+xml']]]);

export function createDashboardServer(reader) {
  return createServer(async (request, response) => {
    const json = (status, value) => {
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify(value));
    };
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'");
    const host = request.headers.host ?? '';
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return json(403, { error: 'Local access required.' });
    const origin = `http://${host}`;
    if (request.headers.origin && request.headers.origin !== origin) return json(403, { error: 'Origin rejected.' });
    if (request.method !== 'GET') return json(405, { error: 'This dashboard supports observation through GET requests.' });
    const url = new URL(request.url, origin);
    try {
      if (url.pathname === '/api/snapshot') return json(200, await reader.snapshot());
      if (url.pathname === '/api/run') {
        const detail = await reader.detail(url.searchParams.get('id'));
        return json(detail ? 200 : 404, detail ?? { error: 'Experiment not found.' });
      }
      const asset = publicFiles.get(url.pathname);
      if (!asset) return json(404, { error: 'Page not found.' });
      const body = await readFile(join(here, 'public', asset[0]));
      response.writeHead(200, { 'Content-Type': `${asset[1]}; charset=utf-8`, 'Cache-Control': 'no-cache' });
      response.end(body);
    } catch (error) { json(503, { error: error.message }); }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const option = (key, fallback) => {
    const at = args.indexOf(key);
    if (at < 0) return fallback;
    if (!args[at + 1] || args[at + 1].startsWith('--')) throw new Error(`Missing value for ${key}`);
    return args[at + 1];
  };
  try {
    const directory = await realpath(resolve(option('--campaign', 'lab/runtime/discovery-trial-24h')));
    await stat(join(directory, 'campaign.json'));
    const port = Number(option('--port', '52153'));
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Choose a port between 1024 and 65535.');
    const reader = new CampaignReader(directory, { recorded: args.includes('--recorded') });
    await reader.snapshot();
    const server = createDashboardServer(reader);
    server.on('error', error => { console.error(`Dashboard could not start: ${error.message}`); process.exitCode = 1; });
    server.listen(port, '127.0.0.1', () => console.log(`52 Research Observatory\nhttp://127.0.0.1:${port}\nObserving ${directory}\nRefresh every 3 seconds · completed deck pairs`));
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close());
  } catch (error) { console.error(`Dashboard could not start: ${error.message}`); process.exitCode = 1; }
}
