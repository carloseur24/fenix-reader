/**
 * PDF resume, mirroring the EPUB reader's rule: debounce 400 ms while turning
 * pages, flush on the two events a phone always fires before the tab dies
 * (`visibilitychange` → hidden and `pagehide`). The debounced write alone is
 * not enough — a phone reload can happen between the turn and the timer.
 *
 * `progress` is keyed by `bookId`, so a re-import with a new id can never
 * restore into the wrong document.
 */
import type { Progress } from '../contracts';
import { get, put } from '../db';

export const PDF_PROGRESS_DEBOUNCE_MS = 400;

export interface PdfProgressWriter {
  /** Record a page; the write happens after the debounce or on the next flush. */
  schedule(page: number, total: number): void;
  /** Write any pending page immediately. Safe to call repeatedly. */
  flush(): void;
  /** Flush and stop accepting writes. Called from the component's cleanup. */
  dispose(): void;
}

export function createPdfProgressWriter(
  bookId: string,
  debounceMs = PDF_PROGRESS_DEBOUNCE_MS,
): PdfProgressWriter {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: { page: number; total: number } | null = null;
  let pendingKey: string | null = null;
  let disposed = false;

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const write = async (page: number, total: number) => {
    const updatedAt = Date.now();
    const progress: Progress = {
      bookId,
      page,
      percent: Math.min(1, Math.max(0, page / total)),
      updatedAt,
    };
    await put('progress', progress);

    // Mirror the EPUB reader's rule: re-read the book before touching it, so
    // a cover change from another tab is not overwritten, and only bump the
    // shelf's "Continue reading" when the row still exists.
    const current = await get('books', bookId);
    if (current) {
      await put('books', { ...current, lastOpenedAt: updatedAt });
    }
  };

  const flush = () => {
    clearTimer();
    if (!pending) return;
    const { page, total } = pending;
    pending = null;
    pendingKey = null;
    void write(page, total).catch((error: unknown) => {
      // A closed tab can abort the write; the next successful page turn will
      // write again, so this is a warning rather than a reader-facing error.
      console.warn('[reading-room] PDF progress was not saved.', error);
    });
  };

  return {
    schedule(page, total) {
      if (disposed || !bookId || !Number.isFinite(total) || total < 1) return;
      const nextPage = Math.min(total, Math.max(1, Math.floor(page)));
      const key = `${nextPage}/${total}`;
      // Re-renders (resize, theme) must not restart the debounce indefinitely.
      if (pendingKey === key && timer !== null) return;
      pending = { page: nextPage, total };
      pendingKey = key;
      clearTimer();
      timer = setTimeout(flush, debounceMs);
    },
    flush,
    dispose() {
      flush();
      disposed = true;
    },
  };
}
