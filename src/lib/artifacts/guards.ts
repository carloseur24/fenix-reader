/**
 * Small runtime guards shared by the artifacts panel and its stores.
 *
 * Rows in IndexedDB can predate a build (or be hand-edited in devtools), so the
 * panel never trusts a stored number or string to have the shape the frozen
 * contracts promise. These helpers return `null` instead of throwing; callers
 * decide whether "no value" means a fallback or an omitted optional field.
 *
 * No browser API at module scope.
 */

import type { PdfHighlightColor, PdfHighlightRect } from '../contracts';
import { PDF_HIGHLIGHT_COLORS } from '../contracts';
import { MAX_HIGHLIGHT_RECTS, normalizeStoredRects } from '../pdf/highlights';

/** A 1-based integer page, or null. */
export function pageNumber(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) return null;
  return Math.floor(value);
}

/** A 0–1 percentage, clamped, or null. */
export function percentNumber(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.min(1, Math.max(0, value));
}

/**
 * One line, collapsed whitespace, clipped to `limit` with an ellipsis.
 * Used for excerpts and for sanitising a selection before it becomes a quote.
 */
export function clipText(value: unknown, limit: number): string {
  if (typeof value !== 'string') return '';
  const collapsed = value.replace(/\s+/gu, ' ').trim();
  if (!collapsed) return '';
  if (!Number.isFinite(limit) || limit < 1) return collapsed;
  const characters = Array.from(collapsed);
  if (characters.length <= limit) return collapsed;
  return `${characters.slice(0, Math.floor(limit)).join('').trimEnd()}…`;
}

/**
 * A one-sentence error for the panel. A database helper may already throw a
 * reader-facing sentence (`This device is out of storage for the library.`);
 * that is preferred, but a stack trace or an empty message is not.
 */
export function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error) {
    const message = error.message.trim();
    if (message && message.length <= 180 && !message.includes('\n')) return message;
  }
  return fallback;
}

/* ------------------------------------------------------------------ */
/* Highlights                                                          */
/* ------------------------------------------------------------------ */

/** A highlight never stores more than this many rectangles. */
export { MAX_HIGHLIGHT_RECTS } from '../pdf/highlights';

/** A highlight's quote is one line and capped at 2,000 characters. */
export const MAX_HIGHLIGHT_QUOTE = 2_000;

/** A highlight body keeps its paragraphs and is capped at 8,000 characters. */
export const MAX_HIGHLIGHT_BODY = 8_000;

/** A valid tint, or null for anything else. Accent is the fallback on read. */
export function highlightColor(value: unknown): PdfHighlightColor | null {
  return PDF_HIGHLIGHT_COLORS.includes(value as PdfHighlightColor)
    ? (value as PdfHighlightColor)
    : null;
}

/** Cut to an exact character count, ending with one ellipsis when shortened. */
function clipExact(value: string, limit: number): string {
  const characters = Array.from(value);
  if (characters.length <= limit) return value;
  if (limit <= 1) return '…'.slice(0, Math.max(0, limit));
  return `${characters.slice(0, limit - 1).join('').trimEnd()}…`;
}

/**
 * A highlight's quote: one line, collapsed whitespace, exactly capped at
 * `MAX_HIGHLIGHT_QUOTE`. Empty or non-string input is ''; the writer rejects
 * a highlight without a quote.
 */
export function highlightQuote(value: unknown): string {
  if (typeof value !== 'string') return '';
  const collapsed = value.replace(/\s+/gu, ' ').trim();
  return collapsed ? clipExact(collapsed, MAX_HIGHLIGHT_QUOTE) : '';
}

/**
 * A highlight body may be empty (a pure highlight shows its quote instead).
 * Leading/trailing whitespace and line breaks are kept inside the row; the
 * outer whitespace is trimmed and the total is capped at `MAX_HIGHLIGHT_BODY`.
 */
export function highlightBody(value: unknown): string {
  if (typeof value !== 'string') return '';
  const text = value.trim();
  return text ? clipExact(text, MAX_HIGHLIGHT_BODY) : '';
}

/**
 * Repair a stored rect list. Unknown entries are dropped, values are clamped
 * to the page, duplicates collapse and the 200-rect cap is enforced. `[]` is
 * valid: the reader shows the highlight as a Notes-only card.
 */
export function highlightRects(value: unknown): PdfHighlightRect[] {
  return normalizeStoredRects(value, MAX_HIGHLIGHT_RECTS);
}

/** The fields a highlight must carry; `bookId` stays with the store. */
export interface HighlightDraftFields {
  page?: unknown;
  quote?: unknown;
  rects?: unknown;
  color?: unknown;
  body?: unknown;
}

export interface NormalizedHighlightDraft {
  page: number;
  quote: string;
  rects: PdfHighlightRect[];
  color: PdfHighlightColor;
  body: string;
}

/**
 * The one creation rule: a highlight needs a finite positive page, a non-empty
 * quote and at least one surviving rectangle. An empty body is allowed. Null
 * means the draft cannot be saved; callers turn that into one sentence.
 */
export function normalizeHighlightDraft(
  input: HighlightDraftFields,
): NormalizedHighlightDraft | null {
  const page = pageNumber(input.page);
  const quote = highlightQuote(input.quote);
  const rects = highlightRects(input.rects);
  if (page === null || !quote || rects.length === 0) return null;

  return {
    page,
    quote,
    rects,
    color: highlightColor(input.color) ?? 'accent',
    body: highlightBody(input.body),
  };
}

/**
 * Resolve with null if `promise` has not settled in time. The underlying
 * operation is not cancelled — it may be a rendition read that cannot be
 * aborted — but the caller stops waiting and can fall back.
 */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise<T | null>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(null);
    }, ms);

    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}
