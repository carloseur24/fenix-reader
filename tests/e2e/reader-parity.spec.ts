/**
 * Reader chrome parity.
 *
 * Both formats must expose the same shared controls. This test fails when a
 * feature is added to one bar only; the contract lives in
 * `docs/reference/reader-parity.md`.
 */
import { expect, test } from '@playwright/test';
import {
  BOOK,
  PDF,
  closeReaderSettings,
  importViaHook,
  openReader,
  openReaderSettings,
} from './helpers';

test.describe('reader chrome parity', () => {
  test('phone bar: Contents lives in the visible top bar, page nav in the sheet', async ({
    page,
  }) => {
    // EPUB
    const epub = await importViaHook(page, BOOK);
    await openReader(page, String(epub.id));

    // Contents is one tap away, without opening the three-dot sheet.
    const epubContents = page.locator('.reader-bar .rr-epub__contents');
    await expect(epubContents).toBeVisible();
    await epubContents.click();
    await expect(page.locator('.rr-toc__panel')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.rr-toc__panel')).toBeHidden();

    await openReaderSettings(page);
    await expect(page.locator('#epub-page-input')).toBeVisible();
    await expect(page.locator('[data-reader-settings]')).toBeVisible();
    await closeReaderSettings(page);

    // PDF
    const pdf = await importViaHook(page, PDF);
    await page.goto(`/read/${pdf.id}?e2e=1`);
    await expect(page.locator('canvas.pdf-page__canvas')).toHaveAttribute(
      'aria-label',
      'Page 1 of 40',
      { timeout: 30_000 },
    );

    // The PDF now publishes the same frozen ReaderHandle as the EPUB reader.
    const location = await page.evaluate(() => window.__rrReader?.getLocation() ?? null);
    expect(location?.page).toBeGreaterThan(0);

    const pdfContents = page.locator('.reader-bar .pdf-bar__contents');
    await expect(pdfContents).toBeVisible();

    await openReaderSettings(page);
    await expect(page.locator('#pdf-page-input')).toBeVisible();
    await expect(page.locator('[data-reader-settings]')).toBeVisible();
    await closeReaderSettings(page);

    // The trigger opens the same drawer component the EPUB reader uses.
    await pdfContents.click();
    await expect(page.locator('.rr-toc__panel')).toBeVisible();
    await expect(page.locator('.rr-toc__title')).toHaveText(String(pdf.title));
  });

  test('desktop top strip: both formats portal the same bar into the slot', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });

    const epub = await importViaHook(page, BOOK);
    await openReader(page, String(epub.id));

    const epubBar = page.locator('.reader-topbar .rr-epub__bar');
    await expect(epubBar).toBeVisible();
    await expect(epubBar.locator('.rr-epub__contents')).toBeVisible();
    await expect(epubBar.locator('#epub-page-input')).toBeVisible();
    await expect(epubBar.locator('.rr-epub__settings')).toBeVisible();

    const pdf = await importViaHook(page, PDF);
    await page.goto(`/read/${pdf.id}?e2e=1`);
    await expect(page.locator('canvas.pdf-page__canvas')).toHaveAttribute(
      'aria-label',
      'Page 1 of 40',
      { timeout: 30_000 },
    );

    const pdfBar = page.locator('.reader-topbar .pdf-bar');
    await expect(pdfBar).toBeVisible();
    await expect(pdfBar.locator('.pdf-bar__contents')).toBeVisible();
    await expect(pdfBar.locator('#pdf-page-input')).toBeVisible();
    await expect(pdfBar.locator('.pdf-bar__settings')).toBeVisible();

    await pdfBar.locator('.pdf-bar__contents').click();
    await expect(page.locator('.rr-toc__panel')).toBeVisible();
  });
});
