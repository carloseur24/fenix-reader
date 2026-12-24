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
import type { BookRecord, BookTranslationMeta, Progress } from '../contracts';
import { all, allByIndex, delMany, get, put } from '../db';
import { MAX_EPUB_BYTES } from '../markdown/core/limits';
import { describeError } from './errors';
import { newId } from './id';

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

export interface WebBookProvenance {
  sourceUrl: string;
  sourceFetchedAt: number;
  /**
   * Optional replacement cover. Omitted keeps whatever `ingestFile` recovered
   * from the generated EPUB, so a re-import never discards the stored image.
   */
  coverBlob?: Blob;
}

/**
 * Tag an already-saved EPUB row as a web import.
 *
 * `ingestFile` owns the id, digest, zip guard, duplicate-title decision and
 * initial stats; this is the one additive write that records where the bytes
 * came from. It deliberately preserves every other field, including the last
 * opened timestamp and a cover the reader may have replaced.
 */
export async function saveWebBookProvenance(
  bookId: string,
  provenance: WebBookProvenance,
): Promise<BookRecord> {
  const book = await getBook(bookId);
  if (!book) throw new Error(`Book ${bookId} is missing`);

  const updated: BookRecord = {
    ...book,
    sourceFormat: 'web',
    sourceUrl: provenance.sourceUrl,
    sourceFetchedAt: provenance.sourceFetchedAt,
    ...(provenance.coverBlob ? { coverBlob: provenance.coverBlob } : {}),
  };

  await put('books', updated);
  return updated;
}

/* ------------------------------------------------------------------ */
/* Derived translated books                                            */
/* ------------------------------------------------------------------ */

export type TranslatedBookErrorCode =
  | 'invalid-book'
  | 'too-large'
  | 'save-failed';

const TRANSLATED_BOOK_ERRORS: Record<TranslatedBookErrorCode, string> = {
  'invalid-book': 'A translated book needs a source, a file and a job id.',
  'too-large': 'The translated book is too large to store in this browser.',
  'save-failed': 'The translated book could not be saved.',
};

export class TranslatedBookError extends Error {
  readonly code: TranslatedBookErrorCode;
  /** Developer detail for the console; never rendered as the reader's message. */
  readonly detail?: string;

  constructor(code: TranslatedBookErrorCode, detail?: string) {
    super(TRANSLATED_BOOK_ERRORS[code]);
    this.name = 'TranslatedBookError';
    this.code = code;
    this.detail = detail;
    Object.setPrototypeOf(this, TranslatedBookError.prototype);
  }
}

export interface TranslatedBookInput {
  /** The book the translation read from. Its identity, author and cover are used. */
  source: BookRecord;
  /** The shelf title from `buildTranslatedEpub` (`[ES] Source title`). */
  title: string;
  /** The generated EPUB bytes. */
  fileBlob: Blob;
  /** Provenance written onto the new row. */
  translation: BookTranslationMeta;
  /** Optional digest; computed from `fileBlob` when omitted. */
  hash?: string;
  /** Optional cover; defaults to the source cover, then a generated plate. */
  coverBlob?: Blob;
  /** Deterministic tests; defaults to now for both timestamps. */
  now?: number;
}

function cleanMetadata(value: unknown, limit: number): string {
  return typeof value === 'string' ? value.trim().slice(0, limit) : '';
}

async function digestTranslatedBook(fileBlob: Blob): Promise<string> {
  const { digestBuffer } = await import('../epub/zip-guard.worker');
  return (await digestBuffer(await fileBlob.arrayBuffer())).hash;
}

/**
 * A canvas plate is the last resort for a source with no usable cover. Every
 * failure (no canvas in a test browser, a font fallback problem) means "no
 * cover", never a failed save: `CoverImage` already renders a typographic
 * plate for that case.
 */
async function generatedCoverFallback(
  title: string,
  author: string,
): Promise<Blob | undefined> {
  try {
    const { renderGeneratedCover } = await import('../cover/sources/generated');
    const blob = await renderGeneratedCover({ title, author, kind: 'epub' });
    return blob.size > 0 ? blob : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Store one derived translated EPUB as a normal shelf book.
 *
 * This always inserts a new `books` row. It never updates the source book and
 * never rewrites an existing derived book: a re-run creates a new row (or the
 * studio asks for explicit confirmation and builds its own update path), so a
 * translated book the reader has annotated can never be silently replaced.
 * Deleting the new row goes through the ordinary `deleteBookCascade`; because
 * jobs are keyed by the *source* book, the job history survives that delete.
 *
 * The cover is the source's cover when it has one, otherwise a generated
 * plate, otherwise none (`CoverImage` draws a typographic fallback). The hash
 * is the digest of the generated bytes, so an unchanged rebuild dedupes to the
 * same identity should the studio compare it with a previous run.
 */
export async function saveTranslatedBook(input: TranslatedBookInput): Promise<BookRecord> {
  if (!input || typeof input !== 'object') {
    throw new TranslatedBookError('invalid-book');
  }

  const source = input.source;
  const fileBlob = input.fileBlob;
  if (
    !source ||
    typeof source.id !== 'string' ||
    !source.id.trim() ||
    !fileBlob ||
    typeof fileBlob.size !== 'number' ||
    typeof fileBlob.arrayBuffer !== 'function' ||
    fileBlob.size === 0
  ) {
    throw new TranslatedBookError('invalid-book');
  }

  const jobId = cleanMetadata(input.translation?.jobId, 200);
  if (!jobId) throw new TranslatedBookError('invalid-book');

  if (fileBlob.size > MAX_EPUB_BYTES) {
    throw new TranslatedBookError(
      'too-large',
      `${fileBlob.size} bytes (limit ${MAX_EPUB_BYTES})`,
    );
  }

  // The builder prefixes `[<LANG>] ` to a source title already capped at 200,
  // so keep a little headroom rather than cutting the language label off.
  const title =
    cleanMetadata(input.title, 240) ||
    cleanMetadata(source.title, 200) ||
    'Untitled';
  const author = cleanMetadata(source.author, 200);

  let hash = cleanMetadata(input.hash, 200);
  if (!hash) {
    try {
      hash = await digestTranslatedBook(fileBlob);
    } catch (error) {
      throw new TranslatedBookError('invalid-book', describeError(error));
    }
  }

  const providedCover = input.coverBlob;
  const sourceCover = source.coverBlob;
  const coverBlob =
    (providedCover && providedCover.size > 0 ? providedCover : undefined) ??
    (sourceCover && sourceCover.size > 0 ? sourceCover : undefined) ??
    (await generatedCoverFallback(title, author));

  const now =
    typeof input.now === 'number' && Number.isFinite(input.now)
      ? Math.max(0, Math.floor(input.now))
      : Date.now();

  const record: BookRecord = {
    id: newId('epub'),
    kind: 'epub',
    title,
    author,
    ...(coverBlob ? { coverBlob } : {}),
    fileBlob,
    size: fileBlob.size,
    addedAt: now,
    lastOpenedAt: now,
    hash,
    derivedFrom: source.id,
    translation: {
      jobId,
      // Always the row that was passed in: provenance cannot disagree with
      // `derivedFrom` even when a caller supplies a stale metadata object.
      sourceBookId: source.id,
      sourceLang: cleanMetadata(input.translation?.sourceLang, 35) || 'und',
      targetLang: cleanMetadata(input.translation?.targetLang, 35) || 'und',
    },
  };

  try {
    await put('books', record);
  } catch (error) {
    throw new TranslatedBookError('save-failed', describeError(error));
  }

  return record;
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

/**
 * Remove every note group scoped to one book.
 *
 * Groups are rows of their own, not settings, so a book cascade cannot reach
 * them through `removeBookSettings`. This helper owns that slice of the
 * cleanup; the notes themselves are removed by `deleteBookCascade`, and no
 * note body is touched here.
 */
export async function removeBookGroups(bookId: string): Promise<number> {
  if (!bookId) return 0;
  const groups = await allByIndex('noteGroups', 'bookId', bookId);
  await delMany(
    'noteGroups',
    groups.map((group) => group.id),
  );
  return groups.length;
}
