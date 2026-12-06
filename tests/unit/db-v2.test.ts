/**
 * DB v1 → v2 migration.
 *
 * The fixture is a real version-1 database built by hand (the v1 store layout
 * is duplicated here on purpose: the migration test must not build its fixture
 * with the very upgrade block it is verifying). It is then reopened through the
 * app's `openDb()`, which must move the version to 2, keep every row, and add a
 * usable `tasks` store with both indexes.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDB as openRawDb, type IDBPDatabase } from 'idb';
import type { AgentTask } from '../../src/lib/agent/types';
import type { BookRecord, Bookmark, ChatMessage, Note } from '../../src/lib/contracts';
import {
  DB_NAME,
  DB_VERSION,
  STORE_NAMES,
  type ReadingRoomDB,
  type ThreadRecord,
} from '../../src/lib/db/schema';
import { allByIndex, closeDb, count, del, get, openDb, put } from '../../src/lib/db';
import { listBookmarks, listNotes } from '../../src/lib/artifacts/store';

const NOW = 1_760_000_000_000;

interface V1Fixture {
  book: BookRecord;
  bookmark: Bookmark;
  note: Note;
  thread: ThreadRecord;
  message: ChatMessage;
}

/** The version-1 object stores, exactly as shipped before `tasks` existed. */
function createV1Stores(db: IDBPDatabase<ReadingRoomDB>): void {
  const books = db.createObjectStore('books', { keyPath: 'id' });
  books.createIndex('updatedAt', 'updatedAt');
  books.createIndex('hash', 'hash');

  db.createObjectStore('progress', { keyPath: 'bookId' });

  const bookmarks = db.createObjectStore('bookmarks', { keyPath: 'id' });
  bookmarks.createIndex('bookId', 'bookId');

  const notes = db.createObjectStore('notes', { keyPath: 'id' });
  notes.createIndex('bookId', 'bookId');

  db.createObjectStore('threads', { keyPath: 'id' });

  const messages = db.createObjectStore('messages', { keyPath: 'id' });
  messages.createIndex('threadId', 'threadId');

  const chunks = db.createObjectStore('chunks', { keyPath: ['bookId', 'index'] });
  chunks.createIndex('bookId', 'bookId');

  db.createObjectStore('settings', { keyPath: 'key' });
  db.createObjectStore('crypto', { keyPath: 'id' });
}

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error(`Could not delete ${name}.`));
    request.onblocked = () =>
      reject(new Error(`Deleting ${name} was blocked by an open connection.`));
  });
}

/** Build a genuine v1 database with one row in each store the app reads back. */
async function seedV1(): Promise<V1Fixture> {
  const book: BookRecord = {
    id: 'epub_v1',
    kind: 'epub',
    title: 'Old Book',
    author: 'A. Reader',
    fileBlob: new Blob(['book!']),
    size: 5,
    addedAt: NOW,
    lastOpenedAt: NOW + 10,
    hash: 'f:v1-fixture',
  };
  const bookmark: Bookmark = {
    id: 'bm_v1',
    bookId: book.id,
    cfi: 'epubcfi(/6/2!/4/2)',
    page: 3,
    chapterLabel: 'One',
    excerpt: 'An old excerpt',
    createdAt: NOW + 20,
  };
  // A v1 note predates `bookmarkIds`; it still has its own anchor.
  const note: Note = {
    id: 'note_v1',
    bookId: book.id,
    cfi: 'epubcfi(/6/4!/4/2)',
    page: 9,
    quote: 'Old quote',
    body: 'Written before links existed',
    source: 'typed',
    createdAt: NOW + 30,
    updatedAt: NOW + 31,
  };
  const thread: ThreadRecord = {
    id: 'thread:epub_v1',
    bookId: book.id,
    title: 'Old chat',
    createdAt: NOW + 40,
    updatedAt: NOW + 41,
  };
  const message: ChatMessage = {
    id: 'msg_v1',
    threadId: thread.id,
    role: 'user',
    content: 'What is chapter one about?',
    createdAt: NOW + 42,
  };

  const db = await openRawDb<ReadingRoomDB>(DB_NAME, 1, {
    upgrade(database) {
      createV1Stores(database);
    },
  });
  expect(db.version).toBe(1);
  await db.put('books', book);
  await db.put('bookmarks', bookmark);
  await db.put('notes', note);
  await db.put('threads', thread);
  await db.put('messages', message);
  db.close();

  return { book, bookmark, note, thread, message };
}

beforeEach(async () => {
  await closeDb();
  await deleteDatabase(DB_NAME);
});

afterEach(async () => {
  await closeDb();
  await deleteDatabase(DB_NAME);
});

describe('DB v1 → v2', () => {
  it('upgrades in place and keeps every v1 row', async () => {
    const fixture = await seedV1();

    const db = await openDb();
    expect(db.version).toBe(2);
    expect(DB_VERSION).toBe(2);
    expect([...db.objectStoreNames].sort()).toEqual([...STORE_NAMES].sort());

    const book = await get('books', fixture.book.id);
    expect(book).toBeDefined();
    expect(book).toMatchObject({
      id: fixture.book.id,
      kind: 'epub',
      title: 'Old Book',
      author: 'A. Reader',
      size: 5,
      addedAt: NOW,
      lastOpenedAt: NOW + 10,
      hash: 'f:v1-fixture',
    });
    // fake-indexeddb's structured clone does not preserve happy-dom's Blob
    // helpers, so assert the field survived rather than its prototype.
    expect(book?.fileBlob).toBeDefined();

    expect(await get('bookmarks', fixture.bookmark.id)).toEqual(fixture.bookmark);
    expect(await get('notes', fixture.note.id)).toEqual(fixture.note);
    expect(await get('threads', fixture.thread.id)).toEqual(fixture.thread);
    expect(await get('messages', fixture.message.id)).toEqual(fixture.message);

    // The v1 indexes still answer after the upgrade.
    expect((await allByIndex('bookmarks', 'bookId', fixture.book.id)).map((row) => row.id)).toEqual(
      [fixture.bookmark.id],
    );
    expect((await allByIndex('notes', 'bookId', fixture.book.id)).map((row) => row.id)).toEqual([
      fixture.note.id,
    ]);
    expect(
      (await allByIndex('messages', 'threadId', fixture.thread.id)).map((row) => row.id),
    ).toEqual([fixture.message.id]);

    // The app's read path loads the old rows unchanged: no invented links.
    expect((await listBookmarks(fixture.book.id)).map((row) => row.id)).toEqual([
      fixture.bookmark.id,
    ]);
    const notes = await listNotes(fixture.book.id);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      id: fixture.note.id,
      body: 'Written before links existed',
      cfi: 'epubcfi(/6/4!/4/2)',
      page: 9,
      quote: 'Old quote',
      source: 'typed',
    });
    expect(notes[0]?.bookmarkIds).toBeUndefined();
  });

  it('adds a working tasks store with bookId and updatedAt indexes', async () => {
    const fixture = await seedV1();
    const db = await openDb();

    const read = db.transaction('tasks', 'readonly');
    expect([...read.store.indexNames].sort()).toEqual(['bookId', 'updatedAt']);
    await read.done;

    const step = {
      id: 'step_1',
      skill: 'answer-from-book',
      input: 'Summarize chapter one',
      status: 'done' as const,
      summary: 'Chapter one introduces the reader.',
      answer: 'It introduces the reader.',
      citations: [],
      proposedNotes: [],
      dependsOn: [],
      createdAt: NOW,
      updatedAt: NOW,
    };
    const task: AgentTask = {
      id: 'task_1',
      bookId: fixture.book.id,
      threadId: fixture.thread.id,
      goal: 'Understand chapter one',
      refs: [fixture.bookmark.id, fixture.note.id],
      status: 'paused',
      steps: [step],
      calls: 2,
      maxSteps: 6,
      maxCalls: 8,
      createdAt: NOW,
      updatedAt: NOW + 1,
    };

    await put('tasks', task);
    expect(await count('tasks')).toBe(1);
    expect(await get('tasks', task.id)).toEqual(task);
    expect((await allByIndex('tasks', 'bookId', fixture.book.id)).map((row) => row.id)).toEqual([
      task.id,
    ]);
    expect((await allByIndex('tasks', 'updatedAt', task.updatedAt)).map((row) => row.id)).toEqual([
      task.id,
    ]);

    await del('tasks', task.id);
    expect(await get('tasks', task.id)).toBeUndefined();
    expect(await count('tasks')).toBe(0);
  });

  it('creates every store, including tasks, on a fresh database', async () => {
    const db = await openDb();
    expect(db.version).toBe(2);
    expect([...db.objectStoreNames].sort()).toEqual([...STORE_NAMES].sort());
    expect(await count('tasks')).toBe(0);
  });
});
