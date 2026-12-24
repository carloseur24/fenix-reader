/**
 * Desktop reading is deliberately not the phone chrome: at >= 1024px the
 * settings button is hidden, the toolbar is always on screen, the study rail
 * is a permanent second pane, and the reader shows hover arrows plus keyboard
 * page turns.
 */
import { expect, test } from '@playwright/test';
import {
  BOOK,
  PDF,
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

  // 3-zone layout: arrows live in the side rails outside the reading column,
  // and clicking the centre body never turns the page.
  const column = await page.locator('.rr-epub__viewport').boundingBox();
  const prevBox = await previous.boundingBox();
  const nextBox = await next.boundingBox();
  expect(column).not.toBeNull();
  expect(prevBox!.x + prevBox!.width).toBeLessThanOrEqual(column!.x + 1);
  expect(nextBox!.x).toBeGreaterThanOrEqual(column!.x + column!.width - 1);
  await page.mouse.click(column!.x + column!.width / 2, column!.y + column!.height / 2);
  await page.waitForTimeout(300);
  expect(await readerCfi(page)).toBe(beforeCfi);

  // The keyboard affordance is the one the product promises; prove it turns.
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => readerCfi(page), { timeout: 10_000 }).not.toBe(beforeCfi);
  await expect
    .poll(async () => (await visibleBookText(page)) !== beforeText, { timeout: 10_000 })
    .toBe(true);

  // The rail header carries a visible hide control, and Alt+B is its twin
  // (Ctrl/Cmd+B also works where the browser does not reserve it).
  // Both write the same state the seam does, so the seam is the way back.
  const hideRail = page.getByRole('button', { name: 'Hide study rail' });
  await expect(hideRail).toBeVisible();
  await hideRail.click();
  await expect(page.locator('html')).toHaveClass(/rail-collapsed/);
  await expect(rail).toHaveCSS('visibility', 'hidden');
  // Focus lands on the seam that reopens the rail, not inside a hidden pane.
  await expect(page.locator('[data-rail-resizer]')).toBeFocused();

  await page.keyboard.press('Alt+b');
  await expect(page.locator('html')).not.toHaveClass(/rail-collapsed/);
  await expect.poll(async () => (await rail.boundingBox())?.width ?? 0).toBeCloseTo(640, 0);

  // The capture-phase listener also takes Ctrl+B before any in-page handler.
  await page.keyboard.press('Control+b');
  await expect(page.locator('html')).toHaveClass(/rail-collapsed/);
  await page.keyboard.press('Control+b');
  await expect(page.locator('html')).not.toHaveClass(/rail-collapsed/);
});

test('the EPUB column is a measured page, centred in the pane before and after the rail collapses', async ({
  page,
}) => {
  const imported = await importViaHook(page, BOOK);
  await openReader(page, String(imported.id));

  const geometry = () =>
    page.evaluate(() => {
      const column = document.querySelector('.rr-epub__viewport')!.getBoundingClientRect();
      const pane = document.querySelector('.pane')!.getBoundingClientRect();
      return {
        left: column.left - pane.left,
        right: pane.right - column.right,
        width: column.width,
        pane: pane.width,
      };
    });

  const open = await geometry();
  // A measured column, not the whole window: like the PDF's page, it leaves
  // deliberate margins instead of stretching text across a wide desktop.
  expect(open.width).toBeLessThan(open.pane - 100);
  expect(Math.abs(open.left - open.right)).toBeLessThanOrEqual(2);

  await page.getByRole('button', { name: 'Hide study rail' }).click();
  await expect(page.locator('html')).toHaveClass(/rail-collapsed/);

  await expect
    .poll(async () => {
      const closed = await geometry();
      return Math.round(closed.width);
    })
    .toBe(Math.round(open.width));

  const closed = await geometry();
  // The freed width becomes matched margins, so the column stays centred.
  expect(Math.abs(closed.left - closed.right)).toBeLessThanOrEqual(2);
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

  // Alt+B is the keyboard twin of the rail header's hide control and reaches
  // the same state the seam writes.
  await page.keyboard.press('Alt+b');
  await expect(page.locator('html')).toHaveClass(/rail-collapsed/);
  await expect(rail).toHaveCSS('visibility', 'hidden');

  await page.keyboard.press('Alt+b');
  await expect(page.locator('html')).not.toHaveClass(/rail-collapsed/);
  await expect.poll(railWidth).toBeCloseTo(560, 0);
});

test('a collapsed rail stays collapsed when the reader is left and reopened', async ({ page }) => {
  await page.goto('/read/resizable-rail');
  await expect(page.locator('[data-rail]')).toBeVisible();

  await page.keyboard.press('Alt+b');
  await expect(page.locator('html')).toHaveClass(/rail-collapsed/);

  // Leaving the reader and coming back is a fresh document: the preference is
  // the only thing that can carry the choice, and it must.
  await page.goto('/');
  await page.goto('/read/resizable-rail');
  await expect(page.locator('html')).toHaveClass(/rail-collapsed/);
  await expect(page.locator('[data-rail]')).toHaveCSS('visibility', 'hidden');

  // The seam is the way back, and reopening clears the remembered flag.
  await page.locator('[data-rail-resizer]').click();
  await expect(page.locator('html')).not.toHaveClass(/rail-collapsed/);
  await expect(page.locator('[data-rail]')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('rr:rail-collapsed'))).toBeNull();
});

test('PDF pointer clicks hand the keyboard back to the reader', async ({ page }) => {
  const imported = await importViaHook(page, PDF);
  await page.goto(`/read/${imported.id}?e2e=1`);

  const canvas = page.locator('canvas.pdf-page__canvas');
  await expect(canvas).toHaveAttribute('aria-label', 'Page 1 of 40', { timeout: 30_000 });

  // Clicking the page must not focus the scroll stage. Focused scroll regions
  // used to match :focus-visible on mouse input, painting a frame around the
  // whole page and handing the arrow keys to native scrolling, which is dead
  // in a fixed page.
  const stage = page.locator('.pdf-stage');
  const box = await stage.boundingBox();
  if (!box) throw new Error('pdf stage has no box');
  await page.mouse.click(box.x + box.width / 2, box.y + 40);
  await expect(stage).not.toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(canvas).toHaveAttribute('aria-label', 'Page 2 of 40');
  await expect(stage).not.toHaveCSS('outline-style', 'solid');

  // A clicked bar button must not keep focus: Space would re-activate it
  // instead of reaching the reader. The click itself still works.
  const moon = page.locator('.pdf-bar').getByRole('button', { name: 'Dim the page' });
  await moon.click();
  await expect(page.locator('.pdf-reader')).toHaveAttribute('data-dim', 'true');
  await expect(moon).not.toBeFocused();
  await page.keyboard.press('Space');
  await expect(page.locator('.pdf-reader')).toHaveAttribute('data-dim', 'true');

  // And the keyboard still pages after chrome interactions.
  await page.keyboard.press('ArrowRight');
  await expect(canvas).toHaveAttribute('aria-label', 'Page 3 of 40');
});

test('the appearance dialog is modal and closes from Escape and the backdrop', async ({
  page,
}) => {
  const imported = await importViaHook(page, BOOK);
  await openReader(page, String(imported.id));

  const panel = page.locator('.appearance__panel');
  const dock = page.locator('.rr-epub__settings');

  await dock.click();
  await expect(panel).toBeVisible();

  // The dialog is centered over a backdrop, so it closes like the Preferences
  // sheet: Escape returns focus, a press on the scrim dismisses it.
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);

  await dock.click();
  await expect(panel).toBeVisible();
  await page.locator('.appearance__backdrop').click({ position: { x: 8, y: 8 } });
  await expect(panel).toHaveCount(0);
});
