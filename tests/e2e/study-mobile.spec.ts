/**
 * Phase 8 — mobile study sheet (390 × 844).
 *
 * The phone contract: a full-height sheet opened by the reader bar, four
 * reachable tabs, a composer that stays on screen, one scroll region, no
 * horizontal overflow, a real focus trap and a clean return to the opener.
 */
import { expect, test } from '@playwright/test';
import {
  BOOK,
  closeReaderSettings,
  expectNoHorizontalOverflow,
  expectSingleScroll,
  importViaHook,
  openReader,
  openReaderSettings,
  openStudyView,
  type StudyView,
} from './helpers';

test.use({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
});

const VIEWS: StudyView[] = ['ask', 'notes', 'bookmarks', 'listen'];

test('the full-height sheet keeps four tabs, one scroll and a visible composer', async ({
  page,
}) => {
  const imported = await importViaHook(page, BOOK);
  await openReader(page, String(imported.id));

  // The reading-settings sheet no longer carries the old study row.
  await openReaderSettings(page);
  await expect(page.locator('[data-reader-study]')).toHaveCount(0);
  await expect(page.getByText('Study, notes & listen')).toHaveCount(0);
  await closeReaderSettings(page);

  // The reader top bar's Study button is the sheet trigger.
  const trigger = page.locator('.reader-bar [data-sheet-toggle]');
  await expect(trigger).toBeVisible();
  await trigger.click();

  const rail = page.locator('[data-rail]');
  await expect(rail).toHaveClass(/is-open/);
  await expect(rail).toBeVisible();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');

  // Full height: the sheet is the phone screen, not a bottom drawer. Wait for
  // the slide-in transition to settle before reading its top edge.
  await expect
    .poll(async () => (await rail.boundingBox())?.height ?? 0)
    .toBeGreaterThanOrEqual(840);
  await expect
    .poll(async () => (await rail.boundingBox())?.y ?? Number.POSITIVE_INFINITY)
    .toBeLessThanOrEqual(1);
  const sheetBox = await rail.boundingBox();
  expect(sheetBox).not.toBeNull();
  expect(sheetBox!.width).toBeGreaterThanOrEqual(389);
  expect(sheetBox!.y).toBeLessThanOrEqual(1);

  // Focus starts inside the sheet (the close control), not behind it.
  await expect
    .poll(() =>
      page.evaluate(() =>
        Boolean(document.querySelector('[data-rail]')?.contains(document.activeElement)),
      ),
    )
    .toBe(true);

  for (const view of VIEWS) {
    await openStudyView(page, view);
    await expect(page.locator(`#study-tab-${view}`)).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expectNoHorizontalOverflow(page);
    await expectSingleScroll(page);
  }

  // Ask's composer is the primary action and must stay inside the viewport.
  await openStudyView(page, 'ask');
  const composer = page.locator('.ask-composer__input');
  await expect(composer).toBeVisible();
  const composerBox = await composer.boundingBox();
  expect(composerBox).not.toBeNull();
  expect(composerBox!.y).toBeGreaterThanOrEqual(0);
  expect(composerBox!.y + composerBox!.height).toBeLessThanOrEqual(845);
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible();

  // The sticky dock is flush with the scrollport. A padded view would leave a
  // strip of timeline text visible under the composer while the list scrolls.
  const viewBox = await page.locator('#study-panel-ask').boundingBox();
  const dockBox = await page.locator('.ask__dock').boundingBox();
  expect(viewBox).not.toBeNull();
  expect(dockBox).not.toBeNull();
  expect(
    Math.abs(viewBox!.y + viewBox!.height - (dockBox!.y + dockBox!.height)),
  ).toBeLessThanOrEqual(1);

  // The sheet is modal: Tab and Shift+Tab never escape it.
  await page.locator('[data-sheet-grab]').focus();
  for (let index = 0; index < 20; index += 1) {
    await page.keyboard.press('Tab');
    expect(
      await page.evaluate(() =>
        Boolean(document.querySelector('[data-rail]')?.contains(document.activeElement)),
      ),
      `focus left the sheet after Tab #${index + 1}`,
    ).toBe(true);
  }
  await page.keyboard.press('Shift+Tab');
  expect(
    await page.evaluate(() =>
      Boolean(document.querySelector('[data-rail]')?.contains(document.activeElement)),
    ),
  ).toBe(true);

  // Escape closes the sheet and focus returns to the top-bar opener.
  await page.keyboard.press('Escape');
  await expect(rail).not.toHaveClass(/is-open/);
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect
    .poll(() =>
      page.evaluate(
        () => document.activeElement === document.querySelector('.reader-bar [data-sheet-toggle]'),
      ),
    )
    .toBe(true);

  // The reader remains usable behind the closed sheet.
  const cfiBefore = await page.evaluate(() => window.__rrReader?.getLocation().cfi ?? '');
  await page.keyboard.press('ArrowRight');
  await expect
    .poll(() => page.evaluate(() => window.__rrReader?.getLocation().cfi ?? ''))
    .not.toBe(cfiBefore);
});
