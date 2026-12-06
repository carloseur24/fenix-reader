/**
 * Cover persistence round-trips through fake IndexedDB. Clearing a cover must
 * remove the property, not store `undefined`, or the stale blob survives.
 *
 * `node:buffer`'s Blob is used for the cover because fake-indexeddb's structured
 * clone turns happy-dom's Blob into `{ type }`. Node's Blob round-trips with its
 * bytes intact, which is what this test needs to prove.
 */
import { Blob as NodeBlob } from 'node:buffer';
import { beforeEach, describe, expect, it } from 'vitest';
import { clear, get, put } from '../../src/lib/db';
import type { BookRecord } from '../../src/lib/contracts';
import { updateBookCover } from '../../src/lib/storage/cover';

interface ReadableBlob {
  type: string;
  size: number;
  text(): Promise<string>;
}

function coverBlob(parts: string[], type = 'image/webp'): Blob {
  return new NodeBlob(parts, { type }) as unknown as Blob;
}

function readable(blob: Blob | undefined): ReadableBlob {
  expect(blob).toBeDefined();
  return blob as unknown as ReadableBlob;
}

function makeBook(id: string): BookRecord {
  return {
    id,
    kind: 'epub',
    title: 'A Book',
    author: 'An Author',
    fileBlob: new Blob(['body'], { type: 'application/epub+zip' }),
    size: 4,
    addedAt: 1_700_000_000_000,
    lastOpenedAt: 1_700_000_100_000,
    hash: `hash:${id}`,
  };
}

beforeEach(async () => {
  await clear('books');
});

describe('updateBookCover', () => {
  it('stores the blob and preserves every other field', async () => {
    const book = makeBook('book-1');
    await put('books', book);

    const updated = await updateBookCover('book-1', coverBlob(['cover-bytes']));

    expect(updated).toMatchObject({
      id: book.id,
      kind: book.kind,
      title: book.title,
      author: book.author,
      size: book.size,
      addedAt: book.addedAt,
      lastOpenedAt: book.lastOpenedAt,
      hash: book.hash,
    });
    expect(updated.coverBlob?.type).toBe('image/webp');

    const stored = await get('books', 'book-1');
    const storedCover = readable(stored?.coverBlob);
    expect(storedCover.type).toBe('image/webp');
    expect(storedCover.size).toBe(new TextEncoder().encode('cover-bytes').length);
    expect(await storedCover.text()).toBe('cover-bytes');
    expect(stored?.addedAt).toBe(book.addedAt);
    expect(stored?.lastOpenedAt).toBe(book.lastOpenedAt);
  });

  it('replaces an existing cover', async () => {
    await put('books', makeBook('book-2'));
    await updateBookCover('book-2', coverBlob(['old'], 'image/png'));
    await updateBookCover('book-2', coverBlob(['new'], 'image/webp'));

    const storedCover = readable((await get('books', 'book-2'))?.coverBlob);
    expect(await storedCover.text()).toBe('new');
    expect(storedCover.type).toBe('image/webp');
  });

  it('removes the property when the cover is cleared', async () => {
    await put('books', makeBook('book-3'));
    await updateBookCover('book-3', coverBlob(['cover']));

    const cleared = await updateBookCover('book-3', undefined);
    expect(Object.prototype.hasOwnProperty.call(cleared, 'coverBlob')).toBe(false);

    const stored = await get('books', 'book-3');
    expect(stored).toBeDefined();
    expect(Object.prototype.hasOwnProperty.call(stored, 'coverBlob')).toBe(false);
    expect(stored?.title).toBe('A Book');
  });

  it('fails with save-failed when the book does not exist', async () => {
    await expect(updateBookCover('missing', coverBlob(['x']))).rejects.toMatchObject({
      name: 'CoverError',
      code: 'save-failed',
      vars: { reason: 'missing book' },
    });
  });
});
