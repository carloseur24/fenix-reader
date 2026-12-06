/**
 * Reading the shelf out of IndexedDB.
 *
 * `getAll` for books and progress, joined in memory: a shelf of 40 books must
 * not fan out into 120 queries on every mount, and IndexedDB has no join. The
 * only per-book lookup is the word count, which is a small settings row.
 *
 * Reading-time estimates live in `settings` under `library:stats:<bookId>`
 * because `BookRecord` is frozen and carries no word count. They are produced
 * by ingest from a three-section sample; Phase 6 may overwrite them with an
 * exact count (`source: 'full'`) once it chunks the book.
 */
import type { BookRecord, Progress } from '../contracts';
import { all, delMany, get, put } from '../db';

export interface BookStats {
  words: number;
  sampledAt: number;
  source: 'sample' | 'full';
}

export interface ShelfEntry {
  book: BookRecord;
  progress?: Progress;
  stats?: BookStats;
  /** Clamped 0–1, even when a stored row is stale or corrupt. */
  percent: number;
}

export const STATS_KEY_PREFIX = 'library:stats:';

export function statsKey(bookId: string): string {
  return `${STATS_KEY_PREFIX}${bookId}`;
}

/** Every book, most recently opened first. */
export async function listShelf(): Promise<ShelfEntry[]> {
  const [books, progressRows] = await Promise.all([all('books'), all('progress')]);
  const progressByBook = new Map<string, Progress>(
    progressRows.map((row): [string, Progress] => [row.bookId, row]),
  );

  // One `get` per book, not `all('settings')`: Phase 3 stores a book's whole
  // location table under `locations:<bookId>`, which can be megabytes. Reading
  // every settings row just to find the word counts would pull all of that in.
  const statsByBook = new Map<string, BookStats>();
  await Promise.all(
    books.map(async (book) => {
      const row = await get('settings', statsKey(book.id));
      const value = row?.value as { words?: unknown; sampledAt?: unknown; source?: unknown } | null;
      if (!value || typeof value.words !== 'number' || !Number.isFinite(value.words) || value.words <= 0) {
        return;
      }
      statsByBook.set(book.id, {
        words: value.words,
        sampledAt: typeof value.sampledAt === 'number' ? value.sampledAt : 0,
        source: value.source === 'full' ? 'full' : 'sample',
      });
    }),
  );

  return books
    .map((book): ShelfEntry => {
      const progress = progressByBook.get(book.id);
      const raw = progress?.percent;
      const percent = typeof raw === 'number' && Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0;
      return { book, progress, stats: statsByBook.get(book.id), percent };
    })
    .sort((a, b) => b.book.lastOpenedAt - a.book.lastOpenedAt || b.book.addedAt - a.book.addedAt);
}

export async function saveBookStats(bookId: string, stats: BookStats): Promise<void> {
  await put('settings', { key: statsKey(bookId), value: stats, updatedAt: Date.now() });
}

export async function getBook(bookId: string): Promise<BookRecord | undefined> {
  return get('books', bookId);
}

/**
 * Called by ingest for a duplicate import: the same bytes are already stored,
 * so only the recency changes. Deliberately does not touch `addedAt`, progress
 * or the cover — the file is byte-identical.
 */
export async function touchBook(bookId: string, when = Date.now()): Promise<BookRecord | undefined> {
  const book = await getBook(bookId);
  if (!book) return undefined;
  const updated: BookRecord = { ...book, lastOpenedAt: when };
  await put('books', updated);
  return updated;
}

/**
 * Remove every settings row scoped to one book.
 *
 * Book-scoped keys are all shaped `<family>:<bookId>`, and the families keep
 * multiplying: `library:stats:<id>` (this phase), `locations:<id>` (Phase 3),
 * `appearance:<id>` (Phase 4), `study:outline:<id>` and `study:chunks:<id>`
 * (Phase 6, the chunk cursor). A hard-coded list leaked every time a phase
 * invented a key, so this scans the store once and matches the exact
 * `:<bookId>` suffix.
 *
 * The global `appearance` row, `byok:prefs`, `player`, `dictationLang` and
 * `key:/models:<provider>` rows do not end in a book id; they are untouched.
 */
export async function removeBookSettings(bookId: string): Promise<void> {
  if (!bookId) return;

  const suffix = `:${bookId}`;
  const rows = await all('settings');
  const keys = rows.map((row) => row.key).filter((key) => key.endsWith(suffix));
  await delMany('settings', keys);
}
