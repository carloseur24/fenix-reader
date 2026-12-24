/**
 * The transient selection store.
 *
 * The action panel, Notes and the chat composer are separate islands. A module
 * singleton shared by those islands through a normal import is enough: the
 * quote is never written to IndexedDB, never sent to a server, and dies with
 * the page. Subscribers are notified synchronously; there is no React state in
 * this module.
 *
 * No browser API at module scope.
 */

import type {
  PdfHighlightRect,
  SelectionQuote,
  SelectionRect,
  SelectionSnapshot,
} from '../contracts';
import {
  capCharacters,
  normalizeContext,
  normalizeSelection,
  SELECTION_BOOK_ID_LIMIT,
  SELECTION_CONTEXT_LIMIT,
  SELECTION_LABEL_LIMIT,
} from './text';

/**
 * Why a PDF selection cannot become a highlight. The reader computes this from
 * the live range; the panel turns it into one sentence and disables the action.
 */
export type PdfHighlightIssue = 'cross-page' | 'no-text-layer';

/**
 * Ephemeral PDF highlight geometry captured with the selection. It is kept
 * beside the quote, never on it, so no caller can persist the rects by saving a
 * `SelectionQuote`.
 */
export interface SelectionHighlight {
  /** Page-relative rectangles from `normalizeRects`. */
  rects?: readonly PdfHighlightRect[];
  /** Set instead of `rects` when the range cannot become one page's rects. */
  issue?: PdfHighlightIssue;
}

/** A quote plus the geometry the panel should not cover. */
export interface ActiveSelection {
  quote: SelectionQuote;
  rect?: SelectionRect;
  /** PDF only: normalized rectangles captured at selection time. */
  highlightRects?: PdfHighlightRect[];
  /** PDF only: why Highlight is disabled for this selection. */
  highlightIssue?: PdfHighlightIssue;
}

type Listener = (selection: ActiveSelection | null) => void;

let active: ActiveSelection | null = null;
const listeners = new Set<Listener>();

/**
 * Stable identity for one selection: book, anchor and the exact text. Two
 * events for the same words on the same page produce the same key.
 */
export function selectionKey(
  quote: Pick<SelectionQuote, 'source' | 'bookId' | 'cfiRange' | 'page' | 'text'>,
): string {
  const anchor = quote.cfiRange?.trim() || (quote.page ? `page:${quote.page}` : '');
  return [quote.source, quote.bookId.trim(), anchor, normalizeSelection(quote.text)].join('|');
}

/**
 * Normalise the event shape into a plain quote. A snapshot is already a quote
 * with required anchors; this trims/caps every field and drops the ephemeral
 * `rect`, so a caller cannot persist geometry by accident.
 */
export function toSelectionQuote(snapshot: SelectionSnapshot): SelectionQuote {
  const quote: SelectionQuote = {
    text: normalizeSelection(snapshot.text),
    source: snapshot.source,
    bookId: capCharacters(snapshot.bookId.trim(), SELECTION_BOOK_ID_LIMIT),
    createdAt: Number.isFinite(snapshot.createdAt)
      ? Math.floor(snapshot.createdAt)
      : Date.now(),
  };

  const cfiRange = snapshot.cfiRange.trim();
  if (cfiRange) quote.cfiRange = cfiRange;
  if (snapshot.page) quote.page = snapshot.page;
  if (snapshot.chapterLabel.trim()) {
    quote.chapterLabel = normalizeContext(snapshot.chapterLabel, SELECTION_LABEL_LIMIT);
  }
  if (snapshot.context?.trim()) {
    quote.context = normalizeContext(snapshot.context, SELECTION_CONTEXT_LIMIT);
  }

  return quote;
}

export function getActiveSelection(): ActiveSelection | null {
  return active;
}

/**
 * Publish a quote, or clear the store with `null`.
 *
 * `highlight` is the PDF-only capture: rects for a same-page selection, or the
 * reason there are none. It is transient like the quote itself.
 */
export function setActiveSelection(
  quote: SelectionQuote | null,
  rect?: SelectionRect,
  highlight?: SelectionHighlight | null,
): void {
  if (!quote) {
    active = null;
  } else {
    // A SelectionSnapshot carries its own rect; passing it here is enough.
    const geometry = rect ?? (quote as SelectionSnapshot).rect;
    const rects =
      highlight?.rects && highlight.rects.length > 0
        ? highlight.rects.map((entry) => ({ ...entry }))
        : undefined;
    const issue = highlight?.issue;
    active = {
      quote,
      ...(geometry ? { rect: geometry } : {}),
      ...(rects ? { highlightRects: rects } : {}),
      ...(issue ? { highlightIssue: issue } : {}),
    };
  }
  for (const listener of listeners) {
    try {
      listener(active);
    } catch {
      // A broken subscriber must not stop the others or the reader.
    }
  }
}

export function clearActiveSelection(): void {
  setActiveSelection(null);
}

/** Subscribe to changes; returns a cleanup function. */
export function subscribeActiveSelection(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
