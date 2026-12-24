/**
 * DB v1 → v4 migration chain.
 *
 * The fixtures are real databases built by hand at v1, v2 and v3 (the store
 * layouts are duplicated here on purpose: the migration test must not build a
 * fixture with the very upgrade blocks it verifies). Each database is reopened
 * through the app's `openDb()`, which must run the remaining chain:
 * v2 adds `tasks`, v3 adds `noteGroups`, and v4 adds `translationJobs` and
 * `translationChapters`. Existing rows and indexes must survive every step.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDB as openRawDb, type IDBPDatabase, type StoreNames } from 'idb';
import type { AgentTask } from '../../src/lib/agent/types';
import type {
  BookRecord,
  Bookmark,
  ChatMessage,
  Note,
  NoteGroup,
} from '../../src/lib/contracts';
import type {
  TranslationChapter,
  TranslationJob,
} from '../../src/lib/translation/types';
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

interface V2Fixture extends V1Fixture {
  task: AgentTask;
}

interface V3Fixture extends V2Fixture {
  group: NoteGroup;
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

/** The v2 addition, hand-built so the v1 fixture cannot self-verify. */
function createV2Stores(db: IDBPDatabase<ReadingRoomDB>): void {
  const tasks = db.createObjectStore('tasks', { keyPath: 'id' });
  tasks.createIndex('bookId', 'bookId');
  tasks.createIndex('updatedAt', 'updatedAt');
}

/** The v3 addition. */
function createV3Stores(db: IDBPDatabase<ReadingRoomDB>): void {
  const groups = db.createObjectStore('noteGroups', { keyPath: 'id' });
  groups.createIndex('bookId', 'bookId');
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

function makeTask(fixture: V1Fixture): AgentTask {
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

  return {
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
}

/** Upgrade a genuine v1 database to v2 and add one task row. */
async function seedV2(): Promise<V2Fixture> {
  const fixture = await seedV1();
  const task = makeTask(fixture);

  const db = await openRawDb<ReadingRoomDB>(DB_NAME, 2, {
    upgrade(database, oldVersion) {
      if (oldVersion < 2) createV2Stores(database);
    },
  });
  expect(db.version).toBe(2);
  await db.put('tasks', task);
  db.close();

  return { ...fixture, task };
}

function makeGroup(fixture: V1Fixture): NoteGroup {
  return {
    id: 'group_v3',
    bookId: fixture.book.id,
    name: 'Themes',
    slug: 'themes',
    color: 'accent',
    createdAt: NOW + 50,
    updatedAt: NOW + 51,
  };
}

/** Upgrade a genuine v2 database to v3 and add one note group. */
async function seedV3(): Promise<V3Fixture> {
  const fixture = await seedV2();
  const group = makeGroup(fixture);

  const db = await openRawDb<ReadingRoomDB>(DB_NAME, 3, {
    upgrade(database, oldVersion) {
      if (oldVersion < 3) createV3Stores(database);
    },
  });
  expect(db.version).toBe(3);
  await db.put('noteGroups', group);
  db.close();

  return { ...fixture, group };
}

function makeJob(bookId: string): TranslationJob {
  return {
    id: 'job_v4',
    sourceBookId: bookId,
    sourceLang: 'en',
    targetLang: 'es',
    status: 'draft',
    chapterCount: 1,
    doneChapters: 0,
    tokensIn: 0,
    tokensOut: 0,
    estimatedCostUsd: 0,
    createdAt: NOW + 60,
    updatedAt: NOW + 61,
  };
}

function makeChapter(jobId: string): TranslationChapter {
  return {
    jobId,
    index: 0,
    sourceHref: 'chapter-1.xhtml',
    label: 'One',
    status: 'pending',
    pairs: [],
    tokens: 0,
    createdAt: NOW + 62,
    updatedAt: NOW + 63,
  };
}

async function storeIndexes(
  db: IDBPDatabase<ReadingRoomDB>,
  store: StoreNames<ReadingRoomDB>,
): Promise<string[]> {
  const tx = db.transaction(store, 'readonly');
  const names = [...tx.store.indexNames].sort();
  await tx.done;
  return names;
}

beforeEach(async () => {
  await closeDb();
  await deleteDatabase(DB_NAME);
});

afterEach(async () => {
  await closeDb();
  await deleteDatabase(DB_NAME);
});

describe('DB v1 → v4', () => {
  it('upgrades in place and keeps every v1 row', async () => {
    const fixture = await seedV1();

    const db = await openDb();
    expect(db.version).toBe(4);
    expect(DB_VERSION).toBe(4);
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

    // Every intermediate upgrade block ran and left its indexes in place.
    expect(await storeIndexes(db, 'tasks')).toEqual(['bookId', 'updatedAt']);
    expect(await storeIndexes(db, 'noteGroups')).toEqual(['bookId']);
    expect(await storeIndexes(db, 'translationJobs')).toEqual(['sourceBookId']);
    expect(await storeIndexes(db, 'translationChapters')).toEqual(['jobId']);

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

    expect(await storeIndexes(db, 'tasks')).toEqual(['bookId', 'updatedAt']);

    const task = makeTask(fixture);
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

  it('adds working note-group and translation stores', async () => {
    const fixture = await seedV1();
    const db = await openDb();

    expect(await storeIndexes(db, 'noteGroups')).toEqual(['bookId']);
    expect(await storeIndexes(db, 'translationJobs')).toEqual(['sourceBookId']);
    expect(await storeIndexes(db, 'translationChapters')).toEqual(['jobId']);

    const group = makeGroup(fixture);
    await put('noteGroups', group);
    expect(await get('noteGroups', group.id)).toEqual(group);
    expect(
      (await allByIndex('noteGroups', 'bookId', fixture.book.id)).map((row) => row.id),
    ).toEqual([group.id]);

    const job = makeJob(fixture.book.id);
    await put('translationJobs', job);
    expect(await get('translationJobs', job.id)).toEqual(job);
    expect(
      (await allByIndex('translationJobs', 'sourceBookId', fixture.book.id)).map(
        (row) => row.id,
      ),
    ).toEqual([job.id]);

    const chapter = makeChapter(job.id);
    await put('translationChapters', chapter);
    expect(await get('translationChapters', [job.id, chapter.index])).toEqual(chapter);
    expect(
      (await allByIndex('translationChapters', 'jobId', job.id)).map((row) => [
        row.jobId,
        row.index,
      ]),
    ).toEqual([[job.id, chapter.index]]);
  });

  it('upgrades a v2 database to v4, keeping tasks and adding v3/v4 stores', async () => {
    const fixture = await seedV2();

    const db = await openDb();
    expect(db.version).toBe(4);
    expect([...db.objectStoreNames].sort()).toEqual([...STORE_NAMES].sort());

    expect(await get('books', fixture.book.id)).toMatchObject({
      id: fixture.book.id,
      title: 'Old Book',
    });
    expect(await get('tasks', fixture.task.id)).toEqual(fixture.task);
    expect(
      (await allByIndex('tasks', 'bookId', fixture.book.id)).map((row) => row.id),
    ).toEqual([fixture.task.id]);

    expect(await storeIndexes(db, 'noteGroups')).toEqual(['bookId']);
    expect(await storeIndexes(db, 'translationJobs')).toEqual(['sourceBookId']);
    expect(await storeIndexes(db, 'translationChapters')).toEqual(['jobId']);
  });

  it('upgrades a v3 database to v4, keeping note groups and adding translation stores', async () => {
    const fixture = await seedV3();

    const db = await openDb();
    expect(db.version).toBe(4);
    expect([...db.objectStoreNames].sort()).toEqual([...STORE_NAMES].sort());

    expect(await get('books', fixture.book.id)).toMatchObject({
      id: fixture.book.id,
      title: 'Old Book',
    });
    expect(await get('tasks', fixture.task.id)).toEqual(fixture.task);
    expect(await get('noteGroups', fixture.group.id)).toEqual(fixture.group);
    expect(
      (await allByIndex('noteGroups', 'bookId', fixture.book.id)).map((row) => row.id),
    ).toEqual([fixture.group.id]);

    expect(await storeIndexes(db, 'translationJobs')).toEqual(['sourceBookId']);
    expect(await storeIndexes(db, 'translationChapters')).toEqual(['jobId']);
  });

  it('creates every store, including tasks, on a fresh database', async () => {
    const db = await openDb();
    expect(db.version).toBe(4);
    expect([...db.objectStoreNames].sort()).toEqual([...STORE_NAMES].sort());
    expect(await count('tasks')).toBe(0);
    expect(await count('noteGroups')).toBe(0);
    expect(await count('translationJobs')).toBe(0);
    expect(await count('translationChapters')).toBe(0);
  });
});
