/**
 * Phase 8 — Notes surface (desktop 1440 × 900).
 *
 * Writing, linking to a bookmark, and deleting a note without touching the
 * bookmark it referenced.
 */
import { expect, test } from '@playwright/test';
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

test('a note saves with a bookmark link and deletes without the bookmark', async ({
  page,
}) => {
  const imported = await importViaHook(page, BOOK);
  await openReader(page, String(imported.id));

  // Create the bookmark first: the composer links to real rows only.
  await openStudyView(page, 'bookmarks');
  await page.getByRole('button', { name: 'Bookmark this page' }).click();
  await expect(page.locator('[data-bookmark-id]')).toHaveCount(1);
  const bookmarkId = await page.locator('[data-bookmark-id]').first().getAttribute('data-bookmark-id');
  expect(bookmarkId).toBeTruthy();

  await openStudyView(page, 'notes');
  await expect(page.getByText('No notes yet. Start with a thought.')).toBeVisible();
  await page.getByRole('button', { name: 'New note' }).first().click();

  const body = 'The quiet room is where attention starts.';
  await page.locator('.notes-composer__textarea').fill(body);
  await page.getByRole('button', { name: 'Link bookmarks' }).click();
  await expect(page.locator('.notes-picker')).toBeVisible();
  await page.locator('.notes-picker__row input[type="checkbox"]').first().check();
  await page.getByRole('button', { name: 'Save note' }).click();

  const card = page.locator('[data-note-id]').first();
  await expect(card.locator('.notes-card__body')).toHaveText(body);
  await expect(card.locator('.notes-chip--bookmark')).toHaveCount(1);
  await expect(card.locator('.notes-chip--bookmark')).not.toHaveText('');

  await expect.poll(async () => (await idbAll(page, 'notes')).length).toBe(1);
  const stored = (await idbAll(page, 'notes'))[0]!;
  expect(stored).toMatchObject({ body, source: 'typed' });
  expect(stored.bookmarkIds).toEqual([bookmarkId]);

  // Delete the note only. The bookmark must survive.
  await card.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(card.locator('.notes-card__confirm')).toBeVisible();
  await card.locator('.notes-card__action--danger').click();

  await expect(page.locator('[data-note-id]')).toHaveCount(0);
  await expect.poll(async () => (await idbAll(page, 'notes')).length).toBe(0);
  await expect.poll(async () => (await idbAll(page, 'bookmarks')).length).toBe(1);

  await openStudyView(page, 'bookmarks');
  await expect(page.locator('[data-bookmark-id]')).toHaveCount(1);
});
