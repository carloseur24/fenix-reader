/**
 * In-place editing of Markdown-derived books.
 *
 * A Markdown import stores the generated EPUB as the book blob and carries the
 * original source inside it as `source.md`. Saving an edit therefore needs no
 * migration and no second record: the same row is rebuilt through the same
 * Markdown → EPUB pipeline, the same parser proves the regenerated archive
 * opens, and only then is anything written.
 *
 * What survives an edit is the reader's identity and history: `id`, `addedAt`,
 * `coverBlob`, notes, bookmarks, chat threads/messages and agent tasks. What is
 * reset is everything derived from the old text: the progress CFI (the
 * percentage is kept), the generated locations cache, the retrieval chunks and
 * the word-count estimate.
 *
 * Everything that can fail before the first write — a missing row, a
 * non-Markdown row, a digest collision, a rejected source, a packaging or
 * parser failure — leaves the old book untouched.
 */
import type { BookRecord, Progress } from '../contracts';
import { allByIndex, del, delMany, get, put } from '../db';
import { locationsKey } from '../epub/location';
import type { ParsedBook } from '../epub/ingest';
import type { FileDigest } from '../epub/zip-guard.worker';
import type { MarkdownConvertResult } from '../markdown/core/convert';
import { isMarkdownConvertError, type MarkdownConvertError } from '../markdown/core/errors';
import { MAX_MARKDOWN_BYTES } from '../markdown/core/limits';
import { withBookLock } from './book-lock';
import { describeError } from './errors';
import { getBook, saveBookStats, statsKey } from './library';

/** The editor loads and saves at most the same 8 MiB an import accepts. */
export const MAX_EDITABLE_MARKDOWN_BYTES = MAX_MARKDOWN_BYTES;

/**
 * Stable failure codes. The editor maps each one to translated copy; `vars`
 * carries the values its placeholders need. Do not reword a code without
 * updating that table.
 */
export type MarkdownEditErrorCode =
  | 'missing-book'
  | 'not-markdown'
  | 'hash-collision'
  | 'invalid-source'
  | 'rebuild-failed'
  | 'save-failed';

const ERROR_MESSAGES: Record<MarkdownEditErrorCode, string> = {
  'missing-book': 'This book is no longer in your library.',
  'not-markdown': 'Only Markdown books can be edited.',
  'hash-collision': 'Another book in your library already contains this Markdown.',
  'invalid-source': 'This Markdown cannot be saved.',
  'rebuild-failed': 'The edited Markdown could not be rebuilt into a book.',
  'save-failed': 'The edited book could not be saved.',
};

export class MarkdownEditError extends Error {
  readonly code: MarkdownEditErrorCode;
  /** Values for the translated message's placeholders. */
  readonly vars?: Record<string, string | number>;
  /** Developer detail for the console; never rendered as the reader's message. */
  readonly detail?: string;

  constructor(
    code: MarkdownEditErrorCode,
    vars?: Record<string, string | number>,
    detail?: string,
  ) {
    super(ERROR_MESSAGES[code]);
    this.name = 'MarkdownEditError';
    this.code = code;
    this.vars = vars;
    this.detail = detail;
  }
}

/** Cross-chunk-safe check, matching the converter's own guard shape. */
export function isMarkdownEditError(value: unknown): value is MarkdownEditError {
  if (value instanceof MarkdownEditError) return true;
  if (value === null || typeof value !== 'object') return false;
  const candidate = value as { name?: unknown; code?: unknown };
  return candidate.name === 'MarkdownEditError' && typeof candidate.code === 'string';
}

/* ------------------------------------------------------------------ */
/* Source recovery                                                     */
/* ------------------------------------------------------------------ */

/**
 * Recover the original Markdown from a generated EPUB.
 *
 * Returns `null` for an archive with no `source.md` (a native EPUB or an older
 * Markdown archive), an empty or whitespace-only entry, a source over 8 MiB,
 * or bytes that are not valid UTF-8. It never throws: the editor treats every
 * failure the same way — this book has no editable source — and a damaged
 * archive must not break the shelf.
 */
export async function readMarkdownSourceText(blob: Blob): Promise<string | null> {
  if (!blob || typeof blob.arrayBuffer !== 'function') return null;
  try {
    // Lazy: the shelf imports this storage module, and most books are not
    // Markdown; JSZip belongs to the editor's path, not to every library load.
    const { readMarkdownSource } = await import('../markdown/core/epub');
    // The core reader owns the 8 MiB cap, the fatal UTF-8 decode and the
    // empty-source rule. This wrapper only turns a module/decode failure into
    // the editor's "no editable source" answer.
    return await readMarkdownSource(blob);
  } catch {
    return null;
  }
}

/**
 * Book-aware source recovery: only rows the shelf marked as Markdown-derived
 * are editable, even if some foreign EPUB happens to carry a `source.md`.
 */
export async function readMarkdownSourceForEdit(
  book: Pick<BookRecord, 'sourceFormat' | 'fileBlob'>,
): Promise<string | null> {
  if (!book || book.sourceFormat !== 'md') return null;
  return readMarkdownSourceText(book.fileBlob);
}

/* ------------------------------------------------------------------ */
/* In-place rebuild                                                    */
/* ------------------------------------------------------------------ */

export interface RebuildMarkdownOptions {
  /** Cancels conversion and parsing. A cancelled save writes nothing. */
  signal?: AbortSignal;
  /**
   * Name used only for the title fallback when the edited source carries no
   * front-matter title or first heading. It defaults to the book's current
   * title, so removing a title does not rename the book to "untitled".
   */
  sourceName?: string;
}

/**
 * Rebuild one Markdown-derived book from an edited source.
 *
 * Save order, all under the book's lock:
 *
 *  1. re-read the row (it may have been deleted since the editor opened);
 *  2. read the current progress percentage;
 *  3. hash the new source and refuse a digest that belongs to another book;
 *  4. build the EPUB and parse it through the ordinary EPUB parser;
 *  5. write the `books` row;
 *  6. rewrite `progress` with the preserved percentage and no CFI;
 *  7. delete the retrieval chunks;
 *  8. replace the word-count estimate with one sampled from the new archive;
 *  9. drop the stale locations cache.
 *
 * A missing row, a non-Markdown row, a collision, an invalid source or a
 * failed rebuild all happen before step 5, so the old row stays intact.
 */
export async function rebuildMarkdownBook(
  bookId: string,
  source: string,
  options: RebuildMarkdownOptions = {},
): Promise<BookRecord> {
  if (typeof bookId !== 'string' || bookId.trim() === '') {
    throw new MarkdownEditError('missing-book');
  }
  if (typeof source !== 'string' || source.trim() === '') {
    throw new MarkdownEditError('invalid-source', { reason: 'empty' });
  }
  // A UTF-16 length above the byte cap is definitely above it in UTF-8; this
  // avoids encoding a pathologically large string just to reject it.
  if (source.length > MAX_EDITABLE_MARKDOWN_BYTES) {
    throw new MarkdownEditError('invalid-source', { reason: 'too-large' });
  }
  throwIfAborted(options.signal);

  const bytes = new TextEncoder().encode(source);
  if (bytes.byteLength === 0) {
    throw new MarkdownEditError('invalid-source', { reason: 'empty' });
  }
  if (bytes.byteLength > MAX_EDITABLE_MARKDOWN_BYTES) {
    throw new MarkdownEditError('invalid-source', { reason: 'too-large' });
  }

  return withBookLock(bookId, async () => {
    const book = await getBook(bookId);
    if (!book) throw new MarkdownEditError('missing-book');
    if (book.sourceFormat !== 'md') throw new MarkdownEditError('not-markdown');
    throwIfAborted(options.signal);

    // The old CFI points into text that is about to disappear. Keep the
    // fraction of the book the reader had reached; the reader re-anchors from
    // the percentage once the new book's locations are generated.
    const storedProgress = await get('progress', bookId);
    const percent = clampPercent(storedProgress?.percent);

    const digest = await digestNewSource(bookId, bytes, options.signal);
    const converted = await convertEditedSource(source, bytes, book, options);

    // The same parser an import uses: if the regenerated archive cannot open
    // here, it is not allowed near the reader. This also yields the word
    // estimate from the new text.
    const parsed = await parseRebuiltBook(converted.blob, options.signal);

    // Parsing does not observe the signal; check once more before the first
    // write so a save cancelled while the archive was being proven writes
    // nothing at all.
    throwIfAborted(options.signal);

    const now = Date.now();
    const record: BookRecord = {
      // `id`, `addedAt` and `coverBlob` survive from the old row.
      ...book,
      kind: 'epub',
      // The converter's values are exactly what it wrote into the OPF; using
      // them avoids a parser metadata timeout renaming the book to the
      // synthetic `markdown.epub` fallback.
      title: converted.title,
      author: converted.author,
      fileBlob: converted.blob,
      // `size` describes the stored blob, exactly as it does after an import.
      size: converted.blob.size,
      hash: digest.hash,
      lastOpenedAt: now,
      sourceFormat: 'md',
    };

    // First write that changes the book. Everything above is pure computation,
    // so any failure so far left the old row untouched.
    try {
      await put('books', record);
    } catch (error) {
      throw new MarkdownEditError('save-failed', undefined, describeError(error));
    }

    const progress: Progress = {
      bookId,
      percent,
      updatedAt: now,
    };
    try {
      await put('progress', progress);
    } catch (error) {
      // A stale CFI is worse than a lost percentage: remove the row rather
      // than leave a position that points into the old text.
      console.warn('[markdown-edit] progress was not reset after rebuild', error);
      try {
        await del('progress', bookId);
      } catch {
        // Best effort; the new book still opens at the start.
      }
    }

    try {
      const chunks = await allByIndex('chunks', 'bookId', bookId);
      await delMany(
        'chunks',
        chunks.map((chunk): [string, number] => [chunk.bookId, chunk.index]),
      );
    } catch (error) {
      // Retrieval is derived data; a failed cleanup must not report the saved
      // book as a failed save.
      console.warn('[markdown-edit] chunks were not cleared after rebuild', error);
    }

    try {
      if (parsed.words && parsed.words > 0) {
        await saveBookStats(bookId, {
          words: parsed.words,
          sampledAt: now,
          source: 'sample',
        });
      } else {
        // A count sampled from the old text would be a lie. No estimate is
        // better than a stale one, and the next import/chunk pass can restore
        // it.
        await del('settings', statsKey(bookId));
        console.warn(
          '[markdown-edit] the rebuilt book could not be word-sampled; stale estimate removed',
        );
      }
    } catch (error) {
      console.warn('[markdown-edit] word stats were not updated after rebuild', error);
      // A failed write must not leave the old text's estimate on the shelf.
      try {
        await del('settings', statsKey(bookId));
      } catch {
        // Best effort; the shelf treats a missing estimate as unknown.
      }
    }

    try {
      // The page map is indexed by the old CFIs. Regenerating it is cheap;
      // resolving the preserved percentage against stale locations is not.
      await del('settings', locationsKey(bookId));
    } catch (error) {
      console.warn('[markdown-edit] locations cache was not cleared after rebuild', error);
    }

    return record;
  });
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function clampPercent(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(1, Math.max(0, value))
    : 0;
}

/**
 * Hash the edited source and refuse a digest owned by a different book.
 *
 * Runs inside the book lock, so the row re-read by the caller is the row this
 * check will eventually overwrite. A same-book match (the source was not
 * changed) is allowed; a different id is a collision, never a merge.
 */
async function digestNewSource(
  bookId: string,
  bytes: Uint8Array,
  signal: AbortSignal | undefined,
): Promise<FileDigest> {
  try {
    const ingest = await import('../epub/ingest');
    const digest = await ingest.markdownSourceDigest(bytes, signal);
    const collision = await ingest.findByDigest(digest);
    if (collision && collision.id !== bookId) {
      throw new MarkdownEditError('hash-collision', {
        title: collision.title,
        id: collision.id,
      });
    }
    return digest;
  } catch (error) {
    if (isMarkdownEditError(error)) throw error;
    if (signal?.aborted) throw abortReason(signal);
    throw new MarkdownEditError('rebuild-failed', undefined, describeError(error));
  }
}

/** Parse the regenerated archive through the import's own EPUB parser. */
async function parseRebuiltBook(
  blob: Blob,
  signal: AbortSignal | undefined,
): Promise<ParsedBook> {
  try {
    const { parseEpub } = await import('../epub/ingest');
    const buffer = await blob.arrayBuffer();
    // The name only feeds the fallback title if the archive somehow carries no
    // metadata; the builder always writes `<dc:title>`.
    const file = new File([blob], 'markdown.epub', { type: 'application/epub+zip' });
    return await parseEpub(buffer, file);
  } catch (error) {
    if (signal?.aborted) throw abortReason(signal);
    throw new MarkdownEditError('rebuild-failed', undefined, describeError(error));
  }
}

/** Build and package the edited source with the Plan 1 converter. */
async function convertEditedSource(
  source: string,
  bytes: Uint8Array,
  book: BookRecord,
  options: RebuildMarkdownOptions,
): Promise<MarkdownConvertResult> {
  try {
    const { convertMarkdownToEpub } = await import('../markdown/core/convert');
    return await convertMarkdownToEpub(source, {
      sourceName: sourceNameFor(book, options.sourceName),
      signal: options.signal,
      byteLength: bytes.byteLength,
      // Store the exact bytes that were hashed, not a re-encoding.
      sourceBytes: bytes,
    });
  } catch (error) {
    if (options.signal?.aborted) throw abortReason(options.signal);
    if (isMarkdownConvertError(error)) throw convertFailure(error);
    throw new MarkdownEditError('rebuild-failed', undefined, describeError(error));
  }
}

function sourceNameFor(book: BookRecord, override?: string): string {
  const given = override?.trim();
  if (given) return given;
  // Only the title fallback uses this, but a slash in the title would make the
  // converter treat the text after it as the file name.
  const title = book.title.replace(/[\\/\u0000-\u001f\u007f]/g, ' ').trim();
  return `${title || 'markdown'}.md`;
}

function convertFailure(error: MarkdownConvertError): MarkdownEditError {
  switch (error.code) {
    case 'empty':
      return new MarkdownEditError('invalid-source', { reason: 'empty' }, error.message);
    case 'too-large':
    case 'epub-too-large':
      return new MarkdownEditError('invalid-source', { reason: 'too-large' }, error.message);
    case 'too-many-chapters':
    case 'too-many-headings':
      return new MarkdownEditError(
        'invalid-source',
        { reason: 'too-many-headings' },
        error.message,
      );
    case 'aborted':
      return new MarkdownEditError('rebuild-failed', { reason: 'aborted' }, error.message);
    default:
      return new MarkdownEditError(
        'invalid-source',
        { reason: 'conversion' },
        error.message,
      );
  }
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (!signal?.aborted) return;
  throw abortReason(signal);
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason instanceof Error
    ? signal.reason
    : new DOMException('The edit was cancelled.', 'AbortError');
}
