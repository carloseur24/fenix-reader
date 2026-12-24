/**
 * Same-title import decisions.
 *
 * `normalizeBookIdentity` is the key; `ingestFile` is the surface. Replace must
 * keep the reader's identity and history and reset only derived data; Rename
 * must leave the existing row byte-for-byte untouched; Cancel must write
 * nothing. The EPUB engine is faked (see tests/unit/helpers) so the assertions
 * are about ingest/DB behaviour, not epub.js.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';

vi.mock('../../src/lib/epub/engine', async () => {
  const { createFakeEpubFactory } = await import('./helpers/fake-epub-engine');
  return { loadEpubEngine: async () => createFakeEpubFactory() };
});

const guardState = vi.hoisted(() => ({ throwBomb: false }));

vi.mock('../../src/lib/epub/zip-guard.worker', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../src/lib/epub/zip-guard.worker')>();
  return {
    ...actual,
    guardZipBuffer: vi.fn(async (...args: Parameters<typeof actual.guardZipBuffer>) => {
      if (guardState.throwBomb) {
        throw new actual.ZipGuardError('zip-bomb', 'synthetic generated archive');
      }
      return actual.guardZipBuffer(...args);
    }),
  };
});

import type { BookRecord, Bookmark, ChatMessage, Note } from '../../src/lib/contracts';
import { all, closeDb, DB_NAME, del, put } from '../../src/lib/db';
import {
  IngestCancelledError,
  IngestError,
  ingestFile,
  isIngestCancelled,
  MAX_IDENTITY_CHARS,
  normalizeBookIdentity,
  type ImportConflict,
} from '../../src/lib/epub/ingest';
import { locationsKey } from '../../src/lib/epub/location';
import { guardZipBuffer } from '../../src/lib/epub/zip-guard.worker';
import { statsKey } from '../../src/lib/storage/library';

const happyWindow = globalThis as unknown as {
  happyDOM?: {
    settings: {
      disableCSSFileLoading?: boolean;
      handleDisabledFileLoadingAsSuccess?: boolean;
    };
  };
};
if (happyWindow.happyDOM) {
  happyWindow.happyDOM.settings.disableCSSFileLoading = true;
  happyWindow.happyDOM.settings.handleDisabledFileLoadingAsSuccess = true;
}

function markdownFile(name: string, markdown: string): File {
  return new File([new TextEncoder().encode(markdown)], name, {
    type: 'text/markdown',
    lastModified: 1_700_000_000_000,
  });
}

function bookMarkdown(title: string, body: string, author = 'Ada Lovelace'): string {
  return `---\ntitle: ${title}\nauthor: ${author}\n---\n\n# ${title}\n\n${body}\n`;
}

async function resetDb(): Promise<void> {
  await closeDb();
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => resolve();
  });
}

async function seedRow<T>(store: 'books' | 'progress' | 'bookmarks' | 'notes' | 'messages' | 'chunks' | 'settings', row: T): Promise<void> {
  await put(store, row as never);
}

async function rows(store: 'books' | 'progress' | 'bookmarks' | 'notes' | 'messages' | 'chunks' | 'settings'): Promise<unknown[]> {
  return all(store);
}

function seedBook(overrides: Partial<BookRecord>): BookRecord {
  return {
    id: 'bk_seeded',
    kind: 'epub',
    title: 'Field Notes',
    author: 'Ada Lovelace',
    fileBlob: new Blob(['x'], { type: 'application/epub+zip' }),
    size: 1,
    addedAt: 1,
    lastOpenedAt: 1,
    hash: 'md:f:seed',
    ...overrides,
  };
}

beforeEach(async () => {
  vi.stubGlobal('Worker', undefined);
  await resetDb();
});

afterEach(async () => {
  guardState.throwBomb = false;
  vi.unstubAllGlobals();
  await closeDb();
});

describe('normalizeBookIdentity', () => {
  it('ignores case, diacritics, punctuation and whitespace', () => {
    expect(normalizeBookIdentity('  Café — Notes! ', 'José  Núñez ')).toBe(
      'cafe notes|jose nunez',
    );
    expect(normalizeBookIdentity('Cafe Notes', 'Jose Nunez')).toBe(
      'cafe notes|jose nunez',
    );
    expect(normalizeBookIdentity('foo—bar', '')).toBe('foo bar');
    expect(normalizeBookIdentity('foo   bar', '')).toBe('foo bar');
  });

  it('joins apostrophes and folds letters NFKD does not decompose', () => {
    expect(normalizeBookIdentity("Don't Panic", '')).toBe('dont panic');
    expect(normalizeBookIdentity('Straße æø', '')).toBe('strasse aeo');
  });

  it('keeps a title-only key distinct from a title plus author key', () => {
    expect(normalizeBookIdentity('Field Notes', '')).toBe('field notes');
    expect(normalizeBookIdentity('Field Notes', 'Ada')).toBe('field notes|ada');
    expect(normalizeBookIdentity('Field Notes', '')).not.toBe(
      normalizeBookIdentity('Field Notes', 'Ada'),
    );
  });

  it('caps the identity so a pathological title cannot grow the scan', () => {
    const identity = normalizeBookIdentity('x'.repeat(2_000), 'y'.repeat(2_000));
    expect(identity).toHaveLength(MAX_IDENTITY_CHARS);
  });
});

describe('ingestFile Markdown identity', () => {
  it('stores the generated EPUB with the Markdown hash and sourceFormat', async () => {
    const imported = await ingestFile(markdownFile('notes.md', bookMarkdown('Field Notes', 'Body')));
    const book = imported.book;

    expect(imported.duplicate).toBe(false);
    expect(imported.resolution).toBeUndefined();
    expect(book.kind).toBe('epub');
    expect(book.sourceFormat).toBe('md');
    expect(book.title).toBe('Field Notes');
    expect(book.author).toBe('Ada Lovelace');
    expect(book.hash.startsWith('md:')).toBe(true);
    expect(book.fileBlob.type).toBe('application/epub+zip');
    expect(book.size).toBe(book.fileBlob.size);

    // The generated archive is a real ZIP with the OPF inside.
    const zip = await JSZip.loadAsync(await book.fileBlob.arrayBuffer());
    expect(zip.file('OEBPS/content.opf')).not.toBeNull();
    expect(zip.file('source.md')).not.toBeNull();
  });

  it('runs the native zip guard on the generated Markdown archive', async () => {
    guardState.throwBomb = true;
    const guard = vi.mocked(guardZipBuffer);
    guard.mockClear();

    const error = await ingestFile(
      markdownFile('notes.md', bookMarkdown('Field Notes', 'Body')),
    ).catch((value: unknown) => value);

    expect(guard).toHaveBeenCalledTimes(1);
    expect(error).toBeInstanceOf(IngestError);
    expect((error as IngestError).message).toBe('errors.ingestZipBomb');
  });

  it('short-circuits byte-identical re-imports before the title check', async () => {
    const onConflict = vi.fn(async (): Promise<'replace'> => 'replace');
    const first = await ingestFile(markdownFile('notes.md', bookMarkdown('Field Notes', 'Body')));
    const second = await ingestFile(
      markdownFile('notes.md', bookMarkdown('Field Notes', 'Body')),
      { onConflict },
    );

    expect(second.duplicate).toBe(true);
    expect(second.book.id).toBe(first.book.id);
    expect(second.book.addedAt).toBe(first.book.addedAt);
    expect(second.book.lastOpenedAt).toBeGreaterThanOrEqual(first.book.lastOpenedAt);
    expect(onConflict).not.toHaveBeenCalled();
    expect(await rows('books')).toHaveLength(1);
  });
});

describe('same-title conflicts', () => {
  it('renames by default and leaves the existing book untouched', async () => {
    const first = await ingestFile(markdownFile('notes.md', bookMarkdown('Field Notes', 'First')));
    const second = await ingestFile(markdownFile('copy.md', bookMarkdown('Field Notes', 'Second')));

    expect(second.resolution).toBe('rename');
    expect(second.book.title).toBe('Field Notes (2)');
    expect(second.book.id).not.toBe(first.book.id);

    const books = (await rows('books')) as BookRecord[];
    expect(books).toHaveLength(2);
    const original = books.find((book) => book.id === first.book.id);
    expect(original?.hash).toBe(first.book.hash);
    expect(original?.addedAt).toBe(first.book.addedAt);
    expect(original?.title).toBe(first.book.title);
    expect(original?.size).toBe(first.book.size);
  });

  it('replaces in place: identity and history survive, derived data resets', async () => {
    const first = await ingestFile(markdownFile('notes.md', bookMarkdown('Field Notes', 'First')));
    const original = first.book;
    const bookId = original.id;

    await seedRow('progress', {
      bookId,
      cfi: 'epubcfi(/6/2!/4/2)',
      percent: 0.4,
      updatedAt: 10,
    });
    await seedRow('settings', {
      key: statsKey(bookId),
      value: { words: 1_000, sampledAt: 10, source: 'sample' },
      updatedAt: 10,
    });
    await seedRow('settings', {
      key: locationsKey(bookId),
      value: '{"locations":[]}',
      updatedAt: 10,
    });
    await seedRow('chunks', {
      bookId,
      href: 'chap-001.xhtml',
      chapterTitle: 'Alpha',
      index: 0,
      text: 'old bytes',
      tokens: 2,
    });
    const note: Note = {
      id: 'nt_keep',
      bookId,
      body: 'Keep this note.',
      source: 'typed',
      createdAt: 11,
      updatedAt: 11,
    };
    const bookmark: Bookmark = {
      id: 'bm_keep',
      bookId,
      cfi: 'epubcfi(/6/2)',
      chapterLabel: 'Alpha',
      excerpt: 'old words',
      createdAt: 12,
    };
    const message: ChatMessage = {
      id: 'msg_keep',
      threadId: 'th_1',
      role: 'user',
      content: 'What is this about?',
      createdAt: 13,
    };
    await seedRow('notes', note);
    await seedRow('bookmarks', bookmark);
    await seedRow('messages', message);

    let seen: ImportConflict | undefined;
    const second = await ingestFile(
      markdownFile('replacement.md', bookMarkdown('Field Notes', 'Replacement body')),
      {
        onConflict: async (conflict) => {
          seen = conflict;
          return 'replace';
        },
      },
    );

    expect(seen).toMatchObject({
      fileName: 'replacement.md',
      title: 'Field Notes',
      author: 'Ada Lovelace',
    });
    expect(seen?.book.id).toBe(bookId);
    expect(second.resolution).toBe('replace');
    expect(second.book.id).toBe(bookId);
    expect(second.book.addedAt).toBe(original.addedAt);
    expect(second.book.title).toBe('Field Notes');
    expect(second.book.hash).not.toBe(original.hash);
    expect(second.book.hash.startsWith('md:')).toBe(true);
    expect(second.book.size).toBe(second.book.fileBlob.size);

    const books = (await rows('books')) as BookRecord[];
    expect(books).toHaveLength(1);
    expect(books[0]?.id).toBe(bookId);

    // Derived data from the old bytes is gone.
    expect(await rows('progress')).toEqual([]);
    expect(await rows('chunks')).toEqual([]);
    const settings = (await rows('settings')) as Array<{ key: string }>;
    expect(settings.map((row) => row.key)).not.toContain(statsKey(bookId));
    expect(settings.map((row) => row.key)).not.toContain(locationsKey(bookId));

    // Reader-owned history is kept.
    expect((await rows('notes')) as Note[]).toEqual([note]);
    expect((await rows('bookmarks')) as Bookmark[]).toEqual([bookmark]);
    expect((await rows('messages')) as ChatMessage[]).toEqual([message]);
  });

  it('computes the rename suffix from normalized titles', async () => {
    await ingestFile(markdownFile('notes.md', bookMarkdown('Field Notes', 'First')));

    // A row whose normalized identity is "Field Notes (2)" must force (3),
    // even though its raw spelling differs.
    await seedRow(
      'books',
      seedBook({
        id: 'bk_seeded_two',
        title: 'FIELD  NOTES (2)!',
        author: 'Ada Lovelace',
        hash: 'md:f:seeded-two',
        addedAt: 2,
        lastOpenedAt: 2,
      }),
    );

    const renamed = await ingestFile(
      markdownFile('copy.md', bookMarkdown('Field Notes', 'Second')),
    );

    expect(renamed.resolution).toBe('rename');
    expect(renamed.book.title).toBe('Field Notes (3)');
  });

  it('cancels with a typed error and writes nothing', async () => {
    const first = await ingestFile(markdownFile('notes.md', bookMarkdown('Field Notes', 'First')));
    const note: Note = {
      id: 'nt_keep',
      bookId: first.book.id,
      body: 'Still here.',
      source: 'typed',
      createdAt: 1,
      updatedAt: 1,
    };
    await seedRow('notes', note);
    await seedRow('progress', {
      bookId: first.book.id,
      percent: 0.2,
      updatedAt: 1,
    });

    const error = await ingestFile(
      markdownFile('cancelled.md', bookMarkdown('Field Notes', 'Second')),
      { onConflict: async () => 'cancel' },
    ).catch((value: unknown) => value);

    expect(error).toBeInstanceOf(IngestCancelledError);
    expect(isIngestCancelled(error)).toBe(true);
    expect((error as Error).name).toBe('IngestCancelledError');
    expect((error as IngestError).message).toBe('shelf.importCancelled');

    const books = (await rows('books')) as BookRecord[];
    expect(books).toHaveLength(1);
    expect(books[0]?.id).toBe(first.book.id);
    expect(books[0]?.hash).toBe(first.book.hash);
    expect(books[0]?.addedAt).toBe(first.book.addedAt);
    expect(await rows('notes')).toEqual([note]);
    expect(await rows('progress')).toHaveLength(1);
  });

  it('adds the file when the conflicting book disappears while the dialog is open', async () => {
    const first = await ingestFile(markdownFile('notes.md', bookMarkdown('Field Notes', 'First')));

    const second = await ingestFile(
      markdownFile('replacement.md', bookMarkdown('Field Notes', 'Second')),
      {
        onConflict: async () => {
          await del('books', first.book.id);
          return 'replace';
        },
      },
    );

    expect(second.resolution).toBeUndefined();
    expect(second.book.id).not.toBe(first.book.id);
    const books = (await rows('books')) as BookRecord[];
    expect(books).toHaveLength(1);
    expect(books[0]?.id).toBe(second.book.id);
  });
});
