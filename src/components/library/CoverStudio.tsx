/**
 * Cover Studio — the shelf's cover editor.
 *
 * A native modal `<dialog>` with a 600 × 900 canvas preview. Every source
 * (upload, link, Open Library, PDF first page and generated art) converges on
 * the same editor and save path.
 *
 * Memory contract: at most one decoded source is alive. It is closed on
 * replace, on a source switch, when the dialog closes and on unmount; every
 * in-flight link/image request and every Open Library search is aborted at the
 * same points.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type {
  ChangeEvent,
  DragEvent as ReactDragEvent,
  FormEvent,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from 'react';
import {
  COVER_HEIGHT,
  COVER_WIDTH,
  CoverError,
  DEFAULT_COVER_ADJUSTMENTS,
  DEFAULT_COVER_TRANSFORM,
  OPEN_LIBRARY_COVER_BASE,
  clampTransform,
  coverWarnings,
  decodeCoverBlob,
  drawCoverToCanvas,
  fetchCoverBlob,
  parseCoverUrl,
  renderCover,
  renderGeneratedCover,
  renderPdfFirstPage,
  searchOpenLibrary,
  type CoverAdjustments,
  type CoverCandidate,
  type CoverErrorCode,
  type CoverImageInfo,
  type CoverRotation,
  type CoverSourceKind,
  type CoverTransform,
  type CoverWarning,
  type DecodedCoverImage,
} from '../../lib/cover';
import type { BookRecord } from '../../lib/contracts';
import { updateBookCover, type ShelfEntry } from '../../lib/storage';
import { useT, type MessageKey, type Vars } from '../../i18n';
import './cover-studio.css';

interface CoverStudioProps {
  entry: ShelfEntry | null;
  onClose: () => void;
  onSaved: (book: BookRecord) => void;
}

interface EditorError {
  key: MessageKey;
  vars?: Vars;
}

interface AdjustmentField {
  key: keyof CoverAdjustments;
  label: MessageKey;
  min: number;
  max: number;
}

interface DragState {
  pointerId: number;
  startX: number;
  startY: number;
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
}

const ACCEPTED_TYPES = 'image/jpeg,image/png,image/webp,image/avif,image/gif';
const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const ROTATIONS: readonly CoverRotation[] = [0, 90, 180, 270];

/** `pdf-page` only appears for PDF entries; see `visibleTabs` below. */
const SOURCE_TABS: readonly CoverSourceKind[] = [
  'upload',
  'url',
  'openlibrary',
  'pdf-page',
  'generated',
];

const SOURCE_LABEL: Record<CoverSourceKind, MessageKey> = {
  upload: 'cover.sourceUpload',
  url: 'cover.sourceLink',
  openlibrary: 'cover.online',
  'pdf-page': 'cover.firstPage',
  generated: 'cover.generate',
};

const ADJUSTMENT_FIELDS: readonly AdjustmentField[] = [
  { key: 'brightness', label: 'cover.brightness', min: -100, max: 100 },
  { key: 'contrast', label: 'cover.contrast', min: -100, max: 100 },
  { key: 'saturation', label: 'cover.saturation', min: -100, max: 100 },
  { key: 'highlights', label: 'cover.highlights', min: -100, max: 100 },
  { key: 'shadows', label: 'cover.shadows', min: -100, max: 100 },
  { key: 'sharpen', label: 'cover.sharpen', min: 0, max: 100 },
  { key: 'vignette', label: 'cover.vignette', min: 0, max: 100 },
];

const WARNING_KEYS: Record<CoverWarning, MessageKey> = {
  'low-resolution': 'cover.warningLowRes',
  'very-wide': 'cover.warningWide',
  'very-tall': 'cover.warningTall',
};

/** Every engine code must have a message; TypeScript enforces completeness. */
const ERROR_KEYS: Record<CoverErrorCode, MessageKey> = {
  'url-empty': 'cover.errorUrlEmpty',
  'url-invalid': 'cover.errorUrlInvalid',
  'url-scheme': 'cover.errorUrlScheme',
  'url-credentials': 'cover.errorUrlCredentials',
  'url-insecure': 'cover.errorUrlInsecure',
  'fetch-network': 'cover.errorNetwork',
  'fetch-status': 'cover.errorStatus',
  'fetch-timeout': 'cover.errorTimeout',
  'not-image': 'cover.errorNotImage',
  svg: 'cover.errorSvg',
  'source-too-large': 'cover.errorTooLarge',
  'too-many-pixels': 'cover.errorPixels',
  'decode-failed': 'cover.errorDecode',
  'canvas-unavailable': 'cover.errorCanvas',
  'pdf-failed': 'cover.errorPdf',
  'lookup-failed': 'cover.errorLookup',
  'lookup-empty': 'cover.errorEmptyLookup',
  'save-failed': 'cover.errorSave',
};

function describeCoverError(error: unknown, fallback: MessageKey): EditorError {
  if (error instanceof CoverError) {
    return { key: ERROR_KEYS[error.code], vars: error.vars };
  }
  return { key: fallback };
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

function formatSigned(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

/**
 * The one remote `<img>` the studio may render. The URL is used only when it
 * starts with the Open Library cover base (the engine builds it from an
 * integer id), and a failed thumbnail collapses to a placeholder instead of
 * leaving a broken image icon.
 */
function CandidateThumbnail({ candidate }: { candidate: CoverCandidate }) {
  const [failed, setFailed] = useState(false);
  const [src, setSrc] = useState<string | null>(null);

  // The app's CSP is `img-src 'self' blob: data:`, deliberately local-only.
  // The Open Library thumbnail is therefore fetched through the same validating
  // pipeline as the selected cover and rendered from a short-lived blob URL;
  // the remote URL never reaches an <img src>. A blocked/failed cover falls
  // back to the placeholder, never a broken image.
  useEffect(() => {
    if (!candidate.coverUrl.startsWith(OPEN_LIBRARY_COVER_BASE)) {
      setFailed(true);
      return undefined;
    }

    const controller = new AbortController();
    let objectUrl: string | null = null;
    let cancelled = false;
    setSrc(null);
    setFailed(false);

    void (async () => {
      try {
        const url = parseCoverUrl(candidate.coverUrl, window.isSecureContext);
        const blob = await fetchCoverBlob(url, { signal: controller.signal });
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      } catch {
        if (!cancelled && !controller.signal.aborted) setFailed(true);
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [candidate.coverUrl]);

  if (!src || failed) {
    return (
      <span className="cover-studio__thumb cover-studio__thumb--empty" aria-hidden="true" />
    );
  }

  return (
    <span className="cover-studio__thumb">
      <img
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
      />
    </span>
  );
}

export default function CoverStudio({ entry, onClose, onSaved }: CoverStudioProps) {
  const { t } = useT();
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const open = entry !== null;

  const [source, setSource] = useState<CoverSourceKind>('upload');
  const [transform, setTransformState] = useState<CoverTransform>(DEFAULT_COVER_TRANSFORM);
  const [adjustments, setAdjustmentsState] = useState<CoverAdjustments>(
    DEFAULT_COVER_ADJUSTMENTS,
  );
  const [imageInfo, setImageInfo] = useState<CoverImageInfo | null>(null);
  const [imageName, setImageName] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<CoverWarning[]>([]);
  const [error, setError] = useState<EditorError | null>(null);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dropActive, setDropActive] = useState(false);
  const [lookupQuery, setLookupQuery] = useState('');
  const [lookupResults, setLookupResults] = useState<CoverCandidate[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [seed, setSeed] = useState(0);
  const [activeCandidateId, setActiveCandidateId] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDialogElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageRef = useRef<DecodedCoverImage | null>(null);
  const sourceBlobRef = useRef<Blob | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const frameRef = useRef<number | null>(null);
  const loadSeq = useRef(0);
  const lookupSeq = useRef(0);
  const lookupDirtyRef = useRef(false);
  const tabRefs = useRef(new Map<CoverSourceKind, HTMLButtonElement>());
  const transformRef = useRef<CoverTransform>(DEFAULT_COVER_TRANSFORM);
  const adjustmentsRef = useRef<CoverAdjustments>(DEFAULT_COVER_ADJUSTMENTS);

  /* ---------------------------------------------------------------- */
  /* Transform and adjustments                                         */
  /* ---------------------------------------------------------------- */

  const commitTransform = useCallback((next: CoverTransform) => {
    const info = imageRef.current?.info;
    const clamped = info
      ? clampTransform(next, info.width, info.height, COVER_WIDTH, COVER_HEIGHT)
      : next;
    const current = transformRef.current;
    if (
      current.rotation === clamped.rotation &&
      current.zoom === clamped.zoom &&
      current.offsetX === clamped.offsetX &&
      current.offsetY === clamped.offsetY
    ) {
      return;
    }
    transformRef.current = clamped;
    setTransformState(clamped);
  }, []);

  const setAdjustment = useCallback((key: keyof CoverAdjustments, value: number) => {
    const next = { ...adjustmentsRef.current, [key]: value };
    adjustmentsRef.current = next;
    setAdjustmentsState(next);
  }, []);

  const resetValues = useCallback(() => {
    transformRef.current = DEFAULT_COVER_TRANSFORM;
    adjustmentsRef.current = DEFAULT_COVER_ADJUSTMENTS;
    setTransformState(DEFAULT_COVER_TRANSFORM);
    setAdjustmentsState(DEFAULT_COVER_ADJUSTMENTS);
  }, []);

  /* ---------------------------------------------------------------- */
  /* Memory                                                            */
  /* ---------------------------------------------------------------- */

  const discardImage = useCallback(() => {
    if (frameRef.current !== null) {
      window.cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
    imageRef.current?.close();
    imageRef.current = null;
    sourceBlobRef.current = null;
    abortRef.current?.abort();
    abortRef.current = null;
    searchAbortRef.current?.abort();
    searchAbortRef.current = null;
    loadSeq.current += 1;
    lookupSeq.current += 1;
    transformRef.current = DEFAULT_COVER_TRANSFORM;
    adjustmentsRef.current = DEFAULT_COVER_ADJUSTMENTS;
    setTransformState(DEFAULT_COVER_TRANSFORM);
    setAdjustmentsState(DEFAULT_COVER_ADJUSTMENTS);
    setImageInfo(null);
    setImageName(null);
    setWarnings([]);
    setError(null);
    setBusy(false);
    setDropActive(false);
    setSearching(false);
    setGenerating(false);
    setActiveCandidateId(null);
  }, []);

  const resetEditor = useCallback(() => {
    discardImage();
    setSource('upload');
    setUrl('');
    setSaving(false);
    setLookupQuery('');
    setLookupResults(null);
    setSeed(0);
    lookupDirtyRef.current = false;
  }, [discardImage]);

  const bookKind = entry?.book.kind;
  const visibleTabs = useMemo(
    () => SOURCE_TABS.filter((tab) => tab !== 'pdf-page' || bookKind === 'pdf'),
    [bookKind],
  );

  // A different book, or closing (`null`), starts from a clean editor.
  const bookId = entry?.book.id ?? null;
  useEffect(() => {
    resetEditor();
  }, [bookId, resetEditor]);

  useEffect(
    () => () => {
      if (frameRef.current !== null) window.cancelAnimationFrame(frameRef.current);
      // Invalidate a decode that resolves after unmount so it closes itself
      // instead of outliving its only owner.
      loadSeq.current += 1;
      lookupSeq.current += 1;
      imageRef.current?.close();
      abortRef.current?.abort();
      searchAbortRef.current?.abort();
    },
    [],
  );

  // Prefill the Open Library query the first time the tab opens and whenever
  // the entry changes, but never overwrite text the user has typed.
  const bookTitle = entry?.book.title ?? '';
  const bookAuthor = entry?.book.author ?? '';
  useEffect(() => {
    if (source !== 'openlibrary' || !bookTitle || lookupDirtyRef.current) return;
    setLookupQuery(`${bookTitle} ${bookAuthor}`.trim());
  }, [source, bookTitle, bookAuthor]);

  /* ---------------------------------------------------------------- */
  /* Dialog lifecycle                                                  */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (entry && !dialog.open) {
      try {
        dialog.showModal();
      } catch {
        // A second request before the browser settled: already open.
      }
    } else if (!entry && dialog.open) {
      dialog.close();
    }
  }, [entry]);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  const closeNow = useCallback(() => {
    const dialog = dialogRef.current;
    if (dialog?.open) dialog.close();
    onClose();
  }, [onClose]);

  const requestClose = useCallback(() => {
    if (saving) return;
    closeNow();
  }, [closeNow, saving]);

  /* ---------------------------------------------------------------- */
  /* Preview drawing                                                   */
  /* ---------------------------------------------------------------- */

  const scheduleDraw = useCallback(() => {
    if (frameRef.current !== null) return;
    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = null;
      const canvas = canvasRef.current;
      const image = imageRef.current;
      if (!canvas || !image) return;
      try {
        drawCoverToCanvas(canvas, image, transformRef.current, adjustmentsRef.current);
      } catch (drawError) {
        setError(describeCoverError(drawError, 'cover.errorCanvas'));
      }
    });
  }, []);

  useEffect(() => {
    scheduleDraw();
  }, [imageInfo, transform, adjustments, scheduleDraw]);

  // React attaches `wheel` passively at the root, so `preventDefault` needs a
  // native non-passive listener on the canvas itself.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !open) return;

    const onWheel = (event: WheelEvent) => {
      if (!imageRef.current) return;
      event.preventDefault();
      const factor = Math.exp(-event.deltaY * 0.0015);
      const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, transformRef.current.zoom * factor));
      commitTransform({ ...transformRef.current, zoom });
    };

    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [open, commitTransform]);

  /* ---------------------------------------------------------------- */
  /* Pointer pan                                                       */
  /* ---------------------------------------------------------------- */

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!imageRef.current || event.button !== 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;

    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      offsetX: transformRef.current.offsetX,
      offsetY: transformRef.current.offsetY,
      width: rect.width,
      height: rect.height,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = (event.clientX - drag.startX) / drag.width;
    const dy = (event.clientY - drag.startY) / drag.height;
    commitTransform({
      ...transformRef.current,
      offsetX: drag.offsetX + dx,
      offsetY: drag.offsetY + dy,
    });
  };

  const endDrag = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const rotate = () => {
    const index = ROTATIONS.indexOf(transformRef.current.rotation);
    commitTransform({
      ...transformRef.current,
      rotation: ROTATIONS[(index + 1) % ROTATIONS.length],
    });
  };

  /* ---------------------------------------------------------------- */
  /* Sources                                                           */
  /* ---------------------------------------------------------------- */

  const adoptImage = useCallback(
    (decoded: DecodedCoverImage, blob: Blob, name: string | null) => {
      imageRef.current?.close();
      imageRef.current = decoded;
      sourceBlobRef.current = blob;
      setImageInfo(decoded.info);
      setImageName(name);
      setWarnings(coverWarnings(decoded.info.width, decoded.info.height));
      transformRef.current = DEFAULT_COVER_TRANSFORM;
      adjustmentsRef.current = DEFAULT_COVER_ADJUSTMENTS;
      setTransformState(DEFAULT_COVER_TRANSFORM);
      setAdjustmentsState(DEFAULT_COVER_ADJUSTMENTS);
      setActiveCandidateId(null);
      setError(null);
    },
    [],
  );

  const acceptFile = useCallback(
    async (file: File) => {
      if (saving || generating) return;
      abortRef.current?.abort();
      abortRef.current = null;
      const seq = loadSeq.current + 1;
      loadSeq.current = seq;
      setBusy(true);
      setError(null);

      try {
        const decoded = await decodeCoverBlob(file);
        if (seq !== loadSeq.current) {
          decoded.close();
          return;
        }
        adoptImage(decoded, file, file.name);
      } catch (decodeError) {
        if (seq === loadSeq.current) {
          setError(describeCoverError(decodeError, 'cover.errorDecode'));
        }
      } finally {
        if (seq === loadSeq.current) setBusy(false);
      }
    },
    [adoptImage, generating, saving],
  );

  const selectingSource = useCallback(
    (next: CoverSourceKind) => {
      if (next === source) return;
      if (next === 'generated') setSeed(0);
      discardImage();
      setSource(next);
    },
    [discardImage, source],
  );

  const openFilePicker = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) void acceptFile(file);
  };

  const swallowDrag = (event: ReactDragEvent<HTMLElement>) => {
    // The shelf imports any file dropped on the page; a cover drop must never
    // reach that handler.
    event.preventDefault();
    event.stopPropagation();
  };

  const handleDrop = (event: ReactDragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setDropActive(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) void acceptFile(file);
  };

  const handleDragOver = (event: ReactDragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    setDropActive(true);
  };

  const handleDragLeave = (event: ReactDragEvent<HTMLElement>) => {
    event.stopPropagation();
    setDropActive(false);
  };

  const loadFromUrl = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || saving || generating) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = loadSeq.current + 1;
    loadSeq.current = seq;
    setBusy(true);
    setError(null);

    try {
      const parsed = parseCoverUrl(url, window.isSecureContext);
      const blob = await fetchCoverBlob(parsed, { signal: controller.signal });
      const decoded = await decodeCoverBlob(blob);
      if (controller.signal.aborted || seq !== loadSeq.current) {
        decoded.close();
        return;
      }
      adoptImage(decoded, blob, null);
    } catch (loadError) {
      if (controller.signal.aborted || seq !== loadSeq.current || isAbortError(loadError)) {
        return;
      }
      setError(describeCoverError(loadError, 'cover.errorNetwork'));
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setBusy(false);
      }
    }
  };

  const runLookup = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;

    const query = lookupQuery.trim();
    if (!query) {
      // Explicit client-side rejection: an empty query never reaches the API.
      // It still supersedes any search that is already in flight.
      searchAbortRef.current?.abort();
      searchAbortRef.current = null;
      lookupSeq.current += 1;
      setSearching(false);
      setError({ key: 'cover.errorEmptyLookup' });
      return;
    }

    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;
    const seq = lookupSeq.current + 1;
    lookupSeq.current = seq;
    setSearching(true);
    setError(null);

    try {
      const results = await searchOpenLibrary(query, { signal: controller.signal });
      if (controller.signal.aborted || seq !== lookupSeq.current) return;
      setLookupResults(results);
    } catch (lookupError) {
      if (controller.signal.aborted || seq !== lookupSeq.current || isAbortError(lookupError)) {
        return;
      }
      setError(describeCoverError(lookupError, 'cover.errorLookup'));
    } finally {
      if (searchAbortRef.current === controller) {
        searchAbortRef.current = null;
        setSearching(false);
      }
    }
  };

  const selectCandidate = async (candidate: CoverCandidate) => {
    if (busy || saving || generating || searching) return;
    // Defence in depth: only engine-constructed Open Library URLs may be
    // fetched. The thumbnail guard uses the same prefix rule.
    if (!candidate.coverUrl.startsWith(OPEN_LIBRARY_COVER_BASE)) {
      setError({ key: 'cover.errorLookup' });
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = loadSeq.current + 1;
    loadSeq.current = seq;
    setBusy(true);
    setError(null);

    try {
      // The selected cover is re-fetched and re-encoded; the thumbnail URL is
      // never persisted or decoded straight from the network.
      const blob = await fetchCoverBlob(new URL(candidate.coverUrl), {
        signal: controller.signal,
      });
      const decoded = await decodeCoverBlob(blob);
      if (controller.signal.aborted || seq !== loadSeq.current) {
        decoded.close();
        return;
      }
      adoptImage(decoded, blob, candidate.title);
      setActiveCandidateId(candidate.id);
    } catch (loadError) {
      if (controller.signal.aborted || seq !== loadSeq.current || isAbortError(loadError)) {
        return;
      }
      setError(describeCoverError(loadError, 'cover.errorNetwork'));
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setBusy(false);
      }
    }
  };

  const loadPdfFirstPage = async () => {
    if (!entry || entry.book.kind !== 'pdf' || busy || saving || generating) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = loadSeq.current + 1;
    loadSeq.current = seq;
    setBusy(true);
    setError(null);

    try {
      const blob = await renderPdfFirstPage(entry.book.fileBlob, {
        signal: controller.signal,
      });
      const decoded = await decodeCoverBlob(blob);
      if (controller.signal.aborted || seq !== loadSeq.current) {
        decoded.close();
        return;
      }
      adoptImage(decoded, blob, null);
    } catch (pdfError) {
      if (controller.signal.aborted || seq !== loadSeq.current || isAbortError(pdfError)) {
        return;
      }
      setError(describeCoverError(pdfError, 'cover.errorPdf'));
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setBusy(false);
      }
    }
  };

  const generateCover = async (nextSeed: number) => {
    if (!entry || busy || saving || generating) return;

    setSeed(nextSeed);
    abortRef.current?.abort();
    abortRef.current = null;
    const seq = loadSeq.current + 1;
    loadSeq.current = seq;
    setGenerating(true);
    setError(null);

    try {
      const blob = await renderGeneratedCover({
        title: entry.book.title,
        author: entry.book.author,
        kind: entry.book.kind,
        seed: nextSeed,
      });
      const decoded = await decodeCoverBlob(blob);
      if (seq !== loadSeq.current) {
        decoded.close();
        return;
      }
      adoptImage(decoded, blob, null);
    } catch (generateError) {
      if (seq !== loadSeq.current) return;
      setError(describeCoverError(generateError, 'cover.errorCanvas'));
    } finally {
      if (seq === loadSeq.current) setGenerating(false);
    }
  };

  const moveTab = useCallback(
    (event: ReactKeyboardEvent<HTMLButtonElement>, tab: CoverSourceKind) => {
      if (saving) return;
      const index = visibleTabs.indexOf(tab);
      if (index < 0) return;

      let nextIndex: number | null = null;
      switch (event.key) {
        case 'ArrowRight':
          nextIndex = (index + 1) % visibleTabs.length;
          break;
        case 'ArrowLeft':
          nextIndex = (index - 1 + visibleTabs.length) % visibleTabs.length;
          break;
        case 'Home':
          nextIndex = 0;
          break;
        case 'End':
          nextIndex = visibleTabs.length - 1;
          break;
        default:
          return;
      }

      event.preventDefault();
      const next = visibleTabs[nextIndex];
      selectingSource(next);
      tabRefs.current.get(next)?.focus();
    },
    [saving, selectingSource, visibleTabs],
  );

  /* ---------------------------------------------------------------- */
  /* Save                                                              */
  /* ---------------------------------------------------------------- */

  const saveCover = async () => {
    const blob = sourceBlobRef.current;
    if (!entry || !imageInfo || !blob || saving || generating) return;

    setSaving(true);
    setError(null);

    try {
      const rendered = await renderCover({
        blob,
        transform: transformRef.current,
        adjustments: adjustmentsRef.current,
      });
      const updated = await updateBookCover(entry.book.id, rendered.blob);
      onSaved(updated);
      closeNow();
    } catch (saveError) {
      setError(describeCoverError(saveError, 'cover.errorSave'));
      setSaving(false);
    }
  };

  /* ---------------------------------------------------------------- */
  /* Render                                                            */
  /* ---------------------------------------------------------------- */

  return (
    <dialog
      ref={dialogRef}
      className="cover-studio"
      data-cover-studio=""
      aria-labelledby={titleId}
      aria-modal="true"
      onCancel={(event) => {
        event.preventDefault();
        requestClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
      onDragEnter={swallowDrag}
      onDragOver={swallowDrag}
      onDrop={swallowDrag}
    >
      {entry ? (
        <div className="cover-studio__shell">
          <header className="cover-studio__head">
            <div className="cover-studio__heading">
              <h2 className="cover-studio__title" id={titleId}>
                {t('cover.title')}
              </h2>
              <p className="cover-studio__book">{entry.book.title}</p>
            </div>
            <button
              type="button"
              className="cover-studio__close"
              onClick={requestClose}
              aria-label={t('cover.closeStudio')}
              disabled={saving}
            >
              <span aria-hidden="true">×</span>
            </button>
          </header>

          <div className="cover-studio__body">
            <div className="cover-studio__preview">
              <p className="smallcaps">{t('cover.preview')}</p>
              <div className="cover-studio__frame">
                <canvas
                  ref={canvasRef}
                  className="cover-studio__canvas"
                  width={COVER_WIDTH}
                  height={COVER_HEIGHT}
                  role="img"
                  aria-label={t('cover.preview')}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                />
                {imageInfo ? null : (
                  <p className="cover-studio__empty">{t('cover.noSource')}</p>
                )}
              </div>
            </div>

            <div className="cover-studio__controls">
              <div
                className="cover-studio__tabs"
                role="tablist"
                aria-label={t('cover.sourceLabel')}
              >
                {visibleTabs.map((tab) => (
                  <button
                    key={tab}
                    ref={(node) => {
                      if (node) tabRefs.current.set(tab, node);
                      else tabRefs.current.delete(tab);
                    }}
                    type="button"
                    role="tab"
                    id={`${baseId}-tab-${tab}`}
                    className="cover-studio__tab"
                    data-cover-tab={tab}
                    tabIndex={source === tab ? 0 : -1}
                    aria-selected={source === tab}
                    aria-controls={`${baseId}-panel`}
                    disabled={saving}
                    onClick={() => selectingSource(tab)}
                    onKeyDown={(event) => moveTab(event, tab)}
                  >
                    {t(SOURCE_LABEL[tab])}
                  </button>
                ))}
              </div>

              <div
                className="cover-studio__panel"
                role="tabpanel"
                id={`${baseId}-panel`}
                aria-labelledby={`${baseId}-tab-${source}`}
              >
                {source === 'upload' ? (
                  <div className="cover-studio__upload">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept={ACCEPTED_TYPES}
                      onChange={handleFileChange}
                      tabIndex={-1}
                      aria-hidden="true"
                      className="visually-hidden"
                    />
                    <button
                      type="button"
                      className={`cover-studio__drop${
                        dropActive ? ' cover-studio__drop--active' : ''
                      }`}
                      onClick={openFilePicker}
                      onDragEnter={handleDragOver}
                      onDragOver={handleDragOver}
                      onDragLeave={handleDragLeave}
                      onDrop={handleDrop}
                      disabled={busy || saving || generating}
                    >
                      <span className="cover-studio__drop-title">
                        {imageInfo ? t('cover.replace') : t('cover.chooseImage')}
                      </span>
                      <span className="cover-studio__drop-hint">{t('cover.dropImage')}</span>
                      <span className="cover-studio__drop-hint">{t('cover.acceptedTypes')}</span>
                    </button>
                  </div>
                ) : null}

                {source === 'url' ? (
                  <form
                    className="cover-studio__link"
                    onSubmit={(event) => void loadFromUrl(event)}
                  >
                    <label className="cover-studio__field">
                      <span>{t('cover.urlLabel')}</span>
                      <input
                        className="cover-studio__input"
                        type="text"
                        inputMode="url"
                        autoComplete="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        value={url}
                        placeholder={t('cover.urlPlaceholder')}
                        onChange={(event) => setUrl(event.target.value)}
                        disabled={saving}
                      />
                    </label>
                    <button
                      type="submit"
                      className="lib-btn"
                      disabled={busy || saving || generating}
                    >
                      {t('cover.load')}
                    </button>
                  </form>
                ) : null}

                {source === 'openlibrary' ? (
                  <div className="cover-studio__online">
                    <form
                      className="cover-studio__search"
                      aria-busy={searching}
                      onSubmit={(event) => void runLookup(event)}
                    >
                      <label className="cover-studio__field">
                        <span>{t('cover.searchLabel')}</span>
                        <input
                          className="cover-studio__input"
                          type="search"
                          autoComplete="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          value={lookupQuery}
                          onChange={(event) => {
                            lookupDirtyRef.current = true;
                            setLookupQuery(event.target.value);
                            if (error?.key === 'cover.errorEmptyLookup') setError(null);
                          }}
                          disabled={saving}
                        />
                      </label>
                      <button type="submit" className="lib-btn" disabled={saving}>
                        {t('cover.search')}
                      </button>
                    </form>

                    {lookupResults !== null ? (
                      <div className="cover-studio__results-region" aria-live="polite">
                        {lookupResults.length > 0 ? (
                          <>
                            <p className="visually-hidden">
                              {t('cover.resultsCount', {
                                count: lookupResults.length,
                              })}
                            </p>
                            <ul
                              className="cover-studio__results"
                              aria-label={t('cover.online')}
                            >
                              {lookupResults.map((candidate) => (
                                <li key={candidate.id}>
                                  <button
                                    type="button"
                                    className="cover-studio__result"
                                    data-cover-result={candidate.id}
                                    data-selected={
                                      activeCandidateId === candidate.id
                                        ? 'true'
                                        : undefined
                                    }
                                    aria-pressed={activeCandidateId === candidate.id}
                                    aria-label={candidate.title}
                                    disabled={busy || saving || generating || searching}
                                    onClick={() => void selectCandidate(candidate)}
                                  >
                                    <CandidateThumbnail candidate={candidate} />
                                    <span className="cover-studio__result-meta">
                                      <span className="cover-studio__result-title">
                                        {candidate.title}
                                      </span>
                                      {candidate.author ? (
                                        <span className="cover-studio__result-author">
                                          {candidate.author}
                                        </span>
                                      ) : null}
                                      {candidate.year !== undefined ? (
                                        <span className="cover-studio__result-year">
                                          {candidate.year}
                                        </span>
                                      ) : null}
                                    </span>
                                  </button>
                                </li>
                              ))}
                            </ul>
                          </>
                        ) : (
                          <p className="cover-studio__no-results">{t('cover.noResults')}</p>
                        )}
                      </div>
                    ) : null}

                    <a
                      className="cover-studio__attribution"
                      href="https://openlibrary.org"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {t('cover.attribution')}
                    </a>
                  </div>
                ) : null}

                {source === 'pdf-page' && entry.book.kind === 'pdf' ? (
                  <div className="cover-studio__action">
                    <button
                      type="button"
                      className="lib-btn"
                      data-cover-pdf-first-page=""
                      disabled={busy || saving || generating}
                      onClick={() => void loadPdfFirstPage()}
                    >
                      {t('cover.useFirstPage')}
                    </button>
                  </div>
                ) : null}

                {source === 'generated' ? (
                  <div className="cover-studio__action">
                    <div className="cover-studio__actions">
                      <button
                        type="button"
                        className="lib-btn"
                        data-cover-generate=""
                        disabled={busy || saving || generating}
                        onClick={() => void generateCover(seed)}
                      >
                        {t('cover.generate')}
                      </button>
                      <button
                        type="button"
                        className="lib-btn lib-btn--quiet"
                        data-cover-shuffle=""
                        disabled={busy || saving || generating}
                        onClick={() => void generateCover(seed + 1)}
                      >
                        {t('cover.shuffle')}
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>

              <p className="cover-studio__status" role="status" aria-live="polite">
                {searching
                  ? t('cover.searching')
                  : generating
                    ? t('cover.generating')
                    : busy
                      ? t('cover.loading')
                      : ''}
              </p>

              {imageInfo ? (
                <div className="cover-studio__media">
                  <p className="cover-studio__file">
                    {imageName ? (
                      <span className="cover-studio__filename">{imageName}</span>
                    ) : null}
                    <span>
                      {t('cover.imageInfo', {
                        width: imageInfo.width,
                        height: imageInfo.height,
                        type: imageInfo.type,
                      })}
                    </span>
                  </p>
                  {warnings.length > 0 ? (
                    <ul className="cover-studio__warnings">
                      {warnings.map((warning) => (
                        <li key={warning} className="cover-studio__warning">
                          {t(WARNING_KEYS[warning], {
                            width: imageInfo.width,
                            height: imageInfo.height,
                          })}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}

              {error ? (
                <p className="cover-studio__error" role="alert">
                  {t(error.key, error.vars)}
                </p>
              ) : null}

              {imageInfo ? (
                <div className="cover-studio__editor">
                  <div className="cover-studio__row">
                    <label className="cover-studio__zoom">
                      <span>{t('cover.zoom')}</span>
                      <input
                        type="range"
                        min={MIN_ZOOM}
                        max={MAX_ZOOM}
                        step={0.01}
                        value={transform.zoom}
                        onChange={(event) =>
                          commitTransform({
                            ...transformRef.current,
                            zoom: Number(event.target.value),
                          })
                        }
                      />
                      <span className="cover-studio__readout" aria-hidden="true">
                        {transform.zoom.toFixed(2)}×
                      </span>
                    </label>

                    <button type="button" className="lib-btn lib-btn--small" onClick={rotate}>
                      {t('cover.rotate')}
                    </button>
                    <button
                      type="button"
                      className="lib-btn lib-btn--small"
                      onClick={resetValues}
                    >
                      {t('cover.reset')}
                    </button>
                    <span className="cover-studio__readout" aria-hidden="true">
                      {transform.rotation}°
                    </span>
                  </div>

                  <div className="cover-studio__sliders">
                    {ADJUSTMENT_FIELDS.map((field) => (
                      <label key={field.key} className="cover-studio__slider">
                        <span className="cover-studio__slider-label">{t(field.label)}</span>
                        <input
                          type="range"
                          min={field.min}
                          max={field.max}
                          step={1}
                          value={adjustments[field.key]}
                          onChange={(event) =>
                            setAdjustment(field.key, Number(event.target.value))
                          }
                        />
                        <span className="cover-studio__readout" aria-hidden="true">
                          {formatSigned(adjustments[field.key])}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="cover-studio__foot">
                <button
                  type="button"
                  className="lib-btn lib-btn--quiet"
                  onClick={requestClose}
                  disabled={saving}
                >
                  {t('cover.close')}
                </button>
                <button
                  type="button"
                  className="lib-btn lib-btn--primary"
                  onClick={() => void saveCover()}
                  disabled={!imageInfo || busy || saving || generating}
                >
                  {saving ? t('cover.saving') : t('cover.save')}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </dialog>
  );
}
