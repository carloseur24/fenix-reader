/**
 * A bookmark made from a selection keeps its CFI range for the persistent
 * underline; a point/page bookmark has no range and paints nothing.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDb } from '../../src/lib/db';
import { DB_NAME } from '../../src/lib/db/schema';
import { listBookmarks, makeBookmark, saveBookmark } from '../../src/lib/artifacts';

async function resetDb(): Promise<void> {
  await closeDb();
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => resolve();
  });
}

beforeEach(async () => {
  await resetDb();
});

afterEach(async () => {
  await resetDb();
});

describe('bookmark range field', () => {
  it('keeps cfiRange on a selection bookmark through the store', async () => {
    const range = 'epubcfi(/6/4!/4/2/2,/1:0,/1:12)';
    const bookmark = makeBookmark({
      bookId: 'book-range',
      cfi: 'epubcfi(/6/4!/4/2/2/1:0)',
      cfiRange: range,
      chapterLabel: 'Ch 1',
      excerpt: 'selected words',
    });
    expect(bookmark.cfiRange).toBe(range);
    await saveBookmark(bookmark);
    const [stored] = await listBookmarks('book-range');
    expect(stored.cfiRange).toBe(range);
    expect(stored.cfi).toBe('epubcfi(/6/4!/4/2/2/1:0)');
  });

  it('omits cfiRange for a page/point bookmark', async () => {
    const bookmark = makeBookmark({
      bookId: 'book-point',
      cfi: 'epubcfi(/6/4!/4/2/2/1:0)',
      chapterLabel: 'Ch 1',
      excerpt: 'page position',
    });
    expect(bookmark.cfiRange).toBeUndefined();
    await saveBookmark(bookmark);
    const [stored] = await listBookmarks('book-point');
    expect('cfiRange' in stored).toBe(false);
  });
});
