/**
 * Downloading a book the shelf already stores.
 *
 * The stored `BookRecord.fileBlob` is the exact file the reader opens: the
 * original EPUB/PDF, or the generated EPUB for Markdown and web imports. For
 * Markdown imports the original bytes also ride inside that archive as
 * `source.md`; downloading the source hands those bytes back instead of the
 * generated book. The original page HTML of a web import is never stored.
 */
import type { MessageKey } from '../../i18n';
import type { BookRecord } from '../contracts';

export type DownloadableBook = Pick<
  BookRecord,
  'id' | 'title' | 'kind' | 'fileBlob' | 'sourceFormat'
>;

export type BookDownloadFormat = 'md' | 'epub' | 'pdf';

/** Filesystem-safe base name shared by every source format. */
function bookDownloadTitle(book: Pick<BookRecord, 'id' | 'title'>): string {
  const cleaned = book.title
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return cleaned || book.id || 'book';
}

/** The filename the reader sees in their downloads folder. */
export function bookDownloadName(book: Pick<BookRecord, 'id' | 'title' | 'kind'>): string {
  return `${bookDownloadTitle(book)}.${book.kind}`;
}

/** The original Markdown filename for a Markdown-derived book. */
export function markdownDownloadName(book: Pick<BookRecord, 'id' | 'title'>): string {
  return `${bookDownloadTitle(book)}.md`;
}

/**
 * The format the download action will produce. Markdown is only offered when
 * the shelf already proved its `source.md` is recoverable; otherwise the
 * stored generated EPUB is the honest file.
 */
export function bookDownloadFormat(
  book: Pick<BookRecord, 'kind' | 'sourceFormat'>,
  hasMarkdownSource = book.sourceFormat === 'md',
): BookDownloadFormat {
  if (book.kind === 'pdf') return 'pdf';
  if (book.sourceFormat === 'md' && hasMarkdownSource) return 'md';
  return 'epub';
}

/** Copy key for the download action's visible label and tooltip. */
export function bookDownloadLabelKey(
  book: Pick<BookRecord, 'kind' | 'sourceFormat'>,
  hasMarkdownSource = book.sourceFormat === 'md',
): MessageKey {
  const format = bookDownloadFormat(book, hasMarkdownSource);
  if (format === 'md') return 'shelf.downloadMarkdown';
  if (format === 'pdf') return 'shelf.downloadPdf';
  return 'shelf.downloadEpub';
}

function saveBlob(blob: Blob, filename: string): boolean {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return false;

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  return true;
}

async function readMarkdownSourceBytes(blob: Blob): Promise<Uint8Array | null> {
  try {
    const { readMarkdownSourceBytes: readBytes } = await import('../markdown/core/epub');
    return await readBytes(blob);
  } catch {
    return null;
  }
}

/**
 * Download the book's own source when it exists (`.md`, `.pdf`, `.epub`),
 * falling back to the stored archive if a Markdown book's source is damaged.
 * Returns the format handed to the browser, or null when nothing was started.
 */
export async function downloadBookSource(
  book: DownloadableBook,
): Promise<BookDownloadFormat | null> {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return null;

  if (book.sourceFormat === 'md') {
    const bytes = await readMarkdownSourceBytes(book.fileBlob);
    if (bytes) {
      const source = new Blob([bytes as unknown as BlobPart], {
        type: 'text/markdown;charset=utf-8',
      });
      return saveBlob(source, markdownDownloadName(book)) ? 'md' : null;
    }
  }

  if (!saveBlob(book.fileBlob, bookDownloadName(book))) return null;
  return book.kind;
}
