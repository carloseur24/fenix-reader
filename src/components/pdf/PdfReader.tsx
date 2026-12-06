/**
 * Phase 7 — the PDF reader island.
 *
 * PDFs are fixed layout, so this is deliberately a different promise from the
 * EPUB reader: one rasterised page at a time, fit to width, with page-level
 * resume. It does not restyle text (impossible without destroying the page);
 * it offers an honest dim filter and points at `./forge pdf2epub` instead.
 *
 * The island is mounted next to the EPUB reader on every `/read/<id>`, so it
 * returns `null` until it has confirmed the stored record is `kind: 'pdf'`.
 * Exactly one reader ever renders.
 *
 * Resume ordering matters: the book AND its saved progress are read before the
 * document is opened, and the first page painted is the restored page. The
 * canvas is covered by a skeleton until that first paint, so page 1 never
 * flashes for a reader who stopped on page 87.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';

import { useT } from '../../i18n';
import type { BookRecord } from '../../lib/contracts';
import { get } from '../../lib/db';
import { resolveBookId } from '../../lib/navigation';
import {
  PAGE_RENDER_TIMEOUT_MS,
  awaitPdfDocument,
  beginPdfDocument,
  looksLikePdf,
  renderPdfPage,
} from '../../lib/pdf/document';
import {
  MAX_PDF_BYTES,
  describePdfFailure,
  emptyPdfProblem,
  notPdfProblem,
  pageTooLargeProblem,
  tooLargeProblem,
  type PdfProblem,
} from '../../lib/pdf/errors';
import {
  PDF_FIT_MODES,
  defaultPdfFit,
  loadPdfFit,
  savePdfFit,
  type PdfFit,
} from '../../lib/pdf/fit';
import { createPdfProgressWriter, type PdfProgressWriter } from '../../lib/pdf/progress';
import {
  DEFAULT_ZOOM_INDEX,
  SPREAD_GAP,
  ZOOM_STEPS,
  clampPage,
  pixelScale,
  spreadEnd,
  spreadPages,
  spreadStart,
} from '../../lib/pdf/view';
import { useViewPrefs } from '../../lib/reader/use-view-prefs';
import type { ReaderDirection } from '../../lib/reader/view-prefs';
import PdfContinuous from './PdfContinuous';
import { PdfOpeningState, PdfProblemCard } from './PdfMessage';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  MinusIcon,
  MoonIcon,
  PlusIcon,
  RotateIcon,
} from './PdfIcons';
import './pdf-reader.css';

interface Props {
  /** Build-time hint; the real id comes from the address bar via resolveBookId. */
  bookId?: string;
}

/**
 * A declared page count is a claim. 10,000 pages is already an implausible
 * book; a file that says two billion is a way to make the reader allocate a
 * page index for every entry before it draws anything.
 */
const MAX_PDF_PAGES = 10_000;

type Phase = 'resolving' | 'foreign' | 'opening' | 'ready' | 'error';

function restoredPage(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1
    ? Math.floor(value)
    : 1;
}

function isRenderingCancelled(error: unknown): boolean {
  return error instanceof Error && error.name === 'RenderingCancelledException';
}

/** Cancel without letting a torn-down document throw out of an effect cleanup. */
function cancelRender(task: RenderTask | null): void {
  if (!task) return;
  try {
    task.cancel();
  } catch {
    // The document/worker may already be destroyed; there is nothing to cancel.
  }
}

/** `:` and friends are legal on Linux and forbidden on NTFS. */
function pdfFileName(title: string): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return `${cleaned || 'document'}.pdf`;
}

interface EdgeTapProps {
  side: 'prev' | 'next';
  label: string;
  disabled: boolean;
  onTap: () => void;
}

/* Swipe: along the chosen axis, short, and never on a control or selection. */
const SWIPE_MIN_DISTANCE = 40;
const SWIPE_MAX_MS = 700;
/** A page-turn gesture must beat the other axis by this factor. */
const SWIPE_DOMINANCE = 2;

function isTouchPointer(pointer: PointerEvent): boolean {
  if (pointer.pointerType === 'touch' || pointer.pointerType === 'pen') return true;
  if (pointer.pointerType) return false;
  try {
    return Boolean(window.matchMedia?.('(pointer: coarse)')?.matches);
  } catch {
    return false;
  }
}

function isSwipeBlocker(target: EventTarget | null): boolean {
  const element = target as Element | null;
  if (!element || typeof element.closest !== 'function') return false;
  const control = element.closest(
    'a, button, input, textarea, select, label, [contenteditable="true"], [role="textbox"]',
  );
  // The invisible edge taps live over the page. A swipe that starts there is
  // still a swipe; their own distance check keeps a tap from firing twice.
  return Boolean(control && !control.closest('.pdf-tap'));
}

function swipeDirection(
  dx: number,
  dy: number,
  elapsedMs: number,
  axis: ReaderDirection,
): 1 | -1 | null {
  if (!(elapsedMs > 0) || elapsedMs > SWIPE_MAX_MS) return null;
  const primary = axis === 'horizontal' ? dx : dy;
  const secondary = axis === 'horizontal' ? dy : dx;
  if (Math.abs(primary) < SWIPE_MIN_DISTANCE) return null;
  if (Math.abs(primary) < Math.abs(secondary) * SWIPE_DOMINANCE) return null;
  // Negative primary (left/up) moves forward.
  return primary < 0 ? 1 : -1;
}

/**
 * An invisible tap target over the page edge, for phones. It only turns the
 * page when the finger did not move: a pointerup after a scroll is either
 * cancelled by the browser or fails the distance check, so scrolling a tall
 * page never skips it.
 */
function EdgeTap({ side, label, disabled, onTap }: EdgeTapProps) {
  const press = useRef<{ x: number; y: number } | null>(null);

  return (
    <button
      type="button"
      className={`pdf-tap pdf-tap--${side}`}
      aria-label={label}
      disabled={disabled}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        press.current = { x: event.clientX, y: event.clientY };
      }}
      onPointerUp={(event) => {
        const start = press.current;
        press.current = null;
        if (!start) return;
        if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 12) return;
        onTap();
      }}
      onPointerCancel={() => {
        press.current = null;
      }}
      onPointerLeave={() => {
        press.current = null;
      }}
      onClick={(event) => {
        // detail === 0 means a keyboard / assistive-tech activation; touch and
        // mouse already went through the pointer handler above.
        if (event.detail === 0) onTap();
      }}
    >
      <span className={`pdf-tap__hint pdf-tap__hint--${side}`} aria-hidden="true">
        {side === 'prev' ? <ChevronLeftIcon /> : <ChevronRightIcon />}
      </span>
    </button>
  );
}

export default function PdfReader({ bookId = '' }: Props) {
  const { t } = useT();
  const viewPrefs = useViewPrefs();
  const [resolvedId] = useState(() => resolveBookId(bookId));

  const [phase, setPhase] = useState<Phase>('resolving');
  const [book, setBook] = useState<BookRecord | null>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [page, setPage] = useState(1);
  const [zoomIndex, setZoomIndex] = useState(DEFAULT_ZOOM_INDEX);
  const [rotation, setRotation] = useState(0);
  const [stageWidth, setStageWidth] = useState(0);
  const [stageHeight, setStageHeight] = useState(0);
  /** The reader's explicit choice; `null` follows the viewport default. */
  const [fitChoice, setFitChoice] = useState<PdfFit | null>(null);
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window === 'undefined' ? 0 : window.innerWidth,
  );
  const [problem, setProblem] = useState<PdfProblem | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [jumpValue, setJumpValue] = useState('1');
  const [paintedPage, setPaintedPage] = useState<number | null>(null);
  const [rendering, setRendering] = useState(false);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [scrollRequest, setScrollRequest] = useState({ page: 1, token: 0 });

  // Dim is a page-level decision on top of the room's theme: night starts dim,
  // the toggle overrides it, and a theme change hands control back to the room.
  const [themeIsNight, setThemeIsNight] = useState(
    () =>
      typeof document !== 'undefined' && document.documentElement.dataset.theme === 'night',
  );
  const [dimOverride, setDimOverride] = useState<boolean | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pageFrameRef = useRef<HTMLDivElement | null>(null);
  const slideRef = useRef<{ axis: 'X' | 'Y' } | null>(null);
  const slideTimerRef = useRef<number | null>(null);
  const loadingTaskRef = useRef<PDFDocumentLoadingTask | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const progressWriterRef = useRef<PdfProgressWriter | null>(null);
  const pageRef = useRef(1);
  const numPagesRef = useRef(0);
  const scrollResetRef = useRef<'page' | 'zoom' | 'rotate' | null>('page');

  const dim = dimOverride ?? themeIsNight;
  const fit = fitChoice ?? defaultPdfFit(viewportWidth);
  const { direction, flow, spread } = viewPrefs;
  const fixed = flow === 'fixed';
  // A fixed vertical page owns the up/down gesture, so it must show the whole
  // sheet. Width/fill have room to scroll and would fight every swipe; those
  // modes stay available in horizontal fixed and in continuous.
  const effectiveFit: PdfFit = fixed && direction === 'vertical' ? 'page' : fit;
  const safeTotal = Math.max(1, numPages);
  const displayStart = spreadStart(page, safeTotal, spread);
  const displayEnd = spreadEnd(displayStart, safeTotal, spread);
  const ready = phase === 'ready';
  const canGoBack = ready && displayStart > 1;
  const canGoForward = ready && displayEnd < numPages;
  const downloadName = pdfFileName(book?.title ?? 'document');

  /**
   * The incoming half of a swipe: the fixed render effect calls this once the
   * new page is on the canvas, so the sheet slides in instead of popping.
   */
  const finishSlideIn = useCallback(() => {
    const frame = pageFrameRef.current;
    if (!frame || !slideRef.current) return;
    slideRef.current = null;
    frame.style.transition =
      'transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1), opacity 180ms ease-out';
    frame.style.transform = 'translate3d(0, 0, 0)';
    frame.style.opacity = '1';
    if (slideTimerRef.current !== null) window.clearTimeout(slideTimerRef.current);
    slideTimerRef.current = window.setTimeout(() => {
      if (pageFrameRef.current !== frame) return;
      frame.style.transition = '';
      frame.style.transform = '';
      frame.style.opacity = '';
      frame.style.willChange = '';
    }, 220);
  }, []);

  /* ---------------------------------------------------------------- */
  /* Book + document loading (and every teardown path)                 */
  /* ---------------------------------------------------------------- */
  useEffect(() => {
    let cancelled = false;

    setPhase('resolving');
    setProblem(null);
    setBook(null);
    setDoc(null);
    setNumPages(0);
    setPaintedPage(null);
    setRendering(false);
    setStageWidth(0);
    setStageHeight(0);
    setRotation(0);
    setZoomIndex(DEFAULT_ZOOM_INDEX);
    setObjectUrl(null);
    numPagesRef.current = 0;
    scrollResetRef.current = 'page';

    const revokeObjectUrl = () => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };

    if (!resolvedId) {
      setPhase('foreign');
      return revokeObjectUrl;
    }

    void (async () => {
      let row: BookRecord | undefined;
      try {
        row = await get('books', resolvedId);
      } catch (error) {
        // Let the EPUB reader own "the library is unavailable": it is mounted
        // alongside and this island must not show a second copy of that card.
        console.warn('[reading-room] Could not read the PDF record.', error);
        if (!cancelled) setPhase('foreign');
        return;
      }

      if (cancelled) return;
      if (!row || row.kind !== 'pdf') {
        setPhase('foreign');
        return;
      }

      // Pin the narrowed record: the async work below must never depend on
      // control-flow narrowing surviving an await.
      const record = row;

      // Resume is read before the document opens. A failed progress read must
      // not stop the book from opening.
      const saved = await get('progress', resolvedId).catch(() => undefined);
      if (cancelled) return;

      const restore = restoredPage(saved?.page);
      pageRef.current = restore;
      setPage(restore);
      setJumpValue(String(restore));
      setBook(record);
      setPhase('opening');

      // A blob URL is created once and used for the "Download original" link,
      // then revoked in the cleanup below. Nothing else holds it.
      const url = URL.createObjectURL(record.fileBlob);
      objectUrlRef.current = url;
      setObjectUrl(url);

      const size = Math.max(record.size || 0, record.fileBlob.size || 0);
      if (size > MAX_PDF_BYTES) {
        setProblem(tooLargeProblem(size));
        setPhase('error');
        return;
      }

      try {
        const buffer = await record.fileBlob.arrayBuffer();
        if (cancelled) return;

        if (!looksLikePdf(buffer)) {
          setProblem(notPdfProblem(`header: ${buffer.byteLength} bytes`));
          setPhase('error');
          return;
        }

        const handle = await beginPdfDocument(new Uint8Array(buffer));
        if (cancelled) {
          void handle.task.destroy().catch(() => {});
          return;
        }
        loadingTaskRef.current = handle.task;

        const loaded = await awaitPdfDocument(handle);
        if (cancelled) return;

        if (!Number.isFinite(loaded.numPages) || loaded.numPages < 1) {
          setProblem(emptyPdfProblem());
          setPhase('error');
          return;
        }
        if (loaded.numPages > MAX_PDF_PAGES) {
          setProblem(pageTooLargeProblem(`pages: ${loaded.numPages}`));
          setPhase('error');
          return;
        }

        const start = clampPage(restore, loaded.numPages);
        pageRef.current = start;
        numPagesRef.current = loaded.numPages;
        setPage(start);
        setJumpValue(String(start));
        setNumPages(loaded.numPages);
        setDoc(loaded);
        setPhase('ready');
      } catch (error) {
        if (cancelled) return;
        const task = loadingTaskRef.current;
        loadingTaskRef.current = null;
        if (task) void task.destroy().catch(() => {});
        setProblem(describePdfFailure(error));
        setPhase('error');
      }
    })().catch((error: unknown) => {
      // Anything outside the inner try (for example URL.createObjectURL on a
      // malformed record) must still end on a readable card, never a spinner.
      if (cancelled) return;
      const task = loadingTaskRef.current;
      loadingTaskRef.current = null;
      if (task) void task.destroy().catch(() => {});
      setProblem(describePdfFailure(error));
      setPhase('error');
    });

    return () => {
      cancelled = true;
      const task = loadingTaskRef.current;
      loadingTaskRef.current = null;
      if (task) void task.destroy().catch(() => {});
      cancelRender(renderTaskRef.current);
      renderTaskRef.current = null;
      revokeObjectUrl();
    };
  }, [resolvedId, attempt]);

  /* ---------------------------------------------------------------- */
  /* Resume writer: 400 ms debounce + the two unload-safe flushes      */
  /* ---------------------------------------------------------------- */
  useEffect(() => {
    if (!book || book.kind !== 'pdf') return;

    const writer = createPdfProgressWriter(book.id);
    progressWriterRef.current = writer;

    const flushWhenHidden = () => {
      if (document.visibilityState === 'hidden') writer.flush();
    };
    const flushOnPageHide = () => writer.flush();

    document.addEventListener('visibilitychange', flushWhenHidden);
    window.addEventListener('pagehide', flushOnPageHide);

    return () => {
      document.removeEventListener('visibilitychange', flushWhenHidden);
      window.removeEventListener('pagehide', flushOnPageHide);
      writer.dispose();
      if (progressWriterRef.current === writer) progressWriterRef.current = null;
    };
  }, [book]);

  // Every page change updates the flush snapshot immediately, then schedules
  // the debounced IndexedDB write once the document is actually open.
  useEffect(() => {
    pageRef.current = page;
    setJumpValue(String(page));
    if (phase === 'ready' && numPages > 0) {
      progressWriterRef.current?.schedule(page, numPages);
    }
  }, [page, phase, numPages]);

  /* ---------------------------------------------------------------- */
  /* Theme tracking (the no-flash script owns html[data-theme])        */
  /* ---------------------------------------------------------------- */
  useEffect(() => {
    const root = document.documentElement;
    const read = () => setThemeIsNight(root.dataset.theme === 'night');
    read();

    const observer = new MutationObserver(() => {
      read();
      // A theme change is an intentional reskin: drop the manual dim override
      // so the page follows the room again.
      setDimOverride(null);
    });
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);

  /* ---------------------------------------------------------------- */
  /* Fit preference: stored choice, or the viewport default            */
  /* ---------------------------------------------------------------- */
  useEffect(() => {
    let cancelled = false;
    void loadPdfFit().then((saved) => {
      if (!cancelled && saved) setFitChoice(saved);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Rotation and window resizes change which mode is the sensible default.
  // The stage's ResizeObserver redraws; this debounced listener keeps the
  // default itself in step with the viewport, and never touches the page.
  useEffect(() => {
    let timer: number | null = null;
    const sync = () => {
      timer = null;
      setViewportWidth(window.innerWidth);
    };
    const schedule = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(sync, 150);
    };

    window.addEventListener('resize', schedule);
    window.addEventListener('orientationchange', schedule);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('orientationchange', schedule);
    };
  }, []);

  /* ---------------------------------------------------------------- */
  /* Page viewport measurement (both axes: fit-page and fill need it)  */
  /* ---------------------------------------------------------------- */
  useEffect(() => {
    if (phase !== 'opening' && phase !== 'ready') return;
    const stage = stageRef.current;
    if (!stage) return;

    const measure = () => {
      const width = stage.clientWidth;
      const height = stage.clientHeight;
      setStageWidth((current) => (Math.abs(current - width) < 1 ? current : width));
      setStageHeight((current) => (Math.abs(current - height) < 1 ? current : height));
    };
    measure();

    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [phase]);

  /* ---------------------------------------------------------------- */
  /* Page rasterisation                                                */
  /* ---------------------------------------------------------------- */
  useEffect(() => {
    if (phase !== 'ready' || !doc || flow !== 'fixed') return;
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage || stageWidth < 1 || stageHeight < 1) return;

    let cancelled = false;
    setRendering(true);

    void (async () => {
      const pages = spreadPages(displayStart, doc.numPages, spread);
      const pdfPages = await Promise.all(pages.map((pageNumber) => doc.getPage(pageNumber)));
      if (cancelled) return;

      const gutter =
        Number.parseFloat(
          getComputedStyle(stage).getPropertyValue('--pdf-page-gutter').trim(),
        ) || 0;
      const available = Math.max(120, stage.clientWidth - gutter * 2);
      const availableHeight = Math.max(120, stage.clientHeight - gutter * 2);

      const prepared = pdfPages.map((pdfPage) => {
        const pageRotation = (pdfPage.rotate + rotation) % 360;
        return {
          pdfPage,
          pageRotation,
          base: pdfPage.getViewport({ scale: 1, rotation: pageRotation }),
        };
      });
      const gap = prepared.length > 1 ? SPREAD_GAP : 0;
      const combinedWidth =
        prepared.reduce((sum, entry) => sum + entry.base.width, 0) + gap;
      const combinedHeight = Math.max(...prepared.map((entry) => entry.base.height));

      const widthScale = available / combinedWidth;
      const heightScale = availableHeight / combinedHeight;
      // page = whole sheet; width = fill the width; fill = cover the viewport.
      const fitScale =
        effectiveFit === 'page'
          ? Math.min(widthScale, heightScale)
          : effectiveFit === 'fill'
            ? Math.max(widthScale, heightScale)
            : widthScale;
      const scale = fitScale * ZOOM_STEPS[zoomIndex];
      const cssWidth = combinedWidth * scale;
      const cssHeight = combinedHeight * scale;

      const outputScale = pixelScale(cssWidth, cssHeight, window.devicePixelRatio || 1);
      if (outputScale === 0) {
        if (!cancelled) {
          setRendering(false);
          setProblem(pageTooLargeProblem());
          setPhase('error');
        }
        return;
      }

      const width = Math.max(1, Math.floor(cssWidth * outputScale));
      const height = Math.max(1, Math.floor(cssHeight * outputScale));

      // Rasterise into a detached canvas first. The previous page stays on
      // screen while this one is drawn, so turning a page never flashes a
      // blank sheet; when it is ready the visible canvas swaps in one frame.
      const scratch = document.createElement('canvas');
      scratch.width = width;
      scratch.height = height;
      const scratchContext = scratch.getContext('2d', { alpha: false });
      if (!scratchContext) throw new Error('The browser refused a 2D canvas for this page.');
      scratchContext.fillStyle = '#ffffff';
      scratchContext.fillRect(0, 0, width, height);

      let offsetX = 0;
      for (const { pdfPage, pageRotation, base } of prepared) {
        const viewport = pdfPage.getViewport({ scale, rotation: pageRotation });
        const pageWidth = Math.max(1, Math.floor(viewport.width * outputScale));
        const pageHeight = Math.max(1, Math.floor(viewport.height * outputScale));

        const pageCanvas = document.createElement('canvas');
        pageCanvas.width = pageWidth;
        pageCanvas.height = pageHeight;
        const pageContext = pageCanvas.getContext('2d', { alpha: false });
        if (!pageContext) throw new Error('The browser refused a 2D canvas for this page.');
        pageContext.fillStyle = '#ffffff';
        pageContext.fillRect(0, 0, pageWidth, pageHeight);

        const task = pdfPage.render({
          canvas: pageCanvas,
          viewport,
          transform: outputScale === 1 ? undefined : [outputScale, 0, 0, outputScale, 0, 0],
          background: '#ffffff',
        });
        renderTaskRef.current = task;
        await renderPdfPage(task, PAGE_RENDER_TIMEOUT_MS);
        if (cancelled) return;
        renderTaskRef.current = null;

        const offsetY = ((combinedHeight - base.height) / 2) * scale;
        scratchContext.drawImage(
          pageCanvas,
          Math.round(offsetX * outputScale),
          Math.round(offsetY * outputScale),
        );
        offsetX += viewport.width + gap * scale;
      }

      canvas.width = width;
      canvas.height = height;
      // CSS size is the layout size; the backing store carries the pixel ratio.
      canvas.style.width = `${cssWidth.toFixed(2)}px`;
      canvas.style.height = `${cssHeight.toFixed(2)}px`;

      const context = canvas.getContext('2d', { alpha: false });
      if (!context) throw new Error('The browser refused a 2D canvas for this page.');
      context.drawImage(scratch, 0, 0);

      setPaintedPage(pages[0]);
      setRendering(false);
      finishSlideIn();

      // Apply the pending scroll reset only after the canvas has its new size.
      // Fill crops by design, so it always parks the sheet in the exact middle
      // instead of showing the top-left corner. Width/page keep their reset.
      const reset = scrollResetRef.current;
      scrollResetRef.current = null;
      if (effectiveFit === 'fill') {
        stage.scrollTo({
          top: Math.max(0, (stage.scrollHeight - stage.clientHeight) / 2),
          left: Math.max(0, (stage.scrollWidth - stage.clientWidth) / 2),
        });
      } else if (reset === 'zoom') {
        const maxLeft = stage.scrollWidth - stage.clientWidth;
        stage.scrollLeft = maxLeft > 0 ? maxLeft / 2 : 0;
      } else if (reset) {
        stage.scrollTo({ top: 0, left: 0 });
      }
    })().catch((error: unknown) => {
      if (cancelled || isRenderingCancelled(error)) return;
      setRendering(false);
      setProblem(describePdfFailure(error));
      setPhase('error');
    });

    return () => {
      cancelled = true;
      setRendering(false);
      const task = renderTaskRef.current;
      renderTaskRef.current = null;
      cancelRender(task);
    };
  }, [phase, doc, flow, displayStart, spread, zoomIndex, rotation, stageWidth, stageHeight, effectiveFit, finishSlideIn]);

  /* ---------------------------------------------------------------- */
  /* Interaction                                                       */
  /* ---------------------------------------------------------------- */
  const goToPage = useCallback(
    (target: number) => {
      const total = numPagesRef.current;
      if (total < 1) return;
      const next = clampPage(target, total);
      if (next === pageRef.current) {
        setJumpValue(String(next));
        if (flow === 'continuous') {
          setScrollRequest((current) => ({ page: next, token: current.token + 1 }));
        }
        return;
      }
      pageRef.current = next;
      if (flow === 'fixed') scrollResetRef.current = 'page';
      setPage(next);
      if (flow === 'continuous') {
        setScrollRequest((current) => ({ page: next, token: current.token + 1 }));
      }
    },
    [flow],
  );

  const stepPage = useCallback(
    (step: 1 | -1) => {
      const total = numPagesRef.current;
      if (total < 1) return;
      const start = spreadStart(pageRef.current, total, spread);
      goToPage(start + step * spread);
    },
    [goToPage, spread],
  );

  /** Continuous scrolling reports the row at the top of the viewport. */
  const handleCurrentPage = useCallback((next: number) => {
    if (!Number.isFinite(next) || next === pageRef.current) return;
    pageRef.current = next;
    setPage(next);
  }, []);

  const changeZoom = useCallback((direction: 1 | -1) => {
    setZoomIndex((current) => {
      const next = Math.min(ZOOM_STEPS.length - 1, Math.max(0, current + direction));
      if (next !== current) scrollResetRef.current = 'zoom';
      return next;
    });
  }, []);

  const resetZoom = useCallback(() => {
    setZoomIndex(DEFAULT_ZOOM_INDEX);
    scrollResetRef.current = 'zoom';
  }, []);

  const chooseFit = useCallback((next: PdfFit) => {
    scrollResetRef.current = 'page';
    setFitChoice(next);
    void savePdfFit(next);
  }, []);

  const rotatePage = useCallback(() => {
    setRotation((current) => (current + 90) % 360);
    scrollResetRef.current = 'rotate';
  }, []);

  const commitJump = useCallback(
    (raw: string) => {
      const parsed = Number.parseInt(raw, 10);
      if (!Number.isFinite(parsed)) {
        setJumpValue(String(pageRef.current));
        return;
      }
      goToPage(parsed);
    },
    [goToPage],
  );

  const retry = useCallback(() => {
    setProblem(null);
    setZoomIndex(DEFAULT_ZOOM_INDEX);
    setRotation(0);
    setAttempt((current) => current + 1);
  }, []);

  useEffect(() => {
    if (!ready) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (target instanceof HTMLElement) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) {
          return;
        }
        // When the scroll region has keyboard focus, arrows and PageUp/PageDown
        // belong to the browser: a page can be taller than the stage. A mouse
        // click that focuses it does not count — there the shortcuts still page.
        if (target === stageRef.current && stageRef.current?.matches(':focus-visible')) return;
      }

      if (flow === 'continuous') {
        const stage = stageRef.current;
        const scrollBy = (delta: 1 | -1) => {
          if (!stage) return;
          stage.scrollBy({ top: delta * stage.clientHeight * 0.85, behavior: 'smooth' });
        };
        switch (event.key) {
          case 'ArrowUp':
          case 'PageUp':
            event.preventDefault();
            scrollBy(-1);
            break;
          case 'ArrowDown':
          case 'PageDown':
            event.preventDefault();
            scrollBy(1);
            break;
          case 'ArrowLeft':
            event.preventDefault();
            stepPage(-1);
            break;
          case 'ArrowRight':
            event.preventDefault();
            stepPage(1);
            break;
          case 'Home':
            event.preventDefault();
            goToPage(1);
            break;
          case 'End':
            event.preventDefault();
            goToPage(numPagesRef.current);
            break;
          default:
            break;
        }
        return;
      }

      switch (event.key) {
        case 'PageUp':
          event.preventDefault();
          stepPage(-1);
          break;
        case 'PageDown':
          event.preventDefault();
          stepPage(1);
          break;
        case 'ArrowLeft':
          if (direction !== 'horizontal') break;
          event.preventDefault();
          stepPage(-1);
          break;
        case 'ArrowRight':
          if (direction !== 'horizontal') break;
          event.preventDefault();
          stepPage(1);
          break;
        case 'ArrowUp':
          if (direction !== 'vertical') break;
          event.preventDefault();
          stepPage(-1);
          break;
        case 'ArrowDown':
          if (direction !== 'vertical') break;
          event.preventDefault();
          stepPage(1);
          break;
        case 'Home':
          event.preventDefault();
          goToPage(1);
          break;
        case 'End':
          event.preventDefault();
          goToPage(numPagesRef.current);
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [ready, flow, direction, stepPage, goToPage]);

  // A finger drag both follows the page and turns it. The browser is told the
  // gesture axis belongs to the reader (CSS touch-action), so pointermove is
  // not cancelled by a native scroll before the finger lifts.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || flow !== 'fixed') return;

    let start: { x: number; y: number; at: number; id: number } | null = null;
    let slideTimer: number | null = null;

    const resetFrame = (): void => {
      const node = pageFrameRef.current;
      if (!node) return;
      node.style.transition = '';
      node.style.transform = '';
      node.style.opacity = '';
      node.style.willChange = '';
    };

    const snapBack = (): void => {
      const node = pageFrameRef.current;
      if (!node || slideRef.current) return;
      node.style.transition =
        'transform 160ms cubic-bezier(0.2, 0.8, 0.2, 1), opacity 160ms ease-out';
      node.style.transform = 'translate3d(0, 0, 0)';
      node.style.opacity = '1';
      slideTimer = window.setTimeout(() => {
        slideTimer = null;
        if (!slideRef.current) resetFrame();
      }, 180);
    };

    const onPointerDown = (event: PointerEvent): void => {
      if (!isTouchPointer(event)) return;
      if (isSwipeBlocker(event.target)) return;
      if (slideRef.current) return;
      start = {
        x: event.clientX,
        y: event.clientY,
        at: typeof performance !== 'undefined' ? performance.now() : Date.now(),
        id: event.pointerId,
      };
      const node = pageFrameRef.current;
      if (node) {
        node.style.transition = 'none';
        node.style.willChange = 'transform, opacity';
      }
    };

    const onPointerMove = (event: PointerEvent): void => {
      if (!start || start.id !== event.pointerId) return;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      const primary = direction === 'horizontal' ? dx : dy;
      const secondary = direction === 'horizontal' ? dy : dx;
      if (Math.abs(primary) < 10 || Math.abs(primary) < Math.abs(secondary)) return;
      const node = pageFrameRef.current;
      if (!node) return;
      const axis = direction === 'horizontal' ? 'X' : 'Y';
      const extent = direction === 'horizontal' ? stage.clientWidth : stage.clientHeight;
      const ratio = Math.min(1, Math.abs(primary) / Math.max(1, extent));
      node.style.transform = `translate${axis}(${primary * 0.55}px)`;
      node.style.opacity = String(Math.max(0.6, 1 - ratio * 0.35));
    };

    const onPointerUp = (event: PointerEvent): void => {
      const gesture = start;
      start = null;
      if (!gesture || gesture.id !== event.pointerId) return;
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const turn = swipeDirection(
        event.clientX - gesture.x,
        event.clientY - gesture.y,
        now - gesture.at,
        direction,
      );
      if (turn === null) {
        snapBack();
        return;
      }
      const forward = turn === 1;
      if ((forward && !canGoForward) || (!forward && !canGoBack)) {
        snapBack();
        return;
      }

      const axis = direction === 'horizontal' ? 'X' : 'Y';
      const out = forward ? -1 : 1;
      const node = pageFrameRef.current;
      if (!node) {
        stepPage(turn);
        return;
      }

      // Slide the old sheet out, put the incoming one just off the opposite
      // edge, then let `finishSlideIn` run when the canvas has the new page.
      node.style.transition = 'transform 150ms ease-in, opacity 150ms ease-in';
      node.style.transform = `translate${axis}(${out * 100}%)`;
      node.style.opacity = '0';
      slideRef.current = { axis };
      if (slideTimer !== null) window.clearTimeout(slideTimer);
      slideTimer = window.setTimeout(() => {
        slideTimer = null;
        stepPage(turn);
        const incoming = pageFrameRef.current;
        if (!incoming) {
          slideRef.current = null;
          return;
        }
        incoming.style.transition = 'none';
        incoming.style.transform = `translate${axis}(${-out * 100}%)`;
        incoming.style.opacity = '0';
      }, 150);
    };

    const onPointerCancel = (): void => {
      start = null;
      snapBack();
    };

    stage.addEventListener('pointerdown', onPointerDown, { passive: true });
    stage.addEventListener('pointermove', onPointerMove, { passive: true });
    stage.addEventListener('pointerup', onPointerUp, { passive: true });
    stage.addEventListener('pointercancel', onPointerCancel, { passive: true });
    return () => {
      if (slideTimer !== null) window.clearTimeout(slideTimer);
      slideRef.current = null;
      resetFrame();
      stage.removeEventListener('pointerdown', onPointerDown);
      stage.removeEventListener('pointermove', onPointerMove);
      stage.removeEventListener('pointerup', onPointerUp);
      stage.removeEventListener('pointercancel', onPointerCancel);
    };
  }, [ready, flow, direction, stepPage, canGoBack, canGoForward]);

  // Phase 9's bookmark panel cannot use ReaderHandle for a PDF, so it dispatches
  // this window event instead. Name and payload are frozen:
  //
  //   window.dispatchEvent(new CustomEvent('rr:go-to-page', { detail: { page } }))
  //
  // It is registered only while this island is actually showing a PDF, so the
  // EPUB reader (mounted beside it) never sees a competing PDF listener, and a
  // bookmark click while an EPUB is open cannot move a hidden PDF.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!book || book.kind !== 'pdf' || phase !== 'ready') return;

    const onGoToPage = (event: Event) => {
      const detail = (event as CustomEvent<{ page?: unknown }>).detail;
      const requested = detail?.page;
      if (typeof requested !== 'number' || !Number.isFinite(requested)) return;

      const total = numPagesRef.current;
      if (total < 1) return;

      // Same code path as the toolbar jump input: goToPage owns the state
      // change, the render, the scroll reset after paint and the debounced
      // progress write. The clamp here is the event contract's guarantee.
      goToPage(Math.min(total, Math.max(1, Math.round(requested))));

      // The caller owns the bookmark panel. The reader only reveals itself.
      const canvas = canvasRef.current;
      if (canvas && typeof canvas.scrollIntoView === 'function') {
        canvas.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    };

    window.addEventListener('rr:go-to-page', onGoToPage);
    return () => window.removeEventListener('rr:go-to-page', onGoToPage);
  }, [book, phase, goToPage]);

  /* ---------------------------------------------------------------- */
  /* Render                                                            */
  /* ---------------------------------------------------------------- */
  if (phase === 'resolving' || phase === 'foreign') return null;

  const chromeTitle = book?.title || t('pdf.document');
  const progress = numPages > 0 ? Math.min(1, Math.max(0, displayStart / numPages)) : 0;
  const showOpening =
    !problem && (phase === 'opening' || (fixed && paintedPage === null));
  const pageText = ready
    ? displayEnd > displayStart
      ? t('pdf.pageRangeOf', { from: displayStart, to: displayEnd, total: numPages })
      : t('pdf.pageOf', { page: displayStart, total: numPages })
    : phase === 'error'
      ? t('pdf.couldNotOpen')
      : t('pdf.openingShort');
  const canvasLabel =
    paintedPage === null
      ? t('pdf.pageRegion')
      : displayEnd > displayStart
        ? t('pdf.canvasRangeLabel', {
            from: displayStart,
            to: displayEnd,
            total: numPages,
          })
        : t('pdf.canvasLabel', { page: displayStart, total: numPages });
  // The desktop dock's settings button. The appearance panel is another
  // island; click its existing trigger rather than mounting a second copy.
  const openAppearance = () => {
    if (typeof document === 'undefined') return;
    document.querySelector<HTMLElement>('.appearance__trigger')?.click();
  };

  return (
    <section
      className="pdf-reader"
      data-dim={dim ? 'true' : 'false'}
      data-fit={fixed ? effectiveFit : 'continuous'}
      data-flow={flow}
      data-direction={direction}
      data-spread={spread}
      style={{ '--rr-progress': progress } as CSSProperties}
      aria-label={t('pdf.readerLabel', { title: chromeTitle })}
    >
      <header className="pdf-bar">
        <div className="pdf-bar__head">
          <a className="pdf-btn pdf-bar__back" href="/" aria-label={t('pdf.backToLibrary')}>
            <span aria-hidden="true">‹</span>
          </a>

          <div className="pdf-bar__title">
            <span className="pdf-bar__book" title={chromeTitle}>
              {chromeTitle}
            </span>
            <span className="pdf-bar__page">
              {ready
                ? pageText
                : phase === 'error'
                  ? t('pdf.couldNotOpen')
                  : t('pdf.openingShort')}
            </span>
          </div>

          <div className="pdf-bar__group" role="group" aria-label={t('pdf.view')}>
            <button
              type="button"
              className="pdf-btn"
              onClick={() => changeZoom(-1)}
              disabled={!ready || zoomIndex === 0}
              aria-label={t('pdf.zoomOut')}
              title={t('pdf.zoomOut')}
            >
              <MinusIcon />
            </button>
            <button
              type="button"
              className="pdf-btn pdf-btn--pct"
              onClick={resetZoom}
              disabled={!ready}
              aria-label={t('pdf.zoomPercentAria', {
                percent: Math.round(ZOOM_STEPS[zoomIndex] * 100),
              })}
              title={t('pdf.resetZoom')}
            >
              {Math.round(ZOOM_STEPS[zoomIndex] * 100)}%
            </button>
            <button
              type="button"
              className="pdf-btn"
              onClick={() => changeZoom(1)}
              disabled={!ready || zoomIndex === ZOOM_STEPS.length - 1}
              aria-label={t('pdf.zoomIn')}
              title={t('pdf.zoomIn')}
            >
              <PlusIcon />
            </button>
            <button
              type="button"
              className="pdf-btn"
              onClick={rotatePage}
              disabled={!ready}
              aria-label={t('pdf.rotate')}
              title={t('pdf.rotateTitle', { degrees: rotation })}
            >
              <RotateIcon />
            </button>
            <button
              type="button"
              className="pdf-btn"
              onClick={() => setDimOverride(!dim)}
              aria-pressed={dim}
              aria-label={t('pdf.dimPage')}
              title={dim ? t('pdf.dimmingOn') : t('pdf.dimmingOff')}
            >
              <MoonIcon />
            </button>
            {objectUrl ? (
              <a
                className="pdf-btn"
                href={objectUrl}
                download={downloadName}
                aria-label={t('pdf.downloadOriginalAria')}
                title={t('pdf.downloadOriginal')}
              >
                <DownloadIcon />
              </a>
            ) : null}
          </div>

          <button
            type="button"
            className="pdf-btn pdf-bar__settings"
            data-appearance-handoff
            onClick={openAppearance}
            aria-label={t('pdf.readingSettings')}
            aria-haspopup="dialog"
            title={t('pdf.settingsTitle')}
          >
            <span aria-hidden="true">Aa</span>
          </button>
        </div>

        {fixed && direction === 'horizontal' ? (
          <div className="pdf-bar__fit" role="group" aria-label={t('pdf.pageFit')}>
            <span className="pdf-bar__fit-label" aria-hidden="true">
              {t('pdf.fit')}
            </span>
            {PDF_FIT_MODES.map((mode) => {
              const label =
                mode === 'page'
                  ? t('pdf.fitPage')
                  : mode === 'width'
                    ? t('pdf.fitWidth')
                    : t('pdf.fitFill');
              const hint =
                mode === 'page'
                  ? t('pdf.fitPageHint')
                  : mode === 'width'
                    ? t('pdf.fitWidthHint')
                    : t('pdf.fitFillHint');
              return (
                <button
                  key={mode}
                  type="button"
                  className="pdf-btn pdf-btn--fit"
                  onClick={() => chooseFit(mode)}
                  disabled={!ready}
                  aria-pressed={effectiveFit === mode}
                  aria-label={hint}
                  title={hint}
                >
                  {label}
                </button>
              );
            })}
          </div>
        ) : fixed ? (
          <p className="pdf-bar__fit-note">{t('pdf.verticalFitNote')}</p>
        ) : (
          <p className="pdf-bar__fit-note">{t('pdf.continuousScrollNote')}</p>
        )}

        <div className="pdf-bar__foot">
          <div className="pdf-bar__group" role="group" aria-label={t('pdf.pageNavigation')}>
            <button
              type="button"
              className="pdf-btn pdf-btn--nav"
              onClick={() => stepPage(-1)}
              disabled={!canGoBack}
              aria-label={t('pdf.previousPage')}
              title={t('pdf.previousPageKey')}
            >
              ‹
            </button>

            <form
              className="pdf-jump"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                commitJump(jumpValue);
              }}
            >
              <label className="visually-hidden" htmlFor="pdf-page-input">
                {t('pdf.goToPage')}
              </label>
              <input
                id="pdf-page-input"
                className="pdf-jump__input"
                value={jumpValue}
                onChange={(event) => setJumpValue(event.target.value)}
                onFocus={(event) => event.currentTarget.select()}
                onBlur={() => commitJump(jumpValue)}
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="off"
                spellCheck={false}
                disabled={!ready}
                aria-label={
                  numPages > 0
                    ? t('pdf.pageNumberRange', { total: numPages })
                    : t('pdf.pageNumber')
                }
              />
              <span className="pdf-jump__total">
                {numPages > 0 ? t('pdf.of', { total: numPages }) : t('pdf.ofEmpty')}
              </span>
            </form>

            <button
              type="button"
              className="pdf-btn pdf-btn--nav"
              onClick={() => stepPage(1)}
              disabled={!canGoForward}
              aria-label={t('pdf.nextPage')}
              title={t('pdf.nextPageKey')}
            >
              ›
            </button>
          </div>

          <p className="pdf-notice">{t('pdf.fixedLayoutNotice')}</p>
        </div>
      </header>

      {problem ? (
        <PdfProblemCard
          problem={problem}
          onRetry={retry}
          downloadUrl={objectUrl}
          downloadName={downloadName}
        />
      ) : (
        <div className="pdf-frame">
          <div
            className="pdf-stage"
            ref={stageRef}
            role="region"
            aria-label={t('pdf.pageRegion')}
            aria-busy={showOpening || (fixed && rendering)}
            data-flow={flow}
            data-direction={direction}
            data-spread={spread}
            tabIndex={0}
          >
            {fixed ? (
              <div className="pdf-stage__inner">
                <div className="pdf-page" ref={pageFrameRef}>
                  <canvas
                    ref={canvasRef}
                    className={`pdf-page__canvas${dim ? ' pdf-page__canvas--dim' : ''}`}
                    role="img"
                    aria-label={canvasLabel}
                  />
                  <EdgeTap
                    side="prev"
                    label={t('pdf.previousPage')}
                    disabled={!canGoBack}
                    onTap={() => stepPage(-1)}
                  />
                  <EdgeTap
                    side="next"
                    label={t('pdf.nextPage')}
                    disabled={!canGoForward}
                    onTap={() => stepPage(1)}
                  />
                </div>
              </div>
            ) : doc ? (
              <PdfContinuous
                doc={doc}
                total={numPages}
                startPage={displayStart}
                spread={spread}
                zoomIndex={zoomIndex}
                rotation={rotation}
                dim={dim}
                stageRef={stageRef}
                stageWidth={stageWidth}
                onCurrentPage={handleCurrentPage}
                scrollRequest={scrollRequest}
              />
            ) : null}
          </div>

          {fixed && showOpening ? (
            <div className="pdf-frame__state pdf-frame__state--cover">
              <PdfOpeningState />
            </div>
          ) : fixed && rendering ? (
            <div className="pdf-frame__state" aria-hidden="true">
              <span className="pdf-rendering">
                {t('pdf.renderingPage', { page: displayStart })}
              </span>
            </div>
          ) : null}
        </div>
      )}

      <p className="visually-hidden" aria-live="polite">
        {ready ? pageText : ''}
      </p>
    </section>
  );
}
