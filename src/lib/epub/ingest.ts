/**
 * EPUB and PDF ingest — entirely in the browser.
 *
 * One parser for the whole app: epub.js opens the archive, reads
 * `META-INF/container.xml` and the OPF, and exposes metadata, spine,
 * navigation and the cover path. The shelf and the reader therefore cannot
 * disagree about a book's title or chapter count. EPUB 3 (`nav.xhtml`,
 * `properties="nav"`), EPUB 2 (`toc.ncx`) and this repo's own output
 * (`OEBPS/nav.xhtml` + `OEBPS/toc.ncx`) all go through the same code path.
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
import { all, allByIndex, del, put } from '../db';
import { describeError } from '../storage/errors';
import { newId } from '../storage/id';
import { saveBookStats, touchBook } from '../storage/library';
import { withTimeout } from '../storage/timeout';
import { loadEpubEngine } from './engine';
import {
  ZipGuardError,
  digestBuffer,
  guardZipBuffer,
  inspectZipDirectory,
  type FileDigest,
  type PackageSnapshot,
  type ZipGuardResult,
} from './zip-guard.worker';

/** The `accept` attribute shared by the file picker and the drop zone. */
export const ACCEPTED_FILE_TYPES = '.epub,.pdf';

/**
 * 64 MiB for both formats.
 *
 * The import reads the File into one ArrayBuffer, the worker scans or hashes
 * that same buffer, and epub.js receives the same buffer back. The stored
 * record is the original File (a Blob), not a second copy. A 64 MiB book
 * therefore costs one 64 MiB ArrayBuffer in this tab while it is being parsed,
 * plus the browser's file handle; the blob is not duplicated. Above this,
 * one browser tab is a bad place to find out.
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
  chapterCount?: number;
  spineLength?: number;
  chapters?: ChapterRef[];
  language?: string;
  /** Non-fatal problems worth telling the reader about. Keys, not sentences. */
  warnings: MessageKey[];
}

export interface IngestOptions {
  onPhase?: (phase: IngestPhase) => void;
  /** 0–1 while the File is copied into its one ArrayBuffer. */
  onProgress?: (fraction: number) => void;
  /** Cancels the copy, the worker scan and the hash. */
  signal?: AbortSignal;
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

export function isSupportedFile(file: File): boolean {
  const name = file.name.toLowerCase();
  return (
    name.endsWith('.epub') ||
    name.endsWith('.pdf') ||
    file.type === 'application/epub+zip' ||
    file.type === 'application/pdf'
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

  if (kind === 'pdf') {
    assertPdf(buffer);
    parsed = parsePdf(file);
  } else {
    options.onPhase?.('parsing');
    parsed = await parseEpub(buffer, file);
  }

  options.onPhase?.('saving');
  const now = Date.now();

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
      return { book: updated ?? existing, duplicate: true as const };
    }

    const record: BookRecord = {
      id: newId(kind),
      kind,
      title: parsed.title,
      author: parsed.author,
      coverBlob: parsed.coverBlob,
      fileBlob: file,
      size: file.size,
      addedAt: now,
      lastOpenedAt: now,
      hash: digest.hash,
    };
    await saveRecord(record);
    return { book: record, duplicate: false as const };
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
  if (file.size === 0) {
    throw new IngestError('errors.ingestEmptyFile');
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new IngestError('errors.ingestTooLarge');
  }
}

function detectKind(file: File): 'epub' | 'pdf' {
  if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') return 'pdf';
  return 'epub';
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

/** The fallback component of a stored hash, or null for an unknown shape. */
function fallbackOf(hash: unknown): string | null {
  if (typeof hash !== 'string') return null;
  if (hash.startsWith('f:')) return hash.slice(2);
  const marker = '|f:';
  const at = hash.indexOf(marker);
  return at === -1 ? null : hash.slice(at + marker.length);
}

/** The SHA-256 component, including bare hashes written before prefixes. */
function shaOf(hash: unknown): string | null {
  if (typeof hash !== 'string') return null;
  if (hash.startsWith('s:')) {
    const end = hash.indexOf('|f:');
    return end === -1 ? hash.slice(2) : hash.slice(2, end);
  }
  return /^[0-9a-f]{64}$/.test(hash) ? hash : null;
}

async function findByDigest(identity: FileDigest): Promise<BookRecord | undefined> {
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

/* ------------------------------------------------------------------ */
/* EPUB                                                                */
/* ------------------------------------------------------------------ */

interface ParsedBook {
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

async function parseEpub(buffer: ArrayBuffer, file: File): Promise<ParsedBook> {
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
