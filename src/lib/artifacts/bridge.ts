/**
 * The window-event bridge between the reader island and the rail.
 *
 * Astro mounts `client:only` islands as separate React roots, so the reader
 * cannot hand a selection to the artifacts panel through context. The frozen
 * names are:
 *
 *   rr:selection  ← SelectionSnapshot   (readers → here/Notes/panel)
 *   rr:annotate   → { id, cfiRange, color? }           (here → EPUB reader)
 *   rr:unannotate → { id }                             (here → EPUB reader)
 *   rr:go-to-page → { page }                           (here → PDF reader)
 *
 * The same event carries EPUB and PDF selections. EPUB supplies a CFI range;
 * PDF supplies `page` and an empty `cfiRange`. `parseSelectionDetail` accepts
 * both, and a missing CFI is never a reason to drop a quote.
 *
 * The panel must work when the EPUB highlight bridge is absent: listeners are
 * no-ops when nobody is listening. Nothing here throws or blocks a save.
 *
 * No browser API at module scope.
 */

import type { SelectionSnapshot } from '../contracts';
import { isEpubCfi, parseSelectionDetail } from '../selection';

export type { SelectionSnapshot };
export { isEpubCfi, parseSelectionDetail };

export const SELECTION_EVENT = 'rr:selection';
export const ANNOTATE_EVENT = 'rr:annotate';
export const UNANNOTATE_EVENT = 'rr:unannotate';
export const GO_TO_PAGE_EVENT = 'rr:go-to-page';

/**
 * Validate and dispatch one selection. This is the only writer of
 * `rr:selection`; readers never construct the event themselves.
 */
export function dispatchSelection(detail: SelectionSnapshot): SelectionSnapshot | null {
  if (typeof window === 'undefined') return null;

  const parsed = parseSelectionDetail(detail);
  if (!parsed) return null;

  window.dispatchEvent(new CustomEvent(SELECTION_EVENT, { detail: parsed }));
  return parsed;
}

/** Subscribe to `rr:selection`; returns a cleanup function. */
export function onReaderSelection(handler: (selection: SelectionSnapshot) => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const listener = (event: Event) => {
    const detail = (event as CustomEvent<unknown>).detail;
    const selection = parseSelectionDetail(detail);
    if (selection) handler(selection);
  };

  window.addEventListener(SELECTION_EVENT, listener as EventListener);
  return () => {
    window.removeEventListener(SELECTION_EVENT, listener as EventListener);
  };
}

/** Ask the EPUB reader to paint a highlight for a saved note. Fire-and-forget. */
export function announceAnnotation(id: string, cfiRange: string, color?: string): void {
  if (typeof window === 'undefined' || !id || !isEpubCfi(cfiRange)) return;
  window.dispatchEvent(
    new CustomEvent(ANNOTATE_EVENT, {
      detail: { id, cfiRange: cfiRange.trim(), ...(color ? { color } : {}) },
    }),
  );
}

/** Ask the EPUB reader to remove the highlight belonging to a deleted note. */
export function removeAnnotation(id: string): void {
  if (typeof window === 'undefined' || !id) return;
  window.dispatchEvent(new CustomEvent(UNANNOTATE_EVENT, { detail: { id } }));
}

/** Fallback event for a PDF surface without a published handle. Fire-and-forget. */
export function goToPdfPage(page: number): void {
  if (typeof window === 'undefined') return;
  if (!Number.isFinite(page)) return;
  const target = Math.max(1, Math.round(page));
  window.dispatchEvent(new CustomEvent(GO_TO_PAGE_EVENT, { detail: { page: target } }));
}
