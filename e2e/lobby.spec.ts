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

test('side tab keeps the board clear and isolates lobby typing from game shortcuts', async ({ page }) => {
  try {
    await login(page, 'demo', 'e2e-demo-password-123');
    await page.goto('/');
    const board = page.locator('.game');
    const pad = page.locator('.pad');
    const tab = page.getByRole('button', { name: 'Open player lobby', exact: true });
    await expect(pad).toBeVisible();
    await expect(page.getByText('Loading your game…', { exact: true })).toHaveCount(0);
    // The account resumes its saved round across browser projects. Start a fresh test round.
    const newGame = page.locator('.ctl--new');
    await newGame.click();
    await expect(newGame).toHaveClass(/is-armed/);
    await newGame.click();
    await expect(newGame).not.toHaveClass(/is-armed/);
    await expect(board.locator('.chip')).toHaveCount(0);
    await expect(board.locator('.lobby')).toHaveCount(0);
    await expect(tab).toHaveAttribute('aria-expanded', 'false');
    const closedBoard = (await board.boundingBox())!;
    const closedTab = (await tab.boundingBox())!;
    const controls = (await page.locator('.controls').boundingBox())!;
    expect(closedBoard.x + closedBoard.width).toBeLessThanOrEqual(closedTab.x + 1);
    expect(controls.y + controls.height).toBeLessThanOrEqual(page.viewportSize()!.height + 1);

    await tab.click();
    const panel = page.getByRole('complementary', { name: 'Player lobby panel' });
    await expect(panel).toBeVisible();
    await expect(page.getByRole('button', { name: 'Close player lobby', exact: true })).toHaveAttribute('aria-expanded', 'true');
    await expect(panel.getByLabel('Public nickname')).toBeVisible();
    // Wait for the cosmetic opening animation before checking the final geometry.
    await expect.poll(async () => panel.evaluate(el => el.getAnimations().length)).toBe(0);
    const openBoard = (await board.boundingBox())!;
    const openPanel = (await panel.boundingBox())!;
    if (page.viewportSize()!.width >= 900) {
      expect(openBoard.x + openBoard.width).toBeLessThanOrEqual(openPanel.x);
      expect(openBoard.y).toBe(closedBoard.y);
      expect(openBoard.height).toBe(closedBoard.height);
    } else {
      expect(openPanel.y).toBeGreaterThanOrEqual(openBoard.y + openBoard.height - 1);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);

    await panel.getByLabel('Public nickname').pressSequentially('7q9h');
    await expect(board.locator('.chip')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(tab).toBeFocused();
    await expect(page.locator('.pad button').first()).toBeEnabled();
    await page.keyboard.press('7');
    await expect(board.locator('.chip')).toHaveCount(1);

    // The menu opens the same drawer without navigating away from the active game.
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await page.getByRole('dialog', { name: 'Menu', exact: true }).getByRole('button', { name: 'Player lobby', exact: false }).click();
    await expect(panel).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
    await panel.getByRole('button', { name: 'Close lobby panel', exact: true }).click();
    await expect(panel).toHaveCount(0);
    await expect(board.locator('.chip')).toHaveCount(1);
  } finally {
    await page.request.post('/api/auth/logout', { headers: { 'X-Requested-With': '52private', origin: 'http://127.0.0.1:3200' } });
  }
});
