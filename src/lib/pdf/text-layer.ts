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
 */
import type { PDFPageProxy, PageViewport } from 'pdfjs-dist';

export interface TextLayerHandle {
  cancel(): void;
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
