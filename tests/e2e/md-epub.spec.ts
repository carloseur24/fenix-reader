import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import {
  bookByTitle,
  bookFrame,
  bookText,
  goToSpinePage,
  idbAll,
  openReader,
} from './helpers';

/**
 * Markdown → EPUB end to end, through the shelf a reader actually uses.
 *
 * There is one file input on the shelf: `ingestFile` accepts `.md` alongside
 * EPUB and PDF, so the main picker/drop zone is the only entry point. The
 * fixture has one H1 (the book title) and two H2s, which the core's chapter
 * model turns into exactly two chapters: `Reading flow` and `Notes`. Everything
 * before the first H2 belongs to chapter 1 — there is no separate Overview.
 */
const FILE_PICKER = 'input[type="file"]';

const FIELD_NOTES = [
  '# Field Notes',
  '',
  'An overview paragraph with `src/lib/epub/ingest.ts`.',
  '',
  '- [x] Keep exact resume',
  '- [ ] Add task lists',
  '',
  '| Surface | Job |',
  '| --- | --- |',
  '| Ask | Study |',
  '| Listen | Read aloud |',
  '',
  '## Reading flow',
  '',
  'Reader text for this chapter.',
  '',
  '```ts',
  'const x = 1;',
  '```',
  '',
  '## Notes',
  '',
  'Back to [the shelf](https://example.com).',
  '',
].join('\n');

const UNSAFE = [
  '# Safe',
  '',
  '<script>alert(1)</script>',
  '',
  '<img src=x onerror=alert(1)>',
  '',
  '[bad](javascript:alert(1))',
  '',
].join('\n');

async function pickMarkdown(page: Page, markdown: string, name = 'field-notes.md'): Promise<void> {
  await page.locator(FILE_PICKER).setInputFiles({
    name,
    mimeType: 'text/markdown',
    buffer: Buffer.from(markdown, 'utf8'),
  });
}

async function importMarkdown(
  page: Page,
  markdown: string,
  name = 'field-notes.md',
): Promise<void> {
  await page.goto('/library?e2e=1');
  await pickMarkdown(page, markdown, name);
  await expect(page.locator('.lib-card').last()).toBeVisible({ timeout: 30_000 });
}

/**
 * Read the stored `fileBlob` inside the page.
 *
 * `idbAll` strips blobs because most tests only need ids and titles; this opens
 * the row, keeps the Blob and reports the fields a real stored EPUB must have.
 */
async function storedFile(page: Page, bookId: string): Promise<{
  isBlob: boolean;
  type: string | null;
  size: number;
}> {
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
        const get = db.transaction('books', 'readonly').objectStore('books').get(id);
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

    const blob = row?.fileBlob;
    return {
      isBlob: blob instanceof Blob,
      type: blob instanceof Blob ? blob.type : null,
      size: blob instanceof Blob ? blob.size : 0,
    };
  }, bookId);
}

test('imports Markdown as a normal EPUB and stores the generated file', async ({ page }) => {
  await importMarkdown(page, FIELD_NOTES);

  await expect(page.locator('.lib-card__title').first()).toHaveText('Field Notes');
  const ok = page.locator('.lib-notice--ok');
  await expect(ok).toBeVisible();
  await expect(ok).toContainText('Added “Field Notes” · 2 chapters');

  const book = await bookByTitle(page, 'Field Notes');
  expect(book.kind).toBe('epub');
  expect(book.sourceFormat).toBe('md');

  const stored = await storedFile(page, String(book.id));
  expect(stored.isBlob).toBe(true);
  expect(stored.type).toBe('application/epub+zip');
  expect(stored.size).toBeGreaterThan(0);
});

test('downloads the original Markdown from the shelf and reader', async ({ page }) => {
  await importMarkdown(page, FIELD_NOTES);
  const book = await bookByTitle(page, 'Field Notes');
  const id = String(book.id);

  const button = page.locator(`[data-download-book="${id}"]`);
  await expect(button).toHaveAttribute('title', 'Download Markdown');
  const shelfDownload = page.waitForEvent('download');
  await button.click();
  const fromShelf = await shelfDownload;
  expect(fromShelf.suggestedFilename()).toBe('Field Notes.md');
  expect(readFileSync(await fromShelf.path(), 'utf8')).toBe(FIELD_NOTES);

  await openReader(page, id);
  await page.locator('[data-reader-settings]').click();
  await expect(page.locator('.tx-bar-menu__trigger')).toBeVisible();
  await page.locator('.tx-bar-menu__trigger').click();
  const readerDownload = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Download Markdown' }).click();
  const fromReader = await readerDownload;
  expect(fromReader.suggestedFilename()).toBe('Field Notes.md');
  expect(readFileSync(await fromReader.path(), 'utf8')).toBe(FIELD_NOTES);
});

test('splits Markdown into the core chapter model with their content', async ({ page }) => {
  await importMarkdown(page, FIELD_NOTES);
  const book = await bookByTitle(page, 'Field Notes');
  await openReader(page, String(book.id));

  await expect(page.locator('.rr-epub__title')).toContainText('Field Notes');

  const contents = page.getByRole('button', { name: 'Contents', exact: true }).first();
  await contents.click();
  await expect(page.locator('.rr-toc__item')).toHaveText(['Reading flow', 'Notes']);
  await page.keyboard.press('Escape');
  await expect(page.locator('.rr-toc__panel')).toHaveCount(0);

  // One H1 + two H2s: chapter 1 folds the title, overview, task list, table and
  // fence before the first H2. There is no Overview chapter.
  await goToSpinePage(page, 1);
  await expect(page.locator('.rr-epub__chapter')).toContainText('Reading flow');
  await expect.poll(() => bookText(page)).toContain('An overview paragraph');
  await expect.poll(() => bookText(page)).toContain('Keep exact resume');
  await expect.poll(() => bookText(page)).toContain('Add task lists');
  await expect.poll(() => bookText(page)).toContain('const x = 1;');

  await goToSpinePage(page, 2);
  await expect(page.locator('.rr-epub__chapter')).toContainText('Notes');
  await expect.poll(() => bookText(page)).toContain('Back to the shelf.');
});

test('renders task items, inline-code wrap points and fenced code safely', async ({ page }) => {
  await importMarkdown(page, FIELD_NOTES);
  const book = await bookByTitle(page, 'Field Notes');
  await openReader(page, String(book.id));

  const frame = bookFrame(page);

  const items = frame.locator('li.task-item');
  await expect(items).toHaveCount(2);
  const firstStyle = await items.first().evaluate((item) => {
    const style = getComputedStyle(item);
    return { display: style.display, listStyleType: style.listStyleType };
  });
  expect(firstStyle).toEqual({ display: 'block', listStyleType: 'none' });
  await expect(items.locator('span.checkbox')).toHaveText(['☑', '☐']);

  const inlineCode = frame.locator('p code').first();
  await expect(inlineCode).toHaveText('src/lib/epub/ingest.ts');
  expect(await inlineCode.innerHTML()).toContain('<wbr');
  const paragraphText = await inlineCode.evaluate((code) => code.parentElement?.textContent ?? '');
  expect(paragraphText).toContain('\u2060');
  await expect(frame.locator('table')).toHaveCount(1);

  // The fence belongs to chapter 1 and is never given wrap points.
  await expect(frame.locator('pre code')).toHaveCount(1);
  expect(await frame.locator('pre code').innerHTML()).not.toContain('<wbr');
});

test('re-importing identical Markdown dedupes to one book', async ({ page }) => {
  await importMarkdown(page, FIELD_NOTES);

  await page.goto('/library?e2e=1');
  await pickMarkdown(page, FIELD_NOTES);

  const duplicate = page
    .locator('.lib-notice--info')
    .filter({ hasText: 'already in your library' });
  await expect(duplicate).toBeVisible({ timeout: 30_000 });
  await expect(duplicate).toContainText('Field Notes');

  expect(await idbAll(page, 'books')).toHaveLength(1);
  await expect(page.locator('.lib-card')).toHaveCount(1);
});

test('rejects empty and oversized Markdown without creating a book', async ({ page }) => {
  await page.goto('/library?e2e=1');

  await page.locator(FILE_PICKER).setInputFiles({
    name: 'empty.md',
    mimeType: 'text/markdown',
    buffer: Buffer.alloc(0),
  });
  const emptyError = page.locator('.lib-notice--error').filter({ hasText: /empty/i });
  await expect(emptyError).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.lib-card')).toHaveCount(0);

  await page.locator(FILE_PICKER).setInputFiles({
    name: 'oversized.md',
    mimeType: 'text/markdown',
    buffer: Buffer.alloc(8 * 1024 * 1024 + 1, 0x61),
  });
  const sizeError = page.locator('.lib-notice--error').filter({ hasText: '8 MiB' });
  await expect(sizeError).toBeVisible({ timeout: 30_000 });

  await expect(page.locator('.lib-card')).toHaveCount(0);
  expect(await idbAll(page, 'books')).toHaveLength(0);
});

test('escapes raw HTML and drops a javascript: link without a dialog', async ({ page }) => {
  const dialogs: string[] = [];
  page.on('dialog', async (dialog) => {
    dialogs.push(dialog.message());
    await dialog.dismiss();
  });

  await importMarkdown(page, UNSAFE, 'safe.md');
  const book = await bookByTitle(page, 'Safe');
  await openReader(page, String(book.id));

  const text = await bookText(page);
  expect(text).toContain('<script>alert(1)</script>');
  expect(text).toContain('<img src=x onerror=alert(1)>');

  await expect(bookFrame(page).locator('a[href^="javascript:"]')).toHaveCount(0);
  await expect(page.locator('.rr-epub__fault')).toHaveCount(0);
  expect(dialogs).toEqual([]);
});

test('warns and uses the filename when the Markdown has no H1', async ({ page }) => {
  await importMarkdown(page, '## One\n\nBody text.\n', 'field-notes-without-title.md');

  await expect(page.locator('.lib-card__title').first()).toHaveText(
    'field-notes-without-title',
  );
  const warning = page
    .locator('.lib-notice--info')
    .filter({ hasText: 'No H1 heading was found' });
  await expect(warning).toBeVisible();
});
