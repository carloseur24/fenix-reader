import { expect, test } from '@playwright/test';
import { NCX_ONLY, idbAll, importViaHook } from './helpers';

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
