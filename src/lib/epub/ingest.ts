/**
 * EPUB, PDF and Markdown ingest — entirely in the browser.
 *
 * One parser for the whole app: epub.js opens the archive, reads
 * `META-INF/container.xml` and the OPF, and exposes metadata, spine,
 * navigation and the cover path. The shelf and the reader therefore cannot
 * disagree about a book's title or chapter count. EPUB 3 (`nav.xhtml`,
 * `properties="nav"`), EPUB 2 (`toc.ncx`) and this repo's own output
 * (`OEBPS/nav.xhtml` + `OEBPS/toc.ncx`) all go through the same code path.
 *
 * Markdown is converted to a small EPUB 3 archive before parsing and is then
 * treated exactly like a native EPUB: same zip guard, same `parseEpub`, same
 * `BookRecord.kind: 'epub'`. The only trace is the optional
 * `sourceFormat: 'md'` field, which the shelf uses for a badge.
 *
 * The database row is written once, after every parser step has succeeded, so
 * a malformed file can never leave a partial `books` row.
 *
 * Import must work on a phone served over plain HTTP on the LAN, where
 * `crypto.subtle` does not exist. The hash therefore degrades to a
 * deterministic non-cryptographic fingerprint instead of refusing the import;
 * both forms share a fallback component so dedupe survives either context.
 * See "Hashing and dedupe" below.
 *
 * `fflate` is deliberately not installed: epub.js already carries JSZip, and
 * a second zip reader would be a second source of truth for the same file.
 */
import type { Book, NavItem } from 'epubjs';
import type { MessageKey } from '../../i18n';
import type { BookRecord } from '../contracts';
import { isSvg, sniffImageType } from '../cover/sniff';
import { all, allByIndex, del, delMany, put } from '../db';
import {
  isMarkdownConvertError,
  type MarkdownConvertError,
} from '../markdown/core/errors';
import type { MarkdownConvertResult } from '../markdown/core/convert';
import { MAX_MARKDOWN_BYTES } from '../markdown/core/limits';
import { withBookLock } from '../storage/book-lock';
import { describeError } from '../storage/errors';
import { newId } from '../storage/id';
import { getBook, saveBookStats, statsKey, touchBook } from '../storage/library';
import { withTimeout } from '../storage/timeout';
import { loadEpubEngine } from './engine';
import { locationsKey } from './location';
import {
  ZipGuardError,
  digestBuffer,
  guardZipBuffer,
  inspectZipDirectory,
  type FileDigest,
  type PackageSnapshot,
  type ZipGuardResult,
} from './zip-guard.worker';

/**
 * The `accept` attribute shared by the file picker and the drop zone.
 *
 * Markdown is accepted directly by `ingestFile`; the module converts it to an
 * EPUB before the ordinary EPUB parser runs, so there is no second reader or
 * shelf import path.
 */
export const ACCEPTED_FILE_TYPES = '.epub,.pdf,.md,.markdown,text/markdown';

/**
 * 64 MiB for native EPUB/PDF files and for a generated Markdown EPUB.
 *
 * The import reads the File into one ArrayBuffer, the worker scans or hashes
 * that same buffer, and epub.js receives the same buffer back. The stored
 * record is the original File (a Blob), not a second copy. A 64 MiB book
 * therefore costs one 64 MiB ArrayBuffer in this tab while it is being parsed,
 * plus the browser's file handle; the blob is not duplicated. Above this,
 * one browser tab is a bad place to find out.
 *
 * Markdown source has a much smaller budget (`MAX_MARKDOWN_BYTES`, 8 MiB):
 * the generated archive is what reaches the 64 MiB cap.
 */
export const MAX_FILE_BYTES = 64 * 1024 * 1024;
/** A cover is a thumbnail, not an asset: refuse to bloat the library with it. */
const MAX_COVER_BYTES = 8 * 1024 * 1024;
/** Cover formats an `<img>` may show without executing content. */
const RASTER_COVER_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
]);

/** Matches the zip guard's declared and actual limits. */
const MAX_SPINE_ITEMS = 2_000;
const MAX_MANIFEST_ITEMS = 10_000;

/** Metadata is rendered on shelf cards; long strings are just paint. */
const MAX_TITLE_CHARS = 200;
const MAX_AUTHOR_CHARS = 200;
const MAX_LANGUAGE_CHARS = 35;
const MAX_NAV_LABEL_CHARS = 200;

const OPEN_TIMEOUT_MS = 30_000;
const METADATA_TIMEOUT_MS = 10_000;
const NAV_TIMEOUT_MS = 6_000;
const SAMPLE_TIMEOUT_MS = 8_000;
/** A blocked database (another tab on an older version) must not hang an import. */
const DB_LOOKUP_TIMEOUT_MS = 10_000;
const SAVE_TIMEOUT_MS = 60_000;

/** A pathologically deep TOC must not freeze the import. */
const MAX_TOC_ENTRIES = 2_000;
const MAX_TOC_DEPTH = 12;

/**
 * Reading-time sampling is bounded.
 *
 * A hostile chapter can be one 31 MB text node. Counting it used to allocate a
 * word array of ~675 MB (`trimmed.split(' ')`). Only the first 512 KB of a
 * section is ever counted, and a section larger than that is skipped instead
 * of extrapolated from a fragment. The count itself is a single pass over the
 * capped string, with no intermediate copies.
 */
const MAX_WORD_SAMPLE_CHARS = 512 * 1024;

/** The Web Lock namespace that serialises duplicate detection per file. */
const IMPORT_LOCK_PREFIX = 'rr:import:';

export type IngestPhase = 'reading' | 'parsing' | 'saving';

export interface ChapterRef {
  label: string;
  href: string;
  depth: number;
}

export interface ImportResult {
  book: BookRecord;
  /** True when the same bytes were already in the library. */
  duplicate: boolean;
  /** How a same-title import was resolved; absent for a normal add. */
  resolution?: 'replace' | 'rename';
  chapterCount?: number;
  spineLength?: number;
  chapters?: ChapterRef[];
  language?: string;
  /** Non-fatal problems worth telling the reader about. Keys, not sentences. */
  warnings: MessageKey[];
}

/** What the reader can do with a file whose title/author is already on the shelf. */
export type ConflictDecision = 'replace' | 'rename' | 'cancel';

/**
 * The choice presented before a different file replaces an existing book.
 *
 * It carries the parsed metadata of the incoming file as well as the shelf row
 * it collides with, so a dialog can show both sides without a second parse.
 */
export interface ImportConflict {
  /** The shelf book with the same normalized title and author. */
  book: BookRecord;
  /** Display name of the file being imported. */
  fileName: string;
  /** Title parsed from the incoming file. */
  title: string;
  /** Author parsed from the incoming file; '' when the file carries none. */
  author: string;
}

export interface IngestOptions {
  onPhase?: (phase: IngestPhase) => void;
  /** 0–1 while the File is copied into its one ArrayBuffer. */
  onProgress?: (fraction: number) => void;
  /** Cancels the copy, the worker scan and the hash. */
  signal?: AbortSignal;
  /**
   * Asked when a different file has the same normalized title and author as a
   * book already on the shelf. Awaiting the reader's choice holds this import;
   * the callback resolves with `'replace'`, `'rename'` or `'cancel'`.
   *
   * Without a callback the import renames: an automated or scripted import must
   * never overwrite a reading history the reader cannot get back.
   */
  onConflict?: (conflict: ImportConflict) => Promise<ConflictDecision>;
}

/**
 * An import failure carrying an i18n key the shelf translates at render time.
 * This module stays free of the locale store: `message` is a key, `vars` feeds
 * its `{token}` placeholders. `name`/`instanceof` are unchanged, so callers
 * still catch and narrow it.
 */
export class IngestError extends Error {
  /** Values for `{token}` placeholders in `message`. */
  readonly vars?: Record<string, string | number>;

  constructor(message: MessageKey, vars?: Record<string, string | number>) {
    super(message);
    this.name = 'IngestError';
    this.vars = vars;
  }
}

/**
 * The reader dismissed the same-title decision.
 *
 * This is an `IngestError` only so callers have one failure type to narrow:
 * the shelf recognises it and deliberately does not turn it into a failure
 * toast, because nothing failed — the import was declined.
 */
export class IngestCancelledError extends IngestError {
  constructor(fileName?: string) {
    super('shelf.importCancelled', fileName ? { name: fileName } : undefined);
    this.name = 'IngestCancelledError';
  }
}

export function isIngestCancelled(error: unknown): error is IngestCancelledError {
  return error instanceof IngestCancelledError;
}

export function isSupportedFile(file: File): boolean {
  const name = file.name.toLowerCase();
  const type = (file.type || '').split(';')[0].trim().toLowerCase();
  return (
    name.endsWith('.epub') ||
    name.endsWith('.pdf') ||
    name.endsWith('.md') ||
    name.endsWith('.markdown') ||
    type === 'application/epub+zip' ||
    type === 'application/pdf' ||
    type === 'text/markdown'
  );
}

export async function ingestFile(file: File, options: IngestOptions = {}): Promise<ImportResult> {
  // Size is checked before arrayBuffer(): a 96 MiB PDF must not be read into
  // memory just to discover that it is over the cap.
  validateFile(file);
  throwIfAborted(options.signal);

  options.onPhase?.('reading');
  const read = await readFileBuffer(file, options);
  let buffer = read;
  if (buffer.byteLength === 0) throw new IngestError('errors.ingestEmptyFile');

  const kind = detectKind(file);

  let digest: FileDigest;
  if (kind === 'epub') {
    // Cheap signature + directory pass first (specific sentences for "not a
    // ZIP" and a malformed directory), then the worker repeats the walk while
    // it inflates. A malformed directory is a rejection, never "allow".
    assertZip(buffer);
    let guarded: ZipGuardResult & { buffer: ArrayBuffer };
    try {
      guarded = await guardZip(buffer, options);
    } catch (error) {
      if (error instanceof ZipGuardError) asIngestZipFailure(error);
      throw error;
    }
    buffer = guarded.buffer;
    digest = guarded.digest;
    assertEpubPackageLimits(guarded.package);
  } else if (kind === 'md') {
    if (buffer.byteLength > MAX_MARKDOWN_BYTES) {
      throw new IngestError('errors.mdTooLarge');
    }
    // The identity is the original Markdown, not the generated archive: a
    // re-import of the same source must dedupe even if EPUB packaging changes.
    const hashed = await hashBuffer(buffer, options.signal);
    buffer = hashed.buffer;
    digest = markdownDigest(hashed.digest);
  } else {
    const hashed = await hashBuffer(buffer, options.signal);
    buffer = hashed.buffer;
    digest = hashed.digest;
  }

  const duplicate = await withTimeout(
    findByDigest(digest),
    DB_LOOKUP_TIMEOUT_MS,
    'errors.deleteTimeout',
  );
  if (duplicate) {
    const updated = await touchBook(duplicate.id);
    return { book: updated ?? duplicate, duplicate: true, warnings: [] };
  }

  let parsed: ParsedBook;
  let storedBlob: Blob = file;

  if (kind === 'pdf') {
    assertPdf(buffer);
    parsed = parsePdf(file);
  } else if (kind === 'md') {
    options.onPhase?.('parsing');
    const markdown = new TextDecoder('utf-8', { fatal: false }).decode(buffer);

    let converted: MarkdownConvertResult | undefined;
    try {
      // Lazy: a normal EPUB/PDF import never downloads markdown-it or jszip.
      const { convertMarkdownToEpub } = await import('../markdown/core/convert');
      converted = await convertMarkdownToEpub(markdown, {
        sourceName: file.name,
        signal: options.signal,
        byteLength: buffer.byteLength,
        // Keep the original bytes for `source.md`; the decoded string may have
        // lost a BOM or normalised invalid sequences during TextDecoder.
        sourceBytes: new Uint8Array(buffer),
      });
    } catch (error) {
      if (options.signal?.aborted) throwIfAborted(options.signal);
      if (isMarkdownConvertError(error)) throw markdownIngestError(error);
      console.warn('[markdown] conversion failed', error);
      throw new IngestError('errors.mdConvertFailed');
    }
    if (!converted) throw new IngestError('errors.mdConvertFailed');

    if (converted.blob.size > MAX_FILE_BYTES) {
      throw new IngestError('errors.mdEpubTooLarge');
    }
    storedBlob = converted.blob;

    // The generated archive goes through the same zip guard and the same
    // epub.js parser as a downloaded EPUB. It is never trusted merely because
    // this module wrote it: a small source can still expand into a huge
    // chapter, and only the guard proves the actual inflated size.
    let epubBuffer = await storedBlob.arrayBuffer();
    throwIfAborted(options.signal);
    try {
      const guarded = await guardZip(epubBuffer, options);
      epubBuffer = guarded.buffer;
      assertEpubPackageLimits(guarded.package);
    } catch (error) {
      if (error instanceof ZipGuardError) asIngestZipFailure(error);
      throw error;
    }
    const epubFile = new File([storedBlob], epubFileName(file.name), {
      type: 'application/epub+zip',
      lastModified: file.lastModified,
    });
    parsed = await parseEpub(epubBuffer, epubFile);
    if (converted.warnings.includes('no-title')) {
      parsed.warnings.unshift('shelf.mdNoTitle');
    }
  } else {
    options.onPhase?.('parsing');
    parsed = await parseEpub(buffer, file);
  }

  options.onPhase?.('saving');
  const now = Date.now();
  const bookKind: 'epub' | 'pdf' = kind === 'pdf' ? 'pdf' : 'epub';

  // Same-title detection runs after parsing, so it compares the metadata the
  // shelf will show. The byte-identical checks above and inside the lock come
  // first: re-importing the exact same file is a touch, never a replace.
  const identity = normalizeBookIdentity(parsed.title, parsed.author);
  let decision: ConflictDecision | undefined;
  let conflictId: string | undefined;

  const sameTitle = identity
    ? await withTimeout(
        findTitleConflict(identity),
        DB_LOOKUP_TIMEOUT_MS,
        'errors.deleteTimeout',
      )
    : undefined;
  if (sameTitle) {
    const conflict: ImportConflict = {
      book: sameTitle,
      fileName: file.name,
      title: parsed.title,
      author: parsed.author,
    };
    // No callback means automation: keep the existing book and import a copy.
    decision = options.onConflict ? await options.onConflict(conflict) : 'rename';
    if (decision === 'cancel') throw new IngestCancelledError(file.name);
    conflictId = sameTitle.id;
  }

  const replacement: Omit<BookRecord, 'id' | 'addedAt'> = {
    kind: bookKind,
    title: parsed.title,
    author: parsed.author,
    coverBlob: parsed.coverBlob,
    fileBlob: storedBlob,
    // A Markdown import stores the generated EPUB, so `size` must describe
    // that blob and not the original `.md` file.
    size: storedBlob.size,
    lastOpenedAt: now,
    hash: digest.hash,
    ...(kind === 'md' ? { sourceFormat: 'md' as const } : {}),
  };

  const newRecord = (id: string, title: string): BookRecord => ({
    ...replacement,
    id,
    title,
    addedAt: now,
  });

  // The pre-parse check above is only an optimisation. Two tabs can both miss
  // it, parse the same bytes and then both insert; `books.hash` is a
  // non-unique index, so that would leave two rows with the same fingerprint.
  // The digest-named Web Lock makes find+put atomic across tabs. Without the
  // API (older browser) the import still works, it just keeps the old race.
  const saved = await withImportLock(digest.hash, async () => {
    const existing = await withTimeout(
      findByDigest(digest),
      DB_LOOKUP_TIMEOUT_MS,
      'errors.deleteTimeout',
    );
    if (existing) {
      const updated = await touchBook(existing.id);
      return {
        book: updated ?? existing,
        duplicate: true as const,
        resolution: undefined,
      };
    }

    if (decision === 'replace' && conflictId) {
      const replaced = await replaceBookInPlace(conflictId, identity, replacement);
      if (replaced) {
        return {
          book: replaced,
          duplicate: false as const,
          resolution: 'replace' as const,
        };
      }
      // The conflicting book was deleted while the dialog was open. Falling
      // through adds the file as a normal import rather than resurrecting it.
    }

    const title =
      decision === 'rename' && conflictId
        ? await nextAvailableTitle(parsed.title, parsed.author)
        : parsed.title;
    const record = newRecord(newId(bookKind), title);
    await saveRecord(record);
    return {
      book: record,
      duplicate: false as const,
      resolution:
        decision === 'rename' && conflictId ? ('rename' as const) : undefined,
    };
  });

  if (saved.duplicate) {
    return { book: saved.book, duplicate: true, warnings: [] };
  }

  if (parsed.words && parsed.words > 0) {
    try {
      await saveBookStats(saved.book.id, {
        words: parsed.words,
        sampledAt: now,
        source: 'sample',
      });
    } catch {
      // The book is safe; only the "3h left" estimate is missing.
      parsed.warnings.push('errors.ingestStatsWarning');
    }
  }

  return {
    book: saved.book,
    duplicate: false,
    ...(saved.resolution ? { resolution: saved.resolution } : {}),
    chapterCount: parsed.chapterCount,
    spineLength: parsed.spineLength,
    chapters: parsed.chapters,
    language: parsed.language,
    warnings: parsed.warnings,
  };
}

/** Serialise one digest's find+insert across tabs. */
export async function withImportLock<T>(digest: string, task: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (locks && typeof locks.request === 'function') {
    return locks.request(`${IMPORT_LOCK_PREFIX}${digest}`, task);
  }
  return task();
}

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

function validateFile(file: File): void {
  if (!isSupportedFile(file)) {
    throw new IngestError('errors.ingestUnsupported');
  }

  const kind = detectKind(file);
  if (kind === 'md') {
    // Markdown has a smaller source budget than a native EPUB/PDF; the
    // generated archive is what has to fit the 64 MiB ingest cap.
    if (file.size === 0) throw new IngestError('errors.mdEmpty');
    if (file.size > MAX_MARKDOWN_BYTES) throw new IngestError('errors.mdTooLarge');
    return;
  }

  if (file.size === 0) {
    throw new IngestError('errors.ingestEmptyFile');
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new IngestError('errors.ingestTooLarge');
  }
}

/**
 * Internal format routing. A Markdown file is reported as `'md'` only here;
 * the saved `BookRecord.kind` is always `'epub'` or `'pdf'`.
 */
function detectKind(file: File): 'epub' | 'pdf' | 'md' {
  const name = file.name.toLowerCase();
  const type = (file.type || '').split(';')[0].trim().toLowerCase();

  // Markdown extension wins so the shelf's `isMarkdownFile` routing and the
  // ingest detector cannot disagree about a mislabelled MIME type. PDF keeps
  // the old extension-or-MIME precedence for native files.
  if (name.endsWith('.md') || name.endsWith('.markdown')) return 'md';
  if (name.endsWith('.pdf') || type === 'application/pdf') return 'pdf';
  if (name.endsWith('.epub') || type === 'application/epub+zip') return 'epub';
  if (type === 'text/markdown') return 'md';
  return 'epub';
}

/** Map a converter code to the typed key the shelf translates. */
function markdownIngestError(error: MarkdownConvertError): IngestError {
  switch (error.code) {
    case 'empty':
      return new IngestError('errors.mdEmpty');
    case 'too-large':
      return new IngestError('errors.mdTooLarge');
    case 'too-many-chapters':
      return new IngestError('errors.mdTooManyChapters');
    case 'too-many-headings':
      return new IngestError('errors.mdTooManyHeadings');
    case 'epub-too-large':
      return new IngestError('errors.mdEpubTooLarge');
    default:
      return new IngestError('errors.mdConvertFailed');
  }
}

/** The generated archive's File name only affects a metadata-failure fallback. */
function epubFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const withoutExtension = base.replace(/\.(md|markdown)$/i, '');
  return `${withoutExtension || 'markdown'}.epub`;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (!signal?.aborted) return;
  throw signal.reason instanceof Error
    ? signal.reason
    : new DOMException('The import was aborted.', 'AbortError');
}

/**
 * Copy the File into exactly one ArrayBuffer, with progress and cancellation.
 *
 * `file.arrayBuffer()` cannot be cancelled and reports no progress, which is
 * how a large import used to look like a frozen tab. Streaming into a
 * preallocated buffer keeps the same single-buffer contract: chunks are
 * transient views, not retained.
 */
async function readFileBuffer(file: File, options: IngestOptions): Promise<ArrayBuffer> {
  const total = file.size;
  if (typeof file.stream !== 'function') {
    const buffer = await file.arrayBuffer();
    throwIfAborted(options.signal);
    return buffer;
  }

  const reader = file.stream().getReader();
  const buffer = new ArrayBuffer(total);
  const target = new Uint8Array(buffer);
  let offset = 0;
  try {
    for (;;) {
      throwIfAborted(options.signal);
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      if (offset + value.byteLength > total) {
        await reader.cancel().catch(() => undefined);
        throw new IngestError('errors.ingestOpenFailed');
      }
      target.set(value, offset);
      offset += value.byteLength;
      options.onProgress?.(total > 0 ? offset / total : 1);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // A cancelled reader may already be released.
    }
  }

  if (offset === 0) throw new IngestError('errors.ingestEmptyFile');
  if (offset !== total) {
    // The File changed underneath us, or the stream ended early.
    throw new IngestError('errors.ingestOpenFailed');
  }
  return buffer;
}

/** EPUB is a ZIP: a renamed PDF or HTML page fails here, before any parsing. */
function assertZip(buffer: ArrayBuffer): void {
  if (buffer.byteLength < 4) {
    throw new IngestError('errors.ingestTooSmall');
  }
  const head = new Uint8Array(buffer, 0, 4);
  const isZip = head[0] === 0x50 && head[1] === 0x4b && (head[2] === 0x03 || head[2] === 0x05 || head[2] === 0x07);
  if (!isZip) {
    throw new IngestError('errors.ingestNotZip');
  }
  assertNoZipBomb(buffer);
}

function asIngestZipFailure(error: unknown): never {
  if (error instanceof ZipGuardError) {
    // There is no separate i18n key for "structurally invalid ZIP"; the
    // ordinary "could not be opened" sentence is the honest one. Expansion
    // lies keep the zip-bomb sentence.
    throw new IngestError(
      error.code === 'zip-bomb' ? 'errors.ingestZipBomb' : 'errors.ingestOpenFailed',
    );
  }
  throw new IngestError('errors.ingestOpenFailed');
}

/**
 * Synchronous central-directory half of the zip guard.
 *
 * This is deliberately not "trust the EOCD": it validates the directory
 * offsets against the file length, walks every record to the end of the
 * directory, and rejects a signature break, a truncated record, a count
 * mismatch or a ZIP64 sentinel. Malformed directories throw; they never
 * return "allowed". The asynchronous half in zip-guard.worker.ts then proves
 * the actual decompressed size.
 */
export function assertNoZipBomb(buffer: ArrayBuffer): void {
  try {
    inspectZipDirectory(buffer);
  } catch (error) {
    asIngestZipFailure(error);
  }
}

const TAG_PREFIX = '(?:[A-Za-z_][\\w.-]*:)?';

/** Count an XML element by local name without building a DOM. */
function countXmlTag(xml: string, tag: string): number {
  const pattern = new RegExp(`<${TAG_PREFIX}${tag}(?=[\\s/>])`, 'gi');
  const matches = xml.match(pattern);
  return matches ? matches.length : 0;
}

/** OPF/nav documents may be UTF-8 or UTF-16; the counts must see the text. */
function decodeXml(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le', { fatal: false }).decode(bytes);
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be', { fatal: false }).decode(bytes);
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

/**
 * Reject a pathological package before epub.js builds its manifest/spine/nav
 * object graph. 100,000 spine items is not a book; it is a memory event.
 *
 * The zip guard copies container.xml, the OPF(s) and nav/NCX out of the scan
 * (each capped at 16 MiB), so this runs on the exact bytes already validated,
 * with no second archive read and no JSZip.
 */
export function assertEpubPackageLimits(snapshot: PackageSnapshot): void {
  if (snapshot.tooLarge) {
    throw new IngestError('errors.ingestOpenFailed');
  }

  const container = snapshot.container ? decodeXml(snapshot.container) : '';
  const fullPath = /full-path\s*=\s*["']([^"']+)["']/i.exec(container)?.[1]?.trim() ?? '';

  const normalize = (value: string) => value.replace(/^\.?\//, '').toLowerCase();
  const wanted = normalize(fullPath);
  const opfs = snapshot.opfs;
  if (opfs.length === 0) return; // epub.js will reject a package with no OPF.

  // Check every captured OPF, not just the one the container names. A decoy
  // first OPF must not hide the 100k-item package in the second one. If the
  // container names an OPF beyond the capture budget, refuse rather than
  // guess which package epub.js will use.
  if (wanted && opfs.length >= 4 && !opfs.some((file) => normalize(file.name) === wanted)) {
    throw new IngestError('errors.ingestOpenFailed');
  }

  for (const opf of opfs) {
    const opfText = decodeXml(opf.bytes);
    if (countXmlTag(opfText, 'item') > MAX_MANIFEST_ITEMS) {
      throw new IngestError('errors.ingestOpenFailed');
    }
    if (countXmlTag(opfText, 'itemref') > MAX_SPINE_ITEMS) {
      throw new IngestError('errors.ingestOpenFailed');
    }
  }

  for (const nav of snapshot.navs) {
    const navText = decodeXml(nav.bytes);
    // One anchor per EPUB 3 nav row, one navPoint per NCX row. A file that
    // carries both shapes is still limited by the larger of the two.
    const entries = Math.max(countXmlTag(navText, 'a'), countXmlTag(navText, 'navPoint'));
    if (entries > MAX_TOC_ENTRIES) {
      throw new IngestError('errors.ingestOpenFailed');
    }
  }
}

function assertPdf(buffer: ArrayBuffer): void {
  // The PDF header may follow a short run of binary garbage; the spec allows
  // it anywhere in the first 1024 bytes.
  const head = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 1024));
  if (!new TextDecoder('latin1').decode(head).includes('%PDF-')) {
    throw new IngestError('errors.ingestNoPdfHeader');
  }
}

/* ------------------------------------------------------------------ */
/* Hashing and dedupe                                                  */
/* ------------------------------------------------------------------ */

/**
 * A file's identity, stable enough to dedupe a personal library.
 *
 * `hash` is what lands in `books.hash`:
 *   - `s:<sha256>|f:<fallback>` when `crypto.subtle` exists (secure context);
 *   - `f:<fallback>` on plain HTTP (the phone over the LAN), where the
 *     browser withholds `crypto.subtle` entirely.
 *
 * The fallback is a 96-bit non-cryptographic digest over **every** byte: two
 * FNV-1a 32-bit accumulators with different bases plus the byte length. It is
 * the only component both contexts can recompute, so it is the shared dedupe
 * key; the SHA-256 is the stronger primary fingerprint when available.
 */
interface HashedBuffer {
  buffer: ArrayBuffer;
  digest: FileDigest;
}

/**
 * Hash on a worker and return the same buffer, transferred back.
 *
 * Over the full bytes, not a sample: two books may share a size and a first
 * chapter, and a collision would silently merge them. The EPUB path gets its
 * digest from the zip guard's pass; PDFs use this smaller worker request.
 */
async function hashBuffer(buffer: ArrayBuffer, signal?: AbortSignal): Promise<HashedBuffer> {
  throwIfAborted(signal);
  if (typeof Worker === 'undefined') {
    const digest = await digestBuffer(buffer);
    throwIfAborted(signal);
    return { buffer, digest };
  }

  let worker: Worker;
  try {
    worker = new Worker(new URL('./zip-guard.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    const digest = await digestBuffer(buffer);
    throwIfAborted(signal);
    return { buffer, digest };
  }

  return new Promise<HashedBuffer>((resolve, reject) => {
    let settled = false;
    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      worker.terminate();
      action();
    };
    const onAbort = () => {
      finish(() => {
        reject(
          signal?.reason instanceof Error
            ? signal.reason
            : new DOMException('The import was aborted.', 'AbortError'),
        );
      });
    };

    worker.onmessage = (event: MessageEvent<{ ok: boolean; buffer?: ArrayBuffer; digest?: FileDigest; detail?: string }>) => {
      const reply = event.data;
      if (!reply.ok || !reply.buffer || !reply.digest) {
        finish(() => reject(new IngestError('errors.ingestOpenFailed')));
        return;
      }
      // Narrow once for the closure; TypeScript forgets the guard inside it.
      const transferred = reply.buffer;
      const digest = reply.digest;
      finish(() => resolve({ buffer: transferred, digest }));
    };
    worker.onerror = () => finish(() => reject(new IngestError('errors.ingestOpenFailed')));

    signal?.addEventListener('abort', onAbort, { once: true });
    worker.postMessage({ type: 'hash', buffer }, [buffer]);
  });
}

/**
 * Run the zip guard on the worker, transferring the buffer both ways.
 *
 * If a worker cannot be constructed (older browser, CSP), the same guard runs
 * inline. The inline path still counts actual bytes; only the thread differs.
 */
async function guardZip(
  buffer: ArrayBuffer,
  options: IngestOptions,
): Promise<ZipGuardResult & { buffer: ArrayBuffer }> {
  throwIfAborted(options.signal);
  const inline = async (): Promise<ZipGuardResult & { buffer: ArrayBuffer }> => {
    try {
      const result = await guardZipBuffer(buffer, {
        signal: options.signal,
        onProgress: options.onProgress,
      });
      return { ...result, buffer };
    } catch (error) {
      // Reject with the guard's own code; ingest maps it to an i18n key. A
      // throw inside a worker message handler would escape as a page error
      // and leave the import promise pending forever.
      if (error instanceof ZipGuardError) throw error;
      throw new ZipGuardError(
        'invalid-zip',
        error instanceof Error ? error.message : 'zip guard failed',
      );
    }
  };

  if (typeof Worker === 'undefined') return inline();

  let worker: Worker;
  try {
    worker = new Worker(new URL('./zip-guard.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return inline();
  }

  return new Promise<ZipGuardResult & { buffer: ArrayBuffer }>((resolve, reject) => {
    let settled = false;
    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener('abort', onAbort);
      worker.terminate();
      action();
    };
    const onAbort = () => {
      finish(() => {
        reject(
          options.signal?.reason instanceof Error
            ? options.signal.reason
            : new DOMException('The import was aborted.', 'AbortError'),
        );
      });
    };

    worker.onmessage = (
      event: MessageEvent<{
        ok: boolean;
        buffer?: ArrayBuffer;
        result?: ZipGuardResult;
        code?: 'zip-bomb' | 'invalid-zip';
        detail?: string;
      }>,
    ) => {
      const reply = event.data;
      if (!reply.ok || !reply.result || !reply.buffer) {
        finish(() =>
          reject(new ZipGuardError(reply.code ?? 'invalid-zip', reply.detail ?? 'zip guard failed')),
        );
        return;
      }
      finish(() => resolve({ ...reply.result!, buffer: reply.buffer! }));
    };
    worker.onerror = () =>
      finish(() => reject(new ZipGuardError('invalid-zip', 'zip guard worker failed')));

    options.signal?.addEventListener('abort', onAbort, { once: true });
    worker.postMessage({ type: 'scan', buffer }, [buffer]);
  });
}

/** Markdown hashes are namespaced so they never collide with native books. */
const MARKDOWN_HASH_PREFIX = 'md:';

function splitHashPrefix(hash: string): { prefix: string; rest: string } {
  return hash.startsWith(MARKDOWN_HASH_PREFIX)
    ? { prefix: MARKDOWN_HASH_PREFIX, rest: hash.slice(MARKDOWN_HASH_PREFIX.length) }
    : { prefix: '', rest: hash };
}

/**
 * The fallback component of a stored hash, or null for an unknown shape.
 *
 * `md:` is kept in the returned identity: a Markdown row and a native row must
 * never match merely because both use the same non-cryptographic fallback.
 */
function fallbackOf(hash: unknown): string | null {
  if (typeof hash !== 'string') return null;
  const { prefix, rest } = splitHashPrefix(hash);
  if (rest.startsWith('f:')) return `${prefix}${rest.slice(2)}`;
  const marker = '|f:';
  const at = rest.indexOf(marker);
  return at === -1 ? null : `${prefix}${rest.slice(at + marker.length)}`;
}

/** The SHA-256 component, including bare hashes written before prefixes. */
function shaOf(hash: unknown): string | null {
  if (typeof hash !== 'string') return null;
  const { prefix, rest } = splitHashPrefix(hash);
  if (rest.startsWith('s:')) {
    const end = rest.indexOf('|f:');
    const sha = end === -1 ? rest.slice(2) : rest.slice(2, end);
    return `${prefix}${sha}`;
  }
  // A bare 64-hex hash predates prefixes and is always a native file.
  return prefix === '' && /^[0-9a-f]{64}$/.test(rest) ? rest : null;
}

/**
 * Namespace the original Markdown's digest.
 *
 * The hash is computed over the `.md` source, not the generated EPUB, so a
 * packaging change cannot make an old row miss. Every component carries the
 * prefix, and `findByDigest` keeps that prefix on both sides of the comparison
 * so a Markdown row can never match a native file.
 */
function markdownDigest(digest: FileDigest): FileDigest {
  return {
    hash: `${MARKDOWN_HASH_PREFIX}${digest.hash}`,
    fallback: `${MARKDOWN_HASH_PREFIX}${digest.fallback}`,
    sha: digest.sha ? `${MARKDOWN_HASH_PREFIX}${digest.sha}` : null,
  };
}

/**
 * Hash a Markdown source with the same `md:` namespacing import uses.
 *
 * An in-place rebuild must dedupe exactly like a re-import, so this is the one
 * entry point for that identity. The input is copied before it reaches the
 * hash worker: the caller keeps its bytes and can hand the same array to the
 * converter as `sourceBytes`, which is what makes the stored `source.md` and
 * the stored hash describe one byte sequence.
 */
export async function markdownSourceDigest(
  source: Uint8Array | ArrayBuffer,
  signal?: AbortSignal,
): Promise<FileDigest> {
  throwIfAborted(signal);
  const buffer = source instanceof Uint8Array ? copyBytes(source) : source.slice(0);
  const hashed = await hashBuffer(buffer, signal);
  return markdownDigest(hashed.digest);
}

/** Copy a byte view into its own buffer; the hash worker takes ownership. */
function copyBytes(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

/**
 * Find the book whose stored hash matches `identity`, normalising across the
 * two security-context hash shapes. Imports use this before parsing and again
 * under the digest lock; the in-place rebuild uses it to refuse collisions.
 */
export async function findByDigest(
  identity: FileDigest,
): Promise<BookRecord | undefined> {
  // Fast path: the same context stores the same string, so the index answers.
  const exact = await allByIndex('books', 'hash', identity.hash);
  if (exact.length > 0) return mostRecentlyOpened(exact);

  // A row written in the other security context has a different primary
  // digest. Normalise on read: the fallback component (or a legacy bare
  // SHA-256) is the shared identity.
  const rows = await all('books');
  const matches = rows.filter(
    (book) =>
      fallbackOf(book.hash) === identity.fallback ||
      (identity.sha !== null && shaOf(book.hash) === identity.sha),
  );
  return mostRecentlyOpened(matches);
}

function mostRecentlyOpened(rows: BookRecord[]): BookRecord | undefined {
  // The index is not unique by construction; tolerate a historical duplicate
  // by keeping the most recently opened row.
  return rows.sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)[0];
}

/* ------------------------------------------------------------------ */
/* Title identity and same-title conflicts                             */
/* ------------------------------------------------------------------ */

/**
 * How much of a normalized identity is compared.
 *
 * 240 characters is well past any real title + author, and the cap keeps a
 * pathological title from multiplying the scan cost for every shelf row.
 * Anything beyond it is cut identically on both sides.
 */
export const MAX_IDENTITY_CHARS = 240;

/** Letters that NFKD does not decompose into an ASCII base. */
const LETTER_FOLDS: Record<string, string> = {
  æ: 'ae',
  œ: 'oe',
  ß: 'ss',
  ø: 'o',
  đ: 'd',
  ð: 'd',
  ł: 'l',
  þ: 'th',
  ı: 'i',
};

function foldLetters(value: string): string {
  let folded = '';
  for (const char of value) folded += LETTER_FOLDS[char] ?? char;
  return folded;
}

function normalizeIdentityPart(value: string): string {
  return foldLetters(
    value
      .toLowerCase()
      .normalize('NFKD')
      .replace(/\p{M}+/gu, ''),
  )
    // Apostrophes join the word ("don't" → "dont"); every other punctuation
    // mark or symbol is a word break, so "foo—bar" and "foo bar" match.
    .replace(/['’‘`´]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * The shelf's duplicate-title key: title + author, case/diacritic/punctuation
 * insensitive, whitespace collapsed and capped.
 *
 * The author follows a `|` so a title-only key and a title+author key can never
 * be equal. An empty author leaves the title alone.
 */
export function normalizeBookIdentity(title: string, author: string): string {
  const name = normalizeIdentityPart(title ?? '');
  const by = normalizeIdentityPart(author ?? '');
  const identity = by ? `${name}|${by}` : name;
  return identity.slice(0, MAX_IDENTITY_CHARS);
}

/**
 * Find the shelf row with the same normalized title and author.
 *
 * One `getAll` and an in-memory filter: the shelf is tens of books, and an
 * index on a computed string would need a database migration. Historical
 * duplicates are tolerated by preferring the most recently opened row, the
 * same rule digest dedupe uses.
 */
export async function findTitleConflict(identity: string): Promise<BookRecord | undefined> {
  if (!identity) return undefined;
  const books = await all('books');
  const matches = books.filter(
    (book) => normalizeBookIdentity(book.title, book.author) === identity,
  );
  return mostRecentlyOpened(matches);
}

/**
 * `Title (2)`, `Title (3)`… — the first suffix whose normalized title+author
 * is not already on the shelf.
 *
 * The suffix is chosen against normalized identities, not raw strings, so a
 * copy cannot collide with an existing "Title (2)" merely because of case or
 * punctuation. The set is finite and each suffix has a different identity, so
 * the loop terminates.
 */
async function nextAvailableTitle(title: string, author: string): Promise<string> {
  const books = await withTimeout(
    all('books'),
    DB_LOOKUP_TIMEOUT_MS,
    'errors.deleteTimeout',
  );
  const taken = new Set(
    books.map((book) => normalizeBookIdentity(book.title, book.author)),
  );

  // Keep the suffix inside the identity cap. A title at the cap would
  // otherwise be cut before its suffix, making every candidate identical and
  // the search non-terminating.
  const base = title.slice(0, MAX_IDENTITY_CHARS - 8);
  let suffix = 2;
  let candidate = `${base} (${suffix})`;
  while (taken.has(normalizeBookIdentity(candidate, author))) {
    suffix += 1;
    candidate = `${base} (${suffix})`;
  }
  return candidate;
}

async function saveRecord(record: BookRecord): Promise<void> {
  try {
    await withTimeout(
      put('books', record),
      SAVE_TIMEOUT_MS,
      'errors.ingestSaveTimeout',
    );
  } catch (error) {
    // A timed-out `put` is not cancelled by the timeout wrapper: its
    // transaction can still commit after the import has already failed. A
    // delete queues behind that transaction, so a failure leaves no orphan
    // `books` row for the shelf to show.
    try {
      await withTimeout(del('books', record.id), 5_000, 'cleanup timed out');
    } catch {
      // Best effort. The caller still reports the original failure.
    }
    if (isQuotaError(error)) {
      throw new IngestError('errors.ingestQuota', { title: record.title });
    }
    throw new IngestError('errors.ingestSaveFailed', {
      title: record.title,
      detail: describeError(error),
    });
  }
}

function isQuotaError(error: unknown): boolean {
  if (typeof DOMException !== 'undefined' && error instanceof DOMException) {
    return error.name === 'QuotaExceededError' || /quota/i.test(error.name);
  }
  return error instanceof Error && /quota/i.test(error.name);
}

/**
 * Replace the file and metadata of an existing shelf row in place.
 *
 * What survives is the reader's identity and history: `id`, `addedAt`, notes,
 * bookmarks, chat threads/messages and agent tasks are never touched here.
 * What is reset is everything derived from the old bytes: the progress row,
 * generated locations, the word-count estimate and every retrieval chunk.
 *
 * Unlike `saveRecord`, a failed write does not delete the row: removing an
 * existing book because a replacement timed out would be data loss.
 */
async function replaceBookInPlace(
  bookId: string,
  identity: string,
  replacement: Omit<BookRecord, 'id' | 'addedAt'>,
): Promise<BookRecord | undefined> {
  return withBookLock(bookId, async () => {
    const existing = await getBook(bookId);
    if (!existing) return undefined;

    // The prompt happened before this lock. If another tab changed the row's
    // identity in the meantime, it is no longer the book the reader chose to
    // replace; add the file as a new book instead.
    if (normalizeBookIdentity(existing.title, existing.author) !== identity) {
      return undefined;
    }

    const record: BookRecord = {
      ...replacement,
      id: existing.id,
      addedAt: existing.addedAt,
    };

    try {
      await withTimeout(
        put('books', record),
        SAVE_TIMEOUT_MS,
        'errors.ingestSaveTimeout',
      );

      // The row now points at new bytes; old positions and chunk text are
      // invalid. Deleting the locations cache makes the reader regenerate it.
      await withTimeout(
        del('progress', bookId),
        DB_LOOKUP_TIMEOUT_MS,
        'errors.deleteTimeout',
      );
      await withTimeout(
        del('settings', statsKey(bookId)),
        DB_LOOKUP_TIMEOUT_MS,
        'errors.deleteTimeout',
      );
      await withTimeout(
        del('settings', locationsKey(bookId)),
        DB_LOOKUP_TIMEOUT_MS,
        'errors.deleteTimeout',
      );

      const chunks = await withTimeout(
        allByIndex('chunks', 'bookId', bookId),
        DB_LOOKUP_TIMEOUT_MS,
        'errors.deleteTimeout',
      );
      await delMany(
        'chunks',
        chunks.map((chunk): [string, number] => [chunk.bookId, chunk.index]),
      );
    } catch (error) {
      if (isQuotaError(error)) {
        throw new IngestError('errors.ingestQuota', { title: record.title });
      }
      throw new IngestError('errors.ingestSaveFailed', {
        title: record.title,
        detail: describeError(error),
      });
    }

    return record;
  });
}

/* ------------------------------------------------------------------ */
/* EPUB                                                                */
/* ------------------------------------------------------------------ */

/** The metadata and counts one parsed EPUB contributes to a `books` row. */
export interface ParsedBook {
  title: string;
  author: string;
  coverBlob?: Blob;
  language?: string;
  chapterCount?: number;
  spineLength?: number;
  chapters?: ChapterRef[];
  words?: number;
  warnings: MessageKey[];
}

/**
 * Parse one EPUB and return the metadata the shelf stores.
 *
 * Exported for the in-place Markdown rebuild: a regenerated archive must prove
 * it opens through this ordinary parser before a single row is written.
 */
export async function parseEpub(buffer: ArrayBuffer, file: File): Promise<ParsedBook> {
  let ePub: typeof import('epubjs').default;
  try {
    // The shared loader owns retry/stability; ingest reads the wider epub.js
    // `Book` surface (packaging, archive, spine) than the reader's narrow view.
    ePub = (await loadEpubEngine()) as unknown as typeof import('epubjs').default;
  } catch {
    throw new IngestError('errors.ingestEngineLoad');
  }

  // `replacements: 'none'` keeps open() from decompressing every image and CSS
  // file just to mint blob URLs for a rendition this import will never render.
  // The archive is still read directly for metadata, navigation and the cover.
  let book: Book;
  try {
    book = ePub({ replacements: 'none' });
  } catch {
    throw new IngestError('errors.ingestEngineStart');
  }

  const warnings: MessageKey[] = [];

  try {
    try {
      // `book.opened` never rejects in epub.js (the internal `open()` promise
      // is swallowed by the constructor), so a corrupt archive would hang
      // forever waiting on it. `book.open()` is the promise that reports the
      // failure; construct without a URL and open explicitly.
      await withTimeout(
        book.open(buffer),
        OPEN_TIMEOUT_MS,
        'errors.ingestOpenTimeout',
      );
    } catch {
      throw new IngestError('errors.ingestOpenFailed');
    }

    const spineLength = book.packaging?.spine?.length ?? 0;
    if (spineLength === 0) {
      throw new IngestError('errors.ingestEmptySpine');
    }
    // The zip preflight already rejected the obvious 100k package; this is the
    // second check, on epub.js's own parsed count, before any rendition or TOC
    // object is built from it.
    if (spineLength > MAX_SPINE_ITEMS) {
      throw new IngestError('errors.ingestOpenFailed');
    }
    const manifestCount = Object.keys(book.packaging?.manifest ?? {}).length;
    if (manifestCount > MAX_MANIFEST_ITEMS) {
      throw new IngestError('errors.ingestOpenFailed');
    }

    let metadata: { title?: string; creator?: string; language?: string } | undefined;
    try {
      metadata = await withTimeout(book.loaded.metadata, METADATA_TIMEOUT_MS, 'metadata timed out');
    } catch {
      warnings.push('errors.ingestNoMetadata');
    }

    let chapters: ChapterRef[] = [];
    try {
      const navigation = await withTimeout(book.loaded.navigation, NAV_TIMEOUT_MS, 'navigation timed out');
      // The zip preflight catches a renamed nav only when it can find the
      // manifest item; this is the post-load check on epub.js's own TOC,
      // whatever file name it came from.
      if (countNavEntries(navigation?.toc) > MAX_TOC_ENTRIES) {
        throw new IngestError('errors.ingestOpenFailed');
      }
      chapters = flattenNav(navigation?.toc);
    } catch (error) {
      if (error instanceof IngestError) throw error;
      warnings.push('errors.ingestNoNavigation');
    }

    let coverBlob: Blob | undefined;
    try {
      coverBlob = await readCoverBlob(book);
    } catch {
      warnings.push('errors.ingestNoCover');
    }

    let words: number | undefined;
    try {
      words = await estimateWords(book, spineLength);
    } catch {
      words = undefined;
    }

    const title =
      cleanText(metadata?.title, MAX_TITLE_CHARS) || titleFromFileName(file.name);
    const author = cleanText(metadata?.creator, MAX_AUTHOR_CHARS);
    const language = cleanText(metadata?.language, MAX_LANGUAGE_CHARS);

    return {
      title,
      author,
      coverBlob,
      language: language || undefined,
      spineLength,
      chapterCount: chapters.length > 0 ? chapters.length : spineLength,
      chapters,
      words,
      warnings,
    };
  } finally {
    // Revokes every blob URL epub.js cached for this archive (notably the
    // cover) and drops the unzipped data.
    try {
      book.destroy();
    } catch {
      // A half-opened book may fail to tear down; nothing to recover.
    }
  }
}

function cleanText(value: unknown, maxChars = 2_000): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, maxChars);
}

function titleFromFileName(name: string): string {
  return cleanText(name.replace(/\.[^./\\]+$/, ''), MAX_TITLE_CHARS) || 'Untitled';
}

function parsePdf(file: File): ParsedBook {
  // PDFs have no metadata worth trusting pre-render; Phase 7 renders them and
  // the filename is the honest title until then. No cover: PDF pages are
  // rasterised on demand, not stored as thumbnails.
  return { title: titleFromFileName(file.name), author: '', warnings: [] };
}

/* ------------------------------------------------------------------ */
/* Cover                                                               */
/* ------------------------------------------------------------------ */

async function readCoverBlob(book: Book): Promise<Blob | undefined> {
  const href = coverHref(book);
  if (!href) return undefined;

  // `book.resolve()` is the same path resolution epub.js uses for the cover.
  // Archive#getBlob expects a root-relative path with the leading slash.
  const resolved = book.resolve(href) || href;
  const archivePath = resolved.startsWith('/') ? resolved : `/${resolved}`;
  const archive = book.archive;

  if (archive && typeof archive.getBlob === 'function') {
    try {
      const blob = await sanitizeCoverBlob(await archive.getBlob(archivePath));
      if (blob) return blob;
    } catch {
      // Fall through to the public coverUrl() path below.
    }
  }

  try {
    const url = await book.coverUrl();
    if (!url) return undefined;
    // Never let an archive-supplied cover URL turn import into an external
    // request. Only epub.js's own blob (or an inline data URL) is local.
    if (!url.startsWith('blob:') && !url.startsWith('data:')) return undefined;
    const response = await fetch(url);
    return await sanitizeCoverBlob(await response.blob());
  } catch {
    return undefined;
  }
}

/**
 * Refuse any cover an `<img>` could execute.
 *
 * The raw archive blob used to be stored as-is. An `image/svg+xml` cover can
 * carry `<script>`; the shelf then exposed it as a blob URL, and opening that
 * image in a new tab ran the script in the app origin (IndexedDB access). Only
 * magic-byte-confirmed raster formats leave this function. SVG is rejected
 * rather than rasterised because the shared cover pipeline (`renderCover`)
 * already treats SVG as an unsupported source.
 */
export async function sanitizeCoverBlob(blob: Blob | undefined): Promise<Blob | undefined> {
  if (!blob || blob.size === 0 || blob.size > MAX_COVER_BYTES) return undefined;

  const declared = (blob.type || '').split(';')[0].trim().toLowerCase();
  // A non-raster image MIME is never accepted, even if its bytes look like a
  // PNG: the browser uses the declared type when the blob URL is opened.
  if (declared.startsWith('image/') && !RASTER_COVER_TYPES.has(declared)) return undefined;

  let header: Uint8Array;
  try {
    header = new Uint8Array(await blob.slice(0, 512).arrayBuffer());
  } catch {
    return undefined;
  }
  if (isSvg(header)) return undefined;
  if (!sniffImageType(header)) return undefined;
  return blob;
}

/**
 * The cover item's href, relative to the OPF.
 *
 * epub.js already handles EPUB 3 `properties="cover-image"` and the EPUB 2
 * `<meta name="cover">`; the manifest scan is for the two shapes its exact
 * attribute match misses: `properties="cover-image svg"` and books that only
 * mark the cover by id or filename.
 */
function coverHref(book: Book): string | undefined {
  const packaging = book.packaging;
  if (!packaging) return undefined;

  if (typeof packaging.coverPath === 'string' && packaging.coverPath.trim()) {
    return packaging.coverPath.trim();
  }

  const manifest = packaging.manifest ?? {};
  const entries = Object.entries(manifest);
  const isImage = (type: unknown): boolean => typeof type === 'string' && type.startsWith('image/');

  for (const [id, item] of entries) {
    if (!item || typeof item.href !== 'string' || !isImage(item.type)) continue;
    if ((item.properties ?? []).includes('cover-image')) return item.href;
    if (/^cover(-image)?$/i.test(id)) return item.href;
  }

  for (const [, item] of entries) {
    if (!item || typeof item.href !== 'string' || !isImage(item.type)) continue;
    if (/(^|\/)cover[^/]*\.(jpe?g|png|gif|webp|svg|avif)$/i.test(item.href)) return item.href;
  }

  return undefined;
}

/* ------------------------------------------------------------------ */
/* Navigation                                                          */
/* ------------------------------------------------------------------ */

/** Count nav rows without flattening an unbounded tree (stop at limit + 1). */
function countNavEntries(items: NavItem[] | undefined): number {
  if (!items || items.length === 0) return 0;
  let count = 0;
  const stack: NavItem[] = [...items];
  while (stack.length > 0 && count <= MAX_TOC_ENTRIES) {
    const item = stack.pop();
    if (!item) continue;
    count += 1;
    if (item.subitems && item.subitems.length > 0) stack.push(...item.subitems);
  }
  return count;
}

function flattenNav(items: NavItem[] | undefined, depth = 0, out: ChapterRef[] = []): ChapterRef[] {
  if (!items || out.length >= MAX_TOC_ENTRIES || depth > MAX_TOC_DEPTH) return out;

  for (const item of items) {
    if (out.length >= MAX_TOC_ENTRIES) break;
    if (!item) continue;

    const label = cleanText(item.label, MAX_NAV_LABEL_CHARS);
    if (label) {
      out.push({ label, href: typeof item.href === 'string' ? item.href : '', depth });
    }
    if (item.subitems && item.subitems.length > 0) {
      flattenNav(item.subitems, depth + 1, out);
    }
  }

  return out;
}

/* ------------------------------------------------------------------ */
/* Reading-time estimate                                               */
/* ------------------------------------------------------------------ */

/**
 * Total words, estimated from up to three spine sections, then multiplied by
 * the spine length. It is a `~` number on a shelf card, not a claim about the
 * book; Phase 6 replaces it with an exact count when it chunks the text.
 */
async function estimateWords(book: Book, spineLength: number): Promise<number | undefined> {
  const indices = sampleIndices(spineLength);
  let words = 0;
  let samples = 0;

  for (const index of indices) {
    const section = book.spine.get(index);
    if (!section || !section.href) continue;

    try {
      const document = await withTimeout(
        book.load(section.href),
        SAMPLE_TIMEOUT_MS,
        'sample timed out',
      );
      const sample = sampleSectionText(document);
      if (sample === null) continue; // section above the bounded-sample cap
      const count = countWords(sample);
      if (count >= 50) {
        words += count;
        samples += 1;
      }
    } catch {
      // Best effort: a section that will not load is skipped, not fatal.
    }
  }

  if (samples === 0) return undefined;
  const estimate = Math.round((words / samples) * spineLength);
  return estimate > 0 ? estimate : undefined;
}

function sampleIndices(length: number): number[] {
  if (length <= 0) return [];
  if (length <= 3) return Array.from({ length }, (_, index) => index);
  return [...new Set([1, Math.floor(length / 2), length - 2])]
    .filter((index) => index >= 0 && index < length)
    .sort((a, b) => a - b);
}

/**
 * Take at most `MAX_WORD_SAMPLE_CHARS` from a section's text nodes, without
 * materialising `body.textContent` first. Returns `null` when the section is
 * larger than the cap: a count from a truncated fragment would be a lie, and
 * the estimate is optional.
 */
export function sampleSectionText(node: unknown): string | null {
  if (!node || typeof node !== 'object') return null;
  const document = node as Document;
  try {
    const body = document.getElementsByTagName?.('body')?.[0] ?? document.documentElement;
    if (!body) return null;
    if (typeof document.createTreeWalker !== 'function') return null;

    const showText = typeof NodeFilter !== 'undefined' ? NodeFilter.SHOW_TEXT : 4;
    const walker = document.createTreeWalker(body, showText);
    const chunks: string[] = [];
    let length = 0;
    let current = walker.nextNode();
    while (current) {
      const value = current.nodeValue ?? '';
      if (value.length > 0) {
        const room = MAX_WORD_SAMPLE_CHARS - length;
        if (value.length > room) return null; // over the cap: skip the section
        chunks.push(value);
        length += value.length;
      }
      current = walker.nextNode();
    }
    return chunks.join('');
  } catch {
    return null;
  }
}

/** ECMAScript `\s` as a code-point check, so no one-char string is allocated. */
function isWordSeparator(code: number): boolean {
  return (
    (code >= 0x09 && code <= 0x0d) ||
    code === 0x20 ||
    code === 0xa0 ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000 ||
    code === 0xfeff
  );
}

/**
 * Count whitespace-separated words in one pass over at most 512 KB.
 *
 * No `replace`, no `trim`, no `split`: each of those copies the whole section,
 * and `split(' ')` additionally allocates one string per word (~675 MB for a
 * 31 MB chapter).
 */
export function countWords(text: string): number {
  const limit = Math.min(text.length, MAX_WORD_SAMPLE_CHARS);
  let words = 0;
  let inWord = false;
  for (let index = 0; index < limit; index += 1) {
    if (isWordSeparator(text.charCodeAt(index))) {
      if (inWord) {
        words += 1;
        inWord = false;
      }
    } else {
      inWord = true;
    }
  }
  if (inWord) words += 1;
  return words;
}

export { MAX_WORD_SAMPLE_CHARS };
