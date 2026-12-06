/**
 * Phase 8 — Bookmarks surface (desktop 1440 × 900).
 *
 * One bookmark, one linked note, and the delete rule: removing the bookmark
 * never removes the note or its body.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  BOOK,
  idbAll,
  importViaHook,
  openReader,
  openStudyView,
} from './helpers';

test.use({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
  isMobile: false,
  hasTouch: false,
});

const NOTE_BODY = 'Attention is a loop I want to remember.';

async function openBook(page: Page): Promise<string> {
  const imported = await importViaHook(page, BOOK);
  await openReader(page, String(imported.id));
  return String(imported.id);
}

async function addBookmark(page: Page) {
  await openStudyView(page, 'bookmarks');
  await page.getByRole('button', { name: 'Bookmark this page' }).click();
  await expect(page.locator('[data-bookmark-id]')).toHaveCount(1);
  const row = page.locator('[data-bookmark-id]').first();
  await expect(row).toBeVisible();
  await expect(row.locator('.bookmark-row__details')).toBeVisible();
  return row;
}

async function addQuickNote(row: Locator, body: string) {
  await row.locator('.quick-note__field').fill(body);
  await row.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(row.locator('.bookmark-row__notes')).toContainText(body);
}

test('a bookmark expands to its linked note and opens it in Notes', async ({ page }) => {
  await openBook(page);
  const row = await addBookmark(page);

  await addQuickNote(row, NOTE_BODY);
  await expect(row.locator('.bookmark-row__note-count')).toHaveText('1 note');
  await expect(row.locator('.bookmark-row__notes')).toContainText(NOTE_BODY);

  await expect
    .poll(async () => (await idbAll(page, 'notes')).length)
    .toBe(1);
  const note = (await idbAll(page, 'notes'))[0]!;
  expect(note.body).toBe(NOTE_BODY);
  expect(note.bookmarkIds).toHaveLength(1);

  await row.getByRole('button', { name: 'Open in Notes' }).click();
  await expect(page.locator('#study-tab-notes')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.notes-card__body').filter({ hasText: NOTE_BODY })).toBeVisible();
  await expect(page.locator('[data-note-id]')).toHaveCount(1);
});

test('a note shows its bookmark chip and stays readable after the bookmark is deleted', async ({
  page,
}) => {
  await openBook(page);
  const row = await addBookmark(page);
  const bookmarkId = await row.getAttribute('data-bookmark-id');
  expect(bookmarkId).toBeTruthy();

  await addQuickNote(row, NOTE_BODY);

  // The note side of the many-to-many link.
  await openStudyView(page, 'notes');
  const card = page.locator('[data-note-id]').first();
  await expect(card.locator('.notes-card__body')).toHaveText(NOTE_BODY);
  const chip = card.locator('.notes-chip--bookmark');
  await expect(chip).toHaveCount(1);
  await expect(chip).not.toHaveText('');

  // Delete only the bookmark.
  await openStudyView(page, 'bookmarks');
  const freshRow = page.locator(`[data-bookmark-id="${bookmarkId}"]`);
  await expect(freshRow).toBeVisible();
  await freshRow.getByRole('button', { name: 'More actions for this bookmark' }).click();
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  await page.locator('.bookmark-row__danger').click();

  await expect(page.locator('[data-bookmark-id]')).toHaveCount(0);
  await expect(page.getByText('Bookmark removed. Its notes are still in Notes.')).toBeVisible();

  await expect.poll(async () => (await idbAll(page, 'bookmarks')).length).toBe(0);
  const notes = await idbAll(page, 'notes');
  expect(notes).toHaveLength(1);
  expect(notes[0]).toMatchObject({ body: NOTE_BODY });

  await openStudyView(page, 'notes');
  await expect(page.locator('.notes-card__body').filter({ hasText: NOTE_BODY })).toBeVisible();
  await expect(page.locator('.notes-chip--bookmark')).toHaveCount(0);
  await expect(page.locator('.notes-chip--missing')).toHaveCount(0);
});
