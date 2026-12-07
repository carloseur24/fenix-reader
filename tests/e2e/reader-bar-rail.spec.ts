/**
 * Desktop reading chrome lives in a full-width top bar.
 *
 * The EPUB bar (contents, chapter, page field, appearance) is portaled into the
 * shell's `#reader-top-bar-slot`, above both the book pane and the study rail,
 * the way native document readers place their controls. The reader still owns
 * every control: Contents from the top bar must drive the same rendition.
 */
import { expect, test } from '@playwright/test';
import { BOOK, importViaHook, openReader } from './helpers';

test.use({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
  isMobile: false,
  hasTouch: false,
});

test('the reader bar spans the top of the layout, above the book and the rail', async ({
  page,
}) => {
  const imported = await importViaHook(page, BOOK);
  await openReader(page, String(imported.id));

  const topBar = page.locator('.reader-topbar .rr-epub__bar');
  await expect(topBar).toBeVisible();

  // One copy only: the book stage must not also hold the bar.
  await expect(page.locator('.rr-epub > .rr-epub__bar')).toHaveCount(0);

  // It sits above both panes, and the shell reserves its height.
  const geometry = await page.evaluate(() => {
    const bar = document.querySelector('.reader-topbar')!.getBoundingClientRect();
    const pane = document.querySelector('.pane')!.getBoundingClientRect();
    const rail = document.querySelector('[data-rail]')!.getBoundingClientRect();
    return { barBottom: bar.bottom, paneTop: pane.top, railTop: rail.top };
  });
  expect(geometry.barBottom).toBeLessThanOrEqual(geometry.paneTop + 1);
  expect(geometry.barBottom).toBeLessThanOrEqual(geometry.railTop + 1);

  // The controls still own reader behaviour.
  await topBar.getByRole('button', { name: 'Contents' }).click();
  await expect(page.locator('.rr-toc__panel')).toBeVisible();
});
