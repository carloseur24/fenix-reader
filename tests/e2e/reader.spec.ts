import { expect, test, type Page } from '@playwright/test';
import {
  BOOK,
  bookFrame,
  goToSpinePage,
  idbAll,
  idbPut,
  importViaHook,
  openReader,
  openReaderSettings,
  openStudyView,
  progressFor,
  readerCfi,
  readerPercent,
  turnPage,
  visibleBookText,
} from './helpers';

async function turnNext(page: Page, times: number): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    // The displayed percentage is location-granular (one generated location
    // can span several rendered pages), and innerText includes the whole
    // chapter; a page turn is proven by the CFI and the viewport text.
    const beforeText = await visibleBookText(page);
    // On a phone this opens the settings sheet, clicks its Next button and
    // closes the sheet again, so the viewport text is read with no overlay.
    await turnPage(page, 'next');
    await expect
      .poll(async () => (await visibleBookText(page)) !== beforeText, { timeout: 10_000 })
      .toBe(true);
  }
}

test.describe('EPUB reading, resume and appearance', () => {
  test('import → read forward → reload restores the same page text and percent', async ({
    page,
  }) => {
    const imported = await importViaHook(page, BOOK);
    await openReader(page, String(imported.id));

    await turnNext(page, 3);
    const cfiBefore = await readerCfi(page);
    const textBefore = await visibleBookText(page);
    const percentBefore = await readerPercent(page);

    // The debounce is 400 ms; wait for the row the reload will read.
    await expect
      .poll(async () => (await progressFor(page, String(imported.id)))?.cfi)
      .toBe(cfiBefore);

    await page.reload();
    await page.waitForFunction(() => Boolean(window.__rrReader));
    await expect(page.locator('.rr-epub__loading')).toHaveCount(0, { timeout: 30_000 });
    await expect(bookFrame(page).locator('body')).not.toBeEmpty();

    const cfiAfter = await readerCfi(page);
    const textAfter = await visibleBookText(page);
    const percentAfter = await readerPercent(page);

    // The E2E contract is the visible page, not the CFI string; the property
    // gate owns byte-identical CFIs.
    expect(textAfter).toBe(textBefore);
    expect(Math.abs(percentAfter - percentBefore)).toBeLessThanOrEqual(1);
  });

  test('font, size and theme survive a reload with identical computed values', async ({
    page,
  }) => {
    const imported = await importViaHook(page, BOOK);
    await openReader(page, String(imported.id));

    // The floating Aa trigger is hidden on a phone; the sheet row owns it.
    await openReaderSettings(page);
    await page.locator('[data-reader-appearance]').click();
    const panel = page.locator('.appearance__panel');
    await panel.getByRole('tab', { name: 'Type', exact: true }).click();
    await page.getByRole('button', { name: 'Lora', exact: true }).click();

    const size = page.locator('.appearance__range').first();
    await size.focus();
    for (let index = 0; index < 3; index += 1) await page.keyboard.press('ArrowRight');

    await panel.getByRole('tab', { name: 'Theme', exact: true }).click();
    await page.getByRole('button', { name: 'Night theme' }).click();
    await page.getByRole('button', { name: 'Close appearance settings' }).click();

    await expect
      .poll(() => page.evaluate(() => document.documentElement.dataset.theme))
      .toBe('night');
    const before = await page
      .frameLocator('.rr-epub__viewer iframe')
      .locator('body')
      .evaluate((body) => {
        const style = getComputedStyle(body);
        return { fontFamily: style.fontFamily, fontSize: style.fontSize };
      });
    expect(before.fontFamily.toLowerCase()).toContain('lora');
    expect(before.fontSize).toBe('22px');

    await page.reload();
    await page.waitForFunction(() => Boolean(window.__rrReader));
    await expect(page.locator('.rr-epub__loading')).toHaveCount(0, { timeout: 30_000 });
    await expect(bookFrame(page).locator('body')).not.toBeEmpty();

    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('night');
    const after = await page
      .frameLocator('.rr-epub__viewer iframe')
      .locator('body')
      .evaluate((body) => {
        const style = getComputedStyle(body);
        return { fontFamily: style.fontFamily, fontSize: style.fontSize };
      });
    expect(after).toEqual(before);

    const settings = await idbAll(page, 'settings');
    const perBook = settings.find((row) => row.key === `appearance:${String(imported.id)}`);
    expect(perBook?.value).toMatchObject({ font: 'lora', size: 22 });
  });

  test('Ctrl +/− changes EPUB text size and Ctrl 0 resets it', async ({ page }) => {
    const imported = await importViaHook(page, BOOK);
    await openReader(page, String(imported.id));

    const body = bookFrame(page).locator('body');
    const fontSize = () =>
      body.evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize));

    expect(await fontSize()).toBe(19);

    // The page lives in an iframe, so the shortcut must be captured there.
    await body.press('Control+=');
    await expect.poll(fontSize).toBeGreaterThan(19);
    const zoomed = await fontSize();

    await body.press('Control+0');
    await expect.poll(fontSize).toBe(19);

    await openReaderSettings(page);
    await page.locator('[data-reader-appearance]').click();
    await page
      .locator('.appearance__panel')
      .getByRole('tab', { name: 'Type', exact: true })
      .click();
    const zoomRow = page.locator('.appearance__zoom');
    await expect(zoomRow).toBeVisible();
    await expect(zoomRow).toContainText('100%');
    await zoomRow.getByRole('button', { name: 'Zoom in' }).click();
    await expect(zoomRow).toContainText('125%');
    expect(zoomed).toBeGreaterThan(19);

    const settings = await idbAll(page, 'settings');
    const perBook = settings.find((row) => row.key === `appearance:${String(imported.id)}`);
    expect(perBook?.value).toMatchObject({ zoom: 125 });
  });

  test('bookmark → reload → row exists → jump lands on the same visible text', async ({
    page,
  }) => {
    const imported = await importViaHook(page, BOOK);
    const bookId = String(imported.id);
    await openReader(page, bookId);

    await turnNext(page, 2);
    const textAtBookmark = await visibleBookText(page);
    const cfiAtBookmark = await readerCfi(page);

    await openStudyView(page, 'bookmarks');
    await page.getByRole('button', { name: 'Bookmark this page' }).click();
    await expect(page.locator('[data-bookmark-id]')).toHaveCount(1);

    await expect
      .poll(async () => (await idbAll(page, 'bookmarks')).length)
      .toBe(1);
    const stored = (await idbAll(page, 'bookmarks'))[0]!;
    expect(stored.cfi).toBe(cfiAtBookmark);
    // A page-position bookmark paints no mark in the text.
    await expect(page.locator('.rr-bm')).toHaveCount(0);

    await page.reload();
    await page.waitForFunction(() => Boolean(window.__rrReader));
    await expect(page.locator('.rr-epub__loading')).toHaveCount(0, { timeout: 30_000 });

    // Move away from the bookmark so the jump is what puts us back.
    await goToSpinePage(page, 1);
    await expect.poll(() => readerCfi(page)).not.toBe(cfiAtBookmark);

    await openStudyView(page, 'bookmarks');
    const row = page.locator('[data-bookmark-id]').first();
    await expect(row).toBeVisible();
    await row.locator('.bookmark-row__main').click();
    await expect
      .poll(async () => (await visibleBookText(page)).includes(textAtBookmark.slice(0, 40)))
      .toBe(true);
    await expect.poll(() => readerCfi(page)).toBe(cfiAtBookmark);
  });

  test('a selection bookmark is underlined and survives reload', async ({ page }) => {
    const imported = await importViaHook(page, BOOK);
    await openReader(page, String(imported.id));

    const iframe = page.locator('.rr-epub__viewer iframe');
    await expect(iframe).toBeVisible({ timeout: 30_000 });
    const frame = await (await iframe.elementHandle())!.contentFrame();
    await frame!.waitForSelector('p');
    await frame!.evaluate(() => {
      const paragraph = document.querySelector('p');
      const node = paragraph?.firstChild;
      if (!node) throw new Error('no paragraph text');
      const range = document.createRange();
      range.setStart(node, 0);
      range.setEnd(node, Math.min(15, node.textContent?.length ?? 0));
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
    });

    const panel = page.locator('[data-selection-panel="true"]');
    await expect(panel).toBeVisible({ timeout: 10_000 });
    await panel.locator('[data-selection-action="bookmark"]').click();
    await expect
      .poll(async () => (await idbAll(page, 'bookmarks')).length, { timeout: 10_000 })
      .toBe(1);
    const stored = (await idbAll(page, 'bookmarks'))[0]!;
    expect(typeof stored.cfiRange).toBe('string');
    await expect.poll(() => page.locator('.rr-bm').count(), { timeout: 10_000 }).toBe(1);

    await page.reload();
    await page.waitForFunction(() => Boolean(window.__rrReader));
    await expect(page.locator('.rr-epub__viewer iframe')).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => page.locator('.rr-bm').count(), { timeout: 15_000 }).toBe(1);
  });

  test('an old range-less bookmark recovers its underline and shows linked notes on hover', async ({
    page,
  }) => {
    const imported = await importViaHook(page, BOOK);
    const bookId = String(imported.id);
    await openReader(page, bookId);

    const iframe = page.locator('.rr-epub__viewer iframe');
    await expect(iframe).toBeVisible({ timeout: 30_000 });
    const frame = await (await iframe.elementHandle())!.contentFrame();
    await frame!.waitForSelector('p');
    await frame!.evaluate(() => {
      const paragraph = document.querySelector('p');
      const node = paragraph?.firstChild;
      if (!node) throw new Error('no paragraph text');
      const range = document.createRange();
      range.setStart(node, 0);
      range.setEnd(node, Math.min(25, node.textContent?.length ?? 0));
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
    });
    const panel = page.locator('[data-selection-panel="true"]');
    await expect(panel).toBeVisible({ timeout: 10_000 });
    await panel.locator('[data-selection-action="bookmark"]').click();
    await expect
      .poll(async () => (await idbAll(page, 'bookmarks')).length, { timeout: 10_000 })
      .toBe(1);

    // Rewrite the saved row as an old bookmark (point CFI + excerpt, no
    // cfiRange) and add a linked comment.
    const saved = (await idbAll(page, 'bookmarks'))[0]!;
    const originalRange = saved.cfiRange;
    expect(typeof originalRange).toBe('string');
    const legacy = { ...saved };
    delete (legacy as Record<string, unknown>).cfiRange;
    await idbPut(page, 'bookmarks', legacy);
    await idbPut(page, 'notes', {
      id: 'note_hover_test',
      bookId,
      body: 'My comment on this passage',
      source: 'typed',
      bookmarkIds: [String(saved.id)],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    await page.reload();
    await page.waitForFunction(() => Boolean(window.__rrReader));
    await expect(page.locator('.rr-epub__viewer iframe')).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => page.locator('.rr-bm').count(), { timeout: 15_000 }).toBe(1);
    await expect
      .poll(async () => (await idbAll(page, 'bookmarks'))[0]?.cfiRange)
      .toBe(originalRange);

    const box = await page.locator('.rr-bm').first().boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await expect(page.locator('.rr-epub__tip')).toBeVisible({ timeout: 5_000 });
    await expect(page.locator('.rr-epub__tip')).toContainText('My comment on this passage');
  });

  test('typed note → reload → present with source typed', async ({ page }) => {
    const imported = await importViaHook(page, BOOK);
    const bookId = String(imported.id);
    await openReader(page, bookId);

    await openStudyView(page, 'notes');
    await page.getByRole('button', { name: 'New note' }).first().click();
    await page.locator('.notes-composer__textarea').fill('A typed thought about attention.');
    await page.getByRole('button', { name: 'Save note' }).click();

    await expect.poll(async () => (await idbAll(page, 'notes')).length).toBe(1);
    const note = (await idbAll(page, 'notes'))[0]!;
    expect(note).toMatchObject({ body: 'A typed thought about attention.', source: 'typed' });
    expect(note.bookId).toBe(bookId);

    await page.reload();
    await page.waitForFunction(() => Boolean(window.__rrReader));
    await openStudyView(page, 'notes');
    await expect(page.getByText('A typed thought about attention.')).toBeVisible();
  });
});

test.describe('dictated note', () => {
  test('interim is never saved, the final text is saved as source voice', async ({ page }) => {
    await page.addInitScript(() => {
      class FakeRecognition {
        continuous = false;
        interimResults = false;
        maxAlternatives = 1;
        lang = '';
        onstart: (() => void) | null = null;
        onresult: ((event: unknown) => void) | null = null;
        onerror: ((event: unknown) => void) | null = null;
        onend: (() => void) | null = null;

        constructor() {
          (window as unknown as { __fakeSpeech: { instance: unknown } }).__fakeSpeech.instance =
            this;
        }

        start(): void {
          setTimeout(() => this.onstart?.(), 0);
        }

        stop(): void {
          this.onend?.();
        }

        abort(): void {
          /* stopped by the app */
        }

        emit(results: Array<{ text: string; final: boolean }>): void {
          const list: Record<number, unknown> = {};
          results.forEach((result, index) => {
            list[index] = {
              isFinal: result.final,
              length: 1,
              0: { transcript: result.text, confidence: 0.9 },
            };
          });
          this.onresult?.({
            resultIndex: 0,
            results: Object.assign(list, { length: results.length }),
          });
        }
      }

      const fake = {
        instance: null as FakeRecognition | null,
        interim(text: string) {
          fake.instance?.emit([{ text, final: false }]);
        },
        final(text: string) {
          fake.instance?.emit([{ text, final: true }]);
        },
        error(code: string) {
          fake.instance?.onerror?.({ error: code });
        },
      };
      (window as unknown as { __fakeSpeech: typeof fake }).__fakeSpeech = fake;
      (window as unknown as { SpeechRecognition: unknown }).SpeechRecognition = FakeRecognition;
    });

    const imported = await importViaHook(page, BOOK);
    await openReader(page, String(imported.id));

    await openStudyView(page, 'notes');
    await page.getByRole('button', { name: 'New note' }).first().click();
    await page.getByRole('button', { name: 'Dictate this note' }).click();
    await expect(page.getByRole('button', { name: 'Stop dictation' })).toBeVisible();

    await page.evaluate(() =>
      (window as unknown as { __fakeSpeech: { interim: (text: string) => void } }).__fakeSpeech.interim(
        'not saved yet',
      ),
    );
    await expect(page.locator('.dictation__interim')).toHaveText('not saved yet');
    await expect(page.locator('.notes-composer__textarea')).toHaveValue('');

    await page.evaluate(() =>
      (window as unknown as { __fakeSpeech: { final: (text: string) => void } }).__fakeSpeech.final(
        'A dictated thought.',
      ),
    );
    await expect(page.locator('.notes-composer__textarea')).toHaveValue('A dictated thought.');

    await page.getByRole('button', { name: 'Save note' }).click();
    await expect.poll(async () => (await idbAll(page, 'notes')).length).toBe(1);
    expect((await idbAll(page, 'notes'))[0]).toMatchObject({
      body: 'A dictated thought.',
      source: 'voice',
    });

    await page.reload();
    await page.waitForFunction(() => Boolean(window.__rrReader));
    await openStudyView(page, 'notes');
    await expect(page.getByText('A dictated thought.')).toBeVisible();
    await expect(page.locator('.notes-badge').filter({ hasText: 'Voice' })).toBeVisible();
  });
});
