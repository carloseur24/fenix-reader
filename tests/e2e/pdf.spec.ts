import { expect, test } from '@playwright/test';
import {
  PDF,
  closeReaderSettings,
  idbAll,
  importViaHook,
  openReaderSettings,
} from './helpers';

test('PDF opens at page 7 and resumes there after reload', async ({ page }) => {
  const imported = await importViaHook(page, PDF);
  const bookId = String(imported.id);
  expect(imported.kind).toBe('pdf');

  await page.goto(`/read/${bookId}?e2e=1`);
  await expect(page.locator('canvas.pdf-page__canvas')).toHaveAttribute(
    'aria-label',
    'Page 1 of 40',
    { timeout: 30_000 },
  );

  // The PDF bar is the settings sheet body on a phone.
  await openReaderSettings(page);
  await expect(page.locator('.pdf-bar__page')).toHaveText('Page 1 of 40');
  const input = page.locator('#pdf-page-input');
  await input.fill('7');
  await input.press('Enter');
  await expect(page.locator('.pdf-bar__page')).toHaveText('Page 7 of 40');
  await closeReaderSettings(page);

  await expect(page.locator('canvas.pdf-page__canvas')).toHaveAttribute(
    'aria-label',
    'Page 7 of 40',
  );

  await expect
    .poll(async () => (await idbAll(page, 'progress'))[0]?.page, { timeout: 10_000 })
    .toBe(7);

  await page.reload();
  await expect(page.locator('canvas.pdf-page__canvas')).toHaveAttribute(
    'aria-label',
    'Page 7 of 40',
    { timeout: 30_000 },
  );
  await openReaderSettings(page);
  await expect(page.locator('.pdf-bar__page')).toHaveText('Page 7 of 40');
  await closeReaderSettings(page);
  await expect(page.locator('canvas.pdf-page__canvas')).toHaveAttribute(
    'aria-label',
    'Page 7 of 40',
  );
});
