/**
 * Gate 2: resume restores a byte-identical CFI for 200 generated locations
 * across 5 fixture books.
 *
 * Each iteration drives the public ReaderHandle: goTo({page}) → getLocation()
 * → wait for the debounced progress row → reload → getLocation(). The CFI
 * strings are compared with `toBe`, i.e. byte-for-byte.
 */
import { expect, test } from '@playwright/test';
import {
  goToSpinePage,
  idbAll,
  importViaHook,
  openReader,
  progressFor,
  propertyBook,
  readerCfi,
} from './helpers';

const BOOKS = 5;
const PER_BOOK = 40;

test('200 generated locations across 5 books restore byte-identical CFIs', async ({
  browser,
}) => {
  test.setTimeout(600_000);

  const results = await Promise.all(
    Array.from({ length: BOOKS }, async (_, index) => {
      const number = index + 1;
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 1,
        isMobile: true,
        hasTouch: true,
      });
      const page = await context.newPage();
      const failures: string[] = [];
      let passed = 0;

      try {
        const imported = await importViaHook(page, propertyBook(number));
        const bookId = String(imported.id);
        await openReader(page, bookId);

        for (let iteration = 0; iteration < PER_BOOK; iteration += 1) {
          const target = iteration + 1;
          await goToSpinePage(page, target);
          const stored = await readerCfi(page);
          expect(stored, `book ${number} page ${target} never yielded a CFI`).toMatch(
            /^epubcfi\(/,
          );

          await expect
            .poll(async () => (await progressFor(page, bookId))?.cfi, {
              timeout: 15_000,
            })
            .toBe(stored);

          await page.reload();
          await page.waitForFunction(() => Boolean(window.__rrReader));
          await expect(page.locator('.rr-epub__loading')).toHaveCount(0, {
            timeout: 30_000,
          });
          await page.waitForFunction(() => {
            const handle = window.__rrReader;
            try {
              return Boolean(handle?.getLocation().cfi?.startsWith('epubcfi('));
            } catch {
              return false;
            }
          });

          const restored = await readerCfi(page);
          if (restored === stored) {
            passed += 1;
          } else {
            failures.push(`book ${number} page ${target}: ${stored} -> ${restored}`);
          }
        }

        const progressRows = await idbAll(page, 'progress');
        expect(progressRows.length, `book ${number} progress rows`).toBe(1);
      } finally {
        await context.close();
      }

      return { number, passed, failures };
    }),
  );

  const passed = results.reduce((sum, result) => sum + result.passed, 0);
  const failures = results.flatMap((result) => result.failures);
  const total = BOOKS * PER_BOOK;

  test.info().annotations.push({
    type: 'measurement',
    description: `${passed}/${total} byte-identical CFIs (${BOOKS} books × ${PER_BOOK} locations)`,
  });
  console.log(`[gate:resume] ${passed}/${total} byte-identical`);

  expect(failures).toEqual([]);
  expect(passed).toBe(total);
});
