/**
 * END-TO-END: does game history survive relaunches in the REAL app? Real launcher (`npm run app`), real Chrome with
 * PERSISTENT on-disk profiles (actual browser storage, not mocks), real IndexedDB, real disk history store – all in
 * ISOLATED temporary directories (never the user's own profile or history folder).
 *
 *   npm install --no-save playwright         # once (not an app dependency)
 *   npx tsx scripts/historyE2E.ts [--chrome "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
 *
 * Writes docs/history-persistence/e2e-<host>.json. Exit code 1 on any failed check. Needs port 5173 free.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir, type, release, cpus } from 'node:os';
import { join } from 'node:path';
import type { BrowserContext, Page } from 'playwright';

const { chromium } = await import('playwright').catch(() => {
  console.error('playwright is not installed – run: npm install --no-save --no-audit --no-fund playwright');
  process.exit(2);
});

const arg = (k: string, d: string) => (process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1]! : d);
const CHROME = arg('chrome', process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '');
const URL_ = 'http://localhost:5173/';
const work = mkdtempSync(join(tmpdir(), '21-history-e2e-'));
const dir = (name: string) => {
  const d = join(work, name);
  mkdirSync(d, { recursive: true });
  return d;
};
const decks = JSON.parse(readFileSync('maze/decks/dev-400.json', 'utf8')).decks as { ranks: number[] }[];
const keyOf = (r: number) => (r === 0 ? 'a' : r === 9 ? 't' : String(r + 1));

const results: { check: string; ok: boolean; detail?: string }[] = [];
const check = (ok: boolean, what: string, detail?: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${detail ? ` – ${detail}` : ''}`);
  results.push({ check: what, ok, ...(detail ? { detail } : {}) });
};

// ---- server (the real launcher) ----------------------------------------------------------------------------------
let server: ChildProcess | null = null;
async function startServer(historyDir: string): Promise<void> {
  server = spawn(process.execPath, ['scripts/launchApp.mjs', '--no-open'], { env: { ...process.env, TWENTYONE_HISTORY_DIR: historyDir, VITE_CONFIG_NATIVE_IGNORE_WARNING: 'true' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  server.stdout!.on('data', (b: Buffer) => (out += b.toString()));
  server.stderr!.on('data', (b: Buffer) => (out += b.toString()));
  for (let i = 0; i < 160 && !out.includes('History on disk:'); i++) await sleep(250);
  if (!out.includes('History on disk:')) throw new Error(`launcher did not start:\n${out}`);
}
async function stopServer(): Promise<void> {
  if (!server) return;
  const s = server;
  server = null;
  const exited = new Promise((r) => s.once('exit', r));
  s.kill('SIGINT');
  await Promise.race([exited, sleep(5000)]);
  for (let i = 0; i < 40; i++) {
    try {
      await fetch(`${URL_}__history/status`, { signal: AbortSignal.timeout(300) });
      await sleep(150);
    } catch {
      return; // port closed
    }
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---- browser (persistent on-disk profiles) -----------------------------------------------------------------------
const pageErrors: string[] = [];
async function open(profile: string, initScript?: string): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await chromium.launchPersistentContext(profile, { ...(CHROME ? { executablePath: CHROME } : {}), acceptDownloads: true, downloadsPath: dir('downloads') });
  if (initScript) await ctx.addInitScript(initScript);
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  await page.goto(URL_);
  await page.waitForSelector('[aria-label$="cards left"]');
  return { ctx, page };
}
const left = async (page: Page) => Number((await page.locator('[aria-label$="cards left"]').first().getAttribute('aria-label'))!.split(' ')[0]);
async function play(page: Page, deck: number[], from: number, n: number): Promise<void> {
  for (let i = from; i < from + n; i++) {
    const before = await left(page);
    await page.keyboard.press(keyOf(deck[i]!));
    await page.waitForFunction((b) => Number(document.querySelector('[aria-label$="cards left"]')!.getAttribute('aria-label')!.split(' ')[0]) === b - 1, before, { timeout: 8000 });
  }
}
async function newGame(page: Page): Promise<void> {
  await page.keyboard.press('Escape'); // hide a result sheet if one is open
  await page.waitForTimeout(150);
  const ng = page.locator('button.ctl--new');
  await ng.click();
  await ng.click();
  await page.waitForFunction(() => document.querySelector('[aria-label$="cards left"]')!.getAttribute('aria-label')!.startsWith('52 '));
}
async function menu(page: Page) {
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Menu' }).click();
  return page.getByRole('dialog', { name: 'Menu' });
}
async function setEngineB(page: Page, on: boolean): Promise<void> {
  const dlg = await menu(page);
  const sw = dlg.getByRole('switch', { name: /Maze knowledge engine/ });
  if (on) await sw.check();
  else await sw.uncheck();
  await page.getByRole('button', { name: 'Close menu' }).click();
}
async function engineB(page: Page): Promise<boolean> {
  const dlg = await menu(page);
  const on = await dlg.getByRole('switch', { name: /Maze knowledge engine/ }).isChecked();
  await page.getByRole('button', { name: 'Close menu' }).click();
  return on;
}
/** Opens History, returns the header text and the stored records (id, outcome, engine) read from the page's IndexedDB. */
async function history(page: Page): Promise<{ header: string; ids: string[]; outcomes: string[]; engines: string[] }> {
  const dlg = await menu(page);
  await dlg.getByRole('button', { name: /^History/ }).click();
  await page.waitForFunction(() => !document.querySelector('.lab__sub')?.textContent?.includes('Reading'), undefined, { timeout: 10000 });
  const header = (await page.locator('.lab__sub').first().innerText()).trim();
  const rows = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open('twentyone-replays');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const all = await new Promise<{ gameId: string; outcome: string; environment: { engineId: string | null } }[]>((res) => {
      const q = db.transaction('replays').objectStore('replays').getAll();
      q.onsuccess = () => res(q.result);
    });
    db.close();
    return all.map((r) => [r.gameId, r.outcome, r.environment?.engineId ?? '?'] as const);
  });
  rows.sort();
  return { header, ids: rows.map((r) => r[0]), outcomes: rows.map((r) => r[1]), engines: rows.map((r) => r[2]) };
}
async function backToPlay(page: Page) {
  await page.goto(URL_);
  await page.waitForSelector('[aria-label$="cards left"]');
}
const chip = async (page: Page) => (await page.locator('.savechip').count()) ? (await page.locator('.savechip').innerText()).trim() : '(none)';
async function waitChip(page: Page, re: RegExp, ms = 8000): Promise<string> {
  const t = Date.now();
  let text = '';
  while (Date.now() - t < ms) {
    text = await chip(page);
    if (re.test(text)) return text;
    await sleep(200);
  }
  return text;
}
const diskGames = (h: string) => readdirSync(join(h, 'games')).filter((f) => f.endsWith('.json')).length;

// =================================================================================================================
const H1 = dir('history-main');
const P1 = dir('profile-main');
const d1 = decks[11]!.ranks;
const d2 = decks[12]!.ranks;
const d3 = decks[13]!.ranks;

try {
  // 1. complete two games through the real launcher + a persistent profile
  await startServer(H1);
  let { ctx, page } = await open(P1);
  await play(page, d1, 0, 52);
  check((await left(page)) === 0, 'game 1 played to the end (52 cards by keyboard)');
  await newGame(page);
  await play(page, d2, 0, 52);
  await page.keyboard.press('Escape'); // hide the result sheet so the indicator is visible
  const savedChip = await waitChip(page, /Saved · on disk/);
  check(/Saved · on disk/.test(savedChip), 'save indicator shows the game saved in the browser AND on disk', savedChip);
  await sleep(1500);
  let h = await history(page);
  check(h.ids.length === 2 && h.outcomes.every((o) => o === 'DECK_COMPLETE') && /^2 games saved/.test(h.header), 'two completed games appear in History', h.header);
  check(diskGames(H1) === 2, 'both games are in the disk history folder', `${diskGames(H1)} files`);
  const ids2 = h.ids.join(',');

  // 2. refresh
  await page.reload();
  await page.waitForSelector('.lab__sub, [aria-label$="cards left"]');
  await backToPlay(page);
  h = await history(page);
  check(h.ids.join(',') === ids2, 'refresh: the same records remain');

  // 3. close and reopen the browser (same persistent profile)
  await ctx.close();
  ({ ctx, page } = await open(P1));
  h = await history(page);
  check(h.ids.join(',') === ids2, 'browser closed and reopened (same profile): the same records remain');

  // 4. stop and restart the app with its normal launcher
  await ctx.close();
  await stopServer();
  await startServer(H1);
  ({ ctx, page } = await open(P1));
  h = await history(page);
  check(h.ids.join(',') === ids2, 'app stopped and restarted with "npm run app": the same records remain');

  // 5. change engine, new game, leave it unfinished
  await backToPlay(page);
  await setEngineB(page, true);
  await newGame(page);
  await play(page, d3, 0, 10);
  await sleep(1500);
  h = await history(page);
  const engines = new Set(h.engines);
  check(h.ids.length === 3 && h.ids.join(',').includes(ids2.split(',')[0]!) && h.outcomes.includes('IN_PROGRESS'), 'engine A → B and a new game: earlier history kept, new unfinished game recorded', h.outcomes.join(' '));
  check(engines.size === 2, 'records name the engine that actually played (A and B)', [...engines].join(' | '));
  const ids3 = h.ids.join(',');
  await ctx.close();
  await stopServer();

  // 6. reopen: the unfinished game is restored on screen
  await startServer(H1);
  ({ ctx, page } = await open(P1));
  check((await left(page)) === 42, 'after a restart the unfinished game is restored on screen (42 cards left)');
  check(await engineB(page), 'engine B is still selected after the restart');
  h = await history(page);
  check(h.ids.join(',') === ids3, 'no duplicate records after restoring the unfinished game', `${h.ids.length} records`);

  // 7. export ("Back up all history")
  const dl = page.waitForEvent('download', { timeout: 10000 });
  await page.getByRole('button', { name: /Back up all history/ }).click();
  const zipPath = join(work, (await dl).suggestedFilename());
  await (await dl).saveAs(zipPath);
  check(/21-replays-.*-3-games\.zip$/.test(zipPath), 'Back up all history produced a ZIP with all 3 games', zipPath.split('/').pop());
  await ctx.close();

  // 8. THE BUG SCENARIO: a brand-new, empty browser profile on the same computer
  const P3 = dir('profile-fresh');
  ({ ctx, page } = await open(P3));
  check((await left(page)) === 42, 'fresh empty profile: the unfinished game is restored from the disk copy');
  h = await history(page);
  check(h.ids.join(',') === ids3, 'fresh empty profile: all 3 games are back (from disk)', h.header);
  await ctx.close();
  await stopServer();

  // 9. import into a SEPARATE test profile with its own empty history folder, twice
  const H2 = dir('history-import');
  const P2 = dir('profile-import');
  await startServer(H2);
  ({ ctx, page } = await open(P2));
  h = await history(page);
  check(h.ids.length === 0, 'separate test profile starts empty');
  await page.locator('input[type=file]').setInputFiles(zipPath);
  await page.locator('.hstore__ok').waitFor({ timeout: 10000 });
  const note1 = await page.locator('.hstore__ok').innerText();
  check(/Restored 3 new games/.test(note1), 'import 1: 3 games restored', note1);
  await page.locator('input[type=file]').setInputFiles(zipPath);
  await page.waitForFunction(() => /Restored 0 new games/.test(document.querySelector('.hstore__ok')?.textContent ?? ''), undefined, { timeout: 10000 });
  const note2 = await page.locator('.hstore__ok').innerText();
  check(/Restored 0 new games; 3 games were already here/.test(note2), 'import 2 (same file again): nothing duplicated', note2);
  await backToPlay(page);
  h = await history(page);
  check(h.ids.join(',') === ids3, 'imported profile holds exactly the 3 original game ids');
  check(diskGames(H2) === 3, 'imported games were also written to that profile’s disk folder');
  await ctx.close();
  await stopServer();

  // 10. FAILURES – isolated profile + isolated history folder
  const H4 = dir('history-fail');
  const P4 = dir('profile-fail');
  await startServer(H4);
  ({ ctx, page } = await open(P4));
  await play(page, d1, 0, 52);
  await sleep(1500);
  await ctx.close();
  // 10a. loading fails: the database cannot be opened
  const failOpen = `(() => { const real = IDBFactory.prototype.open; IDBFactory.prototype.open = function (name, v) { if (name !== 'twentyone-replays') return real.call(this, name, v);
      const req = { result: undefined, error: null, onsuccess: null, onerror: null, onblocked: null, onupgradeneeded: null };
      setTimeout(() => { req.error = new DOMException('simulated disk I/O failure', 'UnknownError'); req.onerror && req.onerror(); }, 10); return req; }; })();`;
  ({ ctx, page } = await open(P4, failOpen));
  // (only the on-screen header here: reading IndexedDB from the test would hit the same simulated failure)
  const failMenu = await menu(page);
  await failMenu.getByRole('button', { name: /^History/ }).click();
  await page.waitForFunction(() => /could not be read|games? saved/.test(document.querySelector('.lab__sub')?.textContent ?? ''), undefined, { timeout: 15000 }).catch(() => undefined);
  const failHeader = (await page.locator('.lab__sub').first().innerText()).trim();
  const failText = await page.locator('.lab__error').first().innerText().catch(() => '');
  check(/could not be read/.test(failHeader) && !/^0 games/.test(failHeader), 'load failure is shown as an error, not as "0 games"', `${failHeader} · ${failText}`);
  const diskBtn = page.getByRole('button', { name: 'Show the disk copy' });
  if (await diskBtn.count()) {
    await diskBtn.click();
    await page.waitForTimeout(500);
  }
  const shown = await page.locator('.lab__sub').first().innerText();
  check(/^1 game saved/.test(shown), 'the disk copy can be shown while the browser database is unreadable', shown);
  await ctx.close();
  ({ ctx, page } = await open(P4));
  h = await history(page);
  check(h.ids.length === 1, 'after the load failure the stored game is intact (nothing was overwritten)');
  await ctx.close();
  // 10b. saving fails: every IndexedDB write is refused
  const failPut = `(() => { IDBObjectStore.prototype.put = function () { throw new DOMException('simulated quota exceeded', 'QuotaExceededError'); }; })();`;
  ({ ctx, page } = await open(P4, failPut));
  await newGame(page);
  await play(page, d2, 0, 5);
  const failedChip = await waitChip(page, /Not saved/);
  check(/Not saved/.test(failedChip), 'save failure is visible (never "Saved")', failedChip);
  const dlg = await menu(page);
  await dlg.getByRole('button', { name: /^History/ }).click();
  await page.waitForTimeout(500);
  const dl2 = page.waitForEvent('download', { timeout: 8000 }).catch(() => null);
  await page.getByRole('button', { name: 'Download replay' }).first().click();
  const rescued = await dl2;
  check(rescued !== null, 'the unsaved game can still be downloaded (export offered on failure)', rescued?.suggestedFilename());
  await ctx.close();
  ({ ctx, page } = await open(P4));
  h = await history(page);
  check(h.ids.length >= 1 && h.outcomes.includes('DECK_COMPLETE'), 'after the save failure the earlier game is still stored');
  await ctx.close();
  // 10c. the disk copy fails mid-game (server stopped), then catches up
  ({ ctx, page } = await open(P4));
  await backToPlay(page);
  const before = diskGames(H4);
  await stopServer();
  await play(page, d3, 0, 3);
  const leftBeforeRestart = await left(page);
  const diskFail = await waitChip(page, /disk copy failed/);
  check(/disk copy failed/.test(diskFail), 'disk copy failure is visible while the browser copy is saved', diskFail);
  const reloaded = page.waitForEvent('load', { timeout: 10000 }).catch(() => null); // Vite's dev client reloads the page when its server returns
  await startServer(H4);
  await reloaded;
  await page.waitForSelector('[aria-label$="cards left"]');
  const leftAfter = await left(page);
  check(leftAfter === leftBeforeRestart, 'the page reloaded by the dev server restores the same game', `${leftAfter} cards left (before: ${leftBeforeRestart})`);
  await play(page, d3, 3, 1);
  const caught = await waitChip(page, /on disk/);
  check(/on disk/.test(caught) && diskGames(H4) >= before, 'after the server returns, the next card brings the disk copy up to date', caught);
  await ctx.close();
  await stopServer();

  check(pageErrors.length === 0, `no page errors (${pageErrors.length})`, pageErrors.slice(0, 3).join(' | '));
} catch (error) {
  check(false, 'the end-to-end run completed', error instanceof Error ? error.stack?.slice(0, 600) : String(error));
} finally {
  await stopServer();
}

const failures = results.filter((r) => !r.ok);
const out = { machine: `${type()} ${release()} · ${cpus()[0]?.model.trim()} × ${cpus().length} · Node ${process.version}`, chrome: CHROME || 'playwright chromium', at: new Date().toISOString(), workDir: work, passed: results.length - failures.length, failed: failures.length, results };
mkdirSync('docs/history-persistence', { recursive: true });
const file = `docs/history-persistence/e2e-${hostname().replace(/[^A-Za-z0-9-]/g, '_')}.json`;
writeFileSync(file, JSON.stringify(out, null, 1) + '\n');
console.log(`\n${out.passed} passed, ${out.failed} failed → ${file}`);
process.exit(failures.length ? 1 : 0);
