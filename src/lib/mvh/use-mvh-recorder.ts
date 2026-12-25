/**
 * Reader-facing recorder hook.
 *
 * EpubReader and PdfReader call this once with their book identity. The EPUB
 * path also reads the stored word estimate (`library:stats:<id>`) so reflowable
 * progress normalizes to pages; PDFs pass their real page count per report.
 *
 * All reporting is fire-and-forget: tracking must never delay a page turn or
 * fail a book open.
 */
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { get } from '../db';
import { statsKey } from '../storage/library';
import { recordMvhProgress } from './store';
import type { MvhBookFormat } from './types';

export interface MvhRecorder {
  report(progress: number, totalPages?: number): void;
  jump(progress: number, totalPages?: number): void;
  observe(progress: number, totalPages?: number): void;
}

export function useMvhRecorder(
  bookId: string,
  format: MvhBookFormat,
): MvhRecorder {
  const totalWordsRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    totalWordsRef.current = undefined;
    if (format !== 'epub' || !bookId) return undefined;
    let cancelled = false;
    void get('settings', statsKey(bookId))
      .then((row) => {
        if (cancelled) return;
        const value = row?.value as { words?: unknown } | null | undefined;
        const words = value?.words;
        if (typeof words === 'number' && Number.isFinite(words) && words > 0) {
          totalWordsRef.current = words;
        }
      })
      .catch(() => {
        // No estimate: the pure normalizer uses its documented fallback.
      });
    return () => {
      cancelled = true;
    };
  }, [bookId, format]);

  const send = useCallback(
    (
      mode: 'advance' | 'jump' | 'observe',
      progress: number,
      totalPages?: number,
    ): void => {
      if (!bookId || !Number.isFinite(progress)) return;
      const clamped = Math.min(1, Math.max(0, progress));
      void recordMvhProgress({
        bookId,
        format,
        progress: clamped,
        totalWords: format === 'epub' ? totalWordsRef.current : undefined,
        totalPages: format === 'pdf' ? totalPages : undefined,
        mode,
      });
    },
    [bookId, format],
  );

  return useMemo<MvhRecorder>(
    () => ({
      report: (progress, totalPages) => send('advance', progress, totalPages),
      jump: (progress, totalPages) => send('jump', progress, totalPages),
      observe: (progress, totalPages) => send('observe', progress, totalPages),
    }),
    [send],
  );
}
