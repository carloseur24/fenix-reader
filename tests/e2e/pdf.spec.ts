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

test('PDF zoom shares the EPUB percentage ladder and Ctrl shortcuts', async ({ page }) => {
  const imported = await importViaHook(page, PDF);
  const bookId = String(imported.id);
  await page.goto(`/read/${bookId}?e2e=1`);
  await expect(page.locator('canvas.pdf-page__canvas')).toHaveAttribute(
    'aria-label',
    'Page 1 of 40',
    { timeout: 30_000 },
  );

  await openReaderSettings(page);
  const scale = page.locator('.pdf-bar .rr-scale__trigger');
  await expect(scale).toContainText('100%');
  await scale.click();
  const zoomOut = page.getByRole('button', { name: 'Zoom out' });

  await zoomOut.click();
  await expect(scale).toContainText('80%');
  await zoomOut.click();
  await expect(scale).toContainText('65%');
  await zoomOut.click();
  await expect(scale).toContainText('50%');
  await page.getByRole('button', { name: 'Reset zoom to 100%' }).click();
  await expect(scale).toContainText('100%');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(scale).toContainText('125%');
  await page.keyboard.press('Escape');
  await closeReaderSettings(page);

  // Ctrl/⌘ + moves the page zoom here too, not the browser page.
  await page.keyboard.press('Control+=');
  await openReaderSettings(page);
  await expect(scale).toContainText('150%');
  await page.keyboard.press('Control+0');
  await expect(scale).toContainText('100%');
});

test('continuous PDF arrows scroll a measured slice, Page keys a page', async ({ page }) => {
  const imported = await importViaHook(page, PDF);
  const bookId = String(imported.id);
  await page.goto(`/read/${bookId}?e2e=1`);
  await expect(page.locator('canvas.pdf-page__canvas')).toHaveAttribute(
    'aria-label',
    'Page 1 of 40',
    { timeout: 30_000 },
  );

  await openReaderSettings(page);
  await page.getByRole('button', { name: 'Continuous' }).click();
  await closeReaderSettings(page);

  const stage = page.locator('.pdf-stage');
  await expect
    .poll(() => stage.evaluate((element) => element.scrollHeight - element.clientHeight))
    .toBeGreaterThan(120);

  const height = await stage.evaluate((element) => element.clientHeight);
  await stage.evaluate((element) => {
    element.scrollTop = 0;
  });
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => stage.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  const arrowStep = await stage.evaluate((element) => element.scrollTop);
  expect(arrowStep).toBeLessThan(height * 0.3);

  await stage.evaluate((element) => {
    element.scrollTop = 0;
  });
  await page.keyboard.press('PageDown');
  await expect
    .poll(() => stage.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(height * 0.5);
});
