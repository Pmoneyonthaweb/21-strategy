import { expect, test, type Page } from '@playwright/test';

async function login(page: Page, username: string, password: string) {
  await page.goto('/');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.locator('.pad')).toBeVisible();
  await page.goto('/lobby');
  await expect(page.locator('.lobby-control').first()).toBeVisible();
}

test('public lobby and two signed-in players share per-game denominations and overlap warnings', async ({ page, browser }) => {
  await page.goto('/lobby');
  await expect(page.getByRole('heading', { name: 'Live player lobby' })).toBeVisible();
  await expect(page.getByText('Sign in to your existing account', { exact: false })).toBeVisible();
  const other = await browser.newContext();
  const player = await other.newPage();
  try {
    await login(page, 'owner', 'e2e-owner-password-123');
    await login(player, 'demo', 'e2e-demo-password-123');
    // Clear any self-reported status left by an earlier test on the shared dev accounts.
    for (const p of [page, player]) {
      const stop = p.getByRole('button', { name: 'Stop All Games', exact: true });
      if (await stop.count()) {
        await stop.click();
        await expect(stop).toHaveCount(0);
      }
    }
    const own52 = page.locator('.lobby-control').filter({ has: page.getByText('52 Card', { exact: true }) });
    await own52.locator('select').selectOption('480');
    await own52.getByRole('button', { name: 'Start Playing', exact: true }).click();
    await expect(own52.getByText('Playing · $4.80', { exact: true })).toBeVisible();
    const blitz = page.locator('.lobby-control').filter({ has: page.getByText('21 Blitz', { exact: true }) });
    await blitz.locator('select').selectOption('1200');
    await blitz.getByRole('button', { name: 'Start Playing', exact: true }).click();
    await expect(blitz.getByText('Playing · $12', { exact: true })).toBeVisible();
    await expect(player.locator('.lobby-player').filter({ hasText: '$4.80' })).toHaveCount(1);
    const other52 = player.locator('.lobby-control').filter({ has: player.getByText('52 Card', { exact: true }) });
    await other52.locator('select').selectOption('480');
    await other52.getByRole('button', { name: 'Start Playing', exact: true }).click();
    await expect(other52.getByRole('button', { name: 'Continue Anyway' })).toBeVisible();
    await other52.getByRole('button', { name: 'Continue Anyway' }).click();
    await expect(other52.getByText('Playing · $4.80', { exact: true })).toBeVisible();
    await own52.getByRole('button', { name: 'Not Playing', exact: true }).click();
    await expect(own52.getByText('Not Playing', { exact: true })).toBeVisible();
    await expect(blitz.getByText('Playing · $12', { exact: true })).toBeVisible();
    expect(await own52.locator('select option').count()).toBe(13);
  } finally {
    // The seeded accounts are shared across desktop/mobile projects. Closing a browser is only a
    // best-effort presence leave, so explicitly revoke both test sessions before the next project.
    const headers = { 'X-Requested-With': '52private', origin: 'http://127.0.0.1:3200' };
    await page.request.post('/api/auth/logout', { headers });
    await player.request.post('/api/auth/logout', { headers });
    await other.close();
  }
});
