import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { BOOK, NCX_ONLY, PDF, idbAll, importViaHook, importViaShelf } from './helpers';

test('an EPUB 2 package with NCX navigation and no nav document imports', async ({
  page,
}) => {
  const imported = await importViaHook(page, NCX_ONLY);
  expect(imported.title).toBe('NCX Only');
  expect(imported.kind).toBe('epub');

  const books = await idbAll(page, 'books');
  expect(books).toHaveLength(1);
  expect(books[0]?.hash).toEqual(expect.stringMatching(/^(s:|f:)/));

  // Opening it must produce a real rendition, not a fatal card.
  await page.goto(`/read/${String(imported.id)}?e2e=1`);
  await expect(page.locator('.rr-epub__title')).toContainText('NCX Only', {
    timeout: 30_000,
  });
  await expect(page.locator('.rr-epub__chapter')).toContainText(/An Older Book|Reading/);
  await expect(page.locator('.rr-epub__fault')).toHaveCount(0);
});

test('downloads the stored book file from its shelf card', async ({ page }) => {
  await importViaShelf(page, BOOK);
  const books = await idbAll(page, 'books');
  expect(books).toHaveLength(1);
  const id = String(books[0]?.id);
  const title = String(books[0]?.title);

  const button = page.locator(`[data-download-book="${id}"]`);
  await expect(button).toHaveAttribute('title', 'Download EPUB');
  const downloadPromise = page.waitForEvent('download');
  await button.click();
  const download = await downloadPromise;

  expect(download.suggestedFilename()).toBe(`${title}.epub`);
  const saved = readFileSync(await download.path());
  expect(saved.equals(readFileSync(BOOK))).toBe(true);
});

test('downloads the original PDF file from its shelf card', async ({ page }) => {
  await importViaShelf(page, PDF);
  const books = await idbAll(page, 'books');
  expect(books).toHaveLength(1);
  const id = String(books[0]?.id);

  const button = page.locator(`[data-download-book="${id}"]`);
  await expect(button).toHaveAttribute('title', 'Download PDF');
  const downloadPromise = page.waitForEvent('download');
  await button.click();
  const download = await downloadPromise;

  expect(download.suggestedFilename()).toMatch(/\.pdf$/);
  const saved = readFileSync(await download.path());
  expect(saved.equals(readFileSync(PDF))).toBe(true);
});
