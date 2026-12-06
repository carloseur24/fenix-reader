/**
 * Cover persistence.
 *
 * Covers live on `BookRecord.coverBlob`; there is no cover store and no
 * migration. This helper is the only writer so every save preserves the rest
 * of the record and clearing a cover removes the property instead of storing
 * `undefined`.
 */
import type { BookRecord } from '../contracts';
import { CoverError } from '../cover/errors';
import { get, put } from '../db';

function withoutCover(book: BookRecord): BookRecord {
  const { coverBlob: _coverBlob, ...rest } = book;
  return rest;
}

function saveFailure(error: unknown): CoverError {
  return new CoverError('save-failed', {
    reason: error instanceof Error ? error.message : 'storage write failed',
  });
}

/**
 * Write or clear one book's cover. Returns the exact record that was stored so
 * the shelf can replace its entry without re-reading IndexedDB.
 */
export async function updateBookCover(
  bookId: string,
  coverBlob: Blob | undefined,
): Promise<BookRecord> {
  let book: BookRecord | undefined;
  try {
    book = await get('books', bookId);
  } catch (error) {
    throw saveFailure(error);
  }

  if (!book) {
    throw new CoverError('save-failed', { reason: 'missing book' });
  }

  const updated: BookRecord = coverBlob === undefined ? withoutCover(book) : { ...book, coverBlob };

  try {
    await put('books', updated);
  } catch (error) {
    throw saveFailure(error);
  }

  return updated;
}
