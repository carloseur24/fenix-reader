/**
 * IndexedDB schema for fenixReader — version 2.
 *
 * v1 created every store the reader already uses: books, progress, bookmarks,
 * notes, threads, messages, chunks, settings and crypto. v2 adds the agent's
 * `tasks` store. The v1 block still runs for a fresh database; an existing v1
 * database only runs the v2 block, so every row survives the upgrade.
 *
 * Later phases add rows, not stores. If you think you need another store, bump
 * DB_VERSION and append an `if (oldVersion < N)` block — never recreate a store
 * that is already deployed.
 *
 * No browser APIs at module scope: this file is imported during `astro build`.
 */
import type { DBSchema, IDBPDatabase } from 'idb';
import type { AgentTask } from '../agent/types';
import type { Bookmark, BookRecord, ChatMessage, Note, Progress } from '../contracts';

export const DB_NAME = 'reading-room';
export const DB_VERSION = 2;

/**
 * A chat thread. `bookId` is optional because "All Books" scope is a valid
 * thread. Structure is owned by Phase 5; the store shape is frozen here.
 */
export interface ThreadRecord {
  id: string;
  bookId?: string;
  title?: string;
  createdAt: number;
  updatedAt: number;
}

/**
 * A retrieval chunk. Structure is owned by Phase 6 and matches its brief:
 * ~900 words with 120-word overlap, keyed by book + index so re-chunking a
 * book cannot duplicate rows.
 */
export interface ChunkRecord {
  bookId: string;
  href: string;
  chapterTitle: string;
  index: number;
  text: string;
  tokens: number;
}

/** `settings` rows: `appearance`, `appearance:<bookId>`, `dictationLang`, … */
export interface SettingRecord<T = unknown> {
  key: string;
  value: T;
  updatedAt?: number;
}

/** `crypto` rows: the non-extractable device key. Structure owned by Phase 5. */
export interface CryptoRecord {
  id: string;
  [field: string]: unknown;
}

export interface ReadingRoomDB extends DBSchema {
  books: {
    key: string;
    value: BookRecord;
    indexes: { updatedAt: number; hash: string };
  };
  progress: { key: string; value: Progress };
  bookmarks: {
    key: string;
    value: Bookmark;
    indexes: { bookId: string };
  };
  notes: {
    key: string;
    value: Note;
    indexes: { bookId: string };
  };
  threads: { key: string; value: ThreadRecord };
  messages: {
    key: string;
    value: ChatMessage;
    indexes: { threadId: string };
  };
  chunks: {
    key: [string, number];
    value: ChunkRecord;
    indexes: { bookId: string };
  };
  settings: { key: string; value: SettingRecord };
  crypto: { key: string; value: CryptoRecord };
  /** Agent tasks, added at v2. keyed by task id. */
  tasks: {
    key: string;
    value: AgentTask;
    indexes: { bookId: string; updatedAt: number };
  };
}

export type StoreName = keyof ReadingRoomDB;
export type StoreValue<S extends StoreName> = ReadingRoomDB[S]['value'];
export type StoreKey<S extends StoreName> = ReadingRoomDB[S]['key'];

/** All ten stores, in creation order. `tasks` arrived at v2. */
export const STORE_NAMES = [
  'books',
  'progress',
  'bookmarks',
  'notes',
  'threads',
  'messages',
  'chunks',
  'settings',
  'crypto',
  'tasks',
] as const satisfies readonly StoreName[];

/**
 * Create (or extend) the object stores. Idempotent per version: the upgrade
 * callback runs inside the versionchange transaction only, so this must never
 * be called outside `openDB`.
 *
 * A fresh database runs both blocks (0 → 1 → 2). A v1 visitor runs only the v2
 * block, which is why the v1 stores are never touched on upgrade.
 */
export function upgradeDb(db: IDBPDatabase<ReadingRoomDB>, oldVersion: number): void {
  if (oldVersion < 1) {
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

  if (oldVersion < 2) {
    const tasks = db.createObjectStore('tasks', { keyPath: 'id' });
    tasks.createIndex('bookId', 'bookId');
    tasks.createIndex('updatedAt', 'updatedAt');
  }
}
