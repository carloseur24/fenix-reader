/**
 * The single IndexedDB entry point for fenixReader.
 *
 * Rules:
 *  - `openDb()` is lazy: importing this module never touches a browser API, so
 *    Astro can import it from a page during the static build.
 *  - There is one connection promise per page. `terminated` resets it.
 *  - Helpers are typed from the schema in `schema.ts`; callers never write
 *    `as any` or reach for raw IDB transactions.
 *
 * Stores, created in schema.ts: v1 added books, progress, bookmarks, notes,
 * threads, messages, chunks, settings and crypto; v2 added tasks; v3 added
 * noteGroups.
 */
import { openDB, type IDBPDatabase } from 'idb';
import {
  DB_NAME,
  DB_VERSION,
  upgradeDb,
  type ReadingRoomDB,
  type StoreKey,
  type StoreName,
  type StoreValue,
} from './schema';

export * from './schema';

/**
 * `DBSchema` carries an index signature, so `keyof ReadingRoomDB` widens to
 * `string`. The runtime stores are still the eleven frozen names; narrow here
 * rather than touching the frozen schema file.
 */
type KnownStore =
  | 'books'
  | 'progress'
  | 'bookmarks'
  | 'notes'
  | 'threads'
  | 'messages'
  | 'chunks'
  | 'settings'
  | 'crypto'
  | 'tasks'
  | 'noteGroups';

let dbPromise: Promise<IDBPDatabase<ReadingRoomDB>> | null = null;

function indexedDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

/** One-line reason the database can't open, safe to render in the UI. */
function describeOpenError(error: unknown): Error {
  if (typeof DOMException !== 'undefined' && error instanceof DOMException) {
    if (error.name === 'VersionError') {
      return new Error(
        'This library was created by a newer version of fenixReader. Close the other tabs and reload.',
      );
    }
    if (error.name === 'QuotaExceededError') {
      return new Error('This device is out of storage for the library.');
    }
    if (error.name === 'InvalidStateError') {
      return new Error('Storage is blocked in this browser context (private mode?).');
    }
  }
  return error instanceof Error ? error : new Error('Could not open the library database.');
}

/**
 * Open (and on first call, create) the database at the current version.
 * Idempotent: every caller shares the same connection promise.
 */
export function openDb(): Promise<IDBPDatabase<ReadingRoomDB>> {
  if (!indexedDbAvailable()) {
    return Promise.reject(
      new Error('IndexedDB is unavailable. fenixReader needs a browser with storage enabled.'),
    );
  }

  if (!dbPromise) {
    dbPromise = openDB<ReadingRoomDB>(DB_NAME, DB_VERSION, {
      upgrade(db, oldVersion) {
        upgradeDb(db, oldVersion);
      },
      blocked() {
        console.warn('[reading-room] Database upgrade is blocked by another tab.');
      },
      blocking() {
        // Another tab wants a newer version. Our rows are already committed;
        // stop holding the connection open so it can proceed.
        console.warn('[reading-room] Closing the database so another tab can upgrade.');
        void closeDb();
      },
      terminated() {
        dbPromise = null;
      },
    })
      .then((db) => {
        // Defensive guard: an older build must not write into a newer schema
        // even if the browser let the open through.
        if (db.version > DB_VERSION) {
          db.close();
          throw new Error(
            'The library database is newer than this build of fenixReader. Reload to update.',
          );
        }
        return db;
      })
      .catch((error: unknown) => {
        dbPromise = null;
        throw describeOpenError(error);
      });
  }

  return dbPromise;
}

/** Close the shared connection (tests, account reset, hard reload paths). */
export async function closeDb(): Promise<void> {
  const pending = dbPromise;
  dbPromise = null;
  if (!pending) return;
  try {
    (await pending).close();
  } catch {
    // Already closed or never opened; nothing to release.
  }
}

export async function get<S extends StoreName>(
  store: S,
  key: StoreKey<S>,
): Promise<StoreValue<S> | undefined> {
  const db = await openDb();
  const row = await db.get(store as never, key as never);
  return row as StoreValue<S> | undefined;
}

export async function put<S extends StoreName>(
  store: S,
  value: StoreValue<S>,
  key?: StoreKey<S>,
): Promise<StoreKey<S>> {
  const db = await openDb();
  const result = await db.put(store as never, value as never, key as never);
  return result as StoreKey<S>;
}

export async function del<S extends StoreName>(store: S, key: StoreKey<S>): Promise<void> {
  const db = await openDb();
  await db.delete(store as never, key as never);
}

export async function all<S extends StoreName>(store: S): Promise<StoreValue<S>[]> {
  const db = await openDb();
  return (await db.getAll(store as never)) as StoreValue<S>[];
}

export async function allByIndex<S extends StoreName>(
  store: S,
  index: string,
  query: IDBValidKey | IDBKeyRange,
): Promise<StoreValue<S>[]> {
  const db = await openDb();
  return (await db.getAllFromIndex(store as never, index as never, query as never)) as StoreValue<S>[];
}

export async function putMany<S extends StoreName>(
  store: S,
  values: StoreValue<S>[],
): Promise<void> {
  if (values.length === 0) return;
  const db = await openDb();
  const tx = db.transaction(store as KnownStore, 'readwrite');
  await Promise.all([...values.map((value) => tx.store.put(value as never)), tx.done]);
}

export async function delMany<S extends StoreName>(
  store: S,
  keys: StoreKey<S>[],
): Promise<void> {
  if (keys.length === 0) return;
  const db = await openDb();
  const tx = db.transaction(store as KnownStore, 'readwrite');
  await Promise.all([...keys.map((key) => tx.store.delete(key as never)), tx.done]);
}

export async function count(store: StoreName): Promise<number> {
  const db = await openDb();
  return db.count(store as never);
}

export async function clear(store: StoreName): Promise<void> {
  const db = await openDb();
  await db.clear(store as never);
}
