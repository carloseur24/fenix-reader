/**
 * One chunking pass per book, off the reader's critical path.
 *
 * EPUB: unzip with epub.js, walk the spine, split each section into ~900-word
 * windows with 120 words of overlap. PDF: pdf.js `getTextContent()` per page,
 * two pages per chunk with `href: 'page:N'`.
 *
 * The frozen row shape is `{bookId, href, chapterTitle, index, text, tokens}`.
 * `index` is a contiguous reading-order counter (EPUB: into the spine, PDF:
 * window ordinal), which is what makes "resume from the highest existing index"
 * possible without a second table:
 *
 *   - a section is written in one `putMany`, then the cursor is advanced;
 *   - on resume the cursor is trusted only when `nextIndex` is exactly one past
 *     the highest stored index (the invariant a completed section leaves);
 *   - otherwise the highest chunk's section is deleted and redone, so a tab
 *     closed mid-section can never leave a gap or a duplicate.
 *
 * `settings['study:chunks:<bookId>']` is the cursor. The outline, the word
 * count and `library:stats:<bookId>` (`source: 'full'`) are written here too.
 *
 * Nothing in this file runs at import time; every heavy dependency is a dynamic
 * import inside the branch that needs it.
 */

import type { BookRecord } from '../contracts';
import { allByIndex, delMany, get, put, putMany } from '../db';
import type { ChunkRecord } from '../db';
import { labelFromHref, normalizeHref } from '../epub/location';
import { loadEpubEngine } from '../epub/engine';
import type { EpubNavItem } from '../epub/epub-types';
import { saveBookStats, statsKey } from '../storage/library';
import { withTimeout } from '../storage/timeout';
import { loadPdfToc } from '../pdf/toc';
import {
  buildEpubOutline,
  buildPdfOutline,
  entryForPage,
  entryForSpine,
  loadOutline,
  saveOutline,
  type SpineSectionRef,
  type StudyOutline,
} from './outline';
import { appendChunks, cachedChunks, primeChunks, wordsFromChunks } from './retrieval';
import {
  approxTokens,
  countWords,
  normalizeText,
  splitWords,
  yieldToIdle,
} from './text';

export const CHUNK_TARGET_WORDS = 900;
export const CHUNK_OVERLAP_WORDS = 120;
const MIN_SECTION_WORDS = 25;
const PDF_PAGES_PER_CHUNK = 2;
const MIN_PDF_CHUNK_WORDS = 40;

const OPEN_TIMEOUT_MS = 30_000;
const NAV_TIMEOUT_MS = 10_000;
const SECTION_TIMEOUT_MS = 20_000;
const PDF_PAGE_TIMEOUT_MS = 20_000;
const MAX_ATTEMPTS = 3;
/** Grace period after mount so the reader paints before we unzip a second copy. */
const START_DELAY_MS = 1_200;

export const CURSOR_KEY_PREFIX = 'study:chunks:';

export function cursorKey(bookId: string): string {
  return `${CURSOR_KEY_PREFIX}${bookId}`;
}

export interface ChunkCursor {
  status: 'partial' | 'done' | 'failed';
  nextSection: number;
  nextIndex: number;
  chunkCount: number;
  words: number;
  attempts: number;
  updatedAt: number;
}

export interface ChunkRunResult {
  status: 'done' | 'partial' | 'failed' | 'skipped';
  outline: StudyOutline | null;
  chunks: number;
  words: number;
}

const IDLE: ChunkRunResult = { status: 'skipped', outline: null, chunks: 0, words: 0 };

/* ------------------------------------------------------------------ */
/* Cursor                                                              */
/* ------------------------------------------------------------------ */

function sanitizeCursor(raw: unknown): ChunkCursor | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const status =
    value.status === 'done' || value.status === 'failed' || value.status === 'partial'
      ? value.status
      : null;
  if (!status) return null;
  const number = (input: unknown, fallback = 0): number =>
    typeof input === 'number' && Number.isFinite(input) ? Math.max(0, Math.floor(input)) : fallback;
  return {
    status,
    nextSection: number(value.nextSection),
    nextIndex: number(value.nextIndex),
    chunkCount: number(value.chunkCount),
    words: number(value.words),
    attempts: number(value.attempts),
    updatedAt: number(value.updatedAt),
  };
}

async function readCursor(bookId: string): Promise<ChunkCursor | null> {
  try {
    const row = await get('settings', cursorKey(bookId));
    return sanitizeCursor(row?.value);
  } catch {
    return null;
  }
}

async function writeCursor(bookId: string, cursor: ChunkCursor): Promise<void> {
  try {
    await put('settings', { key: cursorKey(bookId), value: cursor, updatedAt: Date.now() });
  } catch {
    // A full quota costs the fast resume path, not the rows already written.
  }
}

/* ------------------------------------------------------------------ */
/* Public entry points                                                 */
/* ------------------------------------------------------------------ */

const running = new Map<string, Promise<ChunkRunResult>>();

/** Idempotent per page: two mounts share one pass. */
export function ensureChunks(bookId: string): Promise<ChunkRunResult> {
  if (!bookId) return Promise.resolve(IDLE);
  const active = running.get(bookId);
  if (active) return active;

  const task = (async (): Promise<ChunkRunResult> => {
    try {
      return await runChunks(bookId);
    } finally {
      running.delete(bookId);
    }
  })();

  running.set(bookId, task);
  return task;
}

/**
 * Start after first paint. A short grace period lets the reader land its first
 * page before we unzip a second copy of the book; then `requestIdleCallback`
 * (the reader keeps painting) or a timeout where it is unavailable (Safari).
 * Returns a cancel function for the unmount path; cancelling only stops this
 * caller from hearing about the result, never the pass itself — the rows it
 * writes are valid either way.
 */
export function scheduleChunking(
  bookId: string,
  onFinish?: (result: ChunkRunResult) => void,
): () => void {
  if (!bookId || typeof window === 'undefined') return () => undefined;

  let cancelled = false;
  const start = (): void => {
    if (cancelled) return;
    void ensureChunks(bookId)
      .then((result) => {
        if (!cancelled) onFinish?.(result);
      })
      .catch(() => {
        // Chunking is an enhancement; a failure is reported by the outline
        // staying absent, not by a rail error.
      });
  };

  let idleId = 0;
  const delay = setTimeout(() => {
    if (cancelled) return;
    if (typeof requestIdleCallback === 'function') {
      idleId = requestIdleCallback(start, { timeout: 2500 });
    } else {
      start();
    }
  }, START_DELAY_MS);

  return () => {
    cancelled = true;
    clearTimeout(delay);
    if (idleId) cancelIdleCallback(idleId);
  };
}

/* ------------------------------------------------------------------ */
/* Shared                                                              */
/* ------------------------------------------------------------------ */

async function runChunks(bookId: string): Promise<ChunkRunResult> {
  let book: BookRecord | undefined;
  try {
    book = await get('books', bookId);
  } catch {
    return IDLE;
  }
  if (!book) return IDLE;

  const [cursor, storedOutline] = await Promise.all([readCursor(bookId), loadOutline(bookId)]);

  if (cursor?.status === 'done' && storedOutline) {
    await ensureFullStats(bookId, storedOutline.words);
    return {
      status: 'skipped',
      outline: storedOutline,
      chunks: storedOutline.chunkCount,
      words: storedOutline.words,
    };
  }

  if (cursor?.status === 'failed' && cursor.attempts >= MAX_ATTEMPTS) {
    return {
      status: 'failed',
      outline: storedOutline,
      chunks: cursor.chunkCount,
      words: cursor.words,
    };
  }

  try {
    if (book.kind === 'pdf') return await chunkPdf(book, cursor, storedOutline);
    return await chunkEpub(book, cursor, storedOutline);
  } catch {
    const failed: ChunkCursor = {
      status: 'failed',
      nextSection: cursor?.nextSection ?? 0,
      nextIndex: cursor?.nextIndex ?? 0,
      chunkCount: cursor?.chunkCount ?? 0,
      words: cursor?.words ?? 0,
      attempts: (cursor?.attempts ?? 0) + 1,
      updatedAt: Date.now(),
    };
    await writeCursor(bookId, failed);
    return {
      status: 'failed',
      outline: storedOutline,
      chunks: failed.chunkCount,
      words: failed.words,
    };
  }
}

async function ensureFullStats(bookId: string, words: number): Promise<void> {
  if (words <= 0) return;
  try {
    const row = await get('settings', statsKey(bookId));
    const value = row?.value as { source?: unknown; words?: unknown } | null | undefined;
    if (value?.source === 'full' && value.words === words) return;
  } catch {
    // Fall through and write; a failed read means the estimate is missing.
  }
  try {
    await saveBookStats(bookId, { words, sampledAt: Date.now(), source: 'full' });
  } catch {
    // The shelf keeps its sampled estimate; chunking is still complete.
  }
}

function maxIndexRow(rows: readonly ChunkRecord[]): ChunkRecord | null {
  let best: ChunkRecord | null = null;
  for (const row of rows) {
    if (!best || row.index > best.index) best = row;
  }
  return best;
}

/* ------------------------------------------------------------------ */
/* EPUB                                                                */
/* ------------------------------------------------------------------ */

interface StudyEpubSection {
  index: number;
  href: string;
  cfiBase?: string;
  document?: Document;
  contents?: Element;
  load(request?: (path: string) => Promise<unknown>): Promise<Element | Document | string>;
}

interface StudyEpubBook {
  open(input: ArrayBuffer): Promise<unknown>;
  ready?: Promise<unknown>;
  loaded: { navigation: Promise<{ toc: EpubNavItem[] }> };
  spine: { length: number; get(target?: string | number): StudyEpubSection | null };
  load(path: string): Promise<unknown>;
  destroy(): void;
}

type EpubFactory = (options?: unknown) => StudyEpubBook;

const TEXT_BLOCKS =
  'p, div, li, blockquote, h1, h2, h3, h4, h5, h6, tr, td, th, section, article, ' +
  'header, footer, figcaption, dd, dt, pre';

function elementText(root: Element): string {
  const clone = root.cloneNode(true) as Element;
  clone.querySelectorAll('script, style, template, svg').forEach((node) => node.remove());
  clone.querySelectorAll('br').forEach((node) => node.after(' '));
  clone.querySelectorAll(TEXT_BLOCKS).forEach((node) => node.after(' '));
  return normalizeText(clone.textContent ?? '');
}

async function readSectionText(
  section: StudyEpubSection,
  book: StudyEpubBook,
): Promise<string> {
  const loaded = await withTimeout(
    section.load(book.load.bind(book)),
    SECTION_TIMEOUT_MS,
    'section timed out',
  );

  let text = '';
  if (typeof loaded === 'string') {
    text = normalizeText(loaded.replace(/<[^>]*>/g, ' '));
  } else {
    const doc = section.document ?? (loaded as Document);
    const root = doc?.body ?? doc?.documentElement;
    if (root) text = elementText(root);
    else if (loaded && typeof (loaded as Element).textContent === 'string') {
      text = normalizeText((loaded as Element).textContent ?? '');
    }
  }

  // epub.js caches the parsed section on the spine item. Releasing it here
  // keeps a 137-section book from pinning the whole DOM in memory just because
  // the study agent walked it once.
  section.document = undefined;
  section.contents = undefined;
  return text;
}

async function chunkEpub(
  book: BookRecord,
  cursor: ChunkCursor | null,
  storedOutline: StudyOutline | null,
): Promise<ChunkRunResult> {
  const factory = (await loadEpubEngine()) as unknown as EpubFactory;

  let epub: StudyEpubBook | null = null;
  try {
    epub = factory({ replacements: 'none' });
    const buffer = await book.fileBlob.arrayBuffer();
    if (buffer.byteLength === 0) throw new Error('The stored EPUB is empty.');
    await withTimeout(epub.open(buffer), OPEN_TIMEOUT_MS, 'The EPUB took too long to open.');

    const sections: SpineSectionRef[] = [];
    const length = epub.spine.length ?? 0;
    for (let index = 0; index < length; index += 1) {
      const section = epub.spine.get(index);
      if (!section) continue;
      sections.push({
        index,
        href: typeof section.href === 'string' ? section.href : '',
        ...(typeof section.cfiBase === 'string' ? { cfiBase: section.cfiBase } : {}),
      });
    }

    if (sections.length === 0) throw new Error('This EPUB has no readable spine.');

    let nav: EpubNavItem[] = [];
    try {
      const navigation = await withTimeout(
        epub.loaded.navigation,
        NAV_TIMEOUT_MS,
        'navigation timed out',
      );
      nav = Array.isArray(navigation?.toc) ? navigation.toc : [];
    } catch {
      // No nav is a valid book shape; buildEpubOutline synthesises sections.
      nav = [];
    }

    let outline: StudyOutline;
    if (nav.length > 0) {
      outline = buildEpubOutline(book.id, nav, sections);
    } else if (storedOutline && storedOutline.kind === 'epub' && storedOutline.entries.length > 0) {
      // A transient nav failure must not replace real chapter titles with
      // file stems on an already-indexed book.
      outline = { ...storedOutline, chunked: false };
    } else {
      outline = buildEpubOutline(book.id, nav, sections);
    }
    await saveOutline(outline);

    const existing = await allByIndex('chunks', 'bookId', book.id);
    const highest = maxIndexRow(existing);

    let startSection = 0;
    let nextIndex = 0;

    const cursorTrusted =
      cursor?.status === 'partial' &&
      highest !== null &&
      cursor.nextIndex === highest.index + 1 &&
      cursor.nextSection >= 0 &&
      cursor.nextSection <= sections.length;

    if (cursorTrusted && cursor) {
      startSection = cursor.nextSection;
      nextIndex = cursor.nextIndex;
    } else if (highest) {
      const wanted = normalizeHref(highest.href);
      const section = sections.find((candidate) => normalizeHref(candidate.href) === wanted);
      const sectionAt = section ? sections.findIndex((candidate) => candidate.index === section.index) : -1;
      if (!section || sectionAt < 0) {
        // The file behind this book id changed shape. Rows cannot be trusted.
        await delMany(
          'chunks',
          existing.map((row): [string, number] => [book.id, row.index]),
        );
        primeChunks(book.id, []);
      } else {
        const partial = existing.filter((row) => row.href === highest.href);
        const firstIndex =
          partial.length > 0
            ? partial.reduce((min, row) => Math.min(min, row.index), Number.MAX_SAFE_INTEGER)
            : highest.index;
        await delMany(
          'chunks',
          partial.map((row): [string, number] => [book.id, row.index]),
        );
        startSection = sectionAt;
        nextIndex = firstIndex;

        const kept = existing.filter((row) => row.href !== highest.href);
        kept.sort((left, right) => left.index - right.index);
        primeChunks(book.id, kept);
      }
    } else {
      primeChunks(book.id, []);
    }

    const attempts = cursor?.attempts ?? 0;

    for (let index = startSection; index < sections.length; index += 1) {
      await yieldToIdle();

      const ref = sections[index];
      const section = ref ? epub.spine.get(ref.index) : null;
      if (!ref || !section) {
        await writeCursor(book.id, {
          status: 'partial',
          nextSection: index + 1,
          nextIndex,
          chunkCount: nextIndex,
          words: 0,
          attempts,
          updatedAt: Date.now(),
        });
        continue;
      }

      let text = '';
      try {
        text = await readSectionText(section, epub);
      } catch {
        text = '';
      }

      const chapterTitle =
        entryForSpine(outline, ref.index)?.label ||
        labelFromHref(ref.href) ||
        `Section ${ref.index + 1}`;

      if (countWords(text) >= MIN_SECTION_WORDS) {
        const windows = splitWords(text, CHUNK_TARGET_WORDS, CHUNK_OVERLAP_WORDS);
        const rows: ChunkRecord[] = windows.map((slice, offset) => ({
          bookId: book.id,
          href: ref.href,
          chapterTitle,
          index: nextIndex + offset,
          text: slice.text,
          tokens: approxTokens(slice.text),
        }));
        if (rows.length > 0) {
          await putMany('chunks', rows);
          appendChunks(book.id, rows);
          nextIndex += rows.length;
        }
      }

      await writeCursor(book.id, {
        status: 'partial',
        nextSection: index + 1,
        nextIndex,
        chunkCount: nextIndex,
        words: 0,
        attempts,
        updatedAt: Date.now(),
      });
    }

    const rows = await allByIndex('chunks', 'bookId', book.id);
    // The index was built chunk-by-chunk as sections were written. Rebuild
    // only if another tab added rows our cache never saw.
    const cached = cachedChunks(book.id);
    if (!cached || cached.length !== rows.length) primeChunks(book.id, rows);
    const words = wordsFromChunks(rows, CHUNK_OVERLAP_WORDS);
    const done: StudyOutline = {
      ...outline,
      chunked: true,
      chunkCount: rows.length,
      words,
      generatedAt: Date.now(),
    };
    await saveOutline(done);
    await writeCursor(book.id, {
      status: 'done',
      nextSection: sections.length,
      nextIndex: rows.length,
      chunkCount: rows.length,
      words,
      attempts: 0,
      updatedAt: Date.now(),
    });
    await ensureFullStats(book.id, words);

    return { status: 'done', outline: done, chunks: rows.length, words };
  } finally {
    try {
      epub?.destroy();
    } catch {
      // A half-open archive may fail to tear down; nothing to recover.
    }
  }
}

/* ------------------------------------------------------------------ */
/* PDF                                                                 */
/* ------------------------------------------------------------------ */

function pageFromHref(href: string): number | null {
  const match = /^page:(\d+)$/.exec(href);
  if (!match) return null;
  const page = Number.parseInt(match[1] ?? '', 10);
  return Number.isFinite(page) && page >= 1 ? page : null;
}

/**
 * Re-label chunks indexed before a PDF's contents could be derived. The row
 * shape is frozen, but `chapterTitle` is presentation metadata: rewriting it in
 * place is cheaper than re-reading every page, and citations immediately name
 * the chapter instead of only the page.
 */
async function retitlePdfChunks(bookId: string, outline: StudyOutline): Promise<void> {
  const rows = await allByIndex('chunks', 'bookId', bookId);
  if (rows.length === 0) return;

  let changed = false;
  const next = rows.map((row) => {
    const page = pageFromHref(row.href);
    const label = page === null ? null : entryForPage(outline, page)?.label;
    if (!label || label === row.chapterTitle) return row;
    changed = true;
    return { ...row, chapterTitle: label };
  });
  if (!changed) return;

  await putMany(
    'chunks',
    next.filter((row, index) => row !== rows[index]),
  );
  primeChunks(bookId, next);
}

async function chunkPdf(
  book: BookRecord,
  cursor: ChunkCursor | null,
  storedOutline: StudyOutline | null,
): Promise<ChunkRunResult> {
  const { beginPdfDocument, awaitPdfDocument } = await import('../pdf/document');
  const buffer = await book.fileBlob.arrayBuffer();
  if (buffer.byteLength === 0) throw new Error('The stored PDF is empty.');

  const handle = await beginPdfDocument(new Uint8Array(buffer));
  try {
    const doc = await awaitPdfDocument(handle);
    const pageCount = doc.numPages;
    if (!Number.isFinite(pageCount) || pageCount < 1) throw new Error('This PDF has no pages.');

    const reusable =
      storedOutline?.kind === 'pdf' &&
      storedOutline.entries.length === pageCount &&
      storedOutline.entries.some((entry) => !/^Page \d+$/.test(entry.label))
        ? storedOutline
        : null;
    // A PDF without an embedded outline still knows its chapters: a printed
    // contents page or the running headings name them. Chunk rows carry that
    // label, so a citation says "Ch 5: Warm Outreach · p. 50" instead of
    // "Page 50" and the prompt can list the book's structure.
    const toc = reusable ? [] : await loadPdfToc(doc);
    const outline = reusable ?? buildPdfOutline(book.id, pageCount, toc);
    if (!reusable) {
      await saveOutline(outline);
      await retitlePdfChunks(book.id, outline);
    }

    const existing = await allByIndex('chunks', 'bookId', book.id);
    const highest = maxIndexRow(existing);

    let startPage = 1;
    let nextIndex = 0;

    if (highest) {
      const page = pageFromHref(highest.href);
      const cursorTrusted =
        cursor?.status === 'partial' && cursor.nextIndex === highest.index + 1 && page !== null;

      if (cursorTrusted && cursor) {
        startPage = (page ?? 1) + PDF_PAGES_PER_CHUNK;
        nextIndex = cursor.nextIndex;
        primeChunks(book.id, existing);
      } else {
        await delMany('chunks', [[book.id, highest.index]]);
        startPage = page ?? 1;
        nextIndex = highest.index;
        primeChunks(
          book.id,
          existing.filter((row) => row.index !== highest.index),
        );
      }
    } else {
      primeChunks(book.id, []);
    }

    if (startPage > pageCount) {
      // A ledger from a previous pass already covers every page (a PDF may have
      // been replaced by a shorter one under the same id only through an
      // external write; finishing is safer than looping).
      startPage = pageCount + 1;
    }

    const attempts = cursor?.attempts ?? 0;
    let sinceYield = 0;

    for (let page = startPage; page <= pageCount; page += PDF_PAGES_PER_CHUNK) {
      sinceYield += 1;
      if (sinceYield >= 6) {
        sinceYield = 0;
        await yieldToIdle();
      }

      const parts: string[] = [];
      for (let offset = 0; offset < PDF_PAGES_PER_CHUNK; offset += 1) {
        const pageNumber = page + offset;
        if (pageNumber > pageCount) break;
        try {
          const pdfPage = await doc.getPage(pageNumber);
          const content = await withTimeout(
            pdfPage.getTextContent(),
            PDF_PAGE_TIMEOUT_MS,
            'page timed out',
          );
          const text = content.items
            .map((item) => {
              const value = item as unknown as { str?: unknown; hasEOL?: unknown };
              if (typeof value.str !== 'string') return '';
              return `${value.str}${value.hasEOL === true ? '\n' : ' '}`;
            })
            .join('');
          parts.push(normalizeText(text));
          pdfPage.cleanup();
        } catch {
          // A single unreadable page (scanned, damaged) is skipped, not fatal.
        }
      }

      const text = normalizeText(parts.join('\n\n'));
      if (countWords(text) >= MIN_PDF_CHUNK_WORDS) {
        const row: ChunkRecord = {
          bookId: book.id,
          href: `page:${page}`,
          chapterTitle: entryForPage(outline, page)?.label ?? `Page ${page}`,
          index: nextIndex,
          text,
          tokens: approxTokens(text),
        };
        await putMany('chunks', [row]);
        appendChunks(book.id, [row]);
        nextIndex += 1;
      }

      await writeCursor(book.id, {
        status: 'partial',
        nextSection: page + PDF_PAGES_PER_CHUNK,
        nextIndex,
        chunkCount: nextIndex,
        words: 0,
        attempts,
        updatedAt: Date.now(),
      });
    }

    const rows = await allByIndex('chunks', 'bookId', book.id);
    // The index was built chunk-by-chunk as sections were written. Rebuild
    // only if another tab added rows our cache never saw.
    const cached = cachedChunks(book.id);
    if (!cached || cached.length !== rows.length) primeChunks(book.id, rows);
    const words = wordsFromChunks(rows, CHUNK_OVERLAP_WORDS);
    const done: StudyOutline = {
      ...outline,
      chunked: true,
      chunkCount: rows.length,
      words,
      generatedAt: Date.now(),
    };
    await saveOutline(done);
    await writeCursor(book.id, {
      status: 'done',
      nextSection: pageCount,
      nextIndex: rows.length,
      chunkCount: rows.length,
      words,
      attempts: 0,
      updatedAt: Date.now(),
    });
    await ensureFullStats(book.id, words);

    return { status: 'done', outline: done, chunks: rows.length, words };
  } finally {
    // The loading task owns both the document and its worker.
    try {
      await handle.task.destroy();
    } catch {
      // Already torn down.
    }
  }
}
