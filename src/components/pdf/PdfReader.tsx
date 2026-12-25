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
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  PDFPageProxy,
  PageViewport,
  RenderTask,
} from 'pdfjs-dist';

import { useT } from '../../i18n';
import { dispatchSelection } from '../../lib/artifacts/bridge';
import { listHighlights } from '../../lib/artifacts/store';
import type { BookRecord, Note, ReaderHandle, SelectionSnapshot } from '../../lib/contracts';
import type { ComparePaneHandle } from '../../lib/compare/types';
import {
  fractionFromPage,
  pageFromFraction,
  usePublishComparePane,
} from '../../lib/compare/pane';
import { get } from '../../lib/db';
import { resolveBookId } from '../../lib/navigation';
import { loadPdfToc } from '../../lib/pdf/toc';
import { highlightColorToken, rectStyle } from '../../lib/pdf/highlights';
import {
  paintTextLayer,
  watchTextLayerSelection,
  type TextLayerHandle,
} from '../../lib/pdf/text-layer';
import { setActiveSelection } from '../../lib/selection';
import type { ReaderTocEntry } from '../../lib/reader/toc';
import { onArtifactsChanged } from '../chat/bridge/events';
import ReaderBar from '../reader/ReaderBar';
import MvhStatus from '../mvh/MvhStatus';
import { useMvhRecorder } from '../../lib/mvh';
import ReaderLiveRegion from '../reader/ReaderLiveRegion';
import ReaderPageNav from '../reader/ReaderPageNav';
import ReaderTocDrawer from '../reader/ReaderTocDrawer';
import { ReaderProvider } from '../epub/reader-context';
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
import { defaultPdfFit, type PdfFit } from '../../lib/pdf/fit';
import { usePdfFit } from '../../lib/pdf/use-pdf-fit';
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
import {
  isContentsShortcut,
  isSwipeBlocker,
  isTouchPointer,
  pinchZoomStep,
  stageOverflow,
  swipeDirection,
} from '../../lib/reader/gestures';
import { useEdgeTap } from '../../lib/reader/use-edge-tap';
import PdfContinuous, { type PdfOverlayHighlight } from './PdfContinuous';
import { PdfOpeningState, PdfProblemCard } from './PdfMessage';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  MoonIcon,
  RotateIcon,
} from './PdfIcons';
import ReadingScale from '../reader/ReadingScale';
import './pdf-reader.css';

interface Props {
  /** Build-time hint; the real id comes from the address bar via resolveBookId. */
  bookId?: string;
  /** Preloaded record from ReaderWorkspace; skips the internal book lookup. */
  bookRecord?: BookRecord;
  /**
   * `full` (default) is the single-book reader with the global handle and
   * appearance trigger. `compact` is a compare pane with its own header.
   */
  chrome?: 'full' | 'compact';
  /**
   * Keep the full bar inside the reader's own column instead of the shell's
   * top strip. Only the primary compare pane sets it; leaving it undefined
   * keeps today's behaviour.
   */
  dockBar?: boolean;
  /** Compare-only: remove this book from the set. */
  onRemove?: () => void;
}

/**
 * A declared page count is a claim. 10,000 pages is already an implausible
 * book; a file that says two billion is a way to make the reader allocate a
 * page index for every entry before it draws anything.
 */
const MAX_PDF_PAGES = 10_000;

/**
 * Where one page of the current fixed render sits inside the combined canvas.
 * Recomputed on every zoom/rotation/spread render; the stored highlight rects
 * are percentages and never change with it.
 */
interface PdfFixedPageBox {
  page: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Continuous reading scroll amounts, as a fraction of the visible stage.
 * Arrow keys move one comfortable slice so a reader can follow the text line by
 * line; Page keys still move almost a full viewport. Both are measured against
 * the stage height on the press, so a resized window or zoom keeps the movement
 * proportional instead of jumping by a stale pixel count.
 */
const ARROW_SCROLL_RATIO = 0.12;
const PAGE_SCROLL_RATIO = 0.85;
const MIN_SCROLL_STEP_PX = 48;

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

/** Settle with a value or `'timeout'`; never leaves a timer behind. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | 'timeout'> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve('timeout');
    }, ms);
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** The current page's text, the PDF analogue of a reader chapter. */
async function readPageText(doc: PDFDocumentProxy, page: number): Promise<string> {
  const pdfPage = await doc.getPage(page);
  const content = await pdfPage.getTextContent();
  const text = content.items
    .map((item) => ('str' in item && typeof item.str === 'string' ? item.str : ''))
    .join(' ');
  return text.replace(/\s+/g, ' ').trim();
}

interface EdgeTapProps {
  side: 'prev' | 'next';
  label: string;
  disabled: boolean;
  onTap: () => void;
}

/**
 * An invisible tap target over the page edge, for phones. It only turns the
 * page when the finger did not move: a pointerup after a scroll is either
 * cancelled by the browser or fails the distance check, so scrolling a tall
 * page never skips it.
 */
function EdgeTap({ side, label, disabled, onTap }: EdgeTapProps) {
  const tap = useEdgeTap(onTap);

  return (
    <button
      type="button"
      className={`pdf-tap pdf-tap--${side}`}
      aria-label={label}
      disabled={disabled}
      {...tap}
    >
      <span className={`pdf-tap__hint pdf-tap__hint--${side}`} aria-hidden="true">
        {side === 'prev' ? <ChevronLeftIcon /> : <ChevronRightIcon />}
      </span>
    </button>
  );
}

export default function PdfReader({
  bookId = '',
  bookRecord,
  chrome = 'full',
  dockBar,
  onRemove,
}: Props) {
  const { t } = useT();
  const viewPrefs = useViewPrefs();
  const compact = chrome === 'compact';
  const [resolvedId] = useState(() => bookRecord?.id ?? resolveBookId(bookId));

  const [phase, setPhase] = useState<Phase>('resolving');
  const [book, setBook] = useState<BookRecord | null>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [page, setPage] = useState(1);
  const [zoomIndex, setZoomIndex] = useState(DEFAULT_ZOOM_INDEX);
  const [rotation, setRotation] = useState(0);
  const [stageWidth, setStageWidth] = useState(0);
  const [stageHeight, setStageHeight] = useState(0);
  /** The shared fit choice; `null` follows the viewport default. */
  const fitChoice = usePdfFit();
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window === 'undefined' ? 0 : window.innerWidth,
  );
  const [problem, setProblem] = useState<PdfProblem | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [paintedPage, setPaintedPage] = useState<number | null>(null);
  const [rendering, setRendering] = useState(false);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [scrollRequest, setScrollRequest] = useState({ page: 1, token: 0 });
  const [tocEntries, setTocEntries] = useState<ReaderTocEntry[]>([]);
  const [tocOpen, setTocOpen] = useState(false);
  const [highlights, setHighlights] = useState<Note[]>([]);
  const [fixedPageBoxes, setFixedPageBoxes] = useState<PdfFixedPageBox[]>([]);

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
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const textLayersRef = useRef<TextLayerHandle[]>([]);
  const slideRef = useRef<{ axis: 'X' | 'Y' } | null>(null);
  const slideTimerRef = useRef<number | null>(null);
  const loadingTaskRef = useRef<PDFDocumentLoadingTask | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const progressWriterRef = useRef<PdfProgressWriter | null>(null);
  /** A linked jump moves the page but must not write a progress row. */
  const silentPageUntilRef = useRef(0);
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
  // The appearance panel writes the shared fit store directly. Remember the
  // last value so a change there still parks the sheet back at the top.
  const lastFitRef = useRef<PdfFit>(effectiveFit);
  useEffect(() => {
    if (lastFitRef.current === effectiveFit) return;
    lastFitRef.current = effectiveFit;
    scrollResetRef.current = 'page';
  }, [effectiveFit]);
  const safeTotal = Math.max(1, numPages);
  const displayStart = spreadStart(page, safeTotal, spread);
  const displayEnd = spreadEnd(displayStart, safeTotal, spread);
  const ready = phase === 'ready';
  const canGoBack = ready && displayStart > 1;
  const canGoForward = ready && displayEnd < numPages;
  const downloadName = pdfFileName(book?.title ?? 'document');
  /** The stored record id, shared by selection events and the strip. */
  const activeBookId = book?.id || resolvedId;
  const mvh = useMvhRecorder(activeBookId, 'pdf');

  /** The current section is the last outline row at or before the page. */
  const activeTocId = useMemo(() => {
    let active: ReaderTocEntry | null = null;
    for (const entry of tocEntries) {
      if (typeof entry.page !== 'number') continue;
      if (entry.page <= displayStart) active = entry;
      else break;
    }
    return active?.id ?? null;
  }, [displayStart, tocEntries]);

  /**
   * Overlay rows grouped by page. The stored rects are already normalised by the
   * artifact guards; only the page lookup is repeated here so neither reader
   * mode needs to know the `Note` shape.
   */
  const highlightsByPage = useMemo(() => {
    const grouped = new Map<number, PdfOverlayHighlight[]>();
    for (const note of highlights) {
      if (note.kind !== 'highlight') continue;
      if (
        typeof note.page !== 'number' ||
        !Number.isFinite(note.page) ||
        note.page < 1 ||
        !note.rects ||
        note.rects.length === 0
      ) {
        continue;
      }
      const page = Math.floor(note.page);
      const rows = grouped.get(page) ?? [];
      rows.push({
        id: note.id,
        color: note.color ?? 'accent',
        rects: note.rects,
      });
      grouped.set(page, rows);
    }
    return grouped;
  }, [highlights]);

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
    setTocEntries([]);
    setTocOpen(false);
    setRendering(false);
    setStageWidth(0);
    setStageHeight(0);
    setRotation(0);
    setZoomIndex(DEFAULT_ZOOM_INDEX);
    setObjectUrl(null);
    setHighlights([]);
    setFixedPageBoxes([]);
    numPagesRef.current = 0;
    scrollResetRef.current = 'page';
    silentPageUntilRef.current = 0;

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
      let row: BookRecord | undefined = bookRecord;
      if (!row) {
        try {
          row = await get('books', resolvedId);
        } catch (error) {
          // Let the EPUB reader own "the library is unavailable": it is mounted
          // alongside and this island must not show a second copy of that card.
          console.warn('[reading-room] Could not read the PDF record.', error);
          if (!cancelled) setPhase('foreign');
          return;
        }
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
  }, [bookRecord, resolvedId, attempt]);

  /* ---------------------------------------------------------------- */
  /* Contents: pdf.js outline → shared drawer entries                   */
  /* ---------------------------------------------------------------- */
  useEffect(() => {
    if (!doc) {
      setTocEntries([]);
      return;
    }
    let cancelled = false;
    void loadPdfToc(doc)
      .then((entries) => {
        if (!cancelled) setTocEntries(entries);
      })
      .catch(() => {
        if (!cancelled) setTocEntries([]);
      });
    return () => {
      cancelled = true;
    };
  }, [doc]);

  /* ---------------------------------------------------------------- */
  /* Stored highlights: load, then stay in step with the artifact store */
  /* ---------------------------------------------------------------- */
  // The canonical list is IndexedDB. `rr:artifacts-changed` is the existing
  // cross-island event Notes and the selection panel already use; a focus or
  // visibility refresh is the fallback for a delete made in another tab. Zoom,
  // rotation and page turns never reload: they only change the page box.
  useEffect(() => {
    if (!book || book.kind !== 'pdf') {
      setHighlights([]);
      return undefined;
    }

    const bookId = book.id;
    let cancelled = false;
    let loadToken = 0;

    const load = () => {
      const token = ++loadToken;
      void listHighlights(bookId)
        .then((rows) => {
          // Only the newest read may paint; a quick create-then-delete must
          // not let an older response resurrect the removed highlight.
          if (!cancelled && token === loadToken) setHighlights(rows);
        })
        .catch(() => {
          // A locked or unavailable store leaves the overlay empty; the book
          // still reads.
        });
    };

    load();

    const unsubscribe = onArtifactsChanged((detail) => {
      if (detail.bookId && detail.bookId !== bookId) return;
      load();
    });
    const onVisibility = () => {
      if (document.visibilityState === 'visible') load();
    };
    const onFocus = () => load();

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);

    return () => {
      cancelled = true;
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
    };
  }, [book]);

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
    if (performance.now() < silentPageUntilRef.current) {
      // A linked jump updates the view, not this book's stored progress.
      if (phase === 'ready' && numPages > 0) mvh.jump(page / numPages, numPages);
      return;
    }
    if (phase === 'ready' && numPages > 0) {
      progressWriterRef.current?.schedule(page, numPages);
      mvh.report(page / numPages, numPages);
    }
  }, [page, phase, numPages, mvh]);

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
  /* Viewport default for the fit preference                           */
  /* ---------------------------------------------------------------- */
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
    // The old page boxes describe the old page/zoom. Highlights reappear as
    // soon as the new bitmap's boxes are known; stale rects never sit on a
    // different page for a frame.
    setFixedPageBoxes([]);

    // A new page owns a new text layer; the old spans must not linger over the
    // incoming bitmap while it renders.
    for (const layer of textLayersRef.current) layer.cancel();
    textLayersRef.current = [];
    textLayerRef.current?.replaceChildren();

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

      const prepared = pdfPages.map((pdfPage, index) => {
        const pageRotation = (pdfPage.rotate + rotation) % 360;
        return {
          pdfPage,
          pageNumber: pages[index] ?? displayStart,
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
      const textPages: Array<{
        page: PDFPageProxy;
        pageNumber: number;
        viewport: PageViewport;
        left: number;
        top: number;
      }> = [];
      for (const { pdfPage, pageNumber, pageRotation, base } of prepared) {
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
        textPages.push({ page: pdfPage, pageNumber, viewport, left: offsetX, top: offsetY });
        scratchContext.drawImage(
          pageCanvas,
          Math.round(offsetX * outputScale),
          Math.round(offsetY * outputScale),
        );
        offsetX += viewport.width + gap * scale;
      }

      // Same page boxes the text sheets use below. Percentages in the stored
      // rects turn into pixels against these, which is the only thing zoom,
      // rotation and spread changes touch.
      setFixedPageBoxes(
        textPages.map((entry) => ({
          page: entry.pageNumber,
          left: entry.left,
          top: entry.top,
          width: entry.viewport.width,
          height: entry.viewport.height,
        })),
      );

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

      // The bitmap is the page; these sheets are the words on it. Each sheet
      // is positioned at the same offset as its slice of the combined canvas,
      // so a spread selects left page then right page in reading order.
      const textHost = textLayerRef.current;
      if (textHost) {
        for (const entry of textPages) {
          const sheet = document.createElement('div');
          sheet.className = 'textLayer pdf-page__text-sheet';
          sheet.dataset.pdfPage = String(entry.pageNumber);
          sheet.style.left = `${entry.left.toFixed(2)}px`;
          sheet.style.top = `${entry.top.toFixed(2)}px`;
          sheet.style.width = `${entry.viewport.width.toFixed(2)}px`;
          sheet.style.height = `${entry.viewport.height.toFixed(2)}px`;
          textHost.append(sheet);
          void paintTextLayer(entry.page, sheet, entry.viewport)
            .then((layer) => {
              if (cancelled) layer.cancel();
              else textLayersRef.current.push(layer);
            })
            .catch(() => {
              sheet.replaceChildren();
            });
        }
      }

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

      // Measure the sheet that was just laid out and tell CSS who owns a drag.
      // An overflowing sheet pans natively on both axes (with momentum);
      // a fitted one keeps the reader's swipe axis. Continuous never sets it.
      const overflow = stageOverflow(stage, direction);
      stage.dataset.pan = overflow > 1 ? 'both' : '';
    })().catch((error: unknown) => {
      if (cancelled || isRenderingCancelled(error)) return;
      setRendering(false);
      setProblem(describePdfFailure(error));
      setPhase('error');
    });

    return () => {
      cancelled = true;
      setRendering(false);
      for (const layer of textLayersRef.current) layer.cancel();
      textLayersRef.current = [];
      const task = renderTaskRef.current;
      renderTaskRef.current = null;
      cancelRender(task);
    };
  }, [phase, doc, flow, displayStart, spread, zoomIndex, rotation, stageWidth, stageHeight, effectiveFit, finishSlideIn]);

  /* ---------------------------------------------------------------- */
  /* Text selection → the same rr:selection event as EPUB              */
  /* ---------------------------------------------------------------- */
  useEffect(() => {
    if (!fixed || phase !== 'ready') return;
    const host = textLayerRef.current;
    if (!host) return;

    return watchTextLayerSelection(host, {
      page: displayStart,
      onSelect: (selection) => {
        const snapshot: SelectionSnapshot = {
          text: selection.text,
          cfiRange: '',
          chapterLabel: '',
          source: 'pdf',
          bookId: activeBookId,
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
  }, [activeBookId, displayStart, fixed, phase]);

  /* ---------------------------------------------------------------- */
  /* Interaction                                                       */
  /* ---------------------------------------------------------------- */
  const goToPage = useCallback(
    (target: number) => {
      const total = numPagesRef.current;
      if (total < 1) return;
      const next = clampPage(target, total);
      if (next === pageRef.current) {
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

  const goToEntry = useCallback(
    (entry: ReaderTocEntry) => {
      if (typeof entry.page === 'number') goToPage(entry.page);
    },
    [goToPage],
  );

  /**
   * PDFs publish the same frozen `ReaderHandle` as EPUBs. A PDF has pages, not
   * chapters: `getLocation` is the page, `getChapterText` is the current page's
   * text layer, and typography is an honest no-op (the page is a bitmap).
   */
  const handle = useMemo<ReaderHandle>(
    () => ({
      goTo: (location) => {
        if (typeof location?.page === 'number' && Number.isFinite(location.page)) {
          goToPage(location.page);
        }
      },
      getLocation: () => ({ page: pageRef.current }),
      applyAppearance: () => {
        // The PDF page is a bitmap; only dim/zoom apply, and those are reader
        // state, not the shared appearance record.
      },
      getChapterText: async () => {
        if (!doc) return '';
        const result = await withTimeout(readPageText(doc, pageRef.current), 5000);
        return result === 'timeout' ? '' : result;
      },
    }),
    [doc, goToPage],
  );

  /**
   * Compare progress is page / numPages, never a CFI. The page refs are read
   * live so the handle stays valid across renders without re-registering on
   * every page turn.
   */
  const paneHandle = useMemo<ComparePaneHandle>(
    () => ({
      bookId: activeBookId,
      kind: 'pdf',
      getFraction: () => fractionFromPage(pageRef.current, numPagesRef.current),
      goToFraction: async (fraction) => {
        const total = numPagesRef.current;
        if (total < 1) return;
        const next = pageFromFraction(fraction, total);
        if (next === pageRef.current) return;
        silentPageUntilRef.current = performance.now() + 1500;
        goToPage(next);
      },
      getLabel: () => {
        const total = numPagesRef.current;
        return total > 0 ? `${pageRef.current} / ${total}` : '';
      },
      isReady: () => phase === 'ready' && numPagesRef.current > 0,
    }),
    [activeBookId, goToPage, phase],
  );
  usePublishComparePane(paneHandle);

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

  const rotatePage = useCallback(() => {
    setRotation((current) => (current + 90) % 360);
    scrollResetRef.current = 'rotate';
  }, []);

  const retry = useCallback(() => {
    setProblem(null);
    setZoomIndex(DEFAULT_ZOOM_INDEX);
    setRotation(0);
    setAttempt((current) => current + 1);
  }, []);

  useEffect(() => {
    if (!ready) return;
    // A compact compare pane must never steal page turns from the reader the
    // user is actually using. Its own edge taps/swipes still work.
    if (compact) return;

    const onKeyDown = (event: KeyboardEvent) => {
      // The keyboard twin of the Contents button, matching the EPUB reader.
      if (isContentsShortcut(event)) {
        event.preventDefault();
        setTocOpen((current) => !current);
        return;
      }
      if (event.key === 'Escape' && tocOpen) {
        event.preventDefault();
        setTocOpen(false);
        return;
      }
      if (tocOpen) return;

      // The same ladder as the EPUB reader: Ctrl/⌘ +, − and 0 move the page
      // zoom here, where the page is a bitmap, instead of the browser's own
      // page zoom. Plain keys below still page and scroll as before.
      if ((event.ctrlKey || event.metaKey) && !event.altKey) {
        if (event.key === '+' || event.key === '=') {
          event.preventDefault();
          changeZoom(1);
          return;
        }
        if (event.key === '-' || event.key === '_') {
          event.preventDefault();
          changeZoom(-1);
          return;
        }
        if (event.key === '0') {
          event.preventDefault();
          resetZoom();
          return;
        }
      }
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (target instanceof HTMLElement) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) {
          return;
        }
      }

      if (flow === 'continuous') {
        const stage = stageRef.current;
        const scrollBy = (
          ratio: number,
          delta: 1 | -1,
          behavior: ScrollBehavior = 'auto',
        ) => {
          if (!stage) return;
          const step = Math.max(MIN_SCROLL_STEP_PX, stage.clientHeight * ratio);
          stage.scrollBy({ top: delta * step, behavior });
        };
        switch (event.key) {
          case 'ArrowUp':
            event.preventDefault();
            // A measured slice, not most of the viewport: holding the key adds
            // one predictable step at a time instead of stacking smooth jumps.
            scrollBy(ARROW_SCROLL_RATIO, -1);
            break;
          case 'ArrowDown':
            event.preventDefault();
            scrollBy(ARROW_SCROLL_RATIO, 1);
            break;
          case 'PageUp':
            event.preventDefault();
            scrollBy(PAGE_SCROLL_RATIO, -1, 'smooth');
            break;
          case 'PageDown':
            event.preventDefault();
            scrollBy(PAGE_SCROLL_RATIO, 1, 'smooth');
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
  }, [compact, ready, flow, direction, stepPage, goToPage, changeZoom, resetZoom, tocOpen]);

  // One gesture, three possible owners in this order: pinch → zoom the sheet,
  // an overflowing sheet → native pan, otherwise swipe → turn the page. Pinch
  // is owned by these touch handlers because only a non-passive touchmove can
  // claim both fingers; panning is owned by the browser (CSS `touch-action`),
  // which brings momentum and never loses the drag to pointercancel.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || flow !== 'fixed') return;

    let start: { x: number; y: number; at: number; id: number } | null = null;
    let slideTimer: number | null = null;
    // A pinch is touch-owned: two fingers switch the reader into zoom mode and
    // no pointer gesture from that touch may turn the page afterwards.
    let pinching = false;
    let pinchAnchor = 0;

    const resetFrame = (): void => {
      const node = pageFrameRef.current;
      if (!node) return;
      node.style.transition = '';
      node.style.transform = '';
      node.style.opacity = '';
      node.style.willChange = '';
    };

    /** Distance between the first two fingers; 0 when fewer than two are down. */
    const touchDistance = (touches: TouchList): number => {
      const first = touches[0];
      const second = touches[1];
      if (!first || !second) return 0;
      return Math.hypot(second.clientX - first.clientX, second.clientY - first.clientY);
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

    const onTouchStart = (event: TouchEvent): void => {
      if (event.touches.length !== 2) return;
      pinching = true;
      pinchAnchor = touchDistance(event.touches);
      // A pinch is not a swipe: drop the pending gesture and any drag offset.
      start = null;
      if (!slideRef.current) resetFrame();
    };

    const onTouchMove = (event: TouchEvent): void => {
      if (!pinching || event.touches.length < 2) return;
      // Claim the two fingers. Without this non-passive preventDefault the
      // browser scrolls the sheet instead of letting the zoom step run.
      event.preventDefault();
      const distance = touchDistance(event.touches);
      if (pinchAnchor <= 0) {
        pinchAnchor = distance;
        return;
      }
      const step = pinchZoomStep(distance / pinchAnchor);
      if (step === 0) return;
      // Re-anchor after every applied step so the next one needs another
      // full ratio, exactly like two clicks on the +/− controls.
      pinchAnchor = distance;
      changeZoom(step);
    };

    const onTouchEnd = (event: TouchEvent): void => {
      // One finger left: the pinch is over but the remaining finger must not
      // resume the old swipe, so only the anchor is dropped here.
      if (event.touches.length < 2) pinchAnchor = 0;
      // No fingers left: release the gesture and forget the cancelled swipe.
      if (event.touches.length === 0) {
        pinching = false;
        start = null;
      }
    };

    const onPointerDown = (event: PointerEvent): void => {
      if (!isTouchPointer(event)) return;
      // The pinch owns this touch; its touchend clears the flag.
      if (pinching) return;
      if (isSwipeBlocker(event.target, window, '.pdf-tap')) return;
      if (slideRef.current) return;

      // An overflowing sheet is panned natively (see `data-pan`), so a drag is
      // reading the clipped part of the page, never a page turn.
      const overflow = stageOverflow(stage, direction);
      if (overflow > 1) return;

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
      // The pinch owns the gesture until its own touchend clears the flag.
      if (pinching) {
        start = null;
        return;
      }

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
      const forward = turn === 'next';
      if ((forward && !canGoForward) || (!forward && !canGoBack)) {
        snapBack();
        return;
      }

      const axis = direction === 'horizontal' ? 'X' : 'Y';
      const out = forward ? -1 : 1;
      const node = pageFrameRef.current;
      if (!node) {
        stepPage(turn === 'next' ? 1 : -1);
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
        stepPage(turn === 'next' ? 1 : -1);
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
      // A cancel during a pinch is the browser taking the gesture, not a
      // failed swipe: drop the pending gesture without snapping the frame.
      if (pinching) {
        start = null;
        return;
      }

      start = null;
      snapBack();
    };

    stage.addEventListener('pointerdown', onPointerDown, { passive: true });
    stage.addEventListener('pointermove', onPointerMove, { passive: true });
    stage.addEventListener('pointerup', onPointerUp, { passive: true });
    stage.addEventListener('pointercancel', onPointerCancel, { passive: true });
    // Pinch must be claimed before Chrome turns two fingers into a scroll.
    stage.addEventListener('touchstart', onTouchStart, { passive: true });
    stage.addEventListener('touchmove', onTouchMove, { passive: false });
    stage.addEventListener('touchend', onTouchEnd, { passive: true });
    stage.addEventListener('touchcancel', onTouchEnd, { passive: true });
    return () => {
      if (slideTimer !== null) window.clearTimeout(slideTimer);
      slideRef.current = null;
      resetFrame();
      stage.removeEventListener('pointerdown', onPointerDown);
      stage.removeEventListener('pointermove', onPointerMove);
      stage.removeEventListener('pointerup', onPointerUp);
      stage.removeEventListener('pointercancel', onPointerCancel);
      stage.removeEventListener('touchstart', onTouchStart);
      stage.removeEventListener('touchmove', onTouchMove);
      stage.removeEventListener('touchend', onTouchEnd);
      stage.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [ready, flow, direction, stepPage, canGoBack, canGoForward, changeZoom]);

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
    if (compact) return;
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
  }, [book, compact, phase, goToPage]);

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

  const bar = (
    <ReaderBar
      variant="pdf"
      compact={compact}
      dock={dockBar}
      remove={
        compact && onRemove
          ? { label: t('compare.removePane', { title: chromeTitle }), onRemove }
          : undefined
      }
      title={chromeTitle}
      subtitle={pageText}
      ariaLabel={t('pdf.readerLabel', { title: chromeTitle })}
      toc={{ expanded: tocOpen, disabled: !ready, onOpen: () => setTocOpen(true) }}
      onSettings={openAppearance}
      mvh={compact ? undefined : <MvhStatus />}
      scale={
        <ReadingScale
          label={t('appearance.zoom')}
          value={Math.round(ZOOM_STEPS[zoomIndex] * 100)}
          min={Math.round(ZOOM_STEPS[0] * 100)}
          max={Math.round(ZOOM_STEPS[ZOOM_STEPS.length - 1] * 100)}
          step={1}
          unit="%"
          formatValue={(percent) =>
            t('appearance.zoomPercent', { percent: Math.round(percent) })
          }
          presets={ZOOM_STEPS.map((step) => Math.round(step * 100))}
          disabled={!ready}
          decreaseLabel={t('pdf.zoomOut')}
          increaseLabel={t('pdf.zoomIn')}
          onDecrease={() => changeZoom(-1)}
          onIncrease={() => changeZoom(1)}
          onReset={resetZoom}
          resetLabel={t('appearance.resetZoom')}
          onChange={(percent) => {
            // Snap to the shared ladder so every step matches EPUB zoom.
            let nearest = ZOOM_STEPS[0];
            for (const candidate of ZOOM_STEPS) {
              if (Math.abs(candidate * 100 - percent) < Math.abs(nearest * 100 - percent)) {
                nearest = candidate;
              }
            }
            setZoomIndex(ZOOM_STEPS.indexOf(nearest));
            scrollResetRef.current = 'zoom';
          }}
        />
      }
      classes={{
        root: 'pdf-bar',
        start: 'pdf-bar__head',
        tool: 'pdf-btn',
        back: 'pdf-bar__back',
        contents: 'pdf-bar__contents',
        contentsIcon: 'pdf-bar__contents-icon',
        title: 'pdf-bar__title',
        book: 'pdf-bar__book',
        subtitle: 'pdf-bar__page',
        controls: 'pdf-bar__group',
        foot: 'pdf-bar__foot',
        settings: 'pdf-bar__settings',
      }}
      actions={
        <div className="pdf-bar__group" role="group" aria-label={t('pdf.view')}>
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
          <span
            className="pdf-btn pdf-btn--info"
            role="img"
            aria-label={t('pdf.fixedLayoutNotice')}
            title={t('pdf.fixedLayoutNotice')}
          >
            <span aria-hidden="true">ⓘ</span>
          </span>
        </div>
      }
      pageNav={
        <ReaderPageNav
          current={ready ? displayStart : null}
          total={numPages > 0 ? numPages : null}
          percent={progress}
          canPrev={canGoBack}
          canNext={canGoForward}
          disabled={!ready}
          inputId={compact ? `pdf-page-${activeBookId}` : 'pdf-page-input'}
          onPrev={() => stepPage(-1)}
          onNext={() => stepPage(1)}
          onJump={goToPage}
          classes={{
            button: 'pdf-btn pdf-btn--nav',
            form: 'pdf-jump',
            input: 'pdf-jump__input',
            total: 'pdf-jump__total',
            percent: 'pdf-bar__percent',
          }}
        />
      }
    />
  );

  const reader = (
      <section
        className={`pdf-reader${compact ? ' pdf-reader--compact' : ''}`}
      data-dim={dim ? 'true' : 'false'}
      data-fit={fixed ? effectiveFit : 'continuous'}
      data-flow={flow}
      data-direction={direction}
      data-spread={spread}
      style={{ '--rr-progress': progress } as CSSProperties}
      aria-label={t('pdf.readerLabel', { title: chromeTitle })}
    >
      {bar}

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
                  <div className="pdf-highlight-layer" aria-hidden="true">
                    {fixedPageBoxes.map((box) => {
                      const rows = highlightsByPage.get(box.page);
                      if (!rows || rows.length === 0) return null;
                      return (
                        <div
                          key={box.page}
                          className="pdf-highlight-sheet"
                          data-pdf-page={box.page}
                          style={{
                            left: `${box.left.toFixed(2)}px`,
                            top: `${box.top.toFixed(2)}px`,
                            width: `${box.width.toFixed(2)}px`,
                            height: `${box.height.toFixed(2)}px`,
                          }}
                        >
                          {rows.flatMap((highlight) =>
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
                      );
                    })}
                  </div>
                  <div className="pdf-page__text" ref={textLayerRef} />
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
                bookId={activeBookId}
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
                highlightsByPage={highlightsByPage}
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

      <ReaderTocDrawer
        open={tocOpen}
        bookTitle={chromeTitle}
        entries={tocEntries}
        activeId={activeTocId}
        onClose={() => setTocOpen(false)}
        onSelect={goToEntry}
      />

      {compact ? null : (
        <ReaderLiveRegion
          announcement={
            ready
              ? {
                  title: chromeTitle,
                  page: displayStart,
                  percent: Math.round(progress * 100),
                }
              : null
          }
        />
      )}
      </section>
  );

  return compact ? (
    reader
  ) : (
    <ReaderProvider handle={handle}>{reader}</ReaderProvider>
  );
}
