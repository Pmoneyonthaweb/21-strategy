#!/usr/bin/env node
/**
 * THE SUPPORTED WAY TO LAUNCH THE APP:  npm run app   (or double-click launchers/21 Strategy.command / .cmd)
 *
 * Always the same address – http://localhost:5173 – because browser storage belongs to one origin; a different port or
 * host would open an empty history. If the app is already running there it is simply opened again; if something else
 * holds the port, this stops with an explanation instead of moving to another port. The app's local server also keeps
 * the disk copy of the history (server/historyStore.ts), so history survives even a browser whose storage does not.
 *
 *   npm run app                 start (or reuse) the app and open it in the default browser
 *   npm run app -- --no-open    start it without opening a browser
 */
import { spawn } from 'node:child_process';
import { connect } from 'node:net';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const PORT = 5173;
const URL_ = `http://localhost:${PORT}/`;
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const open = !process.argv.includes('--no-open');

async function appRunning() {
  try {
    const res = await fetch(`${URL_}__history/status`, { headers: { 'x-twentyone-history': '1' }, signal: AbortSignal.timeout(1500) });
    const body = await res.json();
    return body?.ok === true ? body : null;
  } catch {
    return null;
  }
}

/** Anything answering on 127.0.0.1 OR ::1 makes the port busy ("localhost" can reach either one). */
function answers(host) {
  return new Promise((resolve) => {
    const sock = connect({ port: PORT, host });
    const done = (v) => (sock.destroy(), resolve(v));
    sock.setTimeout(800, () => done(false));
    sock.once('connect', () => done(true));
    sock.once('error', () => done(false));
  });
}
async function portFree() {
  return !(await answers('127.0.0.1')) && !(await answers('::1'));
}

function openBrowser() {
  if (!open) return;
  const cmd = process.platform === 'darwin' ? ['open', [URL_]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', URL_]] : ['xdg-open', [URL_]];
  spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true }).unref();
}

const running = await appRunning();
if (running) {
  console.log(`21 Strategy is already running at ${URL_}\nHistory on disk: ${running.dir} (${running.games} games)`);
  openBrowser();
  process.exit(0);
}
if (!(await portFree())) {
  console.error(
    `Port ${PORT} is in use by another program, and the app must always use this port (a different port = a different, empty browser history).\n` +
      (process.platform === 'win32' ? `Find it with:  netstat -ano | findstr :${PORT}` : `Find it with:  lsof -nP -iTCP:${PORT} -sTCP:LISTEN`) +
      `\nStop that program (often an old "npm run dev" window), then run "npm run app" again.`,
  );
  process.exit(1);
}

const vite = spawn(process.execPath, [join(root, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(PORT), '--strictPort', '--host', 'localhost'], { cwd: root, stdio: 'inherit' });
vite.on('exit', (code) => process.exit(code ?? 0));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => vite.kill(sig));
let started = false;
for (let i = 0; i < 120 && !started; i++) {
  await new Promise((r) => setTimeout(r, 250));
  const st = await appRunning();
  if (st) {
    started = true;
    console.log(`\n21 Strategy: ${URL_}\nHistory on disk: ${st.dir} (${st.games} games)\nKeep this window open while you play; Ctrl+C stops the app (your history stays).`);
    openBrowser();
  }
}
if (!started) {
  console.error(`The app did not come up at ${URL_} within 30 s – stopping it. Nothing was changed; check the messages above.`);
  vite.kill('SIGTERM');
  process.exit(1);
}
