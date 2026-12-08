/**
 * Opening a book must index it, not just render it.
 *
 * Retrieval and every agent step read the `chunks` store; the outline and the
 * exact word count are written by the same pass. Without this the reader gets
 * "not in this book" for every question on a freshly imported book.
 */
import { expect, test } from '@playwright/test';
import { BOOK, PDF, idbAll, importViaHook, openReader } from './helpers';

test('opening the rail indexes the book in the background', async ({ page }) => {
  const book = await importViaHook(page, BOOK);
  const bookId = String(book.id);

  await openReader(page, bookId);

  await expect
    .poll(async () => (await idbAll(page, 'chunks')).filter((row) => row.bookId === bookId).length, {
      timeout: 45_000,
    })
    .toBeGreaterThan(0);

  const outlineRows = (await idbAll(page, 'settings')).filter((row) =>
    String(row.key).startsWith('study:outline:'),
  );
  expect(outlineRows.length).toBeGreaterThan(0);
});

test('a PDF without an outline is indexed with derived chapter labels', async ({ page }) => {
  const book = await importViaHook(page, PDF);
  const bookId = String(book.id);

  await page.goto(`/read/${bookId}?e2e=1`);
  await expect(page.locator('canvas.pdf-page__canvas')).toHaveAttribute(
    'aria-label',
    'Page 1 of 40',
    { timeout: 30_000 },
  );

  await expect
    .poll(async () => (await idbAll(page, 'chunks')).filter((row) => row.bookId === bookId).length, {
      timeout: 45_000,
    })
    .toBeGreaterThan(0);

  const chunks = (await idbAll(page, 'chunks')).filter((row) => row.bookId === bookId);
  // The fixture prints "Chapter N" at the top of every page and publishes no
  // outline, so the heading fallback is what names the chunks.
  expect(chunks.some((row) => /Chapter \d+/.test(String(row.chapterTitle)))).toBe(true);
});
