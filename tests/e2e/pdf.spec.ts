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

test('PDF pages carry a selectable text layer and a derived contents', async ({ page }) => {
  const imported = await importViaHook(page, PDF);
  const bookId = String(imported.id);
  await page.goto(`/read/${bookId}?e2e=1`);
  await expect(page.locator('canvas.pdf-page__canvas')).toHaveAttribute(
    'aria-label',
    'Page 1 of 40',
    { timeout: 30_000 },
  );

  // The bitmap is the page; the spans on top are the words. They must reach
  // the DOM before selection, copy and "ask about this page" can work.
  const layer = page.locator('.pdf-page .textLayer');
  await expect(layer.locator('span').first()).toBeVisible({ timeout: 20_000 });
  await expect(layer).toContainText('Chapter 1');

  // Spans alone are not enough: the sheet itself must have the page's width.
  // pdf.js sizes it with `round(…, var(--scale-round-x))`; if that variable is
  // missing the width falls back to 0 and hit-testing never reaches a span.
  const sheet = page.locator('.pdf-page .textLayer.pdf-page__text-sheet').first();
  const host = page.locator('.pdf-page .pdf-page__text');
  await expect
    .poll(async () => (await sheet.boundingBox())?.width ?? 0, { timeout: 10_000 })
    .toBeGreaterThan(100);
  const sheetBox = await sheet.boundingBox();
  const hostBox = await host.boundingBox();
  expect(sheetBox?.width ?? 0).toBeGreaterThan((hostBox?.width ?? 0) * 0.9);
  expect(
    await sheet.evaluate((element) =>
      getComputedStyle(element).getPropertyValue('--scale-round-x').trim(),
    ),
  ).toBe('1px');

  const selected = await page.evaluate(() => {
    const span = document.querySelector('.pdf-page .textLayer span');
    if (!span) return '';
    const range = document.createRange();
    range.selectNodeContents(span);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    return selection?.toString() ?? '';
  });
  expect(selected.trim().length).toBeGreaterThan(0);

  // A real selection must reach the panel as geometry, not as "no text layer".
  // Highlight is the action that proves the sheet produced usable rects.
  const panel = page.locator('[data-selection-panel="true"]');
  const highlight = panel.locator('[data-selection-action="highlight"]');
  await expect(highlight).toBeVisible({ timeout: 10_000 });
  await expect(highlight).toBeEnabled();
  await expect(panel.locator('[data-selection-highlight-hint="true"]')).toHaveCount(0);
  await expect(panel).not.toContainText('no selectable text');

  // This fixture has no embedded outline, so the drawer is built from the
  // page text. A book that knows its chapters is a book the chat can cite.
  await page.keyboard.press('Control+Shift+C');
  await expect(page.locator('.rr-toc__panel')).toBeVisible();
  await expect(page.locator('.rr-toc__nav')).toContainText('Chapter 1', { timeout: 30_000 });
});
