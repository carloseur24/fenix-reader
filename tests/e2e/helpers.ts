/**
 * Shared Playwright helpers.
 *
 * The app is a browser-only PWA: tests read IndexedDB directly through the
 * page (no extra window hooks beyond `__rrReader`/`__rrIngest`), and read the
 * book through the rendition's iframe so assertions are about what a reader
 * actually sees.
 */
import { expect, type Page } from '@playwright/test';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const FIXTURES = path.resolve(HERE, '../fixtures/generated');

export const BOOK = path.join(FIXTURES, 'three-chapter.epub');
export const NCX_ONLY = path.join(FIXTURES, 'ncx-only.epub');
export const PDF = path.join(FIXTURES, 'forty-page.pdf');

export function propertyBook(index: number): string {
  return path.join(FIXTURES, `property-0${index}.epub`);
}

export function malformedCorpus(): string[] {
  const dir = path.join(FIXTURES, 'malformed');
  const names = (readdirSync(dir) as string[])
    .filter((name) => name.endsWith('.epub'))
    .sort();
  if (names.length !== 200) {
    throw new Error(`expected 200 malformed fixtures, found ${names.length}`);
  }
  return names.map((name) => path.join(dir, name));
}

export type IdbRow = Record<string, unknown>;

export type StudyView = 'ask' | 'notes' | 'bookmarks' | 'listen';

/** Read every row of one store. Returns plain JSON (callers map fields). */
export async function idbAll(page: Page, store: string): Promise<IdbRow[]> {
  return page.evaluate(
    (storeName) =>
      new Promise<IdbRow[]>((resolve, reject) => {
        const request = indexedDB.open('reading-room');
        request.onerror = () => reject(new Error(String(request.error?.message)));
        request.onsuccess = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(storeName)) {
            db.close();
            resolve([]);
            return;
          }
          const tx = db.transaction(storeName, 'readonly');
          const all = tx.objectStore(storeName).getAll();
          all.onerror = () => reject(new Error(String(all.error?.message)));
          all.onsuccess = () => {
            const rows = all.result as IdbRow[];
            db.close();
            resolve(
              rows.map((row) => {
                const copy: IdbRow = { ...row };
                // Blobs do not serialize; drop them for the tests that only
                // need ids/titles.
                if (copy.fileBlob instanceof Blob) delete copy.fileBlob;
                if (copy.coverBlob instanceof Blob) delete copy.coverBlob;
                return copy;
              }),
            );
          };
        };
      }),
    store,
  );
}

export async function idbGet(page: Page, store: string, key: string): Promise<IdbRow | null> {
  const rows = await idbAll(page, store);
  return rows.find((row) => Object.values(row).includes(key)) ?? null;
}

/** Write one whole row, exactly like the app's own `put`. */
export async function idbPut(page: Page, store: string, row: IdbRow): Promise<void> {
  await page.evaluate(
    ({ storeName, value }) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('reading-room');
        request.onerror = () => reject(new Error(String(request.error?.message)));
        request.onsuccess = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(storeName)) {
            db.close();
            reject(new Error(`missing store ${storeName}`));
            return;
          }
          const tx = db.transaction(storeName, 'readwrite');
          tx.objectStore(storeName).put(value);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            reject(new Error(String(tx.error?.message)));
          };
        };
      }),
    { storeName: store, value: row },
  );
}

/** Delete one row directly; used to simulate a deletion from another surface. */
export async function idbDelete(page: Page, store: string, key: string): Promise<void> {
  await page.evaluate(
    ({ storeName, rowKey }) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('reading-room');
        request.onerror = () => reject(new Error(String(request.error?.message)));
        request.onsuccess = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(storeName)) {
            db.close();
            resolve();
            return;
          }
          const tx = db.transaction(storeName, 'readwrite');
          tx.objectStore(storeName).delete(rowKey);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            reject(new Error(String(tx.error?.message)));
          };
        };
      }),
    { storeName: store, rowKey: key },
  );
}

export async function bookByTitle(page: Page, title: string): Promise<IdbRow> {
  let found: IdbRow | undefined;
  await expect
    .poll(async () => {
      const books = await idbAll(page, 'books');
      found = books.find((book) => book.title === title);
      return Boolean(found);
    })
    .toBe(true);
  return found!;
}

export async function progressFor(page: Page, bookId: string): Promise<IdbRow | null> {
  const rows = await idbAll(page, 'progress');
  return rows.find((row) => row.bookId === bookId) ?? null;
}

export interface CoverInfo {
  hasCover: boolean;
  type: string | null;
  size: number;
  width: number;
  height: number;
}

/**
 * Read one book's stored cover without dropping the blob.
 *
 * `idbAll` strips blobs because most tests only need ids and titles; a cover
 * assertion needs the real `Blob`, so this opens the row inside the page,
 * keeps it, and decodes its dimensions with `createImageBitmap` (closing the
 * bitmap) or an `<img>` fallback.
 */
export async function coverInfo(page: Page, bookId: string): Promise<CoverInfo> {
  return page.evaluate(async (id) => {
    const row = await new Promise<Record<string, unknown> | undefined>((resolve, reject) => {
      const request = indexedDB.open('reading-room');
      request.onerror = () => reject(new Error(String(request.error?.message)));
      request.onsuccess = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('books')) {
          db.close();
          resolve(undefined);
          return;
        }
        const tx = db.transaction('books', 'readonly');
        const get = tx.objectStore('books').get(id);
        get.onerror = () => {
          db.close();
          reject(new Error(String(get.error?.message)));
        };
        get.onsuccess = () => {
          const value = get.result as Record<string, unknown> | undefined;
          db.close();
          resolve(value);
        };
      };
    });

    const blob = row?.coverBlob;
    if (!(blob instanceof Blob)) {
      return { hasCover: false, type: null, size: 0, width: 0, height: 0 };
    }

    const info: CoverInfo = {
      hasCover: true,
      type: blob.type,
      size: blob.size,
      width: 0,
      height: 0,
    };

    if (typeof createImageBitmap === 'function') {
      let bitmap: ImageBitmap | null = null;
      try {
        bitmap = await createImageBitmap(blob);
      } catch {
        bitmap = null;
      }
      if (bitmap) {
        info.width = bitmap.width;
        info.height = bitmap.height;
        bitmap.close();
        return info;
      }
    }

    const url = URL.createObjectURL(blob);
    try {
      const image = new Image();
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error('cover blob failed to decode'));
        image.src = url;
      });
      info.width = image.naturalWidth;
      info.height = image.naturalHeight;
    } finally {
      URL.revokeObjectURL(url);
    }
    return info;
  }, bookId);
}

export async function importViaHook(
  page: Page,
  filePath: string,
  name = path.basename(filePath),
): Promise<IdbRow> {
  await page.goto('/?e2e=1');
  await page.waitForFunction(() => typeof window.__rrIngest === 'function');
  const bytes = Array.from(readFileSync(filePath));
  const result = await page.evaluate(
    async ({ bytes: data, fileName }) => {
      const file = new File([new Uint8Array(data)], fileName, {
        type: fileName.endsWith('.pdf') ? 'application/pdf' : 'application/epub+zip',
      });
      const imported = await window.__rrIngest!(file);
      const book = imported.book;
      return { id: book.id, title: book.title, kind: book.kind };
    },
    { bytes, fileName: name },
  );
  return result;
}

export async function importViaShelf(page: Page, filePath: string): Promise<void> {
  // `/` is the public landing page; the shelf (and its file input) lives at
  // `/library`. The `?e2e=1` flag only unlocks the ingest hook.
  await page.goto('/library?e2e=1');
  await page.locator('input[type=file]').setInputFiles(filePath);
  await expect(page.locator('.lib-card').last()).toBeVisible({ timeout: 30_000 });
}

export async function openReader(page: Page, bookId: string): Promise<void> {
  await page.goto(`/read/${bookId}?e2e=1`);
  await waitForReaderReady(page);
}

export function bookFrame(page: Page) {
  return page.frameLocator('.rr-epub__viewer iframe');
}

export async function bookText(page: Page): Promise<string> {
  const text = await bookFrame(page).locator('body').innerText();
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * The text actually visible in the reader's clipped viewport.
 *
 * Paginated epub.js does not scroll the iframe: it lays the chapter out in
 * columns inside a wide iframe (1600 px here) and slides that iframe left
 * inside a 356 px clipped viewer. So text-node rects must be mapped from the
 * iframe's coordinate space into the page, then intersected with the viewer.
 */
export async function visibleBookText(page: Page, maxChars = 600): Promise<string> {
  const geometry = await page.evaluate(() => {
    const frame = document.querySelector<HTMLIFrameElement>('.rr-epub__viewer iframe');
    const clip = document.querySelector<HTMLElement>('.rr-epub__viewport');
    if (!frame || !clip) return null;
    const f = frame.getBoundingClientRect();
    const c = clip.getBoundingClientRect();
    return {
      frameLeft: f.left,
      frameTop: f.top,
      clipLeft: c.left,
      clipTop: c.top,
      clipRight: c.right,
      clipBottom: c.bottom,
    };
  });
  if (!geometry) return '';

  const nodes = await bookFrame(page)
    .locator('body')
    .evaluate((body) => {
      const doc = body.ownerDocument;
      const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT);
      const out: Array<{ text: string; left: number; top: number; right: number; bottom: number }> = [];
      let node = walker.nextNode();
      while (node) {
        const parent = node.parentElement;
        const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (text && parent && !['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(parent.tagName)) {
          const range = doc.createRange();
          range.selectNodeContents(node);
          const rect = range.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            out.push({
              text,
              left: rect.left,
              top: rect.top,
              right: rect.right,
              bottom: rect.bottom,
            });
          }
        }
        node = walker.nextNode();
      }
      return out;
    });

  const parts: string[] = [];
  let used = 0;
  for (const node of nodes) {
    const left = geometry.frameLeft + node.left;
    const right = geometry.frameLeft + node.right;
    const top = geometry.frameTop + node.top;
    const bottom = geometry.frameTop + node.bottom;
    const intersects =
      right > geometry.clipLeft &&
      left < geometry.clipRight &&
      bottom > geometry.clipTop &&
      top < geometry.clipBottom;
    if (!intersects) continue;
    parts.push(node.text);
    used += node.text.length + 1;
    if (used >= maxChars) break;
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

export async function waitForReaderReady(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const handle = window.__rrReader;
      if (!handle) return false;
      try {
        const location = handle.getLocation();
        return typeof location?.cfi === 'string' && location.cfi.startsWith('epubcfi(');
      } catch {
        return false;
      }
    },
    undefined,
    { timeout: 30_000 },
  );
  await expect(page.locator('.rr-epub__loading')).toHaveCount(0);
  await expect(bookFrame(page).locator('body')).not.toBeEmpty({ timeout: 15_000 });
}

export async function readerCfi(page: Page): Promise<string> {
  return page.evaluate(() => {
    const handle = window.__rrReader;
    if (!handle) throw new Error('no reader handle');
    return handle.getLocation().cfi ?? '';
  });
}

/**
 * The phone chrome is behind one settings button (below 1024px). The button
 * is hidden on desktop, where the toolbar and rail are always on screen.
 */
export function isMobileChrome(page: Page): boolean {
  return (page.viewportSize()?.width ?? 0) < 1024;
}

export async function openReaderSettings(page: Page): Promise<void> {
  if (!isMobileChrome(page)) return;
  const button = page.locator('[data-reader-settings]');
  const sheet = page.locator('[data-reader-sheet]');
  if (await sheet.isVisible()) return;
  await button.click();
  await expect(sheet).toBeVisible();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(sheet).toHaveAttribute('aria-hidden', 'false');
}

export async function closeReaderSettings(page: Page): Promise<void> {
  if (!isMobileChrome(page)) return;
  const button = page.locator('[data-reader-settings]');
  const sheet = page.locator('[data-reader-sheet]');
  if (!(await sheet.isVisible())) return;
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(sheet).toHaveAttribute('aria-hidden', 'true');
}

/**
 * The app computes percent from `rendition.location.start.percentage` and
 * paints it into the toolbar. That toolbar now lives inside the closed sheet
 * on a phone, so the helper opens the sheet, reads the app's number, and
 * closes it again when it was the one that opened it. `window.__rrReader`
 * proves the rendition (the real location source) is live before reading; a
 * non-numeric paint throws here instead of turning into `NaN` in an assertion.
 */
export async function readerPercent(page: Page): Promise<number> {
  const cfi = await page.evaluate(() => {
    const handle = window.__rrReader;
    try {
      return handle?.getLocation().cfi ?? '';
    } catch {
      return '';
    }
  });
  if (!cfi.startsWith('epubcfi(')) {
    throw new Error(`readerPercent: no live EPUB location (cfi ${JSON.stringify(cfi)})`);
  }

  const mobile = isMobileChrome(page);
  const sheet = page.locator('[data-reader-sheet]');
  const openedHere = mobile && !(await sheet.isVisible());
  if (openedHere) await openReaderSettings(page);

  const text = (await page.locator('.rr-epub__percent').innerText()).trim();
  if (openedHere) await closeReaderSettings(page);

  const percent = Number.parseInt(text.replace('%', ''), 10);
  if (!Number.isFinite(percent)) {
    throw new Error(
      `readerPercent: app painted ${JSON.stringify(text)} (not a number) at ${cfi}`,
    );
  }
  return percent;
}

/**
 * One page turn through the chrome a reader actually has at this width: the
 * settings sheet's page controls on a phone, ArrowRight/ArrowLeft on desktop.
 */
export async function turnPage(page: Page, direction: 'next' | 'prev'): Promise<void> {
  const before = await readerCfi(page);
  if (isMobileChrome(page)) {
    await openReaderSettings(page);
    await page
      .locator('.rr-epub__bar')
      .getByRole('button', { name: direction === 'next' ? 'Next page' : 'Previous page' })
      .click();
    await expect.poll(() => readerCfi(page), { timeout: 10_000 }).not.toBe(before);
    await closeReaderSettings(page);
  } else {
    await page.keyboard.press(direction === 'next' ? 'ArrowRight' : 'ArrowLeft');
    await expect.poll(() => readerCfi(page), { timeout: 10_000 }).not.toBe(before);
  }
}

/** Drive the frozen ReaderHandle; resolves after goTo settles. */
export async function goToSpinePage(page: Page, pageNumber: number): Promise<void> {
  await page.evaluate(async (target) => {
    const handle = window.__rrReader;
    if (!handle) throw new Error('no reader handle');
    await handle.goTo({ page: target });
  }, pageNumber);
}

export async function openRail(page: Page): Promise<void> {
  const rail = page.locator('[data-rail]');

  if (!isMobileChrome(page)) {
    // Desktop keeps the two-pane rail permanently open.
    await expect(rail).toBeVisible();
    return;
  }

  if (await rail.evaluate((node) => node.classList.contains('is-open'))) return;

  // On a phone the reader top bar's Study button is the sheet trigger. The
  // floating `.rail-fab` is the fallback for reader-less pages.
  const barTrigger = page.locator('.reader-bar [data-sheet-toggle]');
  const trigger = (await barTrigger.isVisible())
    ? barTrigger
    : page.locator('[data-sheet-toggle]').first();
  await trigger.click();
  await expect(rail).toHaveClass(/is-open/);
  await expect(rail).toBeVisible();
}

/**
 * One section of the Ask context picker, addressed by its visible heading.
 *
 * The sections render in a fixed order (Note groups → Notes → Bookmarks), so a
 * positional select silently breaks whenever a section is added. Address the
 * data the test seeds instead.
 */
export function askPickerSection(page: Page, heading: 'Notes' | 'Bookmarks' | 'Note groups') {
  return page.locator('.ask-picker__section').filter({
    has: page.locator('h5.ask-picker__section-title', {
      hasText: new RegExp(`^${heading}$`),
    }),
  });
}

/**
 * Open the rail (if needed) and select one of the four study views by its tab.
 * `[data-study-view]` on the shell is the assertion anchor; the tab ids are
 * stable (`study-tab-<view>`).
 */
export async function openStudyView(page: Page, view: StudyView): Promise<void> {
  await openRail(page);
  const tab = page.locator(`#study-tab-${view}`);
  await expect(tab).toBeVisible();
  if ((await tab.getAttribute('aria-selected')) !== 'true') {
    await tab.click();
  }
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator(`[data-study-view="${view}"]`)).toBeVisible();
  await expect(page.locator(`#study-panel-${view}`)).toBeVisible();
}

/**
 * Point the Ask surface at the mocked DeepSeek provider. The caller owns the
 * `/models` and `/chat/completions` routes; this only drives the visible
 * settings sheet exactly as a reader would.
 */
export async function connectAskProvider(
  page: Page,
  key = 'sk-test-1234567890',
): Promise<void> {
  const gear = page.getByRole('button', { name: 'Ask settings' });
  await expect(gear).toBeEnabled();
  await gear.click();

  const sheet = page.locator('.chat-settings');
  await expect(sheet).toBeVisible();

  await page.selectOption('#chat-provider', 'deepseek');
  await expect(page.locator('#chat-key')).toBeVisible();
  await page.locator('#chat-key').fill(key);
  await page.getByRole('button', { name: 'Save key' }).click();
  await expect(page.locator('.chat-status__key')).toContainText(`…${key.slice(-4)}`);

  await page.getByRole('button', { name: 'Done' }).click();
  await expect(sheet).toBeHidden();
}

/**
 * The one-scroll invariant: the active study panel must be the only vertical
 * scroller between the sheet root and the panel. Textareas/pre are excluded
 * (they scroll their own content by design, not the study page).
 */
export async function expectSingleScroll(page: Page): Promise<void> {
  const report = await page.evaluate(() => {
    const view = document.querySelector<HTMLElement>('.study-shell__view');
    if (!view) return { missing: true, overflowY: '', nested: [], ancestors: [] };

    const label = (element: Element): string => {
      const name = element.tagName.toLowerCase();
      const classes =
        typeof element.className === 'string'
          ? element.className.trim().split(/\s+/).filter(Boolean).join('.')
          : '';
      return classes ? `${name}.${classes}` : name;
    };

    const nested: string[] = [];
    for (const element of Array.from(view.querySelectorAll<HTMLElement>('*'))) {
      if (/^(TEXTAREA|INPUT|SELECT|PRE|CODE)$/.test(element.tagName)) continue;
      const style = getComputedStyle(element);
      if (
        (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
        element.scrollHeight > element.clientHeight + 1
      ) {
        nested.push(label(element));
      }
    }

    const ancestors: string[] = [];
    let parent = view.parentElement;
    while (parent && parent !== document.documentElement) {
      const style = getComputedStyle(parent);
      if (style.overflowY === 'auto' || style.overflowY === 'scroll') {
        ancestors.push(label(parent));
      }
      parent = parent.parentElement;
    }

    return {
      missing: false,
      overflowY: getComputedStyle(view).overflowY,
      nested,
      ancestors,
    };
  });

  expect(report.missing, 'study shell view is mounted').toBe(false);
  expect(report.nested, 'a study view may not add its own scroller').toEqual([]);
  expect(report.ancestors, 'no ancestor may scroll the study view').toEqual([]);
  expect(report.overflowY).toMatch(/auto|scroll/);
}

/** No page-level or study-panel horizontal overflow at the current width. */
export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const report = await page.evaluate(() => {
    const view = document.querySelector<HTMLElement>('.study-shell__view');
    return {
      pageScroll: document.documentElement.scrollWidth,
      windowWidth: window.innerWidth,
      viewScroll: view?.scrollWidth ?? 0,
      viewWidth: view?.clientWidth ?? 0,
    };
  });

  expect(report.pageScroll).toBeLessThanOrEqual(report.windowWidth + 1);
  if (report.viewWidth > 0) {
    expect(report.viewScroll).toBeLessThanOrEqual(report.viewWidth + 1);
  }
}

export async function iframeStyle(
  page: Page,
): Promise<{ fontFamily: string; fontSize: string }> {
  return bookFrame(page).locator('body').evaluate((body) => {
    const style = getComputedStyle(body);
    return { fontFamily: style.fontFamily, fontSize: style.fontSize };
  });
}

export async function indexedDbIsEmpty(page: Page, store: string): Promise<boolean> {
  return (await idbAll(page, store)).length === 0;
}
