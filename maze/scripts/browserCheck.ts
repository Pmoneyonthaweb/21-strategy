/**
 * BROWSER APP-PATH CHECK – drives the real app UI (Vite dev server + Chromium via Playwright), no simulator:
 *   default engine = Optimal-8 (A) · manual card entry by keyboard (the recommendation is applied, deck counter moves) ·
 *   per-card UI response (keypress → board updated, includes rendering) · Undo (U) · engine switch to the maze engine (B)
 *   mid-game keeps the game · switch back · reload keeps the saved session · NEW GAME (two taps) resets ·
 *   History view lists the game · "Download replay" produces a JSON file with the cards played.
 *   npx tsx maze/scripts/browserCheck.ts [--cards 30] [--port 5199] [--out maze/results/desktop/browser-<host>.json]
 * Needs the playwright package: `npm install --no-save playwright` (not an app dependency). Windows: run `npx playwright install chromium` once first (or pass --chrome "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"). C is not in the app menu (experimental) – it is covered by
 * maze/scripts/appPath.ts through the same recommender.
 */
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { cpus, hostname, platform, release, totalmem, type } from 'node:os';
// Playwright is not an app dependency: `npm install --no-save playwright` once per checkout (npm ci removes it again)
const { chromium } = await import('playwright').catch(() => {
  console.error('playwright is not installed – run: npm install --no-save --no-audit --no-fund playwright');
  process.exit(2);
});

const arg = (k: string, d: string) => (process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1]! : d);
const port = Number(arg('port', '5199'));
const nCards = Number(arg('cards', '30'));
const url = `http://localhost:${port}/`;
const deck = JSON.parse(readFileSync('maze/decks/dev-400.json', 'utf8')).decks[1].ranks as number[];
const keyOf = (r: number) => (r === 0 ? 'a' : r === 9 ? 't' : String(r + 1));
const fail: string[] = [];
const check = (ok: boolean, what: string) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) fail.push(what); };

const win = platform() === 'win32';
const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', String(port), '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'] });
let ready = false;
vite.stdout.on('data', (b: Buffer) => { if (b.toString().includes('Local')) ready = true; });
const stop = () => { try { vite.kill(); } catch { /* ignore */ } };
process.on('exit', stop);
for (let i = 0; i < 120 && !ready; i++) await new Promise((r) => setTimeout(r, 500));
if (!ready) { console.error('vite dev server did not start'); process.exit(2); }

// --chrome <path> (or env CHROME_PATH) uses an installed Chromium/Chrome instead of Playwright's own download
const exe = process.argv.includes('--chrome') ? arg('chrome', '') : process.env.CHROME_PATH;
const browser = await chromium.launch(exe ? { executablePath: exe } : {});
const ctx = await browser.newContext({ acceptDownloads: true });
const page = await ctx.newPage();
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(url);
const left = async () => Number((await page.locator('[aria-label$="cards left"]').first().getAttribute('aria-label'))!.split(' ')[0]);
const menu = async () => { await page.getByRole('button', { name: 'Menu' }).click(); return page.getByRole('dialog', { name: 'Menu' }); };
const closeMenu = async () => page.getByRole('button', { name: 'Close menu' }).click();
await page.waitForSelector('[aria-label$="cards left"]');

// default engine
let dlg = await menu();
const engineText = await dlg.locator('section.menu__section', { has: page.locator('h3', { hasText: /^Engine$/ }) }).innerText();
const mazeSwitch = dlg.getByRole('switch', { name: /Maze knowledge engine/ });
check(!engineText.includes('maze knowledge') && !(await mazeSwitch.isChecked()), `default engine is Optimal-8 (A): "${engineText.split('\n')[0]}"`);
await closeMenu();

// manual card entry + per-card UI response
const ui: number[] = [];
check((await left()) === 52, 'new game shows 52 cards left');
for (let i = 0; i < nCards; i++) {
  const before = await left();
  const t0 = Date.now();
  await page.keyboard.press(keyOf(deck[i]!));
  await page.waitForFunction((b) => Number(document.querySelector('[aria-label$="cards left"]')!.getAttribute('aria-label')!.split(' ')[0]) === b - 1, before, { timeout: 5000 });
  ui.push(Date.now() - t0);
}
check((await left()) === 52 - nCards, `${nCards} cards entered by keyboard, recommendation applied each time`);

// undo
await page.keyboard.press('u');
await page.waitForTimeout(200);
check((await left()) === 52 - nCards + 1, 'Undo (U) takes back the last card');
await page.keyboard.press(keyOf(deck[nCards - 1]!));
await page.waitForTimeout(300);
check((await left()) === 52 - nCards, 're-entering the card after Undo');

// switch to the maze engine (B) mid-game
dlg = await menu();
await dlg.getByRole('switch', { name: /Maze knowledge engine/ }).check();
await page.waitForTimeout(200);
const mazeText = await dlg.locator('section.menu__section', { has: page.locator('h3', { hasText: /^Engine$/ }) }).innerText();
check(mazeText.includes('maze knowledge') && (await dlg.getByRole('switch', { name: /Maze knowledge engine/ }).isChecked()), 'switch to the maze engine (B)');
await closeMenu();
check((await left()) === 52 - nCards, 'switching the engine keeps the game in progress');
for (let i = nCards; i < nCards + 5; i++) {
  const before = await left();
  const t0 = Date.now();
  await page.keyboard.press(keyOf(deck[i]!));
  await page.waitForFunction((b) => Number(document.querySelector('[aria-label$="cards left"]')!.getAttribute('aria-label')!.split(' ')[0]) === b - 1, before, { timeout: 5000 });
  ui.push(Date.now() - t0);
}
check((await left()) === 52 - nCards - 5, '5 more cards with the maze engine (B)');

// reload keeps the saved session (and the engine choice)
await page.reload();
await page.waitForSelector('[aria-label$="cards left"]');
check((await left()) === 52 - nCards - 5, 'reload restores the saved game');
dlg = await menu();
check(await dlg.getByRole('switch', { name: /Maze knowledge engine/ }).isChecked(), 'reload keeps the engine choice');
await dlg.getByRole('switch', { name: /Maze knowledge engine/ }).uncheck();
await page.waitForTimeout(200);
check(!(await dlg.getByRole('switch', { name: /Maze knowledge engine/ }).isChecked()), 'switch back to Optimal-8 (A)');

// history + replay download (game in progress)
await dlg.getByRole('button', { name: /^History/ }).click();
await page.waitForTimeout(500);
const dl = page.waitForEvent('download', { timeout: 5000 }).catch(() => null);
await page.getByRole('button', { name: 'Download replay' }).first().click();
const d = await dl;
let replayOk = false;
if (d) {
  const p = await d.path();
  const text = p ? readFileSync(p, 'utf8') : '';
  replayOk = text.length > 200 && (text.includes('"cards') || text.includes('"moves') || text.includes('"actions'));
  check(replayOk, `replay download "${d.suggestedFilename()}" (${text.length} bytes) contains the game`);
} else check(false, 'replay download produced a file');

// reset: NEW GAME needs two taps
await page.goto(url); // back to the play view (the History view has its own header; the session is restored)
await page.waitForSelector('[aria-label$="cards left"]');
check((await left()) === 52 - nCards - 5, 'session still intact after visiting History');
const ng = page.locator('button.ctl--new'); // the label changes to "TAP AGAIN TO RESET" after the first tap
await ng.click();
await ng.click();
await page.waitForTimeout(300);
check((await left()) === 52, 'NEW GAME (two taps) resets to 52 cards');
check(errors.length === 0, `no page errors (${errors.length}${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''})`);

await browser.close();
stop();
const sorted = [...ui].sort((a, b) => a - b);
const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))]!;
const result = {
  machine: `${type()} ${release()} · ${cpus()[0]?.model.trim()} × ${cpus().length} · ${(totalmem() / 2 ** 30).toFixed(1)} GiB · Node ${process.version}${win ? '' : ' (NOT Windows)'}`,
  url, cards: ui.length, uiResponseMs: { p50: q(0.5), p95: q(0.95), max: q(1) }, failures: fail, at: new Date().toISOString(),
};
console.log(JSON.stringify(result, null, 1));
const out = arg('out', `maze/results/desktop/browser-${hostname().replace(/[^A-Za-z0-9-]/g, '_')}.json`);
mkdirSync('maze/results/desktop', { recursive: true });
writeFileSync(out, JSON.stringify(result, null, 1) + '\n');
process.exit(fail.length ? 1 : 0);
