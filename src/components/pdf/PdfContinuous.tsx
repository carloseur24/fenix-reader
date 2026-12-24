/**
 * Continuous PDF strip.
 *
 * Pages are laid out along the vertical axis and rasterised lazily: a page
 * within roughly one viewport of the scroll position gets a canvas, pages far
 * away release their backing store and keep their measured placeholder, so a
 * long document does not accumulate hundreds of full-resolution bitmaps.
 *
 * Two-page mode pairs pages side by side inside each row. The row's start page
 * is the progress anchor, which keeps resume and the page counter in step with
 * what is actually on screen.
 */
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { useT } from '../../i18n';
import { dispatchSelection } from '../../lib/artifacts/bridge';
import type { PdfHighlightColor, PdfHighlightRect, SelectionSnapshot } from '../../lib/contracts';
import { PAGE_RENDER_TIMEOUT_MS, renderPdfPage } from '../../lib/pdf/document';
import { highlightColorToken, rectStyle } from '../../lib/pdf/highlights';
import {
  paintTextLayer,
  watchTextLayerSelection,
  type TextLayerHandle,
} from '../../lib/pdf/text-layer';
import { setActiveSelection } from '../../lib/selection';
import { pixelScale, spreadPages, spreadStart, ZOOM_STEPS } from '../../lib/pdf/view';

/** Until a page reports its real aspect ratio, reserve a portrait sheet. */
const ESTIMATED_RATIO = 1.414;

/** One stored highlight, flattened to what the overlay needs. */
export interface PdfOverlayHighlight {
  id: string;
  color: PdfHighlightColor;
  rects: readonly PdfHighlightRect[];
}

const NO_HIGHLIGHTS: readonly PdfOverlayHighlight[] = [];

interface Props {
  doc: PDFDocumentProxy;
  bookId: string;
  total: number;
  startPage: number;
  spread: 1 | 2;
  zoomIndex: number;
  rotation: number;
  dim: boolean;
  stageRef: RefObject<HTMLDivElement | null>;
  stageWidth: number;
  onCurrentPage: (page: number) => void;
  scrollRequest: { page: number; token: number };
  /** `kind: 'highlight'` rows for this book, grouped by 1-based page. */
  highlightsByPage: ReadonlyMap<number, PdfOverlayHighlight[]>;
}

function isRenderingCancelled(error: unknown): boolean {
  return error instanceof Error && error.name === 'RenderingCancelledException';
}

function cancelRender(task: RenderTask | null): void {
  if (!task) return;
  try {
    task.cancel();
  } catch {
    // The document may already be gone.
  }
}

interface PageProps {
  doc: PDFDocumentProxy;
  bookId: string;
  pageNumber: number;
  total: number;
  rotation: number;
  zoomIndex: number;
  dim: boolean;
  targetWidth: number;
  stageRef: RefObject<HTMLDivElement | null>;
  highlights: readonly PdfOverlayHighlight[];
}

function ContinuousPage({
  doc,
  bookId,
  pageNumber,
  total,
  rotation,
  zoomIndex,
  dim,
  targetWidth,
  stageRef,
  highlights,
}: PageProps) {
  const { t } = useT();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textRef = useRef<HTMLDivElement | null>(null);
  const taskRef = useRef<RenderTask | null>(null);
  const [near, setNear] = useState(false);
  const [state, setState] = useState<'idle' | 'rendering' | 'done' | 'error'>('idle');
  const [measured, setMeasured] = useState<{ width: number; height: number } | null>(null);
  const [measuredKey, setMeasuredKey] = useState('');

  const renderKey = `${pageNumber}:${rotation}:${zoomIndex}:${targetWidth.toFixed(1)}`;

  // The observer is rooted on the real scroll container, not the window.
  useEffect(() => {
    const host = hostRef.current;
    const stage = stageRef.current;
    if (!host || !stage) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setNear(entry.isIntersecting);
      },
      { root: stage, rootMargin: '120% 0px' },
    );
    observer.observe(host);
    return () => observer.disconnect();
  }, [stageRef]);

  // Selection belongs to the page that owns the range's start. A drag across
  // the gutter is quoted by the first page only; the other page's watcher sees
  // a start outside its host and stays silent.
  useEffect(() => {
    if (!near) return;
    const host = textRef.current;
    if (!host) return;
    return watchTextLayerSelection(host, {
      page: pageNumber,
      onSelect: (selection) => {
        const snapshot: SelectionSnapshot = {
          text: selection.text,
          cfiRange: '',
          chapterLabel: '',
          source: 'pdf',
          bookId,
          page: selection.page,
          ...(selection.context ? { context: selection.context } : {}),
          ...(selection.rect ? { rect: selection.rect } : {}),
          createdAt: Date.now(),
        };
        // Publish the highlight capture before the event: the panel reads it
        // from the transient store when it builds its ActiveSelection. Rect
        // geometry is never part of the persisted quote or the event contract.
        setActiveSelection(snapshot, snapshot.rect, {
          ...(selection.highlightRects ? { rects: selection.highlightRects } : {}),
          ...(selection.highlightIssue ? { issue: selection.highlightIssue } : {}),
        });
        dispatchSelection(snapshot);
      },
    });
  }, [bookId, near, pageNumber]);

  // Release the bitmap when the page is far away; the placeholder keeps the
  // measured height, so scrolling back does not move the document.
  useEffect(() => {
    if (near) return;
    const canvas = canvasRef.current;
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
    textRef.current?.replaceChildren();
    setState('idle');
  }, [near]);

  useEffect(() => {
    if (!near) return;
    let cancelled = false;
    let textLayer: TextLayerHandle | null = null;
    setState('rendering');

    void (async () => {
      const pdfPage = await doc.getPage(pageNumber);
      if (cancelled) return;

      const pageRotation = (pdfPage.rotate + rotation) % 360;
      const base = pdfPage.getViewport({ scale: 1, rotation: pageRotation });
      const scale = Math.max(0.01, targetWidth / base.width);
      const viewport = pdfPage.getViewport({ scale, rotation: pageRotation });
      const outputScale = pixelScale(
        viewport.width,
        viewport.height,
        window.devicePixelRatio || 1,
      );
      if (outputScale === 0) throw new Error('This page is too large to rasterise.');

      const width = Math.max(1, Math.floor(viewport.width * outputScale));
      const height = Math.max(1, Math.floor(viewport.height * outputScale));

      const scratch = document.createElement('canvas');
      scratch.width = width;
      scratch.height = height;
      const scratchContext = scratch.getContext('2d', { alpha: false });
      if (!scratchContext) throw new Error('The browser refused a 2D canvas for this page.');
      scratchContext.fillStyle = '#ffffff';
      scratchContext.fillRect(0, 0, width, height);

      const task = pdfPage.render({
        canvas: scratch,
        viewport,
        transform: outputScale === 1 ? undefined : [outputScale, 0, 0, outputScale, 0, 0],
        background: '#ffffff',
      });
      taskRef.current = task;
      await renderPdfPage(task, PAGE_RENDER_TIMEOUT_MS);
      taskRef.current = null;
      if (cancelled) return;

      const canvas = canvasRef.current;
      if (!canvas) return;
      canvas.width = width;
      canvas.height = height;
      canvas.style.width = `${viewport.width.toFixed(2)}px`;
      canvas.style.height = `${viewport.height.toFixed(2)}px`;
      const context = canvas.getContext('2d', { alpha: false });
      if (!context) throw new Error('The browser refused a 2D canvas for this page.');
      context.drawImage(scratch, 0, 0);

      setMeasured({ width: viewport.width, height: viewport.height });
      setMeasuredKey(renderKey);
      setState('done');

      // The bitmap is on screen; the words can arrive a beat later. Selection
      // only needs the spans, so a slow text pass never blocks the page.
      const textHost = textRef.current;
      if (textHost) {
        textHost.style.width = `${viewport.width.toFixed(2)}px`;
        textHost.style.height = `${viewport.height.toFixed(2)}px`;
        await paintTextLayer(pdfPage, textHost, viewport)
          .then((handle) => {
            if (cancelled) handle.cancel();
            else textLayer = handle;
          })
          .catch(() => {
            textHost.replaceChildren();
          });
      }
    })().catch((error: unknown) => {
      if (cancelled || isRenderingCancelled(error)) return;
      setState('error');
      console.warn('[reading-room] Could not render a PDF page in continuous mode.', error);
    });

    return () => {
      cancelled = true;
      textLayer?.cancel();
      textLayer = null;
      const task = taskRef.current;
      taskRef.current = null;
      cancelRender(task);
    };
  }, [doc, near, pageNumber, renderKey, rotation, targetWidth, zoomIndex]);

  const accurate = measured && measuredKey === renderKey;
  const height = accurate ? measured.height : targetWidth * ESTIMATED_RATIO;

  return (
    <div
      className="pdf-continuous__page"
      ref={hostRef}
      style={{ width: `${targetWidth.toFixed(2)}px`, height: `${height.toFixed(2)}px` }}
    >
      <canvas
        ref={canvasRef}
        className={`pdf-page__canvas pdf-continuous__canvas${dim ? ' pdf-page__canvas--dim' : ''}`}
        role="img"
        aria-label={t('pdf.canvasLabel', { page: pageNumber, total })}
      />
      <div className="pdf-highlight-layer" aria-hidden="true">
        {highlights.flatMap((highlight) =>
          highlight.rects.map((rect, index) => (
            <span
              key={`${highlight.id}:${index}`}
              className="pdf-highlight"
              data-highlight-id={highlight.id}
              style={{
                ...rectStyle(rect),
                backgroundColor: highlightColorToken(highlight.color),
              }}
            />
          )),
        )}
      </div>
      <div
        ref={textRef}
        className="textLayer pdf-continuous__text"
        data-pdf-page={pageNumber}
      />
      {state === 'rendering' ? (
        <span className="pdf-continuous__skeleton" aria-hidden="true" />
      ) : null}
      {state === 'error' ? (
        <p className="pdf-continuous__error" role="status">
          {t('pdf.pageRenderFailedShort')}
        </p>
      ) : null}
    </div>
  );
}

export default function PdfContinuous({
  doc,
  bookId,
  total,
  startPage,
  spread,
  zoomIndex,
  rotation,
  dim,
  stageRef,
  stageWidth,
  onCurrentPage,
  scrollRequest,
  highlightsByPage,
}: Props) {
  const rows = useMemo(() => {
    const list: Array<{ start: number; pages: number[] }> = [];
    for (let page = 1; page <= total; page += spread) {
      list.push({ start: page, pages: spreadPages(page, total, spread) });
    }
    return list;
  }, [spread, total]);

  const currentRef = useRef(startPage);
  useEffect(() => {
    currentRef.current = startPage;
  }, [startPage]);

  const [gutter, setGutter] = useState(0);
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const raw = getComputedStyle(stage).getPropertyValue('--pdf-page-gutter').trim();
    const value = Number.parseFloat(raw);
    setGutter(Number.isFinite(value) ? value : 0);
  }, [stageRef, stageWidth]);

  const available = Math.max(120, stageWidth - gutter * 2);
  const baseWidth = spread === 2 ? Math.max(80, (available - 12) / 2) : available;
  const targetWidth = baseWidth * ZOOM_STEPS[zoomIndex];

  const scrollToPage = (page: number): void => {
    const stage = stageRef.current;
    if (!stage) return;
    const row = stage.querySelector<HTMLElement>(
      `[data-pdf-row="${spreadStart(page, total, spread)}"]`,
    );
    if (!row) return;
    const top =
      row.getBoundingClientRect().top - stage.getBoundingClientRect().top + stage.scrollTop;
    stage.scrollTo({ top: Math.max(0, top), behavior: 'auto' });
  };

  // Restore the current page when the strip mounts, and after a zoom, rotate,
  // spread or width change re-lays it out. A plain page state change from
  // scrolling must not move the viewport again.
  const layoutKey = `${spread}:${zoomIndex}:${rotation}:${stageWidth}`;
  const lastLayoutRef = useRef('');
  useEffect(() => {
    if (lastLayoutRef.current === layoutKey) return;
    lastLayoutRef.current = layoutKey;
    const frame = requestAnimationFrame(() => scrollToPage(currentRef.current));
    return () => cancelAnimationFrame(frame);
    // scrollToPage is intentionally read from this render; the key is the gate.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutKey]);

  // An explicit jump (toolbar, bookmark, keyboard) asks the strip to move even
  // though the page state already changed. Scrolling must not ask again.
  useEffect(() => {
    if (!scrollRequest.token) return;
    const frame = requestAnimationFrame(() => scrollToPage(scrollRequest.page));
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollRequest.token]);

  // Track the row nearest the top edge and report it as the progress anchor.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    let frame = 0;
    let last = -1;
    const measure = () => {
      frame = 0;
      const top = stage.getBoundingClientRect().top + 4;
      let bestPage = currentRef.current;
      let bestDistance = Number.POSITIVE_INFINITY;
      for (const row of Array.from(stage.querySelectorAll<HTMLElement>('[data-pdf-row]'))) {
        const rect = row.getBoundingClientRect();
        const distance = Math.abs(rect.top - top);
        if (distance < bestDistance) {
          bestDistance = distance;
          bestPage = Number(row.dataset.pdfRow);
        }
      }
      if (!Number.isFinite(bestPage) || bestPage === last) return;
      last = bestPage;
      currentRef.current = bestPage;
      onCurrentPage(bestPage);
    };

    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };

    measure();
    stage.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      stage.removeEventListener('scroll', onScroll);
    };
  }, [onCurrentPage, stageRef]);

  return (
    <div className="pdf-continuous" data-spread={spread}>
      {rows.map((row) => (
        <div className="pdf-continuous__row" data-pdf-row={row.start} key={row.start}>
          {row.pages.map((pageNumber) => (
            <ContinuousPage
              key={pageNumber}
              doc={doc}
              bookId={bookId}
              pageNumber={pageNumber}
              total={total}
              rotation={rotation}
              zoomIndex={zoomIndex}
              dim={dim}
              targetWidth={targetWidth}
              stageRef={stageRef}
              highlights={highlightsByPage.get(pageNumber) ?? NO_HIGHLIGHTS}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
