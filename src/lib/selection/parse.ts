/**
 * The only parser for an `rr:selection` detail.
 *
 * The event is a window boundary: any island (or devtools) can dispatch it, and
 * a PDF selection intentionally has no CFI. The parser therefore rejects only
 * an empty quote, accepts a missing CFI, caps every field, and never throws.
 *
 * No browser API at module scope.
 */

import type { SelectionRect, SelectionSnapshot, SelectionSource } from '../contracts';
import {
  SELECTION_BOOK_ID_LIMIT,
  SELECTION_CFI_LIMIT,
  SELECTION_LABEL_LIMIT,
  SELECTION_PAGE_LIMIT,
  SELECTION_TEXT_LIMIT,
  capCharacters,
  normalizeContext,
  normalizeSelection,
} from './text';

/** True for a syntactically plausible EPUB CFI, including a range CFI. */
export function isEpubCfi(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const cfi = value.trim();
  return cfi.startsWith('epubcfi(') && cfi.endsWith(')') && cfi.length > 10;
}

function textField(value: unknown, limit: number): string {
  if (typeof value !== 'string') return '';
  return capCharacters(value.replace(/\s+/gu, ' ').trim(), limit);
}

function pageField(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) return undefined;
  return Math.min(SELECTION_PAGE_LIMIT, Math.floor(value));
}

function rectField(value: unknown): SelectionRect | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const rect = value as Record<string, unknown>;
  const numbers = [rect.top, rect.left, rect.width, rect.height];
  if (!numbers.every((entry) => typeof entry === 'number' && Number.isFinite(entry))) {
    return undefined;
  }
  const [top, left, width, height] = numbers as [number, number, number, number];
  const clamp = (entry: number): number => Math.max(-100_000, Math.min(100_000, entry));
  return {
    top: clamp(top),
    left: clamp(left),
    width: Math.max(0, clamp(width)),
    height: Math.max(0, clamp(height)),
  };
}

/**
 * Validate an untrusted detail before it reaches React or the transient store.
 * Returns `null` only when the quote itself has no text.
 */
export function parseSelectionDetail(detail: unknown): SelectionSnapshot | null {
  try {
    if (!detail || typeof detail !== 'object') return null;
    const value = detail as Record<string, unknown>;

    const text = normalizeSelection(value.text, SELECTION_TEXT_LIMIT);
    if (!text) return null;

    const rawCfi = typeof value.cfiRange === 'string' ? value.cfiRange.trim() : '';
    const cappedCfi = capCharacters(rawCfi, SELECTION_CFI_LIMIT);
    const cfiRange = isEpubCfi(cappedCfi) ? cappedCfi : '';

    const chapterLabel = textField(value.chapterLabel, SELECTION_LABEL_LIMIT);
    const page = pageField(value.page);

    const rawSource = value.source;
    const source: SelectionSource =
      rawSource === 'epub' || rawSource === 'pdf'
        ? rawSource
        : page !== undefined
          ? 'pdf'
          : 'epub';

    const rawCreatedAt = value.createdAt;
    const createdAt =
      typeof rawCreatedAt === 'number' && Number.isFinite(rawCreatedAt) && rawCreatedAt > 0
        ? Math.floor(rawCreatedAt)
        : Date.now();

    const snapshot: SelectionSnapshot = {
      text,
      cfiRange,
      chapterLabel,
      source,
      bookId: textField(value.bookId, SELECTION_BOOK_ID_LIMIT),
      createdAt,
    };

    if (page !== undefined) snapshot.page = page;

    const context = normalizeContext(value.context);
    if (context) snapshot.context = context;

    const rect = rectField(value.rect);
    if (rect) snapshot.rect = rect;

    return snapshot;
  } catch {
    return null;
  }
}
