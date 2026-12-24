import { expect, test } from '@playwright/test';

/**
 * FINAL accounts/legal smoke.
 *
 * The non-brittle slice of the accounts + legal surface: the public legal
 * pages render the real operator identity (no `[OPERATOR: ...]` placeholder),
 * support is reachable, the landing footer links the three legal pages and no
 * longer promises a checkout that does not exist, and the signed-out upgrade
 * entry point loads without an uncaught error.
 *
 * Identity values come from `PUBLIC_LEGAL_OPERATOR_*` in `.env`, which is the
 * same source the build bakes into the pages.
 */
const IDENTITY = ['Carlos Uzcategui', 'V-28456273-5', 'Av. López Aveledo', 'Maracay'] as const;

test('public legal pages render the operator identity', async ({ page }) => {
  for (const path of ['/privacy', '/terms']) {
    const response = await page.goto(path);
    expect(response?.status(), `${path}: status`).toBe(200);

    const body = page.locator('body');
    for (const value of IDENTITY) {
      await expect(body, `${path}: must show ${value}`).toContainText(value);
    }
    await expect(body, `${path}: unresolved operator placeholder`).not.toContainText('[OPERATOR:');
  }
});

test('support page is reachable', async ({ page }) => {
  const response = await page.goto('/support');
  expect(response?.status(), '/support: status').toBe(200);
  await expect(page.getByRole('heading', { level: 1, name: 'Support' })).toBeVisible();
  await expect(page.locator('a[href^="mailto:"]').first()).toBeVisible();
});

test('landing footer links the legal pages and drops the old billing promise', async ({ page }) => {
  const response = await page.goto('/');
  expect(response?.status(), '/: status').toBe(200);

  const footer = page.locator('footer');
  for (const href of ['/privacy', '/terms', '/support']) {
    await expect(footer.locator(`a[href="${href}"]`), `footer link ${href}`).toBeVisible();
  }
  await expect(page.locator('body')).not.toContainText('Billing opens soon');
});

test('signed-out upgrade entry point loads without an uncaught error', async ({ page }) => {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];

  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    // A failed provider/network request is environmental, not a page defect;
    // the signed-out upgrade sheet may probe an unconfigured account backend.
    if (/Failed to load resource|net::ERR_/i.test(message.text())) return;
    consoleErrors.push(message.text());
  });

  const response = await page.goto('/library?upgrade=llama');
  expect(response?.status(), '/library?upgrade=llama: status').toBe(200);
  await expect(page.locator('.app')).toBeVisible();

  // Give the upgrade query a beat to reach its steady state.
  await page.waitForTimeout(1_000);
  expect(pageErrors, 'uncaught page errors').toEqual([]);
  expect(consoleErrors, 'console errors').toEqual([]);
});
