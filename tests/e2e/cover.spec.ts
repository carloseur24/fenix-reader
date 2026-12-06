/**
 * Cover Studio end-to-end coverage.
 *
 * Every remote endpoint is routed: the Open Library search, its image CDN and
 * the generic `example.test` link all answer from fixtures, so the suite never
 * depends on the network or on Open Library being up. A fresh browser context
 * per test means a fresh IndexedDB.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { BOOK, PDF, coverInfo, idbAll, importViaShelf } from './helpers';
import { coverPng } from './cover-fixture';

const STUDIO = '[data-cover-studio]';

interface CanvasPoint {
  x: number;
  y: number;
}

const CENTER: CanvasPoint[] = [{ x: 0.5, y: 0.5 }];
const SIGNATURE: CanvasPoint[] = [
  { x: 0.5, y: 0.5 },
  { x: 0.25, y: 0.3 },
  { x: 0.75, y: 0.3 },
  { x: 0.3, y: 0.75 },
  { x: 0.7, y: 0.75 },
];

async function importBook(page: Page, filePath: string): Promise<string> {
  await importViaShelf(page, filePath);
  const books = await idbAll(page, 'books');
  expect(books).toHaveLength(1);
  return String(books[0]?.id);
}

async function openStudio(page: Page, bookId: string): Promise<Locator> {
  await page.locator(`[data-cover-edit="${bookId}"]`).click();
  const dialog = page.locator(STUDIO);
  await expect(dialog).toBeVisible();
  return dialog;
}

/** RGBA samples at fractional canvas coordinates; the backing size is 600 × 900. */
async function sampleCanvas(page: Page, points: CanvasPoint[]): Promise<number[]> {
  return page
    .locator(`${STUDIO} .cover-studio__canvas`)
    .evaluate((element, sampled) => {
      const canvas = element as HTMLCanvasElement;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('cover canvas has no 2D context');
      const values: number[] = [];
      for (const point of sampled) {
        const x = Math.min(canvas.width - 1, Math.max(0, Math.floor(canvas.width * point.x)));
        const y = Math.min(canvas.height - 1, Math.max(0, Math.floor(canvas.height * point.y)));
        values.push(...Array.from(context.getImageData(x, y, 1, 1).data));
      }
      return values;
    }, points);
}

/** The first paint fills the canvas white (alpha 255); an empty canvas is alpha 0. */
async function waitForCanvasPaint(page: Page): Promise<void> {
  await expect
    .poll(async () => (await sampleCanvas(page, CENTER))[3], { timeout: 15_000 })
    .toBe(255);
}

/**
 * Drive a controlled range slider. React tracks the DOM value, so the native
 * prototype setter is used before dispatching `input`; if the controlled state
 * ignores the synthetic event, the same slider is moved from the keyboard.
 */
async function setAdjustment(page: Page, name: RegExp, value: number): Promise<void> {
  const slider = page.getByRole('slider', { name });
  const row = page.locator('.cover-studio__slider').filter({ has: slider });
  const readout = row.locator('.cover-studio__readout');
  const expected = value > 0 ? `+${value}` : String(value);

  await slider.evaluate((element, next) => {
    const input = element as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (!setter) throw new Error('range value setter unavailable');
    setter.call(input, String(next));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);

  try {
    await expect.poll(() => readout.innerText(), { timeout: 2_000 }).toBe(expected);
  } catch {
    await slider.focus();
    const current = Number(await slider.inputValue());
    const presses = Math.abs(value - current);
    for (let index = 0; index < presses; index += 1) {
      await page.keyboard.press(value > current ? 'ArrowRight' : 'ArrowLeft');
    }
    await expect.poll(() => readout.innerText()).toBe(expected);
  }
  await expect(slider).toHaveValue(String(value));
}

async function saveStudio(page: Page): Promise<void> {
  const save = page.getByRole('button', { name: 'Save cover' });
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.locator(STUDIO)).toBeHidden();
}

test('upload, adjust and save a cover', async ({ page }) => {
  const bookId = await importBook(page, BOOK);
  const dialog = await openStudio(page, bookId);

  const png = coverPng();
  await dialog.locator('input[type=file]').setInputFiles(png);

  const fileInfo = dialog.locator('.cover-studio__file');
  await expect(fileInfo).toBeVisible({ timeout: 15_000 });
  await expect(fileInfo).toContainText('800 × 1200');
  await expect(fileInfo).toContainText('image/png');

  await waitForCanvasPaint(page);
  const before = await sampleCanvas(page, CENTER);

  await setAdjustment(page, /Brightness/, 80);
  await expect
    .poll(async () => (await sampleCanvas(page, CENTER)).slice(0, 3), { timeout: 15_000 })
    .not.toEqual(before.slice(0, 3));

  await saveStudio(page);

  const card = page.locator(`article.lib-card:has([data-cover-edit="${bookId}"])`);
  const cover = card.locator('img.lib-cover__img');
  await expect(cover).toBeVisible();
  await expect
    .poll(() => cover.evaluate((element) => (element as HTMLImageElement).naturalWidth))
    .toBe(600);
  await expect
    .poll(() => cover.evaluate((element) => (element as HTMLImageElement).naturalHeight))
    .toBe(900);

  const info = await coverInfo(page, bookId);
  expect(info.hasCover).toBe(true);
  expect(info.type).toBe('image/webp');
  expect(info.size).toBeGreaterThan(0);
  expect(info.width).toBe(600);
  expect(info.height).toBe(900);

  await expect(page.locator('.lib-notice', { hasText: 'Cover saved.' })).toBeVisible();
});

test('a linked image is fetched, re-encoded and saved', async ({ page }) => {
  const png = coverPng();
  await page.route('https://example.test/cover.png', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/png',
      headers: { 'access-control-allow-origin': '*' },
      body: png.buffer,
    }),
  );

  const bookId = await importBook(page, BOOK);
  const dialog = await openStudio(page, bookId);

  await dialog.locator('[data-cover-tab="url"]').click();
  await page.getByLabel('Image address').fill('https://example.test/cover.png');
  await page.getByRole('button', { name: 'Load image' }).click();

  await expect(dialog.locator('.cover-studio__file')).toContainText('800 × 1200', {
    timeout: 15_000,
  });
  // The link path decodes to a canvas: the remote URL is never an <img src>.
  await expect(dialog.locator('img')).toHaveCount(0);

  await saveStudio(page);
  const info = await coverInfo(page, bookId);
  expect(info.hasCover).toBe(true);
  expect(info.type).toBe('image/webp');
  expect(info.size).toBeGreaterThan(0);
  expect(info.width).toBe(600);
  expect(info.height).toBe(900);
});

test('user-supplied URLs are scheme-checked before any request', async ({ page }) => {
  const png = coverPng();
  let requests = 0;
  await page.route('https://example.test/**', async (route) => {
    requests += 1;
    await route.fulfill({
      status: 200,
      contentType: 'image/png',
      headers: { 'access-control-allow-origin': '*' },
      body: png.buffer,
    });
  });

  const bookId = await importBook(page, BOOK);
  const dialog = await openStudio(page, bookId);
  await dialog.locator('[data-cover-tab="url"]').click();

  const input = page.getByLabel('Image address');
  const load = page.getByRole('button', { name: 'Load image' });
  const error = dialog.locator('.cover-studio__error');

  await input.fill('javascript:alert(1)');
  await load.click();
  await expect(error).toContainText('Only http and https addresses are supported.');
  expect(requests).toBe(0);
  await expect(dialog).toBeVisible();

  await input.fill('http://example.test/cover.png');
  await load.click();
  await expect(error).toContainText('This page is secure, so the image must use https.');
  expect(requests).toBe(0);
  await expect(dialog).toBeVisible();

  // The guard is not a dead end: a valid https URL still reaches the network.
  await input.fill('https://example.test/cover.png');
  await load.click();
  await expect(dialog.locator('.cover-studio__file')).toContainText('800 × 1200', {
    timeout: 15_000,
  });
  expect(requests).toBe(1);

  await saveStudio(page);
  expect((await coverInfo(page, bookId)).hasCover).toBe(true);
});

test('Open Library search skips coverless docs and saves the chosen cover', async ({ page }) => {
  const png = coverPng();
  const search = {
    numFound: 2,
    docs: [
      {
        key: '/works/OL1W',
        title: 'The Quiet Room',
        author_name: ['Test Author'],
        cover_i: 101,
        first_publish_year: 2020,
      },
      {
        key: '/works/OL2W',
        title: 'The Quiet Room',
        author_name: ['Test Author'],
        first_publish_year: 2021,
      },
    ],
  };

  await page.route('https://openlibrary.org/search.json**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify(search),
    }),
  );
  await page.route('https://covers.openlibrary.org/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/png',
      headers: { 'access-control-allow-origin': '*' },
      body: png.buffer,
    }),
  );

  const bookId = await importBook(page, BOOK);
  const dialog = await openStudio(page, bookId);
  await dialog.locator('[data-cover-tab="openlibrary"]').click();

  const searchInput = page.getByLabel('Search Open Library');
  await expect(searchInput).toHaveValue('The Quiet Room Test Author');
  await page.getByRole('button', { name: 'Search', exact: true }).click();

  const result = dialog.locator('[data-cover-result="101"]');
  await expect(result).toBeVisible();
  await expect(dialog.locator('.cover-studio__result')).toHaveCount(1);

  const thumbnail = result.locator('.cover-studio__thumb img');
  // The CSP is local-only, so the remote thumbnail is fetched through the
  // validating pipeline and rendered as a blob URL, never as a remote src.
  await expect(thumbnail).toHaveAttribute('src', /^blob:/);

  const attribution = page.getByRole('link', { name: 'Covers from Open Library' });
  await expect(attribution).toHaveAttribute('target', '_blank');
  await expect(attribution).toHaveAttribute('rel', /noopener/);

  await result.click();
  await expect(dialog.locator('.cover-studio__file')).toContainText('800 × 1200', {
    timeout: 15_000,
  });

  await saveStudio(page);
  const info = await coverInfo(page, bookId);
  expect(info.hasCover).toBe(true);
  expect(info.type).toBe('image/webp');
  expect(info.size).toBeGreaterThan(0);
  expect(info.width).toBe(600);
  expect(info.height).toBe(900);
});

test('the first PDF page becomes a raster cover', async ({ page }) => {
  const bookId = await importBook(page, PDF);
  const dialog = await openStudio(page, bookId);

  const pdfTab = dialog.locator('[data-cover-tab="pdf-page"]');
  await expect(pdfTab).toBeVisible();
  await pdfTab.click();

  await dialog.locator('[data-cover-pdf-first-page]').click();
  await expect(dialog.locator('.cover-studio__file')).toContainText('600 × 900', {
    timeout: 60_000,
  });

  await saveStudio(page);
  const info = await coverInfo(page, bookId);
  expect(info.hasCover).toBe(true);
  expect(info.type).toBe('image/webp');
  expect(info.size).toBeGreaterThan(0);
  expect(info.width).toBe(600);
  expect(info.height).toBe(900);
});

test('a generated cover shuffles and saves', async ({ page }) => {
  const bookId = await importBook(page, BOOK);
  const dialog = await openStudio(page, bookId);

  await dialog.locator('[data-cover-tab="generated"]').click();
  await page.locator('[data-cover-generate]').click();
  await expect(dialog.locator('.cover-studio__file')).toBeVisible({ timeout: 15_000 });
  await waitForCanvasPaint(page);

  const before = await sampleCanvas(page, SIGNATURE);
  await page.locator('[data-cover-shuffle]').click();
  await expect
    .poll(async () => sampleCanvas(page, SIGNATURE), { timeout: 15_000 })
    .not.toEqual(before);

  await saveStudio(page);
  const info = await coverInfo(page, bookId);
  expect(info.hasCover).toBe(true);
  expect(info.type).toBe('image/webp');
  expect(info.size).toBeGreaterThan(0);
  expect(info.width).toBe(600);
  expect(info.height).toBe(900);
});

test('the studio is a labelled modal with keyboard tabs and focus return', async ({ page }) => {
  const bookId = await importBook(page, BOOK);
  const dialog = await openStudio(page, bookId);

  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  const titleId = await dialog.getAttribute('aria-labelledby');
  expect(titleId).toBeTruthy();
  await expect(page.locator(`[id="${titleId ?? ''}"]`)).toBeVisible();
  await expect(page.locator(`[id="${titleId ?? ''}"]`)).toHaveText('Cover studio');

  // The adjustment sliders only exist once a source is loaded.
  await dialog.locator('input[type=file]').setInputFiles(coverPng());
  await expect(dialog.locator('.cover-studio__file')).toContainText('800 × 1200');
  await expect(page.getByRole('slider', { name: /Brightness/ })).toBeVisible();

  const upload = page.getByRole('tab', { name: 'Upload' });
  const link = page.getByRole('tab', { name: 'Link' });
  await upload.focus();
  await expect(upload).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(link).toHaveAttribute('aria-selected', 'true');
  await expect(link).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.locator(`[data-cover-edit="${bookId}"]`)).toBeFocused();
});
