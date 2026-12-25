/**
 * Reader layout preferences across both formats.
 *
 * The phone sheet is the quick surface; the desktop appearance panel is the
 * always-reachable one. The same `reader:view` row must drive EPUB and PDF,
 * survive a reload, and keep the current page when the layout is rebuilt.
 */
import { expect, test, type Page } from '@playwright/test';
import {
  BOOK,
  PDF,
  closeReaderSettings,
  importViaHook,
  openReader,
  openReaderSettings,
  readerCfi,
} from './helpers';

async function chooseInSheet(page: Page, name: string): Promise<void> {
  await openReaderSettings(page);
  await page.locator('[data-reader-sheet]').getByRole('button', { name, exact: true }).click();
}

async function swipe(
  page: Page,
  selector: string,
  direction: 'horizontal' | 'vertical',
  followSelector?: string,
): Promise<void> {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`swipe: no box for ${selector}`);

  const points =
    direction === 'horizontal'
      ? [
          { x: box.x + box.width * 0.82, y: box.y + box.height * 0.5 },
          { x: box.x + box.width * 0.18, y: box.y + box.height * 0.5 },
        ]
      : [
          { x: box.x + box.width * 0.5, y: box.y + box.height * 0.82 },
          { x: box.x + box.width * 0.5, y: box.y + box.height * 0.18 },
        ];

  const client = await page.context().newCDPSession(page);
  try {
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [points[0]],
    });
    for (let step = 1; step <= 6; step += 1) {
      const ratio = step / 6;
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
          {
            x: points[0].x + (points[1].x - points[0].x) * ratio,
            y: points[0].y + (points[1].y - points[0].y) * ratio,
          },
        ],
      });
      await new Promise((resolve) => setTimeout(resolve, 16));

      // Halfway through a half-screen drag the sheet must already be moving
      // with the finger, not waiting for the release to snap.
      if (step === 3 && followSelector) {
        const transform = await page
          .locator(followSelector)
          .evaluate((element) => getComputedStyle(element).transform);
        if (!transform || transform === 'none') {
          throw new Error(`swipe: ${followSelector} did not follow the drag`);
        }
      }
    }
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await client.detach();
  }
}

test.describe('layout settings on a phone', () => {
  test('EPUB: continuous is explicit, vertical turns pages and both persist', async ({ page }) => {
    const imported = await importViaHook(page, BOOK);
    await openReader(page, String(imported.id));
    const start = await readerCfi(page);

    // A real finger drag (CDP touch, not a synthetic PointerEvent) turns the
    // page in the default fixed horizontal layout.
    await swipe(page, '.rr-epub__viewport', 'horizontal', '.rr-epub__viewer iframe');
    await expect.poll(() => readerCfi(page), { timeout: 10_000 }).not.toBe(start);
    const before = await readerCfi(page);

    await openReaderSettings(page);
    const sheet = page.locator('[data-reader-sheet]');
    await sheet.getByRole('button', { name: 'Continuous', exact: true }).click();
    await expect(page.locator('.rr-epub')).toHaveAttribute('data-flow', 'continuous');
    await expect(page.locator('.rr-epub__viewport')).toHaveAttribute(
      'data-rr-swipe-mode',
      'continuous',
    );
    // Continuous reading is a vertical scroll, so direction is not a choice.
    await expect(sheet.getByRole('button', { name: 'Vertical', exact: true })).toBeDisabled();

    // A fixed layout rebuild must not lose the current page.
    await sheet.getByRole('button', { name: 'Fixed pages', exact: true }).click();
    await sheet.getByRole('button', { name: 'Vertical', exact: true }).click();
    await expect(page.locator('.rr-epub')).toHaveAttribute('data-direction', 'vertical');
    await closeReaderSettings(page);
    await expect.poll(() => readerCfi(page), { timeout: 20_000 }).toBe(before);

    // The same real drag, now up/down, turns the page in fixed vertical mode.
    await swipe(page, '.rr-epub__viewport', 'vertical', '.rr-epub__viewer iframe');
    await expect.poll(() => readerCfi(page), { timeout: 10_000 }).not.toBe(before);

    await page.reload();
    await page.waitForFunction(() => Boolean(window.__rrReader));
    await expect(page.locator('.rr-epub')).toHaveAttribute('data-flow', 'fixed');
    await expect(page.locator('.rr-epub')).toHaveAttribute('data-direction', 'vertical');
  });

  test('PDF: gestures, spread and continuous survive a reload', async ({ page }) => {
    const imported = await importViaHook(page, PDF);
    const bookId = String(imported.id);
    await page.goto(`/read/${bookId}?e2e=1`);
    await expect(page.locator('canvas.pdf-page__canvas')).toHaveAttribute(
      'aria-label',
      'Page 1 of 40',
      { timeout: 30_000 },
    );

    // A horizontal swipe turns one page in the default fixed layout.
    await swipe(page, '.pdf-stage', 'horizontal', '.pdf-page');
    await expect(page.locator('.pdf-bar__page')).toHaveText('Page 2 of 40');

    // Two pages at a time. Page 2 belongs to the 1–2 pair.
    await chooseInSheet(page, '2 pages');
    await expect(page.locator('.pdf-reader')).toHaveAttribute('data-spread', '2');
    await expect(page.locator('.pdf-bar__page')).toHaveText('Pages 1–2 of 40');
    await closeReaderSettings(page);
    await expect(page.locator('canvas.pdf-page__canvas')).toHaveAttribute(
      'aria-label',
      'Pages 1–2 of 40',
    );

    await page.reload();
    await expect(page.locator('canvas.pdf-page__canvas')).toHaveAttribute(
      'aria-label',
      'Pages 1–2 of 40',
      { timeout: 30_000 },
    );

    // Continuous scrolling renders a strip and reports the visible pair.
    await chooseInSheet(page, 'Continuous');
    await expect(page.locator('.pdf-reader')).toHaveAttribute('data-flow', 'continuous');
    await closeReaderSettings(page);
    await expect(page.locator('.pdf-continuous')).toBeVisible();
    await expect
      .poll(
        async () =>
          page
            .locator('.pdf-continuous canvas')
            .first()
            .evaluate((canvas) => (canvas as HTMLCanvasElement).width),
        { timeout: 30_000 },
      )
      .toBeGreaterThan(0);

    await page.evaluate(() => {
      const row = document.querySelector<HTMLElement>('[data-pdf-row="5"]');
      row?.scrollIntoView({ block: 'start' });
    });
    await expect(page.locator('.pdf-bar__page')).toHaveText('Pages 5–6 of 40');

    // Back to fixed, vertical: the whole sheet fits so a swipe can turn it.
    await chooseInSheet(page, 'Fixed pages');
    await chooseInSheet(page, 'Vertical');
    await closeReaderSettings(page);
    await expect(page.locator('.pdf-reader')).toHaveAttribute('data-direction', 'vertical');
    await expect(page.locator('.pdf-reader')).toHaveAttribute('data-fit', 'page');

    const beforeSwipe = await page.locator('.pdf-bar__page').innerText();
    await swipe(page, '.pdf-stage', 'vertical', '.pdf-page');
    await expect(page.locator('.pdf-bar__page')).not.toHaveText(beforeSwipe);
  });

  test('PDF: a zoomed sheet pans instead of turning the page', async ({ page }) => {
    const imported = await importViaHook(page, PDF);
    const bookId = String(imported.id);
    await page.goto(`/read/${bookId}?e2e=1`);
    await expect(page.locator('canvas.pdf-page__canvas')).toHaveAttribute(
      'aria-label',
      'Page 1 of 40',
      { timeout: 30_000 },
    );

    const stage = page.locator('.pdf-stage');
    // At the fitted default the sheet does not overflow, so the reader keeps
    // the horizontal axis for the swipe (`pan-y`); `pinch-zoom` would magnify
    // the whole shell instead of re-rasterising the sheet.
    await expect(stage).not.toHaveAttribute('data-pan', 'both');
    const fittedTouchAction = await stage.evaluate(
      (element) => getComputedStyle(element).touchAction,
    );
    expect(fittedTouchAction).toContain('pan-y');
    expect(fittedTouchAction).not.toContain('pinch-zoom');

    const overflow = () =>
      stage.evaluate((element) => element.scrollWidth - element.clientWidth);
    const scrollWidth = () => stage.evaluate((element) => element.scrollWidth);

    // Ctrl+= is the reader's own zoom ladder, the keyboard twin of the bar's
    // + button. Press it until the rendered canvas is genuinely wider than the
    // stage, polling each re-render instead of sleeping a fixed time.
    for (let step = 0; step < 4 && (await overflow()) <= 1; step += 1) {
      const before = await scrollWidth();
      await page.keyboard.press('Control+=');
      await expect.poll(scrollWidth, { timeout: 10_000 }).toBeGreaterThan(before);
    }
    expect(await overflow()).toBeGreaterThan(1);
    // Horizontal overflow promotes the stage to native two-axis panning: the
    // render effect marks it with `data-pan="both"` and CSS hands both axes to
    // the browser.
    await expect(stage).toHaveAttribute('data-pan', 'both');
    const panTouchAction = await stage.evaluate(
      (element) => getComputedStyle(element).touchAction,
    );
    expect(panTouchAction).toContain('pan-x');
    expect(panTouchAction).toContain('pan-y');
    // A zoom reset parks the sheet in the middle of its overflow, which proves
    // the new canvas size has landed before the drag starts.
    await expect
      .poll(() => stage.evaluate((element) => element.scrollLeft), { timeout: 10_000 })
      .toBeGreaterThan(0);

    // The re-render briefly empties the subtitle, so wait for the settled
    // label before using it as the "page unchanged" baseline.
    await expect(page.locator('.pdf-bar__page')).toHaveText('Page 1 of 40');
    const label = 'Page 1 of 40';
    const startLeft = await stage.evaluate((element) => element.scrollLeft);
    await swipe(page, '.pdf-stage', 'horizontal');
    // The clipped sheet scrolls natively under the finger and the page never
    // changes.
    await expect
      .poll(() => stage.evaluate((element) => element.scrollLeft), { timeout: 10_000 })
      .toBeGreaterThan(startLeft);
    await expect(page.locator('.pdf-bar__page')).toHaveText(label);

    // Fit-page can leave the sheet wider than the stage while it still fits
    // vertically, so earn a vertical overflow before expecting a scroll.
    const overflowY = () =>
      stage.evaluate((element) => element.scrollHeight - element.clientHeight);
    const scrollHeight = () => stage.evaluate((element) => element.scrollHeight);
    for (let step = 0; step < 4 && (await overflowY()) <= 1; step += 1) {
      const before = await scrollHeight();
      await page.keyboard.press('Control+=');
      await expect.poll(scrollHeight, { timeout: 10_000 }).toBeGreaterThan(before);
    }
    expect(await overflowY()).toBeGreaterThan(1);

    const startTop = await stage.evaluate((element) => element.scrollTop);
    await swipe(page, '.pdf-stage', 'vertical');
    // `pan-x pan-y` keeps vertical scrolling native alongside the horizontal
    // axis now that the sheet overflows both ways.
    await expect
      .poll(() => stage.evaluate((element) => element.scrollTop), { timeout: 10_000 })
      .toBeGreaterThan(startTop);
    await expect(page.locator('.pdf-bar__page')).toHaveText(label);
  });
});

test.describe('layout settings on desktop', () => {
  test.use({
    viewport: { width: 1280, height: 900 },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
  });

  test('EPUB: continuous arrows scroll a measured slice, Page keys a page', async ({
    page,
  }) => {
    const imported = await importViaHook(page, BOOK);
    await openReader(page, String(imported.id));

    await page.locator('.rr-epub__settings').click();
    const panel = page.locator('.appearance__panel');
    await panel.getByRole('button', { name: 'Continuous', exact: true }).click();
    await panel.getByRole('button', { name: 'Close appearance settings' }).click();
    await expect(page.locator('.rr-epub')).toHaveAttribute('data-flow', 'continuous');

    const surface = page.locator('.rr-epub__viewer .epub-container');
    await expect
      .poll(() => surface.evaluate((element) => element.scrollHeight - element.clientHeight))
      .toBeGreaterThan(120);

    const height = await surface.evaluate((element) => element.clientHeight);
    await surface.evaluate((element) => {
      element.scrollTop = 0;
    });
    await page.keyboard.press('ArrowDown');
    await expect
      .poll(() => surface.evaluate((element) => element.scrollTop))
      .toBeGreaterThan(0);
    const arrowStep = await surface.evaluate((element) => element.scrollTop);
    expect(arrowStep).toBeLessThan(height * 0.3);

    // Keys pressed while focus is inside the book iframe still scroll the
    // outer epub.js container instead of the inert section document.
    await page.locator('.rr-epub__viewer iframe').first().click();
    await page.keyboard.press('ArrowDown');
    await expect
      .poll(() => surface.evaluate((element) => element.scrollTop))
      .toBeGreaterThan(arrowStep * 1.5);

    await surface.evaluate((element) => {
      element.scrollTop = 0;
    });
    await page.keyboard.press('PageDown');
    await expect
      .poll(() => surface.evaluate((element) => element.scrollTop))
      .toBeGreaterThan(height * 0.5);

    // Left/Right step through the location-map pages, like continuous PDF.
    const pageInput = page.locator('#epub-page-input');
    await expect(pageInput).toBeEnabled();
    const beforePage = Number(await pageInput.inputValue());
    await page.keyboard.press('ArrowRight');
    await expect
      .poll(async () => Number(await pageInput.inputValue()))
      .toBeGreaterThan(beforePage);
  });

  test('EPUB: a fullscreen focus bounce keeps the current page and scroll place', async ({
    page,
  }) => {
    const imported = await importViaHook(page, BOOK);
    await openReader(page, String(imported.id));
    await page.locator('#epub-page-input').fill('2');
    await page.locator('#epub-page-input').press('Enter');
    await expect(page.locator('#epub-page-input')).toHaveValue('2');
    const fixedCfi = await readerCfi(page);

    const loseFocus = () =>
      page.evaluate(() => {
        Object.defineProperty(document, 'hasFocus', {
          value: () => false,
          configurable: true,
        });
      });
    const regainFocus = () =>
      page.evaluate(() => {
        delete (document as unknown as Record<string, unknown>).hasFocus;
        window.dispatchEvent(new Event('focus'));
      });

    // F11 fullscreen can bounce its client height while Alt+Tab or the Start
    // menu holds focus. That transient size must not repaginate the book to
    // the start of the chapter.
    await loseFocus();
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(400);
    expect(await readerCfi(page)).toBe(fixedCfi);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.waitForTimeout(150);
    await regainFocus();
    await page.waitForTimeout(400);
    expect(await readerCfi(page)).toBe(fixedCfi);
    await expect(page.locator('#epub-page-input')).toHaveValue('2');

    await page.locator('.rr-epub__settings').click();
    const panel = page.locator('.appearance__panel');
    await panel.getByRole('button', { name: 'Continuous', exact: true }).click();
    await panel.getByRole('button', { name: 'Close appearance settings' }).click();
    await expect(page.locator('.rr-epub')).toHaveAttribute('data-flow', 'continuous');
    const surface = page.locator('.rr-epub__viewer .epub-container');
    await expect
      .poll(() => surface.evaluate((element) => element.scrollHeight - element.clientHeight))
      .toBeGreaterThan(200);

    await surface.evaluate((element) => {
      element.scrollTop = 600;
    });
    await page.waitForTimeout(400);
    const scrollCfi = await readerCfi(page);
    const scrollTop = await surface.evaluate((element) => element.scrollTop);
    expect(scrollTop).toBeGreaterThan(0);

    await loseFocus();
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(400);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.waitForTimeout(150);
    await regainFocus();
    await page.waitForTimeout(400);
    expect(await readerCfi(page)).toBe(scrollCfi);
    expect(await surface.evaluate((element) => element.scrollTop)).toBe(scrollTop);
  });

  test('EPUB: the top-bar size control expands, edits and syncs with the panel', async ({
    page,
  }) => {
    const imported = await importViaHook(page, BOOK);
    await openReader(page, String(imported.id));

    const bar = page.locator('.reader-topbar');
    const trigger = bar.locator('.rr-scale__trigger');
    await expect(trigger).toContainText('px');
    await trigger.click();

    const popover = bar.locator('.rr-scale__popover');
    await expect(popover).toBeVisible();

    // Keyboard shortcuts drive the same visible number, not a hidden zoom.
    await page.keyboard.press('Control+=');
    await expect(trigger).toContainText('20 px');
    await page.keyboard.press('Control+0');
    await expect(trigger).toContainText('19 px');

    const input = popover.locator('.rr-scale__number');
    await input.fill('40');
    await input.press('Enter');
    await expect(trigger).toContainText('40 px');

    await page.locator('.rr-epub__settings').click();
    const panel = page.locator('.appearance__panel');
    await panel.getByRole('tab', { name: 'Type' }).click();
    await expect(panel.locator('.appearance__value').first()).toHaveText('40 px');
  });

  test('PDF: the appearance panel fit control drives the reader', async ({ page }) => {
    const imported = await importViaHook(page, PDF);
    await page.goto(`/read/${String(imported.id)}?e2e=1`);
    await expect(page.locator('canvas.pdf-page__canvas')).toHaveAttribute(
      'aria-label',
      'Page 1 of 40',
      { timeout: 30_000 },
    );

    const reader = page.locator('.pdf-reader');
    await expect(reader).toHaveAttribute('data-fit', 'page');

    await page.locator('.pdf-bar__settings').click();
    const panel = page.locator('.appearance__panel');
    await expect(panel.getByRole('group', { name: 'Fit', exact: true })).toBeVisible();
    await panel.locator('.rr-nav__option', { hasText: 'Fill (crop)' }).click();
    await expect(reader).toHaveAttribute('data-fit', 'fill');
  });

  test('EPUB: the appearance panel owns the same controls and a spread applies', async ({
    page,
  }) => {
    const imported = await importViaHook(page, BOOK);
    await openReader(page, String(imported.id));
    const before = await readerCfi(page);

    await page.locator('.rr-epub__settings').click();
    const panel = page.locator('.appearance__panel');
    await panel.getByRole('button', { name: '2 pages', exact: true }).click();
    await expect(page.locator('.rr-epub')).toHaveAttribute('data-spread', '2');
    await panel.getByRole('button', { name: 'Vertical', exact: true }).click();
    await expect(page.locator('.rr-epub')).toHaveAttribute('data-direction', 'vertical');
    await panel.getByRole('button', { name: 'Close appearance settings' }).click();

    // A spread + gesture change is a layout change, not a navigation.
    await expect.poll(() => readerCfi(page), { timeout: 20_000 }).toBe(before);
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => readerCfi(page), { timeout: 10_000 }).not.toBe(before);

    await page.locator('.rr-epub__settings').click();
    await page
      .locator('.appearance__panel')
      .getByRole('button', { name: 'Continuous', exact: true })
      .click();
    await expect(page.locator('.rr-epub')).toHaveAttribute('data-flow', 'continuous');
    await expect(page.locator('.rr-epub__arrow')).toHaveCount(0);
  });
});
