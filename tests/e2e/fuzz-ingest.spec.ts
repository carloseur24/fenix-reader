/**
 * Gate 3: EPUB ingest survives 200 malformed zips/OPFs with no uncaught
 * exception and no partial `books` row.
 *
 * The files come from make_fixtures.py: truncated archives, 0-byte files,
 * missing/broken container.xml, missing/broken OPF, HTML renamed to .epub and
 * zip-bomb local headers. `__rrIngest` is called with a real File; a rejection
 * is expected, a page error is not.
 */
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { idbAll, malformedCorpus } from './helpers';

test('200 malformed EPUBs reject without uncaught errors or rows', async ({ page }) => {
  test.setTimeout(900_000);

  const corpus = malformedCorpus();
  expect(corpus).toHaveLength(200);

  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto('/?e2e=1');
  await page.waitForFunction(() => typeof window.__rrIngest === 'function');
  expect(await idbAll(page, 'books')).toHaveLength(0);

  const imported: string[] = [];
  const rejected = new Map<string, number>();

  for (const filePath of corpus) {
    const bytes = Array.from(readFileSync(filePath));
    const name = path.basename(filePath);
    const outcome = await page.evaluate(
      async ({ data, fileName }) => {
        const file = new File([new Uint8Array(data)], fileName, {
          type: 'application/epub+zip',
        });
        try {
          const result = await window.__rrIngest!(file);
          return { ok: true as const, title: result.book.title };
        } catch (error) {
          return {
            ok: false as const,
            message: error instanceof Error ? error.message : String(error),
          };
        }
      },
      { data: bytes, fileName: name },
    );

    if (outcome.ok) {
      imported.push(`${name}: ${outcome.title}`);
    } else {
      // Bucket by the app's sentence, not the raw file, to keep the report
      // small while proving every case was handled.
      rejected.set(outcome.message, (rejected.get(outcome.message) ?? 0) + 1);
    }
  }

  const books = await idbAll(page, 'books');
  const progress = await idbAll(page, 'progress');
  const chunks = await idbAll(page, 'chunks');

  const measurement = `200 cases · ${rejected.size} distinct rejection messages · imported ${imported.length} · pageerrors ${pageErrors.length} · books ${books.length}`;
  test.info().annotations.push({ type: 'measurement', description: measurement });
  console.log(`[gate:fuzz] ${measurement}`);

  expect(pageErrors, pageErrors.join('\n')).toEqual([]);
  expect(imported, imported.join('\n')).toEqual([]);
  expect(books).toHaveLength(0);
  expect(progress).toHaveLength(0);
  expect(chunks).toHaveLength(0);
});
