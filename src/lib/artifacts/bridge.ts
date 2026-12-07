/**
 * The window-event bridge between the reader island and the rail.
 *
 * Astro mounts `client:only` islands as separate React roots, so the reader
 * cannot hand a selection to the artifacts panel through context. The frozen
 * names are:
 *
 *   rr:selection  ← { cfiRange, text, chapterLabel }   (Phase 3 → here)
 *   rr:annotate   → { id, cfiRange, color? }           (here → Phase 3)
 *   rr:unannotate → { id }                             (here → Phase 3)
 *   rr:go-to-page → { page }                           (here → Phase 7 PDF)
 *
 * The panel must work when Phase 3's highlight bridge is absent: listeners
 * are no-ops when nobody is listening, and a missing selection simply means
 * the reader types a free note. Nothing here throws or blocks a save.
 *
 * No browser API at module scope.
 */

import { clipText } from './guards';

export const SELECTION_EVENT = 'rr:selection';
export const ANNOTATE_EVENT = 'rr:annotate';
export const UNANNOTATE_EVENT = 'rr:unannotate';
export const GO_TO_PAGE_EVENT = 'rr:go-to-page';

/** A text selection the note composer can quote. */
export interface SelectionSnapshot {
  /** Collapsed, one-line quote text. Never empty. */
  text: string;
  /** A range CFI (`epubcfi(...)`) or '' when the bridge could not supply one. */
  cfiRange: string;
  /** TOC label carried by the selection, or ''. */
  chapterLabel: string;
}

/** True for a syntactically plausible EPUB CFI, including a range CFI. */
export function isEpubCfi(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const cfi = value.trim();
  return cfi.startsWith('epubcfi(') && cfi.endsWith(')') && cfi.length > 10;
}

/** Validate the untrusted `CustomEvent.detail` before it reaches React. */
export function parseSelectionDetail(detail: unknown): SelectionSnapshot | null {
  if (!detail || typeof detail !== 'object') return null;
  const value = detail as Record<string, unknown>;

  const text = clipText(value.text, 4000);
  if (!text) return null;

  const rawRange = typeof value.cfiRange === 'string' ? value.cfiRange.trim() : '';
  const cfiRange = isEpubCfi(rawRange) ? rawRange : '';
  const chapterLabel = clipText(value.chapterLabel, 160);

  return { text, cfiRange, chapterLabel };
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

/** Ask Phase 3 to paint a highlight for a saved note. Fire-and-forget. */
export function announceAnnotation(id: string, cfiRange: string, color?: string): void {
  if (typeof window === 'undefined' || !id || !isEpubCfi(cfiRange)) return;
  window.dispatchEvent(
    new CustomEvent(ANNOTATE_EVENT, {
      detail: { id, cfiRange: cfiRange.trim(), ...(color ? { color } : {}) },
    }),
  );
}

/** Ask Phase 3 to remove the highlight belonging to a deleted note. */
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
