/**
 * Desktop reading is deliberately not the phone chrome: at >= 1024px the
 * settings button is hidden, the toolbar is always on screen, the study rail
 * is a permanent second pane, and the reader shows hover arrows plus keyboard
 * page turns.
 */
import { expect, test } from '@playwright/test';
import {
  BOOK,
  bookFrame,
  goToSpinePage,
  importViaHook,
  openReader,
  readerCfi,
  visibleBookText,
} from './helpers';

test.use({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
  isMobile: false,
  hasTouch: false,
});

test('desktop keeps the two-pane reader, arrow affordances and ArrowRight paging', async ({
  page,
}) => {
  const imported = await importViaHook(page, BOOK);
  await openReader(page, String(imported.id));

  // Two panes, side by side: the reading column and the resizable study rail.
  const pane = page.locator('.pane');
  const rail = page.locator('[data-rail]');
  await expect(pane).toBeVisible();
  await expect(rail).toBeVisible();
  await expect(page.locator('[data-reader-settings]')).toBeHidden();

  const paneBox = await pane.boundingBox();
  const railBox = await rail.boundingBox();
  expect(paneBox, 'reading pane has no box').not.toBeNull();
  expect(railBox, 'study rail has no box').not.toBeNull();
  expect(railBox!.width).toBeGreaterThan(300);
  expect(railBox!.x).toBeGreaterThanOrEqual(paneBox!.x + paneBox!.width - 1);

  // A middle page has both affordances; page one hides Previous.
  await goToSpinePage(page, 2);
  const beforeCfi = await readerCfi(page);
  const beforeText = await visibleBookText(page);

  const previous = page.locator('.rr-epub__arrow--prev');
  const next = page.locator('.rr-epub__arrow--next');
  await expect(previous).toHaveCount(1);
  await expect(next).toHaveCount(1);
  await expect(previous).toBeVisible();
  await expect(next).toBeVisible();

  // They fade in on hover rather than being dead markup.
  await page.locator('.rr-epub__viewport').hover();
  await expect(previous).toHaveCSS('opacity', '1');
  await expect(next).toHaveCSS('opacity', '1');

  // The keyboard affordance is the one the product promises; prove it turns.
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => readerCfi(page), { timeout: 10_000 }).not.toBe(beforeCfi);
  await expect
    .poll(async () => (await visibleBookText(page)) !== beforeText, { timeout: 10_000 })
    .toBe(true);
});

test('the study rail drags between 30rem and 40rem and keeps the width', async ({ page }) => {
  await page.goto('/read/resizable-rail');

  const rail = page.locator('[data-rail]');
  const resizer = page.locator('[data-rail-resizer]');
  // getBoundingClientRect, not boundingBox: the rail is visibility-hidden when
  // collapsed and boundingBox would stop reporting a box.
  const railWidth = () =>
    page.evaluate(() => document.querySelector('[data-rail]')!.getBoundingClientRect().width);

  // 40rem at the project's 16px root; the seam is exposed to the pointer.
  await expect(resizer).toBeVisible();
  await expect.poll(railWidth).toBeCloseTo(640, 0);

  // One rem per arrow, Shift for a coarse step, Home/End for the 30–40rem ends.
  await resizer.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(railWidth).toBeCloseTo(624, 0);
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(railWidth).toBeCloseTo(560, 0);
  await page.keyboard.press('Home');
  await expect.poll(railWidth).toBeCloseTo(480, 0);
  await page.keyboard.press('End');
  await expect.poll(railWidth).toBeCloseTo(640, 0);

  // Dragging sets the width from the rail's right edge (640 is the ceiling).
  const box = await resizer.boundingBox();
  if (!box) throw new Error('resizer has no box');
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(1440 - 560, y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(railWidth).toBeCloseTo(560, 0);

  // The choice survives a reload.
  await page.reload();
  await expect.poll(railWidth).toBeCloseTo(560, 0);

  // Double-click collapses the rail: the reader takes the full width.
  const paneWidth = async () => (await page.locator('.pane').boundingBox())?.width ?? 0;
  await resizer.dblclick();
  await expect.poll(paneWidth).toBeCloseTo(1440, 0);
  await expect(page.locator('html')).toHaveClass(/rail-collapsed/);
  await expect(rail).toHaveCSS('visibility', 'hidden');
  // Anything that centres over the reading pane reads a zero-width rail.
  expect(
    await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--rail-width').trim(),
    ),
  ).toBe('0px');

  // The collapsed flag is restored before paint, so a reload stays collapsed.
  await page.reload();
  await expect(page.locator('html')).toHaveClass(/rail-collapsed/);

  // The same seam re-docks to the window edge; one click restores the width.
  await resizer.click();
  await expect.poll(railWidth).toBeCloseTo(560, 0);
  expect(await page.evaluate(() => localStorage.getItem('rr:rail-collapsed'))).toBeNull();
});

test('the appearance panel closes from the dock that opened it and from the book', async ({
  page,
}) => {
  const imported = await importViaHook(page, BOOK);
  await openReader(page, String(imported.id));

  const panel = page.locator('.appearance__panel');
  const dock = page.locator('.rr-epub__settings');

  await dock.click();
  await expect(panel).toBeVisible();

  // Pressing the control that opened it must dismiss it. The press used to
  // close the panel and the click immediately toggle it back open, so the
  // dock could never close what it opened.
  await dock.click();
  await expect(panel).toHaveCount(0);

  // A press on the book (inside its iframe) reaches past the panel's own
  // document listener, so the panel has to close on that path too.
  await dock.click();
  await expect(panel).toBeVisible();
  await bookFrame(page).locator('body').click({ position: { x: 40, y: 320 } });
  await expect(panel).toHaveCount(0);
});
