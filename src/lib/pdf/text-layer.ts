/**
 * The selectable text layer over a rasterised PDF page.
 *
 * A PDF page is painted as a bitmap, which is honest for layout and useless
 * for selection: the browser has no text to copy, highlight or feed to a
 * screen reader. pdf.js ships the missing half — `TextLayer` turns
 * `getTextContent()` into absolutely positioned, transparent spans that sit
 * exactly on top of the canvas. The canvas keeps the pixels; the spans own the
 * words.
 *
 * The layer is loaded lazily with the rest of pdf.js's display code: a reader
 * that never opens a PDF never pays for it.
 *
 * Selection is read here rather than in a React component because the same
 * text layer backs fixed single pages, spreads and the continuous strip. The
 * page that owns the range's start is the only one that dispatches.
 */
import type { PDFPageProxy, PageViewport } from 'pdfjs-dist';
import type { PdfHighlightRect, SelectionRect } from '../contracts';
import { normalizeRects } from './highlights';
import { extractSurroundingSentence, normalizeSelection } from '../selection';
import type { PdfHighlightIssue } from '../selection/store';

export interface TextLayerHandle {
  cancel(): void;
}

/** One selection read from a PDF text layer. */
export interface PdfTextSelection {
  text: string;
  /** 1-based page that owns the selection. */
  page: number;
  /** Containing sentence, or '' when the page text could not be matched. */
  context: string;
  /** Viewport-relative box, for the action panel. */
  rect?: SelectionRect;
  /**
   * Page-relative rectangles for a same-page PDF highlight. Present only when
   * the range starts and ends on the owning page and produced valid boxes.
   */
  highlightRects?: PdfHighlightRect[];
  /** Why a highlight is unavailable; absent when `highlightRects` is set. */
  highlightIssue?: PdfHighlightIssue;
}

export interface TextLayerSelectionOptions {
  /** Fallback page for a selection that is not inside a tagged sheet. */
  page: number;
  onSelect: (selection: PdfTextSelection) => void;
  /** Debounce after the last `selectionchange`; default 180 ms. */
  debounceMs?: number;
}

/**
 * Paint one page's text into `container`. The caller owns the container's
 * position and size; pdf.js owns its children.
 */
export async function paintTextLayer(
  page: PDFPageProxy,
  container: HTMLElement,
  viewport: PageViewport,
): Promise<TextLayerHandle> {
  const { TextLayer } = await import('pdfjs-dist');

  container.replaceChildren();
  // pdf.js positions spans with these two custom properties; without them the
  // text renders at 1px and nothing lines up with the canvas.
  container.style.setProperty('--scale-factor', String(viewport.scale));
  container.style.setProperty('--total-scale-factor', String(viewport.scale));

  const layer = new TextLayer({
    textContentSource: page.streamTextContent({
      includeMarkedContent: true,
      disableNormalization: true,
    }),
    container,
    viewport,
  });

  const handle: TextLayerHandle = {
    cancel: () => {
      try {
        layer.cancel();
      } catch {
        // The page or document may already be gone.
      }
    },
  };

  await layer.render();
  return handle;
}

/**
 * `true` when a page actually produced text. A scanned page renders a canvas
 * but no spans; the reader uses that to tell "selectable" from "pixels only".
 */
export function hasTextSpans(container: HTMLElement | null): boolean {
  if (!container) return false;
  return container.querySelector('span') !== null;
}

/**
 * Flatten one text sheet into reading-order text. `<br>` is a line break (the
 * normalizer turns it into a space); the invisible `endOfContent` sentinel is
 * not part of the page. No extra separator is invented between spans: pdf.js
 * already puts its word spaces in the text items.
 */
export function flattenTextLayer(container: HTMLElement): string {
  const pieces: string[] = [];

  const walk = (node: Node): void => {
    if (node.nodeType === 3) {
      const value = node.nodeValue ?? '';
      if (value) pieces.push(value);
      return;
    }
    if (node.nodeType !== 1) return;

    const element = node as Element;
    if (element.tagName === 'BR') {
      pieces.push('\n');
      return;
    }
    if (element.classList?.contains('endOfContent')) return;
    for (const child of Array.from(element.childNodes)) walk(child);
  };

  walk(container);
  return pieces.join('').replace(/[^\S\n]+/gu, ' ').replace(/\n{2,}/gu, '\n').trim();
}

/** The nearest page-tagged host or sheet that owns this node, when there is one. */
function pageOwner(node: Node | null, host: HTMLElement): HTMLElement | null {
  if (!node) return null;
  const element = node.nodeType === 1 ? (node as Element) : node.parentElement;
  if (!element || !host.contains(element)) return null;

  const marked = element.closest<HTMLElement>('[data-pdf-page]');
  if (marked) {
    if (host.contains(marked)) return marked;
    if (marked.contains(host)) return marked;
  }
  return host.hasAttribute('data-pdf-page') ? host : null;
}

function selectionRect(range: Range): SelectionRect | undefined {
  try {
    let rect = range.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) {
      const first = range.getClientRects().item(0);
      if (first) rect = first;
    }
    if (!Number.isFinite(rect.top) || !Number.isFinite(rect.left)) return undefined;
    if (rect.width <= 0 && rect.height <= 0) return undefined;
    return {
      top: rect.top,
      left: rect.left,
      width: Math.max(0, rect.width),
      height: Math.max(0, rect.height),
    };
  } catch {
    return undefined;
  }
}

/** Page number from a sheet's data attribute, or the caller's fallback. */
function pageFromOwner(owner: HTMLElement | null, fallback: number): number {
  const raw = owner?.dataset.pdfPage ?? '';
  const parsed = Number.parseInt(raw, 10);
  if (Number.isFinite(parsed) && parsed >= 1) return parsed;
  return Number.isFinite(fallback) && fallback >= 1 ? Math.floor(fallback) : 1;
}

/**
 * Watch one text-layer host for a real (non-collapsed) selection.
 *
 * `pointerup` makes a mouse/touch selection feel immediate. `selectionchange`
 * covers keyboard selection and a pointer released outside the page, and is
 * filtered to this host so a spread or a continuous strip cannot dispatch the
 * same words twice. A selection that starts in this host and ends in another
 * page is clipped to the owning page before it is quoted.
 */
export function watchTextLayerSelection(
  host: HTMLElement,
  options: TextLayerSelectionOptions,
): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};

  const debounceMs =
    typeof options.debounceMs === 'number' && Number.isFinite(options.debounceMs)
      ? Math.max(0, Math.floor(options.debounceMs))
      : 180;
  let timer = 0;

  const read = (): PdfTextSelection | null => {
    let selection: Selection | null = null;
    try {
      selection = window.getSelection();
    } catch {
      return null;
    }
    if (!selection || selection.isCollapsed || selection.rangeCount < 1) return null;

    let range: Range;
    try {
      range = selection.getRangeAt(0);
    } catch {
      return null;
    }
    if (!host.contains(range.startContainer)) return null;

    const owner = pageOwner(range.startContainer, host);
    const boundary = owner ?? host;
    let clipped = range;
    let crossesPages = false;
    try {
      clipped = range.cloneRange();
      // A drag that leaves this page quotes only the words this page owns.
      if (!boundary.contains(range.endContainer)) {
        crossesPages = true;
        clipped.setEnd(boundary, boundary.childNodes.length);
      }
    } catch {
      // A detached range still has a usable selection string.
    }

    const text = normalizeSelection(clipped.toString());
    if (!text) return null;

    const page = pageFromOwner(owner, options.page);
    const context = extractSurroundingSentence(
      flattenTextLayer(owner ?? host),
      text,
      500,
    );
    const rect = selectionRect(range);

    // Highlight geometry is captured while the live Range still exists; the
    // panel only ever sees percentages. Cross-page ranges cannot be described
    // by one page's rects, and a page without spans cannot be highlighted.
    let highlightRects: PdfHighlightRect[] | undefined;
    let highlightIssue: PdfHighlightIssue | undefined;
    if (crossesPages) {
      highlightIssue = 'cross-page';
    } else if (!hasTextSpans(boundary)) {
      highlightIssue = 'no-text-layer';
    } else {
      const rects = normalizeRects(boundary.getBoundingClientRect(), range.getClientRects());
      if (rects.length > 0) highlightRects = rects;
      else highlightIssue = 'no-text-layer';
    }

    return {
      text,
      page,
      context,
      ...(rect ? { rect } : {}),
      ...(highlightRects ? { highlightRects } : {}),
      ...(highlightIssue ? { highlightIssue } : {}),
    };
  };

  const emit = (): void => {
    timer = 0;
    try {
      const selection = read();
      if (selection) options.onSelect(selection);
    } catch {
      // A detached page or a torn-down text layer is not a reader error.
    }
  };

  const schedule = (delay: number): void => {
    if (timer) window.clearTimeout(timer);
    timer = window.setTimeout(emit, delay);
  };

  const onPointerUp = (): void => {
    schedule(60);
  };

  const onSelectionChange = (): void => {
    let selection: Selection | null = null;
    try {
      selection = window.getSelection();
    } catch {
      return;
    }
    if (!selection || selection.isCollapsed || selection.rangeCount < 1) return;
    let range: Range;
    try {
      range = selection.getRangeAt(0);
    } catch {
      return;
    }
    if (!host.contains(range.startContainer)) return;
    schedule(debounceMs);
  };

  host.addEventListener('pointerup', onPointerUp);
  document.addEventListener('selectionchange', onSelectionChange);

  return () => {
    if (timer) window.clearTimeout(timer);
    timer = 0;
    host.removeEventListener('pointerup', onPointerUp);
    document.removeEventListener('selectionchange', onSelectionChange);
  };
}
