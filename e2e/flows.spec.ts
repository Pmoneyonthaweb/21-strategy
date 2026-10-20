/**
 * Customer and owner flows in a real browser against the real server (dev stack). Credentials are the dev-seed
 * values set in playwright.config.ts – they exist only in that process.
 */
import { expect, test, type Page } from '@playwright/test';

const OWNER = { username: 'owner', password: 'e2e-owner-password-123' };
const DEMO = { username: 'demo', password: 'e2e-demo-password-123' };
// Public fixture for this local test process only, never a deployment bookmark.
const ADMIN_PATH = '/owner/0123456789abcdef0123456789abcdef';

async function login(page: Page, u: { username: string; password: string }, entry = '/'): Promise<void> {
  await page.goto(entry);
  await page.getByLabel('Username').fill(u.username);
  await page.getByLabel('Password').fill(u.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

/** The demo account is shared by the tests: start every game test from an empty board (NEW GAME needs a second tap). */
async function freshBoard(page: Page): Promise<void> {
  await expect(page.locator('.pad')).toBeVisible();
  if ((await page.locator('.chip').count()) > 0 || (await page.getByText('GAME OVER').count()) > 0) {
    await page.getByRole('button', { name: /NEW GAME|NEW/ }).first().click();
    await page.getByRole('button', { name: /TAP AGAIN TO RESET|SURE\?/ }).first().click();
  }
  await expect(page.getByText('TAP A CARD')).toBeVisible();
}

test.describe('customer', () => {
  test('cannot enter the dashboard even with its bookmark and sees no navigation link', async ({ page }) => {
    await login(page, DEMO);
    await page.getByRole('button', { name: 'Menu' }).click();
    await expect(page.getByRole('button', { name: /Dashboard/ })).toHaveCount(0);
    expect(await (await page.request.get('/api/me')).json()).not.toHaveProperty('adminPath');
    expect((await page.request.get('/admin')).status()).toBe(404);
    await page.goto(ADMIN_PATH);
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
    expect((await page.request.get('/api/admin/accounts')).status()).toBe(403);
  });
  test('logs in, gets a recommendation, sees the countdown, history saves and survives a reload', async ({ page }) => {
    await login(page, DEMO);
    await expect(page.getByRole('timer')).toBeVisible();
    await freshBoard(page);
    // one engine only: no tabs
    await expect(page.getByRole('tab')).toHaveCount(0);
    await page.getByRole('button', { name: /^7 – \d+ left$/ }).click();
    await expect(page.locator('.rec__verb', { hasText: 'PLAY' })).toBeVisible();
    await expect(page.locator('.col.is-rec')).toHaveCount(1);
    await page.getByRole('button', { name: /^Ace – \d+ left$/ }).click();
    await expect(page.locator('.chip')).toHaveCount(2);
    await expect(page.locator('.sp-save--saved')).toHaveText('Saved', { timeout: 20_000 });
    await page.reload();
    await expect(page.locator('.chip')).toHaveCount(2);
    // undo one card, and the keyboard works on desktop
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.locator('.chip')).toHaveCount(1);
    await page.getByRole('button', { name: 'HISTORY' }).click();
    await expect(page.getByRole('heading', { name: 'History' })).toBeVisible();
    await expect(page.getByText('in progress')).toBeVisible();
  });

  test('the response never carries engine internals', async ({ page }) => {
    const bodies: string[] = [];
    page.on('response', async (res) => {
      if (res.url().includes('/api/engine/recommend')) bodies.push(await res.text());
    });
    await login(page, DEMO);
    await freshBoard(page);
    await page.getByRole('button', { name: /^9 – \d+ left$/ }).click();
    await expect(page.locator('.rec__verb')).toBeVisible();
    expect(bodies.length).toBeGreaterThan(0);
    for (const b of bodies) {
      const json = JSON.parse(b) as Record<string, unknown>;
      expect(Object.keys(json).sort()).toEqual(['action', 'busts', 'column', 'holdColumn', 'recovery', 'requestId', 'revision', 'serverNow']);
    }
  });
});

test.describe('owner', () => {
  test('creates a customer in the dashboard, the customer logs in; expiry locks the game', async ({ page, browser }) => {
    await login(page, OWNER, ADMIN_PATH);
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    await page.getByRole('button', { name: '← Play' }).click();
    await page.getByRole('button', { name: 'Menu' }).click();
    await expect(page.getByRole('button', { name: /Dashboard/ })).toHaveCount(0);
    await page.goto(ADMIN_PATH);
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    await page.getByRole('button', { name: 'New account' }).click();
    const username = `e2e${Date.now().toString(36)}`;
    await page.getByLabel('Username').fill(username);
    // pilot form: engines are checkboxes, access is a number of hours that starts at the first login
    await page.getByLabel(/^Regular/).uncheck();
    await page.getByLabel(/^Premium/).check();
    await page.getByLabel(/Hours of access/).fill('24');
    await page.getByRole('button', { name: 'Create account' }).click();
    const code = page.locator('.sp-secret code');
    await expect(code).toBeVisible();
    const password = (await code.textContent())!.trim();
    expect(password.length).toBeGreaterThanOrEqual(16);
    await page.getByRole('button', { name: 'Done – hide it' }).click();
    await expect(page.locator('.sp-secret')).toHaveCount(0);
    await expect(page.getByRole('cell', { name: username })).toBeVisible();

    const ctx = await browser.newContext();
    const customer = await ctx.newPage();
    await login(customer, { username, password });
    await expect(customer.getByRole('timer')).toBeVisible();
    await expect(customer.locator('.sp-engine')).toHaveText('Premium');

    // the owner sets the expiration to the past: the already-open customer tab locks on its next contact
    await page.getByRole('row', { name: new RegExp(username) }).getByRole('button', { name: 'Open' }).click();
    const past = new Date(Date.now() - 60_000);
    const local = new Date(past.getTime() - past.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    await page.locator('input[type="datetime-local"]').fill(local);
    await page.getByRole('button', { name: 'Set expiration' }).click();
    await expect(page.locator('.sp-detail .lab__sub')).toContainText('expired');

    await customer.getByRole('button', { name: /^7 – \d+ left$/ }).click();
    await expect(customer.getByText('Your access has expired.')).toBeVisible({ timeout: 20_000 });
    await expect(customer.getByText('DM us on Instagram to renew.')).toBeVisible();
    await ctx.close();
  });
});
