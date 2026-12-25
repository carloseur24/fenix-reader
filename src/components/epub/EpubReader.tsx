/**
 * The EPUB reading engine.
 *
 * Order matters and is deliberate:
 *
 *   load record → open archive → read progress → construct rendition →
 *   attach listeners/content hooks → restore position → mark ready →
 *   generate locations off the critical path.
 *
 * The first `display()` therefore happens after the stored CFI is known, and
 * the first paint is the reader's real position, not page one followed by a
 * jump. Every write after that is debounced 400 ms, with an immediate flush on
 * visibilitychange/pagehide because mobile browsers do not run timers after a
 * reload starts.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useT, type MessageKey } from '../../i18n';
import type {
  Appearance,
  Bookmark,
  BookRecord,
  ReaderHandle,
  ReaderLocation,
  SelectionRect,
} from '../../lib/contracts';
import { DEFAULT_APPEARANCE } from '../../lib/contracts';
import { dispatchSelection } from '../../lib/artifacts/bridge';
import {
  listBookmarks,
  listNotes,
  notesForBookmark,
  saveBookmark,
} from '../../lib/artifacts';
import { onArtifactsChanged } from '../chat/bridge/events';
import {
  extractSurroundingSentence,
  isEpubCfi,
  normalizeSelection,
} from '../../lib/selection';
import {
  activeTocEntry,
  clampPercent,
  clearDeepLinkCfi,
  flattenToc,
  generateLocationsInIdle,
  labelFromHref,
  loadStoredLocations,
  loadStoredProgress,
  LOCATIONS_CHARS,
  normalizeHref,
  normalizeWhitespace,
  persistReaderProgress,
  PROGRESS_DEBOUNCE_MS,
  progressPercent,
  readDeepLinkCfi,
  saveStoredLocations,
  stripMarkup,
  type TocEntry,
} from '../../lib/epub/location';
import {
  GLOBAL_APPEARANCE_KEY,
  readCachedAppearance,
  resolveAppearance,
  subscribeAppearance,
} from '../../lib/appearance';
import type { ComparePaneHandle } from '../../lib/compare/types';
import { usePublishComparePane } from '../../lib/compare/pane';
import {
  applyReaderAppearance,
  applyReaderPalette,
  appearanceCss,
  clearSpeechHighlight,
  FIRST_PAINT_FONT_TIMEOUT_MS,
  FONT_SETTLE_TIMEOUT_MS,
  installReaderShell,
  paintSpeechHighlight,
  readReaderPalette,
  sanitizeEpubDocument,
  sanitizeEpubSectionHtml,
  waitForReaderFont,
} from '../../lib/epub/fonts';
import {
  TTS_CAPTION_BOUNDARY_EVENT,
  TTS_CAPTION_STATE_EVENT,
  type TtsCaptionBoundaryDetail,
  type TtsCaptionStateDetail,
} from '../../lib/tts/caption';
import type {
  EpubBook,
  EpubContents,
  EpubLocation,
  EpubRendition,
  EpubSection,
} from '../../lib/epub/epub-types';
import { loadEpubEngine } from '../../lib/epub/engine';
import { bookDownloadLabelKey, downloadBookSource } from '../../lib/storage';
import {
  continuousScrollForKey,
  isContentsShortcut,
  isEditableTarget,
  isSwipeBlocker,
  isTouchPointer,
  pageTurnForKey,
  swipeDirection,
  type TurnDirection,
} from '../../lib/reader/gestures';
import ReaderBar from '../reader/ReaderBar';
import EpubScale from './EpubScale';
import ReaderLiveRegion, { type ReaderAnnouncement } from '../reader/ReaderLiveRegion';
import ReaderNotice from '../reader/ReaderNotice';
import ReaderPageNav from '../reader/ReaderPageNav';
import { useEdgeTap } from '../../lib/reader/use-edge-tap';
import {
  getViewPrefs,
  loadViewPrefs,
  subscribeViewPrefs,
  TWO_PAGE_MIN_WIDTH,
  type ReaderFlow,
  type ViewPrefs,
} from '../../lib/reader/view-prefs';
import ReaderTocDrawer from '../reader/ReaderTocDrawer';
import MvhStatus from '../mvh/MvhStatus';
import { useMvhRecorder } from '../../lib/mvh';
import type { ReaderTocEntry } from '../../lib/reader/toc';
import ReaderState from './ReaderState';
import { ReaderProvider } from './reader-context';
import './reader.css';

interface Props {
  book: BookRecord;
  /**
   * `full` (default) is the single-book reader with the global handle, top-bar
   * portal and appearance trigger. `compact` is a compare pane: its own header,
   * no portal, no appearance trigger, and no global keyboard/TTS listeners.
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

type Status = 'opening' | 'ready' | 'fatal';
type DisplayResult = 'ok' | 'error' | 'timeout';

interface EpubFault {
  /** i18n key, translated at the render site. */
  title: MessageKey;
  /** An i18n key, or raw engine text rendered as-is by `t()`. */
  detail: string;
  /** Real render failures offer "Try again"; informational notices dismiss. */
  retry: boolean;
  /** A layout failure also offers the way back to the shelf, without forcing it. */
  library?: boolean;
}

/** Spoken page position, kept structured so the live region translates live. */
type Announcement = ReaderAnnouncement;

interface AnnotateEventDetail {
  id: string;
  cfiRange: string;
  color?: string;
}

interface UnannotateEventDetail {
  id: string;
}

/**
 * The slice of `spine.hooks` the reader needs. `epub-types.ts` is deliberately
 * narrow (and shared with ingest), so widen locally rather than pretending
 * the hook surface does not exist.
 */
interface EpubSpineHooks {
  content?: { register(fn: (document: Document) => void): void };
  serialize?: {
    register(
      fn: (output: string, section: { output?: string; url?: string }) => void,
    ): void;
  };
}

/* ------------------------------------------------------------------ */
/* Small helpers (module scope, no React state)                        */
/* ------------------------------------------------------------------ */

function errorMessage(value: unknown): string {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (value instanceof Error && value.message) return value.message;
  if (value && typeof value === 'object' && 'message' in value) {
    const message = (value as { message?: unknown }).message;
    if (typeof message === 'string' && message.trim()) return message.trim();
  }
  return '';
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame !== 'function' || typeof window === 'undefined') {
      resolve();
      return;
    }
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      resolve();
    };
    requestAnimationFrame(finish);
    // A hidden tab pauses rAF. Opening a book in a background tab must not
    // leave the reader "opening" until the user looks at it.
    window.setTimeout(finish, 250);
  });
}

/** `Promise.race` that leaves no timer behind and never rejects on timeout. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | 'timeout'> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = 0;

    const finish = (result: T | 'timeout'): void => {
      if (settled) return;
      settled = true;
      if (timer) window.clearTimeout(timer);
      resolve(result);
    };

    timer = window.setTimeout(() => finish('timeout'), ms);
    promise.then(
      (value) => finish(value),
      (error: unknown) => {
        if (settled) return;
        settled = true;
        if (timer) window.clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * `display()` can never settle when a section fails mid-render (epub.js emits
 * `displayerror` but does not reject its internal deferred). A timeout keeps a
 * damaged file an error message instead of an infinite "Opening…".
 */
function displayWithTimeout(
  rendition: EpubRendition,
  target: string | number | undefined,
  ms = 8000,
): Promise<DisplayResult> {
  return new Promise((resolve) => {
    let settled = false;
    let timer = 0;

    const finish = (result: DisplayResult): void => {
      if (settled) return;
      settled = true;
      if (timer) window.clearTimeout(timer);
      resolve(result);
    };

    timer = window.setTimeout(() => finish('timeout'), ms);
    try {
      const attempt = target === undefined ? rendition.display() : rendition.display(target);
      attempt.then(
        () => finish('ok'),
        () => finish('error'),
      );
    } catch {
      finish('error');
    }
  });
}

/* ------------------------------------------------------------------ */
/* Viewer geometry and the honest first-paint sequence                 */
/* ------------------------------------------------------------------ */

/** Below this the paginated manager has no column to lay out. */
const MIN_VIEWER_BOX = 40;

/** How long a collapsed layout gets to become measurable at boot. */
const VIEWER_BOX_WAIT_MS = 3000;
const FIRST_DISPLAY_TIMEOUT_MS = 12000;
const SAVED_PAGE_TIMEOUT_MS = 15000;
const RETRY_DISPLAY_TIMEOUT_MS = 12000;
/** A display into a box that never materialised gets one short attempt. */
const ZERO_BOX_DISPLAY_TIMEOUT_MS = 4000;
/** Time for epub.js to build the resized views before re-anchoring the CFI. */
const RESIZE_REANCHOR_DELAY_MS = 120;

/**
 * A rebuilt Markdown book has a preserved percentage but no CFI (Phase 1
 * deliberately drops the stale position). Building the page map once lets the
 * reader re-anchor from that percentage instead of silently opening page one.
 */
const PERCENT_ANCHOR_TIMEOUT_MS = 4000;

/**
 * The Markdown editor island owns `?edit=md`. It dispatches this event once it
 * knows whether it will actually open, so a reader that is already mounted can
 * tear down before the rebuilt row is written. Kept as a literal in both files
 * on purpose: importing the editor module from the reader would pull the
 * editor bundle (and markdown-it) into every EPUB open.
 */
const MARKDOWN_EDITOR_EVENT = 'rr:markdown-editor';

function markdownEditorRequested(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return new URLSearchParams(window.location.search).get('edit') === 'md';
  } catch {
    return false;
  }
}

/**
 * Optimistic initial answer for a reader that mounts before the editor island
 * has resolved whether it can open. The editor writes the same marker, so a
 * false result that fired before this island mounted is not lost.
 */
function markdownEditorOpenAtMount(): boolean {
  if (typeof document !== 'undefined') {
    const state = document.documentElement.dataset.markdownEditorState;
    if (state === 'open') return true;
    if (state === 'closed') return false;
  }
  return markdownEditorRequested();
}

interface ViewerBox {
  width: number;
  height: number;
}

function sleep(ms: number): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

/** The measured box, or null when it is too small to lay out a column in. */
function viewerBox(viewer: HTMLElement): ViewerBox | null {
  const width = viewer.clientWidth;
  const height = viewer.clientHeight;
  return width >= MIN_VIEWER_BOX && height >= MIN_VIEWER_BOX ? { width, height } : null;
}

/** Measured frame box for epub.js sizing, allowing any positive size. */
function renderFrame(viewer: HTMLElement): ViewerBox | null {
  const width = viewer.clientWidth;
  const height = viewer.clientHeight;
  return width > 0 && height > 0 ? { width, height } : null;
}

/**
 * Wait for a usable box instead of handing epub.js a collapsed flex child.
 *
 * Polling `clientWidth/clientHeight` across frames is deliberately not
 * `ResizeObserver`: a hidden or freshly-mounted viewer can report a resize that
 * never reaches a layout, and the only fact that matters here is the measured
 * box at display time. A short timer keeps a background tab (where rAF pauses)
 * from turning this into a 3 s busy loop.
 */
async function waitForViewerBox(
  viewer: HTMLElement,
  timeoutMs = VIEWER_BOX_WAIT_MS,
): Promise<ViewerBox | null> {
  let box = viewerBox(viewer);
  if (box) return box;
  const deadline = Date.now() + timeoutMs;
  while (!box && Date.now() < deadline) {
    await sleep(60);
    box = viewerBox(viewer);
  }
  return box;
}

/**
 * `display()` with the two rules the phone bug needed:
 *
 *  1. Size the rendition to the box we actually measured, immediately before
 *     the display, so a page map built for an earlier width is never reused.
 *  2. A timeout is a layout symptom, not a verdict on the file. Resize to the
 *     measured box, wait one frame, retry once. Only a second failure reaches
 *     the caller, which turns it into a recoverable "Try again" card.
 */
async function displayIntoViewer(
  rendition: EpubRendition,
  viewer: HTMLElement,
  target: string | number | undefined,
  ms = RETRY_DISPLAY_TIMEOUT_MS,
): Promise<DisplayResult> {
  const box = await waitForViewerBox(viewer);
  if (!box) {
    // No box to resize to. Scrolled flow can still lay out content in a short
    // container, so make one short attempt instead of spending the full
    // paginated timeout on a display that has nowhere to paint.
    return displayWithTimeout(rendition, target, Math.min(ms, ZERO_BOX_DISPLAY_TIMEOUT_MS));
  }

  try {
    rendition.resize(box.width, box.height);
  } catch {
    // The retry below measures again; a failed resize is not fatal here.
  }

  const first = await displayWithTimeout(rendition, target, ms);
  if (first !== 'timeout') return first;

  const retryBox = await waitForViewerBox(viewer, 1500);
  if (retryBox) {
    try {
      rendition.resize(retryBox.width, retryBox.height);
    } catch {
      // Fall through to the retry with whatever page map exists.
    }
  }
  await nextFrame();
  return displayWithTimeout(rendition, target, ms);
}

/** Spine length without trusting a getter the narrow type does not declare. */
function countSections(book: EpubBook): number {
  let count = 0;
  for (let index = 0; index < 5000; index += 1) {
    let section: EpubSection | null = null;
    try {
      section = book.spine.get(index);
    } catch {
      break;
    }
    if (!section) break;
    count += 1;
  }
  return count;
}

function asLocation(value: unknown): EpubLocation | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as EpubLocation;
  if (!candidate.start || typeof candidate.start.cfi !== 'string') return null;
  if (typeof candidate.start.href !== 'string') return null;
  return candidate;
}

/**
 * Turn a preserved 0–1 percentage into a CFI once a location map exists.
 * Returns null before generation, so callers can fall back to a spine guess.
 */
function cfiAtPercent(
  locations: { length(): number; cfiFromLocation(index: number): string | number },
  fraction: number,
): string | null {
  if (locations.length() < 2) return null;
  const total = locations.length() - 1;
  const safe = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
  const cfi = locations.cfiFromLocation(Math.min(total, Math.max(0, Math.round(safe * total))));
  return typeof cfi === 'string' && cfi ? cfi : null;
}

/** `currentLocation()` is a promise on some managers; only sync values help a flush. */
function coerceLocation(
  value: EpubLocation | Promise<EpubLocation> | null | undefined,
): EpubLocation | null {
  if (!value) return null;
  if (typeof (value as Promise<EpubLocation>).then === 'function') return null;
  return asLocation(value);
}

function resolveSpineIndex(book: EpubBook, href: string): number | null {
  const clean = href.split('#')[0]?.trim() ?? '';
  if (!clean) return null;

  try {
    const direct = book.spine.get(clean);
    if (direct) return direct.index;
  } catch {
    // Fall through to the basename sweep.
  }

  const wanted = normalizeHref(clean);
  const wantedBase = wanted.split('/').pop() ?? wanted;
  for (let index = 0; index < 2000; index += 1) {
    let section: EpubSection | null = null;
    try {
      section = book.spine.get(index);
    } catch {
      break;
    }
    if (!section) break;
    const actual = normalizeHref(section.href ?? '');
    if (actual === wanted || (actual.split('/').pop() ?? actual) === wantedBase) {
      return section.index;
    }
  }

  return null;
}


/**
 * The element epub.js scrolls in `scrolled-doc` flow. Keys pressed inside the
 * book iframe only scroll the iframe document natively, not this outer
 * container, so continuous navigation has to target it explicitly.
 */
function epubScrollSurface(viewer: HTMLElement | null): HTMLElement | null {
  if (!viewer) return null;
  const container = viewer.querySelector<HTMLElement>('.epub-container');
  if (container) return container;
  const first = viewer.firstElementChild;
  return first instanceof HTMLElement ? first : null;
}

function applyContinuousScroll(surface: HTMLElement, key: string): boolean {
  const command = continuousScrollForKey(key, surface.clientHeight);
  if (!command) return false;
  if (command.kind === 'edge') {
    surface.scrollTo({
      top: command.edge === 'start' ? 0 : surface.scrollHeight,
      behavior: 'auto',
    });
    return true;
  }
  surface.scrollBy({ top: command.offset, behavior: command.behavior });
  return true;
}

/**
 * Tell the browser which axis this surface owns before any finger lands.
 * Fixed horizontal pages use `pan-y`, so a sideways drag is a page turn;
 * fixed vertical pages use `pan-x`, so an up/down drag is. Continuous mode
 * keeps the default because the document itself is the scroll surface.
 * The root element is marked too: the blank area below short content belongs
 * to `html`, and a browser-claimed scroll there would cancel the swipe.
 */
function applySwipeSurface(contents: EpubContents, prefs: ViewPrefs): void {
  const body = contents.document?.body;
  if (!body) return;
  const touchAction =
    prefs.flow === 'continuous'
      ? 'auto'
      : prefs.direction === 'horizontal'
        ? 'pan-y pinch-zoom'
        : 'pan-x pinch-zoom';
  const flow = prefs.flow === 'continuous' ? 'vertical' : 'horizontal';

  body.classList.add('rr-swipe-surface');
  body.setAttribute('data-rr-swipe-surface', 'epub');
  body.setAttribute('data-rr-swipe-flow', flow);
  body.setAttribute('data-rr-swipe-mode', prefs.flow);
  body.setAttribute('data-rr-swipe-direction', prefs.direction);
  body.style.touchAction = touchAction;

  const root = contents.document?.documentElement;
  if (!root) return;
  root.classList.add('rr-swipe-surface');
  root.setAttribute('data-rr-swipe-surface', 'epub');
  root.setAttribute('data-rr-swipe-flow', flow);
  root.setAttribute('data-rr-swipe-mode', prefs.flow);
  root.setAttribute('data-rr-swipe-direction', prefs.direction);
  root.style.touchAction = touchAction;
}

const TEXT_BLOCKS =
  'p, div, li, blockquote, h1, h2, h3, h4, h5, h6, tr, td, th, section, article, ' +
  'header, footer, figcaption, dd, dt, pre';

/**
 * `textContent` concatenates adjacent block elements without a separator, so a
 * minified `<p>one</p><p>two</p>` becomes "onetwo". Clone before touching the
 * DOM (the current section's document belongs to the live iframe) and insert
 * spaces at the boundaries TTS and search care about.
 */
function elementText(root: Element): string {
  const doc = root.ownerDocument ?? (root as unknown as Document);
  const clone = root.cloneNode(true) as Element;
  clone
    .querySelectorAll('script, style, noscript')
    .forEach((node) => node.parentNode?.removeChild(node));
  const spaceAfter = (node: Element): void => {
    const parent = node.parentNode;
    if (!parent) return;
    parent.insertBefore(doc.createTextNode(' '), node.nextSibling);
  };
  clone.querySelectorAll('br').forEach(spaceAfter);
  clone.querySelectorAll(TEXT_BLOCKS).forEach(spaceAfter);
  return clone.textContent ?? '';
}

/** The block that owns the selection's start, for a readable context sentence. */
const CONTEXT_BLOCKS =
  'p, li, blockquote, dd, dt, figcaption, td, th, h1, h2, h3, h4, h5, h6, div, section, article';

function selectionParent(node: Node | null): Element | null {
  if (!node) return null;
  if (node.nodeType === 1) return node as Element;
  return node.parentElement;
}

/** The sentence around the quote, taken from the range's containing block. */
function rangeContext(range: Range | null, quote: string): string {
  if (!range) return '';
  try {
    const parent = selectionParent(range.startContainer);
    const block = parent?.closest(CONTEXT_BLOCKS) ?? parent;
    if (!block) return '';
    return extractSurroundingSentence(elementText(block), quote, 500);
  } catch {
    return '';
  }
}

/**
 * Find an old bookmark's excerpt in the rendered section and turn it into a
 * text range. Bookmark rows saved before `cfiRange` existed only kept a point
 * CFI + excerpt; the excerpt is the only way to restore their underline.
 */
function quoteRangeInDocument(doc: Document, excerpt: string): Range | null {
  const quote = excerpt
    .replace(/…$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (!quote || !doc.body) return null;

  const chars: string[] = [];
  const nodes: Text[] = [];
  const offsets: number[] = [];
  const walker = doc.createTreeWalker(doc.body, 4);
  let lastSpace = true;
  let current = walker.nextNode();
  while (current) {
    const node = current as Text;
    const parent = node.parentElement;
    current = walker.nextNode();
    if (!parent) continue;
    try {
      if (parent.closest('script, style, noscript')) continue;
    } catch {
      continue;
    }
    const value = node.data;
    for (let index = 0; index < value.length; index += 1) {
      const char = value[index]!;
      if (char === '\u00ad' || /[\u200b-\u200d\u2060\ufeff]/u.test(char)) continue;
      if (/\s/u.test(char)) {
        if (lastSpace) continue;
        chars.push(' ');
        lastSpace = true;
      } else {
        chars.push(char);
        lastSpace = false;
      }
      nodes.push(node);
      offsets.push(index);
    }
  }

  const text = chars.join('');
  const start = text.indexOf(quote);
  if (start < 0) return null;
  const end = start + quote.length - 1;
  const startNode = nodes[start];
  const endNode = nodes[end];
  if (!startNode || !endNode) return null;
  const range = doc.createRange();
  range.setStart(startNode, offsets[start]!);
  range.setEnd(endNode, offsets[end]! + 1);
  return range;
}

/**
 * Best-effort range recovery for an old bookmark: match the excerpt inside
 * the rendered section that owns the bookmark's point CFI. A page bookmark's
 * chapter excerpt does not intersect its stored point, so it stays unmarked.
 */
function deriveBookmarkRange(
  rendition: EpubRendition,
  bookmark: Bookmark,
): string | null {
  if (!bookmark.cfi || !bookmark.excerpt) return null;
  let matches: Array<{ contents: EpubContents; doc: Document; match: Range }> = [];
  for (const contents of rendition.getContents()) {
    const doc = contents.document;
    if (!doc || typeof contents.cfiFromRange !== 'function') continue;
    const match = quoteRangeInDocument(doc, bookmark.excerpt);
    if (match) matches.push({ contents, doc, match });
  }
  if (matches.length === 0) return null;

  // Only the section whose point CFI resolves to the excerpt's block may be
  // underlined. This keeps an old page bookmark (whose excerpt comes from the
  // chapter start) unmarked when that point is elsewhere in the chapter.
  let chosen: { contents: EpubContents; doc: Document; match: Range } | null = null;
  for (const candidate of matches) {
    let point: Range | null = null;
    try {
      point = candidate.contents.range
        ? (candidate.contents.range(bookmark.cfi) ?? null)
        : null;
    } catch {
      point = null;
    }
    if (!point) continue;
    const startNode = point.startContainer;
    const startEl =
      startNode.nodeType === 1 ? (startNode as Element) : startNode.parentElement;
    if (!startEl || startEl === candidate.doc.body || startEl === candidate.doc.documentElement) {
      continue;
    }
    const pointBlock = startEl.closest(CONTEXT_BLOCKS) ?? startEl;
    const matchParent = candidate.match.startContainer.parentElement;
    const matchBlock = matchParent?.closest(CONTEXT_BLOCKS) ?? matchParent;
    if (
      pointBlock === matchBlock ||
      pointBlock.contains(candidate.match.startContainer) ||
      (matchBlock !== null && matchBlock !== undefined && matchBlock.contains(startNode))
    ) {
      chosen = candidate;
      break;
    }
  }
  if (!chosen) return null;
  try {
    const cfi = chosen.contents.cfiFromRange!(chosen.match);
    return typeof cfi === 'string' && isEpubCfi(cfi) ? cfi.trim() : null;
  } catch {
    return null;
  }
}

/**
 * Viewport geometry for the action panel. A range inside the EPUB iframe is
 * relative to that iframe, so add the frame's own offset before handing it out.
 */
function rangeRect(range: Range | null, win?: Window | null): SelectionRect | undefined {
  if (!range) return undefined;
  try {
    const rect = range.getBoundingClientRect();
    if (!Number.isFinite(rect.top) || !Number.isFinite(rect.left)) return undefined;
    if (rect.width <= 0 && rect.height <= 0) return undefined;

    let top = rect.top;
    let left = rect.left;
    try {
      const frameRect = win?.frameElement?.getBoundingClientRect();
      if (frameRect) {
        top += frameRect.top;
        left += frameRect.left;
      }
    } catch {
      // A detached iframe still has a usable range; keep its local rect.
    }

    return {
      top,
      left,
      width: Math.max(0, rect.width),
      height: Math.max(0, rect.height),
    };
  } catch {
    return undefined;
  }
}

async function readSectionText(section: EpubSection, book: EpubBook): Promise<string> {
  const loaded = await section.load(book.load.bind(book));

  if (typeof loaded === 'string') {
    return normalizeWhitespace(stripMarkup(loaded));
  }

  const doc = section.document;
  if (doc) {
    const root = doc.body ?? doc.documentElement;
    return normalizeWhitespace(root ? elementText(root) : '');
  }

  if (loaded && typeof loaded === 'object') {
    const node = loaded as Document | Element;
    const body = (node as Document).body;
    if (body) return normalizeWhitespace(elementText(body));
    return normalizeWhitespace(elementText(node as Element));
  }

  return '';
}

/* ------------------------------------------------------------------ */
/* Component                                                           */
/* ------------------------------------------------------------------ */

export default function EpubReader({ book, chrome = 'full', dockBar, onRemove }: Props) {
  const { t } = useT();
  const compact = chrome === 'compact';
  const mvh = useMvhRecorder(book.id, 'epub');
  const mvhPercentRef = useRef(0);
  const displayTitle = book.title?.trim() || t('reader.untitled');
  const viewerRef = useRef<HTMLDivElement>(null);
  const renditionRef = useRef<EpubRendition | null>(null);
  const epubRef = useRef<EpubBook | null>(null);
  const tocEntriesRef = useRef<TocEntry[]>([]);
  const tocOpenRef = useRef(false);
  const chapterLabelRef = useRef('');
  const annotationRangesRef = useRef<Map<string, string>>(new Map());
  const bookmarkRangesRef = useRef<Map<string, string>>(new Map());
  const bookmarkCommentsRef = useRef<Map<string, string[]>>(new Map());
  const bookmarkPersistTriedRef = useRef<Set<string>>(new Set());
  const bookmarkPendingRef = useRef(false);
  const syncBookmarksRef = useRef<() => void>(() => {});
  const [bookmarkTip, setBookmarkTip] = useState<{
    id: string;
    text: string;
    x: number;
    y: number;
  } | null>(null);
  const lastLocationRef = useRef<EpubLocation | null>(null);
  const locationsReadyRef = useRef(false);
  const positionCfiRef = useRef<string | null>(null);
  const userMovedRef = useRef(false);
  const retryTargetRef = useRef<string | number | null>(null);
  const readyWaitersRef = useRef<Array<() => void>>([]);
  const persistEnabledRef = useRef(false);
  /** A linked jump moves the view but must not write a progress row. */
  const silentJumpUntilRef = useRef(0);
  const deepLinkRef = useRef(false);
  /** A page map already being generated for a percentage-only resume. */
  const percentGenerationRef = useRef<Promise<unknown> | null>(null);
  const initializedRef = useRef(false);
  const destroyedRef = useRef(false);
  const debounceRef = useRef<number | null>(null);
  const appearanceRef = useRef<Appearance>(DEFAULT_APPEARANCE);
  const appearanceCssRef = useRef<string>('');
  const appliedMarginRef = useRef<Appearance['margin']>(DEFAULT_APPEARANCE.margin);
  /** The margin whose frame box has already been measured and repaginated. */
  const laidOutMarginRef = useRef<Appearance['margin'] | null>(null);
  /** Guards a delayed font-load repagination from a stale appearance. */
  const appearanceGenerationRef = useRef(0);
  const viewportRef = useRef<HTMLDivElement>(null);
  /** The flow currently built into the rendition, for listeners in the iframe. */
  const viewPrefsRef = useRef<ViewPrefs>(getViewPrefs());
  /** Prefs the live rendition was built with, pref-change dedupe. */
  const appliedViewRef = useRef<ViewPrefs | null>(null);
  /** What the live rendition actually built: fixed pagination or scroll. */
  const [effectiveFlow, setEffectiveFlow] = useState<ReaderFlow>('fixed');
  /** A swipe on the stage must not be read again as a click in the edge zone. */
  /** Latest translator, for long-lived effects that must not re-run on a locale change. */
  const translateRef = useRef(t);
  translateRef.current = t;

  const [status, setStatus] = useState<Status>('opening');
  const [fatal, setFatal] = useState<{ title: MessageKey; detail: string } | null>(null);
  const [fault, setFault] = useState<EpubFault | null>(null);
  const [tocOpen, setTocOpen] = useState(false);
  const [tocEntries, setTocEntries] = useState<TocEntry[]>([]);
  const [chapterTitle, setChapterTitle] = useState('');
  const [activeHref, setActiveHref] = useState<string | null>(null);
  const [activeSpineIndex, setActiveSpineIndex] = useState<number | null>(null);
  const [percent, setPercent] = useState(0);
  /** 1-based page and total, derived from generated locations. Null until ready. */
  const [pages, setPages] = useState<{ page: number; total: number } | null>(null);
  /** Live page map for key handlers that stay registered across renders. */
  const pagesRef = useRef<{ page: number; total: number } | null>(null);
  const [margin, setMargin] = useState<Appearance['margin']>(DEFAULT_APPEARANCE.margin);
  /** Reader text size, mirrored here to size the centred reading column. */
  const [textSize, setTextSize] = useState(DEFAULT_APPEARANCE.size);
  const [atStart, setAtStart] = useState(false);
  const [atEnd, setAtEnd] = useState(false);
  const [viewPrefs, setViewPrefs] = useState<ViewPrefs>(() => getViewPrefs());
  const [announcement, setAnnouncement] = useState<Announcement | null>(null);
  /**
   * `?edit=md` on a Markdown book starts suppressed so the reader never boots
   * a rendition that is about to be replaced. The editor island confirms or
   * clears this through `rr:markdown-editor` once it has read `source.md`.
   */
  const [editorOpen, setEditorOpen] = useState(
    () =>
      chrome === 'full' &&
      book.sourceFormat === 'md' &&
      markdownEditorOpenAtMount(),
  );

  const openToc = useCallback(() => {
    tocOpenRef.current = true;
    setTocOpen(true);
  }, []);

  const closeToc = useCallback(() => {
    tocOpenRef.current = false;
    setTocOpen(false);
  }, []);

  const toggleToc = useCallback(() => {
    if (tocOpenRef.current) closeToc();
    else openToc();
  }, [closeToc, openToc]);

  /** The drawer is format-agnostic; this is the EPUB adapter. */
  const drawerEntries = useMemo<ReaderTocEntry[]>(
    () =>
      tocEntries.map((entry, index) => ({
        id: `epub-toc-${index}`,
        label: entry.label,
        depth: entry.depth,
        href: entry.href,
        spineIndex: entry.spineIndex,
      })),
    [tocEntries],
  );

  const activeTocId = useMemo(() => {
    const index = tocEntries.findIndex(
      (entry) =>
        entry.href === activeHref &&
        (entry.spineIndex === null || entry.spineIndex === activeSpineIndex),
    );
    return index >= 0 ? `epub-toc-${index}` : null;
  }, [activeHref, activeSpineIndex, tocEntries]);

  const updateChrome = useCallback((location: EpubLocation) => {
    const cfi = location.start?.cfi;
    if (!cfi) return;

    const active = activeTocEntry(
      tocEntriesRef.current,
      location.start.href ?? '',
      location.start.index,
    );
    const title = active?.label ?? labelFromHref(location.start.href ?? '');
    const nextPercent = progressPercent(
      locationsReadyRef.current ? epubRef.current?.locations : null,
      cfi,
      locationsReadyRef.current ? (location.start.percentage ?? 0) : 0,
    );

    mvhPercentRef.current = nextPercent;
    setChapterTitle((previous) => (previous === title ? previous : title));
    chapterLabelRef.current = title;
    setActiveHref(active?.href ?? null);
    setActiveSpineIndex(active?.spineIndex ?? null);
    setPercent((previous) => (Math.abs(previous - nextPercent) < 0.0005 ? previous : nextPercent));

    // Page numbers are a view of the generated location map: one "page" per
    // location break. Before locations exist the field stays disabled.
    const locations = locationsReadyRef.current ? epubRef.current?.locations : null;
    if (locations && locations.length() > 1) {
      const total = locations.length() - 1;
      const index = locations.locationFromCfi(cfi);
      const page = Math.min(total, Math.max(1, index + 1));
      const nextPages = { page, total };
      pagesRef.current = nextPages;
      setPages((previous) =>
        previous && previous.page === page && previous.total === total
          ? previous
          : nextPages,
      );
    } else {
      pagesRef.current = null;
      setPages(null);
    }

    setAtStart(Boolean(location.atStart));
    setAtEnd(Boolean(location.atEnd));

    const page = location.start.displayed?.page ?? null;
    const whole = Math.round(nextPercent * 100);
    setAnnouncement((previous) =>
      previous && previous.title === title && previous.page === page && previous.percent === whole
        ? previous
        : { title, page, percent: whole },
    );
  }, []);

  const persistNow = useCallback(() => {
    if (!persistEnabledRef.current || !initializedRef.current) return;
    const location = lastLocationRef.current;
    const cfi = positionCfiRef.current ?? location?.start?.cfi;
    if (!cfi) return;
    const liveMatches = location?.start?.cfi === cfi;
    const nextPercent = progressPercent(
      locationsReadyRef.current ? epubRef.current?.locations : null,
      cfi,
      locationsReadyRef.current && liveMatches ? (location?.start.percentage ?? 0) : 0,
    );
    // Deliberately not awaited: this also runs inside pagehide, where there is
    // no time to await anything. IndexedDB starts the transaction immediately.
    void persistReaderProgress(book.id, cfi, nextPercent).catch(() => {
      // A full quota must not stop the reader; the next page turn tries again.
    });
  }, [book.id]);

  /**
   * Immediate write, used when the page is going away. Simpler than the
   * debounce on purpose: on `pagehide` a timer would never run.
   */
  const flush = useCallback(() => {
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    const rendition = renditionRef.current;
    if (rendition) {
      try {
        const live = coerceLocation(rendition.currentLocation());
        if (live) {
          lastLocationRef.current = live;
          if (userMovedRef.current && live.start.cfi) {
            positionCfiRef.current = live.start.cfi;
          }
        }
      } catch {
        // The last relocated location is still a valid answer.
      }
    }
    persistNow();
  }, [persistNow]);

  const schedulePersist = useCallback(() => {
    if (!persistEnabledRef.current) return;
    if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null;
      persistNow();
    }, PROGRESS_DEBOUNCE_MS);
  }, [persistNow]);

  const enablePersistence = useCallback(() => {
    persistEnabledRef.current = true;
    userMovedRef.current = true;
    const cfi = lastLocationRef.current?.start.cfi;
    if (cfi) positionCfiRef.current = cfi;
    if (deepLinkRef.current) {
      // The deep link did its job. Leaving it in the URL would make the next
      // reload jump back to the citation instead of the page just read.
      deepLinkRef.current = false;
      clearDeepLinkCfi();
    }
  }, []);

  /**
   * The Listen caption paints one transient word/sentence mark. It belongs to
   * the current page only: a relocation, a pause or a teardown drops it. The
   * mark is a local span, never an epub.js annotation, so it is never stored
   * with the note bridge and never survives a chapter change.
   */
  const clearSpeechHighlightInView = useCallback(() => {
    const rendition = renditionRef.current;
    if (!rendition) return;
    try {
      for (const contents of rendition.getContents()) {
        clearSpeechHighlight(contents.document);
      }
    } catch {
      // A rendition being replaced has no stable contents.
    }
  }, []);

  const handleRelocated = useCallback(
    (payload: unknown) => {
      if (destroyedRef.current) return;
      const location = asLocation(payload);
      if (!location) return;
      lastLocationRef.current = location;
      if (userMovedRef.current && location.start.cfi) {
        positionCfiRef.current = location.start.cfi;
      }
      updateChrome(location);
      // A page/section change must not carry a karaoke mark from the previous
      // chapter; the next boundary repaints where it belongs.
      clearSpeechHighlightInView();
      if (!initializedRef.current) return;
      // A linked jump is not a reading choice in this pane: update the view,
      // not the stored progress. The window also covers the second relocated
      // event some managers emit after a display settles.
      if (performance.now() < silentJumpUntilRef.current) return;
      if (userMovedRef.current) mvh.report(mvhPercentRef.current);
      schedulePersist();
    },
    [clearSpeechHighlightInView, mvh, schedulePersist, updateChrome],
  );

  const handleDisplayError = useCallback((payload: unknown) => {
    if (destroyedRef.current) return;
    setFault({
      title: 'reader.pageRenderFailedTitle',
      detail: errorMessage(payload) || 'reader.pageRenderFailedBody',
      retry: true,
    });
  }, []);

  /* ------------------------------------------------------------------ */
  /* Selection out, annotations in                                      */
  /* ------------------------------------------------------------------ */

  /** Reader → app. Empty selections are intentionally silent. */
  const handleSelected = useCallback(
    (cfiRange: unknown, contents?: unknown) => {
      if (destroyedRef.current) return;
      if (typeof cfiRange !== 'string' || !cfiRange) return;
      const rendition = renditionRef.current;
      if (!rendition) return;

      const selectedWindow = (contents as EpubContents | undefined)?.window;
      let range: Range | null = null;
      let text = '';
      try {
        range = rendition.getRange(cfiRange) ?? null;
        text = range ? range.toString() : '';
      } catch {
        range = null;
        text = '';
      }

      // The visible range is authoritative; the live selection is a fallback
      // for a CFI whose view was just unloaded.
      if (!text) {
        try {
          const selection = selectedWindow?.getSelection?.() ?? null;
          text = selection?.toString() ?? '';
          if (selection && selection.rangeCount > 0) {
            range = selection.getRangeAt(0);
          }
        } catch {
          text = '';
        }
      }

      const quote = normalizeSelection(text);
      if (!quote) return;

      let chapterLabel = chapterLabelRef.current;
      if (!chapterLabel) {
        const location = lastLocationRef.current;
        if (location) {
          const active = activeTocEntry(
            tocEntriesRef.current,
            location.start.href ?? '',
            location.start.index,
          );
          chapterLabel = active?.label ?? labelFromHref(location.start.href ?? '');
        }
      }

      const context = rangeContext(range, quote);
      const rect = rangeRect(range, selectedWindow);

      dispatchSelection({
        text: quote,
        cfiRange: cfiRange.trim(),
        chapterLabel,
        source: 'epub',
        bookId: book.id,
        ...(context ? { context } : {}),
        ...(rect ? { rect } : {}),
        createdAt: Date.now(),
      });
    },
    [book.id],
  );

  /** App → reader. Re-annotating an id replaces its previous highlight. */
  const handleAnnotate = useCallback((event: Event) => {
    if (destroyedRef.current) return;
    const detail = (event as CustomEvent<Partial<AnnotateEventDetail>>).detail;
    if (!detail || typeof detail.id !== 'string' || !detail.id) return;
    if (typeof detail.cfiRange !== 'string') return;
    const cfiRange = detail.cfiRange.trim();
    if (!cfiRange) return;

    const rendition = renditionRef.current;
    if (!rendition?.annotations) return;

    const id = detail.id;
    const previous = annotationRangesRef.current.get(id);
    if (previous) {
      // epub.js keys its store by CFI + type; remove the old range first so a
      // re-render cannot stack two marks for the same note.
      try {
        rendition.annotations.remove(previous, 'highlight');
      } catch {
        // The old mark may belong to a section that is already gone.
      }
    }

    const night =
      typeof document !== 'undefined' && document.documentElement.dataset.theme === 'night';
    const color =
      typeof detail.color === 'string' && detail.color
        ? detail.color
        : night
          ? 'rgba(232,200,120,0.34)'
          : 'rgba(217,177,95,0.38)';

    try {
      rendition.annotations.highlight(cfiRange, { id }, undefined, 'rr-hl', {
        fill: color,
        'fill-opacity': '1',
      });
      annotationRangesRef.current.set(id, cfiRange);
    } catch {
      // Invalid CFI range: ignore rather than take the reader down.
      annotationRangesRef.current.delete(id);
    }
  }, []);

  /** App → reader. Unknown ids are deliberately ignored. */
  const handleUnannotate = useCallback((event: Event) => {
    if (destroyedRef.current) return;
    const detail = (event as CustomEvent<Partial<UnannotateEventDetail>>).detail;
    if (!detail || typeof detail.id !== 'string' || !detail.id) return;

    const id = detail.id;
    const cfiRange = annotationRangesRef.current.get(id);
    if (!cfiRange) return;

    const rendition = renditionRef.current;
    if (rendition?.annotations) {
      try {
        rendition.annotations.remove(cfiRange, 'highlight');
      } catch {
        // Already detached with the section.
      }
    }
    annotationRangesRef.current.delete(id);
  }, []);

  /**
   * Read the manager's location immediately after a navigation. `relocated`
   * arrives a frame later; callers that await `goTo()` (chat citations, TTS)
   * should not then read the previous chapter from `getChapterText()`.
   */
  const syncLocation = useCallback(
    (rendition: EpubRendition) => {
      if (destroyedRef.current) return;
      const live = coerceLocation(rendition.currentLocation()) ?? rendition.location;
      if (!live) return;
      lastLocationRef.current = live;
      if (userMovedRef.current && live.start.cfi) {
        positionCfiRef.current = live.start.cfi;
      }
      updateChrome(live);
    },
    [updateChrome],
  );

  const turn = useCallback(
    async (direction: TurnDirection) => {
      const rendition = renditionRef.current;
      if (!rendition || !initializedRef.current) return;
      retryTargetRef.current = null;
      setFault(null);
      enablePersistence();
      try {
        if (direction === 'next') await rendition.next();
        else await rendition.prev();
        syncLocation(rendition);
      } catch {
        // displayerror owns the message; a boundary is not an error.
      }
    },
    [enablePersistence, syncLocation],
  );

  const prevTap = useEdgeTap(() => void turn('prev'));
  const nextTap = useEdgeTap(() => void turn('next'));

  const retry = useCallback(async () => {
    const rendition = renditionRef.current;
    const viewer = viewerRef.current;
    if (!rendition || !viewer) return;
    setFault(null);
    const target = retryTargetRef.current ?? lastLocationRef.current?.start.cfi;
    const result = await displayIntoViewer(rendition, viewer, target, RETRY_DISPLAY_TIMEOUT_MS);
    if (result === 'ok') {
      retryTargetRef.current = null;
      enablePersistence();
      syncLocation(rendition);
      return;
    }
    if (!destroyedRef.current) {
      setFault({
        title: 'reader.layoutFailedTitle',
        // The book stays loaded: this card sits over the viewer, not instead
        // of it, so a wider window or a second tap is enough to recover.
        detail: 'reader.layoutFailedBody',
        retry: true,
        library: true,
      });
    }
  }, [enablePersistence, syncLocation]);

  const dismissFault = useCallback(() => {
    retryTargetRef.current = null;
    setFault(null);
  }, []);

  const goTo = useCallback(
    async (location: ReaderLocation) => {
      if (!location || typeof location !== 'object') return;
      // A citation can be clicked while the archive is still opening. Wait for
      // the first display instead of losing the jump.
      if (!initializedRef.current) {
        if (destroyedRef.current) return;
        const ready = await withTimeout(
          new Promise<true>((resolve) => {
            readyWaitersRef.current.push(() => resolve(true));
          }),
          20000,
        );
        if (ready === 'timeout' || destroyedRef.current) return;
      }

      const rendition = renditionRef.current;
      if (!rendition) return;

      let target: string | number | null = null;
      if (typeof location.cfi === 'string') {
        const cfi = location.cfi.trim();
        if (cfi.startsWith('epubcfi(')) target = cfi;
      }
      if (target === null && typeof location.page === 'number' && Number.isFinite(location.page)) {
        // EPUB has no fixed pages: `page` is a 1-based spine section here.
        target = Math.max(0, Math.floor(location.page) - 1);
      }
      if (target === null) return;

      enablePersistence();
      setFault(null);
      retryTargetRef.current = target;
      const result = await displayWithTimeout(rendition, target, 8000);
      if (destroyedRef.current) return;
      if (result === 'ok') {
        retryTargetRef.current = null;
        syncLocation(rendition);
        mvh.jump(mvhPercentRef.current);
        return;
      }
      if (result === 'timeout') {
        setFault({
          title: 'reader.placeTimeoutTitle',
          detail: 'reader.placeTimeoutBody',
          retry: true,
        });
      } else {
        setFault({
          title: 'reader.placeFailedTitle',
          detail: 'reader.placeFailedBody',
          retry: false,
        });
      }
    },
    [enablePersistence, mvh, syncLocation],
  );

  const goToEntry = useCallback(
    async (entry: ReaderTocEntry) => {
      const rendition = renditionRef.current;
      if (!rendition || !entry.href) return;
      enablePersistence();
      setFault(null);
      retryTargetRef.current = entry.href;
      const direct = await displayWithTimeout(rendition, entry.href, 8000);
      if (destroyedRef.current) return;
      if (direct === 'ok') {
        retryTargetRef.current = null;
        syncLocation(rendition);
        mvh.jump(mvhPercentRef.current);
        return;
      }
      if (direct === 'timeout') {
        setFault({
          title: 'reader.chapterTimeoutTitle',
          detail: 'reader.chapterTimeoutBody',
          retry: true,
        });
        return;
      }

      // Nav hrefs can be relative to the nav document; fall back to the
      // resolved spine index, which epub.js accepts as a number.
      if (typeof entry.spineIndex === 'number') {
        retryTargetRef.current = entry.spineIndex;
        const indexed = await displayWithTimeout(rendition, entry.spineIndex, 8000);
        if (destroyedRef.current) return;
        if (indexed === 'ok') {
          retryTargetRef.current = null;
          syncLocation(rendition);
          mvh.jump(mvhPercentRef.current);
          return;
        }
      }

      setFault({
        title: 'reader.chapterFailedTitle',
        detail: 'reader.chapterFailedBody',
        retry: false,
      });
    },
    [enablePersistence, mvh, syncLocation],
  );

  /**
   * Jump to a 1-based page from the generated location map. It reuses `goTo`
   * so timeouts, faults and persistence behave exactly like a citation jump.
   */
  const goToPage = useCallback(
    async (requested: number): Promise<void> => {
      const locations = locationsReadyRef.current ? epubRef.current?.locations : null;
      if (!locations || locations.length() < 2) return;
      const total = locations.length() - 1;
      if (!Number.isFinite(requested)) return;
      const page = Math.min(total, Math.max(1, Math.round(requested)));
      const cfi = locations.cfiFromLocation(page - 1);
      if (typeof cfi !== 'string' || !cfi) return;
      await goTo({ cfi });
    },
    [goTo],
  );

  /**
   * Continuous reading keys, shared by the outer document and the section
   * iframe. Up/Down scroll a measured slice, PageUp/PageDown move a viewport,
   * Home/End jump to the ends, and Left/Right step to the previous/next page
   * in the location map (the same contract as continuous PDF reading).
   */
  const scrollContinuousByKey = useCallback(
    (key: string): boolean => {
      if (key === 'ArrowLeft' || key === 'ArrowRight') {
        const current = pagesRef.current;
        if (!current) return false;
        void goToPage(current.page + (key === 'ArrowRight' ? 1 : -1));
        return true;
      }
      const surface = epubScrollSurface(viewerRef.current);
      if (!surface) return false;
      return applyContinuousScroll(surface, key);
    },
    [goToPage],
  );

  /**
   * The CFI a live resize must re-anchor to. epub.js clears its views on
   * resize and otherwise falls back to `location.start`, which can land on the
   * start of the current spine section. Passing the reader's exact position to
   * `rendition.resize()` keeps the page under the reader when the window
   * changes size (including a fullscreen focus loss/return).
   */
  const currentLayoutCfi = useCallback(
    (): string | undefined =>
      lastLocationRef.current?.start.cfi ??
      positionCfiRef.current ??
      renditionRef.current?.location?.start.cfi ??
      undefined,
    [],
  );

  const repaintPalette = useCallback(() => {
    const rendition = renditionRef.current;
    if (!rendition) return;
    const palette = readReaderPalette();
    try {
      for (const contents of rendition.getContents()) {
        applyReaderPalette(contents, palette);
      }
    } catch {
      // Same rule as appearance: a theme repaint cannot throw the reader away.
    }
  }, []);

  const applyAppearance = useCallback((appearance: Appearance) => {
    if (destroyedRef.current || !appearance || typeof appearance !== 'object') return;

    const previousCss = appearanceCssRef.current;
    const css = appearanceCss(appearance);
    const margin =
      appearance.margin === 'narrow' ||
      appearance.margin === 'wide' ||
      appearance.margin === 'medium'
        ? appearance.margin
        : 'medium';
    const marginChanged = appliedMarginRef.current !== margin;
    const typographyChanged = css !== previousCss;

    appearanceRef.current = appearance;
    appearanceCssRef.current = css;
    appliedMarginRef.current = margin;
    appearanceGenerationRef.current += 1;
    const generation = appearanceGenerationRef.current;
    setMargin(margin);
    setTextSize(appearance.size);

    const rendition = renditionRef.current;
    if (rendition && typographyChanged) {
      try {
        for (const contents of rendition.getContents()) {
          applyReaderAppearance(contents, css);
        }
        // A font or line-height change reflows the iframe, but epub.js only
        // recomputes its page map on resize. A margin change is a different
        // box, so leave that resize to the layout effect below: sizing to the
        // outgoing width here would only build the page map twice.
        if (!marginChanged) {
          const viewer = viewerRef.current;
          if (viewer && viewer.clientWidth > 0 && viewer.clientHeight > 0) {
            rendition.resize(viewer.clientWidth, viewer.clientHeight, currentLayoutCfi());
          }
        }
      } catch {
        // Appearance is never allowed to break reading.
      }
    }

    // Phase 4 applies a theme by changing `data-theme` and then calling this
    // method; repaint the iframe palette in the same turn instead of waiting
    // for the attribute observer to fire. A theme-only call does no resize.
    repaintPalette();

    // A face that finishes loading after the resize above changes every line's
    // width without telling epub.js. Repaginate once it is ready, unless a
    // newer appearance replaced this one in the meantime.
    if (typographyChanged) {
      void waitForReaderFont(appearance).then(() => {
        if (destroyedRef.current || generation !== appearanceGenerationRef.current) return;
        const current = renditionRef.current;
        const currentViewer = viewerRef.current;
        if (!current || !currentViewer) return;
        if (currentViewer.clientWidth <= 0 || currentViewer.clientHeight <= 0) return;
        try {
          current.resize(
            currentViewer.clientWidth,
            currentViewer.clientHeight,
            currentLayoutCfi(),
          );
        } catch {
          // A resize during teardown is not an error worth surfacing.
        }
      });
    }
  }, [currentLayoutCfi, repaintPalette]);

  /**
   * A compact pane exists only inside a compare session, and compare uses one
   * global appearance for every pane: the Aa panel writes the global row and
   * per-book overrides never apply here. Resolve the global row (or default)
   * — never this book's own row — and re-resolve on every global write, so all
   * panes stay in step.
   */
  useEffect(() => {
    if (!compact) return;
    let cancelled = false;

    const apply = (next: Appearance): void => {
      if (!cancelled) applyAppearance(next);
    };

    const cached = readCachedAppearance(null);
    if (cached) apply(cached.appearance);

    void resolveAppearance(null).then((resolved) => apply(resolved.appearance));

    const unsubscribe = subscribeAppearance((change) => {
      if (change.key === GLOBAL_APPEARANCE_KEY) {
        void resolveAppearance(null).then((resolved) => apply(resolved.appearance));
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [applyAppearance, compact]);

  /**
   * Repaginate a margin change against the box the browser actually laid out.
   *
   * `data-margin` moves the rendition frame, never the iframe body (epub.js
   * owns that padding), so the new width exists only after React commits the
   * attribute. A layout effect runs after that commit, and reading
   * `clientWidth` flushes the new layout first — epub.js therefore receives
   * the measured column, not the outgoing one. Typography-only changes keep
   * their immediate resize in `applyAppearance` and do not reach this effect.
   */
  useLayoutEffect(() => {
    const rendition = renditionRef.current;
    const viewer = viewerRef.current;
    if (!rendition || !viewer) return;
    if (laidOutMarginRef.current === margin) return;
    if (viewer.clientWidth <= 0 || viewer.clientHeight <= 0) return;

    laidOutMarginRef.current = margin;
    try {
      rendition.resize(
        viewer.clientWidth,
        viewer.clientHeight,
        currentLayoutCfi(),
      );
    } catch {
      // A resize during teardown is not an error worth surfacing.
    }
  }, [currentLayoutCfi, margin]);

  const getLocation = useCallback((): ReaderLocation => {
    const cfi =
      lastLocationRef.current?.start.cfi ?? renditionRef.current?.location?.start?.cfi ?? '';
    return cfi ? { cfi } : {};
  }, []);

  const settleReadyWaiters = useCallback(() => {
    const waiters = readyWaitersRef.current;
    readyWaitersRef.current = [];
    for (const resolve of waiters) resolve();
  }, []);

  const getChapterText = useCallback(async (): Promise<string> => {
    // Phase 12 asks for the chapter as soon as a handle exists, which is
    // before the archive has finished opening. Wait for the first display
    // instead of returning the wrong (empty) chapter and letting the caller
    // cache it. A fatal book resolves the wait and this returns ''.
    if (!initializedRef.current) {
      if (destroyedRef.current) return '';
      const ready = await withTimeout(
        new Promise<true>((resolve) => {
          readyWaitersRef.current.push(() => resolve(true));
        }),
        20000,
      );
      if (ready === 'timeout' || destroyedRef.current) return '';
    }

    const epub = epubRef.current;
    if (!epub) return '';
    const location = lastLocationRef.current;
    const target = location?.start.href ?? location?.start.index ?? 0;
    try {
      let section = epub.spine.get(target);
      if (!section && location) section = epub.spine.get(location.start.index);
      if (section) {
        const text = await withTimeout(readSectionText(section, epub), 8000);
        if (text !== 'timeout' && text) return text;
      }
    } catch {
      // Fall through to the document currently mounted in the rendition.
    }

    try {
      const contents = renditionRef.current?.getContents() ?? [];
      const text = contents
        .map((entry) => {
          const body = entry.document?.body;
          return body ? elementText(body) : '';
        })
        .join(' ');
      return normalizeWhitespace(text);
    } catch {
      return '';
    }
  }, []);

  const handle = useMemo<ReaderHandle>(
    () => ({
      goTo,
      getLocation,
      applyAppearance,
      getChapterText,
    }),
    [applyAppearance, getChapterText, getLocation, goTo],
  );

  /**
   * The compare contract for this pane. It is deliberately separate from the
   * frozen `ReaderHandle`: progress is normalized 0–1, and a jump is expressed
   * as a fraction of the generated locations rather than a citation CFI.
   */
  const paneHandle = useMemo<ComparePaneHandle>(
    () => ({
      bookId: book.id,
      kind: 'epub',
      getFraction: () => {
        const location = lastLocationRef.current;
        const cfi = positionCfiRef.current ?? location?.start.cfi ?? '';
        const locations = locationsReadyRef.current ? epubRef.current?.locations : null;
        return progressPercent(locations, cfi, location?.start.percentage ?? 0);
      },
      goToFraction: async (fraction) => {
        const rendition = renditionRef.current;
        const locations = locationsReadyRef.current ? epubRef.current?.locations : null;
        if (!rendition || !initializedRef.current || !locations || locations.length() < 2) {
          return;
        }

        const total = locations.length() - 1;
        const index = Math.min(
          total,
          Math.max(0, Math.round(clampPercent(fraction) * total)),
        );
        const cfi = locations.cfiFromLocation(index);
        if (typeof cfi !== 'string' || !cfi) return;

        // Persist the position the reader chose before moving this pane to a
        // linked position. The jump itself must not overwrite that row.
        flush();
        silentJumpUntilRef.current = performance.now() + 1500;
        const result = await displayWithTimeout(rendition, cfi, 8000);
        if (destroyedRef.current) return;
        if (result !== 'ok') {
          silentJumpUntilRef.current = 0;
          return;
        }
        syncLocation(rendition);
      },
      getLabel: () => chapterLabelRef.current || displayTitle,
      isReady: () => status === 'ready' && locationsReadyRef.current,
    }),
    [book.id, displayTitle, flush, status, syncLocation],
  );
  usePublishComparePane(paneHandle);

  /* ---------------------------------------------------------------- */
  /* Boot: load, restore, then start persisting                        */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    if (typeof window === 'undefined' || chrome !== 'full') return;

    const onEditor = (event: Event): void => {
      const detail = (event as CustomEvent<{ open?: unknown }>).detail;
      if (detail && typeof detail.open === 'boolean') {
        setEditorOpen(detail.open);
      }
    };

    window.addEventListener(MARKDOWN_EDITOR_EVENT, onEditor);
    return () => window.removeEventListener(MARKDOWN_EDITOR_EVENT, onEditor);
  }, [chrome]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    if (editorOpen) return;
    if (typeof window === 'undefined') return;

    let cancelled = false;
    let disposed = false;
    let epub: EpubBook | null = null;
    let rendition: EpubRendition | null = null;
    let unsubscribeView: (() => void) | null = null;

    destroyedRef.current = false;
    initializedRef.current = false;
    persistEnabledRef.current = false;
    silentJumpUntilRef.current = 0;
    deepLinkRef.current = false;
    percentGenerationRef.current = null;
    lastLocationRef.current = null;
    locationsReadyRef.current = false;
    positionCfiRef.current = null;
    userMovedRef.current = false;
    retryTargetRef.current = null;
    chapterLabelRef.current = '';
    annotationRangesRef.current.clear();
    appliedViewRef.current = null;
    viewPrefsRef.current = getViewPrefs();
    setViewPrefs(getViewPrefs());
    setEffectiveFlow(getViewPrefs().flow);
    setStatus('opening');
    setFatal(null);
    setFault(null);
    closeToc();
    tocEntriesRef.current = [];
    setTocEntries([]);
    setChapterTitle('');
    setActiveHref(null);
    setActiveSpineIndex(null);
    setPercent(0);
    pagesRef.current = null;
    setPages(null);
    setAtStart(false);
    setAtEnd(false);
    setAnnouncement(null);

    const dispose = (): void => {
      if (disposed) return;
      disposed = true;
      settleReadyWaiters();

      if (unsubscribeView) {
        unsubscribeView();
        unsubscribeView = null;
      }

      if (rendition) {
        try {
          for (const contents of rendition.getContents()) {
            clearSpeechHighlight(contents.document);
          }
        } catch {
          // Already detached.
        }
        try {
          rendition.off('relocated', handleRelocated);
          rendition.off('displayerror', handleDisplayError);
          rendition.off('loaderror', handleDisplayError);
          rendition.off('selected', handleSelected);
        } catch {
          // Already destroyed.
        }
      }

      if (typeof window !== 'undefined') {
        window.removeEventListener('rr:annotate', handleAnnotate);
        window.removeEventListener('rr:unannotate', handleUnannotate);
      }
      annotationRangesRef.current.clear();
      bookmarkRangesRef.current.clear();

      // Book.destroy() destroys its rendition too; only call it directly if the
      // book never finished opening.
      if (epub) {
        try {
          epub.destroy();
        } catch {
          // Already destroyed.
        }
      } else if (rendition) {
        try {
          rendition.destroy();
        } catch {
          // Already destroyed.
        }
      }

      renditionRef.current = null;
      epubRef.current = null;
    };

    const fail = (title: MessageKey, detail: string): void => {
      if (cancelled) return;
      destroyedRef.current = true;
      dispose();
      setFatal({ title, detail });
      setStatus('fatal');
    };

    /**
     * Input listeners live on the section document itself. They are not
     * tracked for removal: the document is owned by the iframe and dies with
     * it, and retaining every chapter's Document here would keep the whole book
     * in memory. The attribute guard prevents duplicate binding if epub.js
     * reuses a document.
     */
    const bindInput = (contents: EpubContents): void => {
      const doc = contents.document;
      const win = contents.window;
      if (!doc || !win) return;
      const root = doc.documentElement;
      if (!root) return;
      if (root.hasAttribute('data-rr-input-bound')) return;
      root.setAttribute('data-rr-input-bound', 'true');

      // The body is its own gesture surface; the parent document's listeners
      // never see it. Marked and given the right touch-action for the layout.
      applySwipeSurface(contents, viewPrefsRef.current);

      let gestureStart: { x: number; y: number; at: number; id: number } | null = null;
      let frameTimer = 0;

      const frameElement = (): HTMLElement | null => {
        try {
          return win.frameElement as HTMLElement | null;
        } catch {
          return null;
        }
      };

      const snapFrameBack = (): void => {
        const frame = frameElement();
        if (!frame) return;
        frame.style.transition =
          'transform 160ms cubic-bezier(0.2, 0.8, 0.2, 1), opacity 160ms ease-out';
        frame.style.transform = 'translate3d(0, 0, 0)';
        frame.style.opacity = '1';
        if (frameTimer) win.clearTimeout(frameTimer);
        frameTimer = win.setTimeout(() => {
          frameTimer = 0;
          if (!frame.isConnected) return;
          frame.style.transition = '';
          frame.style.transform = '';
          frame.style.opacity = '';
          frame.style.willChange = '';
        }, 180);
      };

      const onKeyDown = (event: Event): void => {
        const keyboard = event as KeyboardEvent;
        if (keyboard.defaultPrevented) return;
        if (isEditableTarget(keyboard.target)) return;

        // Ctrl/Cmd+Shift+C toggles Contents, even while the book has focus:
        // the rendition lives in its own document, so the outer listener
        // would never see this key.
        if (isContentsShortcut(keyboard)) {
          keyboard.preventDefault();
          keyboard.stopPropagation();
          toggleToc();
          return;
        }

        if (keyboard.metaKey || keyboard.ctrlKey || keyboard.altKey) return;

        if (keyboard.key === 'Escape') {
          if (tocOpenRef.current) {
            keyboard.preventDefault();
            closeToc();
          }
          return;
        }
        if (tocOpenRef.current) return;
        const prefs = viewPrefsRef.current;
        if (prefs.flow === 'continuous') {
          if (scrollContinuousByKey(keyboard.key)) {
            keyboard.preventDefault();
            keyboard.stopPropagation();
          }
          return;
        }
        // Page-turn keys follow the chosen axis.
        const direction = pageTurnForKey(keyboard.key, prefs.flow, prefs.direction);
        if (!direction) return;
        keyboard.preventDefault();
        void turn(direction);
      };

      const onPointerDown = (event: Event): void => {
        const pointer = event as PointerEvent;
        // Mouse drags are selections, not page turns. Finger only.
        if (!isTouchPointer(pointer, win)) return;
        if (tocOpenRef.current) return;
        // Continuous mode owns its own scrolling; arming a swipe there would
        // race it. Fixed pages, on either axis, use the pointer handlers.
        if (viewPrefsRef.current.flow !== 'fixed') return;
        if (isSwipeBlocker(pointer.target, win)) return;
        gestureStart = {
          x: pointer.clientX,
          y: pointer.clientY,
          at: typeof performance !== 'undefined' ? performance.now() : Date.now(),
          id: pointer.pointerId,
        };
      };

      const onPointerMove = (event: Event): void => {
        const pointer = event as PointerEvent;
        const start = gestureStart;
        if (!start || start.id !== pointer.pointerId) return;
        if (tocOpenRef.current) return;
        const prefs = viewPrefsRef.current;
        if (prefs.flow !== 'fixed') return;
        if (win.getSelection?.()?.toString().trim()) return;

        const dx = pointer.clientX - start.x;
        const dy = pointer.clientY - start.y;
        const primary = prefs.direction === 'horizontal' ? dx : dy;
        const secondary = prefs.direction === 'horizontal' ? dy : dx;
        if (Math.abs(primary) < 10 || Math.abs(primary) < Math.abs(secondary)) return;

        const frame = frameElement();
        if (!frame) return;
        const axis = prefs.direction === 'horizontal' ? 'X' : 'Y';
        frame.style.transition = 'none';
        frame.style.willChange = 'transform, opacity';
        frame.style.transform = `translate${axis}(${primary * 0.55}px)`;
      };

      const onPointerUp = (event: Event): void => {
        const pointer = event as PointerEvent;
        const start = gestureStart;
        gestureStart = null;
        if (!start || start.id !== pointer.pointerId) return;
        const prefs = viewPrefsRef.current;
        if (tocOpenRef.current || prefs.flow !== 'fixed') {
          snapFrameBack();
          return;
        }
        // A drag that produced a text selection is a selection, not a swipe.
        if (win.getSelection?.()?.toString().trim()) {
          snapFrameBack();
          return;
        }
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const direction = swipeDirection(
          pointer.clientX - start.x,
          pointer.clientY - start.y,
          now - start.at,
          prefs.direction,
        );
        snapFrameBack();
        if (!direction) return;
        void turn(direction);
      };

      const onPointerCancel = (): void => {
        gestureStart = null;
        snapFrameBack();
      };

      // Hover over a bookmark underline: the marks pane sits above the iframe
      // with pointer-events none, so hit-test the iframe's mouse coordinates
      // against the parent-document `<g class="rr-bm">` boxes.
      const onHoverMove = (event: Event): void => {
        const move = event as MouseEvent;
        const frame = frameElement();
        const viewer = viewerRef.current;
        if (!frame || !viewer) return;
        const frameRect = frame.getBoundingClientRect();
        const x = move.clientX + frameRect.left;
        const y = move.clientY + frameRect.top;
        let found: Element | null = null;
        for (const mark of Array.from(viewer.querySelectorAll('.rr-bm'))) {
          const rect = mark.getBoundingClientRect();
          if (
            rect.width > 0 &&
            x >= rect.left &&
            x <= rect.right &&
            y >= rect.top &&
            y <= rect.bottom
          ) {
            found = mark;
            break;
          }
        }
        if (!found) {
          setBookmarkTip((previous) => (previous ? null : previous));
          return;
        }
        const id = found.getAttribute('data-id');
        const comments = id ? bookmarkCommentsRef.current.get(id) : undefined;
        if (!id || !comments || comments.length === 0) {
          setBookmarkTip((previous) => (previous ? null : previous));
          return;
        }
        const rect = found.getBoundingClientRect();
        setBookmarkTip({
          id,
          text: comments.join('\n\n'),
          x: rect.left + rect.width / 2,
          y: rect.bottom + 8,
        });
      };
      const onHoverLeave = (): void => setBookmarkTip(null);
      doc.addEventListener('mousemove', onHoverMove, { passive: true });
      doc.addEventListener('mouseleave', onHoverLeave);

      doc.addEventListener('keydown', onKeyDown, true);
      // Pointer events, not touch-only: this also works in desktop touch
      // emulation and leaves mouse drags alone via the primary-button guard.
      doc.addEventListener('pointerdown', onPointerDown, { passive: true });
      doc.addEventListener('pointermove', onPointerMove, { passive: true });
      doc.addEventListener('pointerup', onPointerUp, { passive: true });
      doc.addEventListener('pointercancel', onPointerCancel, { passive: true });
      // A footnote/chapter link inside the book is a real navigation too.
      contents.on?.('linkClicked', enablePersistence);
    };

    const generateLocations = async (
      opened: EpubBook,
      existing?: Promise<unknown>,
    ): Promise<void> => {
      try {
        // A percentage-only resume may already have started the build during
        // boot. Await that queue instead of starting a second one.
        if (existing) await existing;
        else await generateLocationsInIdle(opened.locations, countSections(opened));
        if (cancelled || destroyedRef.current) return;
        if (opened.locations.length() === 0) return;

        // Locations are usable now even if persisting them fails (quota, private
        // mode). Percentages should not stay at zero because of a cache miss.
        locationsReadyRef.current = true;
        const location = lastLocationRef.current;
        if (location) {
          updateChrome(location);
          mvh.observe(mvhPercentRef.current);
        }
        // Persist the corrected percentage without adding another CFI write
        // while a deep link is still in charge.
        schedulePersist();

        const serialized = opened.locations.save();
        if (!serialized || serialized === '[]') return;
        try {
          await saveStoredLocations(book.id, serialized);
        } catch {
          // Next open regenerates; this session still has correct percentages.
        }
      } catch {
        // Locations are an optimisation. The location's own percentage and the
        // chapter title keep working when generation fails.
      }
    };

    const boot = async (): Promise<void> => {
      try {
        // The shared loader retries and logs the real cause; the reader keeps
        // its own translated sentence instead of showing raw fetch text.
        const factory = await loadEpubEngine().catch(() => {
          throw new Error('reader.engineLoadFailed');
        });
        if (cancelled) return;

        const buffer = await book.fileBlob.arrayBuffer();
        if (cancelled) return;
        if (buffer.byteLength === 0) {
          throw new Error('reader.storedFileEmpty');
        }

        const opened = factory();
        epub = opened;
        epubRef.current = opened;

        // `book.opened` never rejects. `book.open()` is the only place an
        // archive/OPF failure surfaces, so catch it here; the outer catch calls
        // fail() -> dispose() -> book.destroy(), which revokes the archive's
        // object URLs. Never use `opened` as the open-error gate.
        let openTimedOut = false;
        try {
          const result = await withTimeout(opened.open(buffer), 15000);
          openTimedOut = result === 'timeout';
        } catch {
          if (cancelled) return;
          throw new Error('reader.notAnEpub');
        }
        if (cancelled) return;
        if (openTimedOut) {
          throw new Error('reader.epubTimeout');
        }

        // Sanitise every section before it can be written into the rendition
        // iframe. The serialize hook is the pre-paint lock: it runs on the
        // serialised XHTML after the section is parsed and before the iframe
        // is written. The content hook is the defence-in-depth pass on the
        // live document. Neither relies on the sandbox alone.
        const spineHooks = (
          opened.spine as unknown as { hooks?: EpubSpineHooks }
        ).hooks;
        spineHooks?.content?.register((document: Document) => {
          try {
            sanitizeEpubDocument(document);
          } catch {
            // A malformed section still reaches the sandboxed iframe; the
            // serialize hook below gets another chance.
          }
        });
        spineHooks?.serialize?.register((output, section) => {
          try {
            section.output = sanitizeEpubSectionHtml(output);
          } catch {
            // Refuse the section rather than fall through to unsanitised XHTML.
            section.output = '';
          }
        });

        // Navigation is not part of open(). A broken or slow nav must not make
        // a readable book fatal: use a short bound and fall back to no TOC. Do
        // not await `book.opened`; the rendition queue waits on it internally,
        // and displayWithTimeout is the first-paint readiness bound.
        let entries: TocEntry[] = [];
        try {
          const navigationResult = await withTimeout(opened.loaded.navigation, 4000);
          if (cancelled) return;
          if (navigationResult !== 'timeout') {
            entries = flattenToc(navigationResult.toc ?? [], (href) =>
              resolveSpineIndex(opened, href),
            );
          }
        } catch {
          // A broken nav is not a broken book. The drawer explains itself and
          // the top bar falls back to the section filename.
          entries = [];
        }
        if (cancelled) return;
        tocEntriesRef.current = entries;
        setTocEntries(entries);

        // Read all three before constructing the rendition: the first display
        // must already be the reader's position *and* its saved view shape.
        const [storedLocations, savedProgress, loadedView] = await Promise.all([
          loadStoredLocations(book.id),
          loadStoredProgress(book.id),
          loadViewPrefs(),
        ]);
        if (cancelled) return;

        const deepLink =
          chrome === 'full' ? readDeepLinkCfi(window.location.search) : null;
        deepLinkRef.current = Boolean(deepLink);
        // A deep link is a peek: it outranks stored progress but is not written
        // back until the reader turns a page.
        persistEnabledRef.current = !deepLink;

        let hasLocations = false;
        if (storedLocations) {
          try {
            opened.locations.load(storedLocations);
            hasLocations = opened.locations.length() > 0;
            locationsReadyRef.current = hasLocations;
          } catch {
            hasLocations = false;
            locationsReadyRef.current = false;
          }
        }

        /**
         * A rebuilt Markdown book carries `percent` with no CFI: Phase 1 drops
         * the position because the old CFI points into deleted text. Resolve it
         * to a real location before the first paint. A one-chapter Markdown
         * file has no spine index to guess from, so a short location build is
         * the only honest way to reach its old place; a large book falls back
         * to the proportional spine section rather than waiting indefinitely.
         * A fresh book (percent 0) never pays for this.
         */
        let percentTarget: string | number | null = null;
        const savedPercent = savedProgress?.percent;
        if (
          !deepLink &&
          !savedProgress?.cfi &&
          typeof savedPercent === 'number' &&
          Number.isFinite(savedPercent) &&
          savedPercent > 0.001
        ) {
          const percentValue = savedPercent;
          let exact: string | null = hasLocations
            ? cfiAtPercent(opened.locations, percentValue)
            : null;

          if (!exact) {
            try {
              const generation = opened.locations.generate(LOCATIONS_CHARS);
              // Keep the in-flight build: the idle pass below awaits this one
              // instead of starting a second queue on the same Locations object.
              percentGenerationRef.current = generation;
              const generated = await withTimeout(generation, PERCENT_ANCHOR_TIMEOUT_MS);
              if (cancelled) return;
              if (generated !== 'timeout' && opened.locations.length() > 1) {
                hasLocations = true;
                locationsReadyRef.current = true;
                exact = cfiAtPercent(opened.locations, percentValue);
              }
            } catch {
              exact = null;
            }
          }

          if (exact) {
            percentTarget = exact;
          } else {
            // Never open page one: land on the spine section that contains the
            // preserved fraction. The generated map still corrects the percent
            // readout, and the next persisted CFI makes later opens exact.
            const sections = countSections(opened);
            if (sections > 0) {
              percentTarget = Math.min(
                sections - 1,
                Math.max(0, Math.round(percentValue * (sections - 1))),
              );
            }
          }
        }

        // Refuse to display into a collapsed box. On a phone the viewer can
        // still be 0-height when the archive finishes opening (loading overlay,
        // unmeasured flex parent, very narrow viewport). Pagination maths needs
        // a real column; scroll mode does not. Measure first, wait a bounded
        // 3 s for layout, then choose the flow the box can actually support.
        const initialBox = await waitForViewerBox(viewer, VIEWER_BOX_WAIT_MS);
        if (cancelled) return;
        const scrolledFallback = initialBox === null;

        // A stored preference wins over the default, but never over the
        // honest fallback: a collapsed box cannot paginate.
        const initialFlow: ReaderFlow = scrolledFallback ? 'continuous' : loadedView.flow;
        const initialFlowOption = initialFlow === 'continuous' ? 'scrolled-doc' : 'paginated';
        const initialSpreadOption =
          initialFlow === 'fixed' &&
          loadedView.spread === 2 &&
          (initialBox?.width ?? 0) >= TWO_PAGE_MIN_WIDTH
            ? 'auto'
            : 'none';

        viewPrefsRef.current = { ...loadedView, flow: initialFlow };
        setViewPrefs(loadedView);
        setEffectiveFlow(initialFlow);
        appliedViewRef.current = { ...loadedView, flow: initialFlow };

        /**
         * One rendition factory, shared by the first paint and every layout
         * change. The content hook applies both the current stylesheet and the
         * input bindings before the first section is painted, so a rebuilt
         * rendition keeps arrows, keys, swipes and highlights from frame one.
         */
        const makeRendition = (flowOption: string, spreadOption: string): EpubRendition => {
          // epub-types.ts describes the narrow surface this app relies on; the
          // sandbox switches are real epub.js settings but not in that type.
          const renderTo = opened.renderTo as unknown as (
            element: Element,
            options: Record<string, unknown>,
          ) => EpubRendition;
          const rendered = renderFrame(viewer);
          // Keep `this` = opened: epub.js's Rendition constructor reads
          // `book.spine`, so an unbound function reference loses the book.
          // Numeric sizes also stop epub.js attaching its own bare `window`
          // resize listener, which clears the views and re-displays without a
          // CFI (resetting the reader to the start of the chapter). The
          // ResizeObserver below owns resizing and passes the exact anchor.
          const created = renderTo.call(opened, viewer, {
            flow: flowOption,
            width: rendered?.width ?? '100%',
            height: rendered?.height ?? '100%',
            spread: spreadOption,
            // The iframe sandbox is `allow-same-origin` only. NEVER set
            // allowScriptedContent: allow-scripts + allow-same-origin would
            // let book content run as this origin. Popups stay closed too.
            allowScriptedContent: false,
            allowPopups: false,
          });
          created.on('relocated', handleRelocated);
          created.on('displayerror', handleDisplayError);
          created.on('loaderror', handleDisplayError);
          created.on('selected', handleSelected);
          // The section document is its own touch surface. Re-assert it on every
          // render because a fresh section body starts from the stylesheet's
          // value (pan-y), while vertical mode must keep native scrolling.
          created.on('rendered', () => {
            try {
              for (const contents of created.getContents()) {
                applySwipeSurface(contents, viewPrefsRef.current);
              }
            } catch {
              // A rendition torn down mid-render has no contents to mark.
            }
            // An old bookmark can only recover its range once its section is
            // rendered; retry while any row still lacks a mark.
            if (bookmarkPendingRef.current) syncBookmarksRef.current();
          });
          created.hooks.content.register((contents: EpubContents) => {
            // Third pass, on the document epub.js actually rendered. The
            // serialize pass above is what protects first paint; this catches
            // anything a future epub.js path might inject later.
            try {
              if (contents.document) sanitizeEpubDocument(contents.document);
            } catch {
              // The sandbox remains the hard boundary.
            }
            installReaderShell(contents);
            // epub.js creates an untitled iframe; give assistive tech a name.
            const frame = contents.document?.defaultView?.frameElement;
            if (frame) {
              frame.setAttribute(
                'title',
                translateRef.current('reader.bookText', { title: displayTitle }),
              );
            }
            if (appearanceCssRef.current) {
              applyReaderAppearance(contents, appearanceCssRef.current);
            }
            bindInput(contents);
          });
          return created;
        };

        const activeRendition = makeRendition(initialFlowOption, initialSpreadOption);
        rendition = activeRendition;
        renditionRef.current = activeRendition;
        bookmarkRangesRef.current.clear();
        syncBookmarksRef.current();

        // Phase 9's note/highlight bridge. One pair of window listeners for the
        // life of the book; the rendition they target changes on a rebuild.
        // Compact compare panes are not the route book, so they never consume
        // the primary book's annotations.
        if (typeof window !== 'undefined' && chrome === 'full') {
          window.addEventListener('rr:annotate', handleAnnotate);
          window.addEventListener('rr:unannotate', handleUnannotate);
        }

        // Covers the case where the appearance panel mounted first and called
        // applyAppearance before this rendition existed.
        applyAppearance(appearanceRef.current);
        repaintPalette();

        /**
         * Rebuild the rendition with a new flow/spread and put the reader back
         * on the exact CFI it was showing. A pref change is a layout change,
         * not a navigation: page one must never appear. A direction-only
         * change repaints the touch surfaces and leaves the rendition alone.
         */
        let rebuildToken = 0;

        const paintSwipeSurface = (prefs: ViewPrefs): void => {
          const active = renditionRef.current;
          if (!active) return;
          try {
            for (const contents of active.getContents()) {
              applySwipeSurface(contents, prefs);
            }
          } catch {
            // A rendition torn down mid-change has no contents to mark.
          }
        };

        /** A collapsed box cannot paginate; scroll is the honest fallback. */
        const resolveFlow = (next: ViewPrefs): ReaderFlow =>
          next.flow === 'continuous' || !viewerBox(viewer) ? 'continuous' : 'fixed';

        const rebuildView = async (next: ViewPrefs, effective: ReaderFlow): Promise<void> => {
          if (cancelled || destroyedRef.current || !initializedRef.current) return;
          const applied = appliedViewRef.current;
          const nextBuilt: ViewPrefs = { ...next, flow: effective };
          const layoutChanged =
            !applied ||
            applied.flow !== effective ||
            (effective === 'fixed' && applied.spread !== next.spread);

          if (!layoutChanged) {
            // Direction is a gesture property, not a layout property. Keep the
            // current page and just teach the iframes which axis to own.
            const directionChanged = applied.direction !== next.direction;
            viewPrefsRef.current = nextBuilt;
            appliedViewRef.current = nextBuilt;
            setViewPrefs(next);
            if (directionChanged) paintSwipeSurface(nextBuilt);
            return;
          }

          const token = (rebuildToken += 1);
          const targetCfi =
            positionCfiRef.current ?? lastLocationRef.current?.start.cfi ?? null;
          const nextFlowOption = effective === 'continuous' ? 'scrolled-doc' : 'paginated';
          const nextSpreadOption =
            effective === 'fixed' &&
            next.spread === 2 &&
            (viewerBox(viewer)?.width ?? 0) >= TWO_PAGE_MIN_WIDTH
              ? 'auto'
              : 'none';

          // Arrows, keys and swipes read this synchronously; update it before
          // the old rendition is torn down.
          viewPrefsRef.current = nextBuilt;
          appliedViewRef.current = nextBuilt;
          setViewPrefs(next);
          setEffectiveFlow(effective);

          const previous = rendition;
          rendition = null;
          renditionRef.current = null;
          if (previous) {
            try {
              previous.off('relocated', handleRelocated);
              previous.off('displayerror', handleDisplayError);
              previous.off('loaderror', handleDisplayError);
              previous.off('selected', handleSelected);
            } catch {
              // Already detached.
            }
            try {
              previous.destroy();
            } catch {
              // Already detached.
            }
          }

          try {
            const active = makeRendition(nextFlowOption, nextSpreadOption);
            rendition = active;
            renditionRef.current = active;
            bookmarkRangesRef.current.clear();
            syncBookmarksRef.current();

            // Appearance is a separate system: re-apply the live panel values
            // to the fresh rendition instead of trusting the boot-time copy.
            applyAppearance(appearanceRef.current);
            repaintPalette();

            if (token !== rebuildToken || cancelled || destroyedRef.current) return;

            // A relocation during the re-display must not overwrite the exact
            // pre-switch CFI with a neighbouring page start.
            userMovedRef.current = false;

            const first = await displayIntoViewer(
              active,
              viewer,
              targetCfi ?? undefined,
              8000,
            );
            if (token !== rebuildToken || cancelled || destroyedRef.current) return;
            await nextFrame();
            let live = coerceLocation(active.currentLocation());

            // The page map can land on the nearest page start. Re-display the
            // exact CFI once, the same discipline the first paint uses.
            if (targetCfi && first === 'ok' && live?.start.cfi !== targetCfi) {
              const again = await displayWithTimeout(active, targetCfi, 8000);
              if (token !== rebuildToken || cancelled || destroyedRef.current) return;
              if (again === 'ok') {
                await nextFrame();
                live = coerceLocation(active.currentLocation()) ?? live;
              }
            }

            if (live) {
              lastLocationRef.current = live;
              updateChrome(live);
            }

            if (first !== 'ok') {
              retryTargetRef.current = targetCfi;
              setFault({
                title: 'reader.savePlaceFailedTitle',
                detail: 'reader.savePlaceFailedBody',
                retry: true,
              });
              return;
            }

            if (targetCfi) {
              // Keep the pre-switch CFI even when pagination maps it to a
              // neighbouring page; a reload must not lose the exact place.
              positionCfiRef.current = targetCfi;
              userMovedRef.current = true;
            }
            retryTargetRef.current = null;
            setFault(null);
            schedulePersist();
          } catch {
            if (cancelled || destroyedRef.current) return;
            setFault({
              title: 'reader.layoutChangeFailedTitle',
              detail: 'reader.layoutChangeFailedBody',
              retry: false,
            });
          }
        };

        // The section links /reader-fonts.css asynchronously. The first paint
        // gets a short bound only: 700 ms is enough for a same-origin face and
        // a font that never arrives must not keep the book closed. The face is
        // waited for again after the page is visible, and the saved CFI is
        // re-anchored once there — the resume-lands-one-page-early fix survives
        // without gating the open.
        await waitForReaderFont(appearanceRef.current, FIRST_PAINT_FONT_TIMEOUT_MS);
        if (cancelled) return;

        const candidates: Array<string | number> = [];
        if (deepLink) candidates.push(deepLink);
        if (savedProgress?.cfi && savedProgress.cfi !== deepLink) {
          candidates.push(savedProgress.cfi);
        }
        if (percentTarget !== null && !candidates.includes(percentTarget)) {
          candidates.push(percentTarget);
        }

        let usedCandidate: string | number | null = null;
        let displayed = false;
        let savedPageTimedOut = false;

        for (const candidate of candidates) {
          const result = await displayIntoViewer(
            activeRendition,
            viewer,
            candidate,
            SAVED_PAGE_TIMEOUT_MS,
          );
          if (cancelled) return;
          if (result === 'ok') {
            usedCandidate = candidate;
            displayed = true;
            break;
          }
          if (result === 'timeout') {
            // Never fail the book on a slow paint. Note that the saved page did
            // not settle and open the start below; persistence stays off so the
            // stored CFI is not replaced by page one. "Try again" retries it.
            savedPageTimedOut = true;
            break;
          }
          // `error` = rejected CFI. Fall through to the next candidate / page
          // one without blanking the screen.
        }

        if (!displayed) {
          const result = await displayIntoViewer(
            activeRendition,
            viewer,
            undefined,
            FIRST_DISPLAY_TIMEOUT_MS,
          );
          if (cancelled) return;
          if (result !== 'ok') {
            // Recoverable by design: the archive stays open, the rendition
            // stays alive, and the card below offers Try again instead of
            // sending the reader back to the shelf.
            initializedRef.current = true;
            settleReadyWaiters();
            retryTargetRef.current = savedProgress?.cfi ?? null;
            setStatus('ready');
            setFault({
              title: 'reader.layoutFailedTitle',
              detail: 'reader.layoutFailedBody',
              retry: true,
              library: true,
            });
            return;
          }
        }

        if (savedPageTimedOut) {
          // Do not let the next relocation overwrite the saved CFI with the
          // page we only managed to show. A real page turn re-enables writes.
          persistEnabledRef.current = false;
        }

        // Let epub.js report the location of the page we just displayed before
        // the chrome (and the stale-row overwrite) reads it. One frame is the
        // normal path; the second covers managers that queue the report.
        await nextFrame();
        await nextFrame();
        if (cancelled) return;

        const live =
          coerceLocation(activeRendition.currentLocation()) ??
          activeRendition.location ??
          lastLocationRef.current;
        if (live) {
          lastLocationRef.current = live;
          updateChrome(live);
        }

        // The chapter title replaces "Opening…" in the bar above the viewer,
        // which can change the viewer's height by a few pixels. Resize to the
        // final box now; the saved CFI is re-anchored after the font settles,
        // once the page is visible (see below).
        await nextFrame();
        if (cancelled) return;
        const finalBox = viewerBox(viewer);
        if (finalBox) {
          try {
            activeRendition.resize(finalBox.width, finalBox.height);
          } catch {
            // A resize failure leaves the earlier page map; readable.
          }
        }

        // A clean restore keeps the exact stored CFI. Repagination caused by a
        // font load or a resize must not rewrite the reader's position with a
        // nearby page start; only an actual turn updates it.
        const restoredSavedPosition =
          !deepLink && Boolean(savedProgress?.cfi) && usedCandidate === savedProgress?.cfi;
        if (restoredSavedPosition) {
          positionCfiRef.current = savedProgress?.cfi ?? live?.start.cfi ?? null;
          userMovedRef.current = false;
        } else {
          positionCfiRef.current =
            live?.start.cfi ?? (typeof usedCandidate === 'string' ? usedCandidate : null);
          userMovedRef.current = !deepLink && !savedPageTimedOut;
        }

        initializedRef.current = true;
        settleReadyWaiters();
        mvh.observe(mvhPercentRef.current);
        setStatus('ready');

        // A pref changed while the book was opening is still in IDB. Start
        // listening only now: the boot above already used its own snapshot.
        const applyViewPrefs = (next: ViewPrefs): void => {
          const effective = resolveFlow(next);
          const forcedScroll = next.flow === 'fixed' && effective === 'continuous';
          void rebuildView(next, effective).then(() => {
            if (!forcedScroll || cancelled || destroyedRef.current) return;
            setFault({
              title: 'reader.scrollTitle',
              detail: 'reader.scrollFallback',
              retry: false,
            });
          });
        };
        unsubscribeView = subscribeViewPrefs(applyViewPrefs);
        const latestView = getViewPrefs();
        void rebuildView(latestView, resolveFlow(latestView));

        if (deepLink && usedCandidate !== deepLink) {
          const usedStored = Boolean(savedProgress?.cfi) && usedCandidate === savedProgress?.cfi;
          setFault({
            title: 'reader.citationMissingTitle',
            detail: usedStored
              ? 'reader.citationMissingBody'
              : 'reader.citationMissingStartBody',
            retry: false,
          });
        } else if (savedPageTimedOut) {
          setFault({
            title: 'reader.savedPageUnsettledTitle',
            detail: 'reader.savedPageUnsettledBody',
            retry: true,
            library: true,
          });
        } else if (scrolledFallback) {
          setFault({
            title: 'reader.scrollTitle',
            detail: 'reader.scrollFallback',
            retry: false,
          });
        } else {
          // A failed candidate can leave a displayerror overlay behind even when
          // the fallback page rendered. The book is readable now.
          setFault(null);
        }

        // Post-paint settle, in one pass: wait for the real reading face, resize
        // to the box the visible page actually has, and re-anchor the saved CFI
        // a single time. The first paint already used that CFI; this corrects
        // the page map built before the late font landed.
        void (async () => {
          const stillCurrent = (): boolean =>
            !cancelled && !destroyedRef.current && renditionRef.current === activeRendition;
          try {
            await waitForReaderFont(appearanceRef.current, FONT_SETTLE_TIMEOUT_MS);
          } catch {
            // A browser without FontFaceSet keeps its fallback stack.
          }
          if (!stillCurrent()) return;

          const settledBox = viewerBox(viewer);
          if (settledBox) {
            try {
              activeRendition.resize(settledBox.width, settledBox.height);
            } catch {
              // Keep the current page map.
            }
          }
          if (!restoredSavedPosition || !savedProgress?.cfi) return;

          const reanchored = await displayWithTimeout(
            activeRendition,
            savedProgress.cfi,
            SAVED_PAGE_TIMEOUT_MS,
          );
          if (!stillCurrent()) return;
          if (reanchored !== 'ok') return;
          await nextFrame();
          if (!stillCurrent()) return;
          const settled =
            coerceLocation(activeRendition.currentLocation()) ?? lastLocationRef.current;
          if (settled) {
            lastLocationRef.current = settled;
            updateChrome(settled);
          }
        })();

        // Normal opens record the position immediately (and bump
        // lastOpenedAt), which also overwrites a stored CFI that this copy of
        // the book no longer accepts. A deep link waits for a real page turn,
        // and a timed-out saved page keeps its CFI until the reader turns one.
        if (!deepLink && !savedPageTimedOut) schedulePersist();

        if (!hasLocations) {
          void generateLocations(opened, percentGenerationRef.current ?? undefined);
        }
      } catch (error) {
        if (cancelled) return;
        fail('reader.fatalTitle', errorMessage(error) || 'reader.fatalDetailGeneric');
      }
    };

    void boot();

    return () => {
      cancelled = true;
      destroyedRef.current = true;

      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      // Last chance: an Astro transition or a closing tab still gets the CFI.
      flush();
      dispose();
    };
  }, [
    book.id,
    applyAppearance,
    chrome,
    closeToc,
    editorOpen,
    flush,
    handleAnnotate,
    handleDisplayError,
    handleRelocated,
    handleSelected,
    handleUnannotate,
    mvh,
    repaintPalette,
    schedulePersist,
    scrollContinuousByKey,
    settleReadyWaiters,
    toggleToc,
    turn,
    updateChrome,
  ]);

  /* ---------------------------------------------------------------- */
  /* Page lifecycle and chrome                                        */
  /* ---------------------------------------------------------------- */

  /**
   * Stored bookmarks with a CFI range are underlined for the life of the
   * book. Old rows without a range get a best-effort range recovered from
   * their excerpt and persisted. Point/page bookmarks stay unmarked. Hovering
   * an underline shows the notes linked to that bookmark, if any.
   */
  useEffect(() => {
    if (chrome !== 'full') return undefined;

    let cancelled = false;
    let token = 0;

    const sync = (): void => {
      const rendition = renditionRef.current;
      if (!rendition?.annotations?.underline) return;
      const currentToken = ++token;
      void Promise.all([listBookmarks(book.id), listNotes(book.id)])
        .then(([bookmarkRows, notes]) => {
          const rows = bookmarkRows as Bookmark[];
          if (
            cancelled ||
            currentToken !== token ||
            renditionRef.current !== rendition
          ) {
            return;
          }
          const desired = new Map<string, string>();
          const comments = new Map<string, string[]>();
          let pendingDerive = false;

          for (const row of rows) {
            let range = typeof row.cfiRange === 'string' ? row.cfiRange.trim() : '';
            if (!range) {
              const derived = deriveBookmarkRange(rendition, row);
              if (derived) {
                range = derived;
                if (!bookmarkPersistTriedRef.current.has(row.id)) {
                  bookmarkPersistTriedRef.current.add(row.id);
                  void saveBookmark({ ...row, cfiRange: derived }).catch(() => {
                    // Session mark still works; a later load retries.
                  });
                }
              }
            }
            if (row.id && range && isEpubCfi(range)) desired.set(row.id, range);
            if (row.id && !row.cfiRange && row.cfi && row.excerpt && !desired.has(row.id)) {
              pendingDerive = true;
            }
            if (row.id) {
              const bodies = notesForBookmark(notes, row.id)
                .map((note) => note.body.trim())
                .filter(Boolean);
              if (bodies.length > 0) comments.set(row.id, bodies);
            }
          }
          bookmarkPendingRef.current = pendingDerive;
          bookmarkCommentsRef.current = comments;

          for (const [id, cfi] of bookmarkRangesRef.current) {
            if (desired.get(id) === cfi) continue;
            try {
              rendition.annotations.remove(cfi, 'underline');
            } catch {
              // The mark may belong to a section already unloaded.
            }
            bookmarkRangesRef.current.delete(id);
          }
          for (const [id, cfi] of desired) {
            if (bookmarkRangesRef.current.get(id) === cfi) continue;
            try {
              rendition.annotations.underline(cfi, { id }, undefined, 'rr-bm');
              bookmarkRangesRef.current.set(id, cfi);
            } catch {
              // Invalid CFI range or unloaded section; ignore this mark.
              bookmarkRangesRef.current.delete(id);
            }
          }
        })
        .catch(() => {
          // A locked store leaves the text readable without marks.
        });
    };

    syncBookmarksRef.current = sync;
    sync();

    const unsubscribe = onArtifactsChanged((detail) => {
      if (detail.bookId && detail.bookId !== book.id) return;
      // Bookmark changes repaint the marks; note changes refresh hover comments.
      sync();
    });

    return () => {
      cancelled = true;
      unsubscribe();
      syncBookmarksRef.current = () => {};
    };
  }, [book.id, chrome]);

  useEffect(() => {
    if (typeof document === 'undefined') return;

    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') flush();
    };
    const onPageHide = (): void => flush();

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [flush]);

  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(() => repaintPalette());
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    return () => observer.disconnect();
  }, [repaintPalette]);

  /**
   * Listen caption → transient in-text word mark.
   *
   * The caption band is the guaranteed layer; this paint is best effort. It
   * only touches the rendered section's text nodes (never epub.js
   * annotations), clears on pause/stop, on every relocation and on unmount,
   * and silently gives up when the current section has no matching range — a
   * moved chapter, a note-style range across inline markup or a detached
   * iframe all leave the band authoritative.
   */
  useEffect(() => {
    if (typeof window === 'undefined' || chrome !== 'full') return;

    const onState = (event: Event): void => {
      const detail = (event as CustomEvent<TtsCaptionStateDetail | undefined>).detail;
      if (detail?.status === 'playing' || detail?.speaking === true) return;
      clearSpeechHighlightInView();
    };

    const onBoundary = (event: Event): void => {
      if (destroyedRef.current) return;
      const detail = (event as CustomEvent<TtsCaptionBoundaryDetail | undefined>).detail;
      if (!detail || typeof detail.sentence !== 'string' || !detail.sentence) return;

      const rendition = renditionRef.current;
      if (!rendition) return;

      let documents: Document[] = [];
      try {
        for (const contents of rendition.getContents()) {
          if (contents?.document) documents.push(contents.document);
        }
      } catch {
        return;
      }
      if (documents.length === 0) return;

      // `paintSpeechHighlight` clears the previous mark itself, except in a
      // document the reader is actively selecting; the first section that
      // contains the sentence wins and the rest keep no mark.
      for (const doc of documents) {
        try {
          if (paintSpeechHighlight(doc, detail)) return;
        } catch {
          // A detached or hostile document leaves the caption in charge.
        }
      }
    };

    window.addEventListener(TTS_CAPTION_STATE_EVENT, onState);
    window.addEventListener(TTS_CAPTION_BOUNDARY_EVENT, onBoundary);

    return () => {
      window.removeEventListener(TTS_CAPTION_STATE_EVENT, onState);
      window.removeEventListener(TTS_CAPTION_BOUNDARY_EVENT, onBoundary);
      clearSpeechHighlightInView();
    };
  }, [chrome, clearSpeechHighlightInView]);

  useEffect(() => {
    const element = viewerRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;

    let frame = 0;
    let reanchorTimer = 0;

    const applyResize = (): void => {
      frame = 0;
      const rendition = renditionRef.current;
      if (!rendition) return;

      // F11 fullscreen loses its height while Alt+Tab or the Start menu takes
      // focus. Rebuilding the views for that temporary size repaginates the
      // book and resets it to the start of the chapter. Wait for the window to
      // be focused again, then reconcile only a real size change.
      if (!document.hasFocus() || document.visibilityState === 'hidden') return;

      const width = element.clientWidth;
      const height = element.clientHeight;
      if (width <= 0 || height <= 0) return;

      // The epub.js container records the numeric size the rendition was last
      // built at as inline pixels. Equal means there is nothing to relayout;
      // this also keeps a blur→focus bounce from re-displaying the section for
      // no reason. Use the style box, not clientWidth: in continuous mode a
      // vertical scrollbar shrinks clientWidth even when the layout matches.
      const surface = epubScrollSurface(element);
      if (surface) {
        const builtWidth = Number.parseFloat(surface.style.width);
        const builtHeight = Number.parseFloat(surface.style.height);
        if (
          Number.isFinite(builtWidth) &&
          Number.isFinite(builtHeight) &&
          Math.round(builtWidth) === Math.round(width) &&
          Math.round(builtHeight) === Math.round(height)
        ) {
          return;
        }
      }

      const anchor = currentLayoutCfi();
      try {
        rendition.resize(width, height, anchor);
      } catch {
        // A resize during teardown is not an error worth surfacing.
        return;
      }

      if (!anchor) return;
      if (reanchorTimer) window.clearTimeout(reanchorTimer);
      const targetRendition = rendition;
      const targetAnchor = anchor;
      reanchorTimer = window.setTimeout(() => {
        reanchorTimer = 0;
        if (renditionRef.current !== targetRendition) return;
        // epub.js clears its views on resize and its first re-display against
        // fresh views can land at the section start. Once the resized view
        // exists, display the exact anchor once more to keep the place.
        void targetRendition.display(targetAnchor).catch(() => {});
      }, RESIZE_REANCHOR_DELAY_MS);
    };

    const scheduleResize = (): void => {
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(applyResize);
    };

    const observer = new ResizeObserver(scheduleResize);
    observer.observe(element);

    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') scheduleResize();
    };
    window.addEventListener('focus', scheduleResize);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
      if (reanchorTimer) window.clearTimeout(reanchorTimer);
      window.removeEventListener('focus', scheduleResize);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [currentLayoutCfi]);

  // Swipe on the stage itself (the margins around the rendition iframe). The
  // same gesture rule is bound inside each section document in bindInput;
  // iframe events never bubble here, so both entry points are needed.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || typeof window === 'undefined') return;

    let start: { x: number; y: number; at: number; id: number } | null = null;
    let frameTimer = 0;

    const snapViewerBack = (): void => {
      const viewer = viewerRef.current;
      if (!viewer) return;
      viewer.style.transition =
        'transform 160ms cubic-bezier(0.2, 0.8, 0.2, 1), opacity 160ms ease-out';
      viewer.style.transform = 'translate3d(0, 0, 0)';
      viewer.style.opacity = '1';
      if (frameTimer) window.clearTimeout(frameTimer);
      frameTimer = window.setTimeout(() => {
        frameTimer = 0;
        if (!viewer.isConnected) return;
        viewer.style.transition = '';
        viewer.style.transform = '';
        viewer.style.opacity = '';
        viewer.style.willChange = '';
      }, 180);
    };

    const onPointerDown = (event: PointerEvent): void => {
      if (!isTouchPointer(event, window)) return;
      if (tocOpenRef.current) return;
      if (viewPrefsRef.current.flow !== 'fixed') return;
      if (isSwipeBlocker(event.target, window)) return;
      start = {
        x: event.clientX,
        y: event.clientY,
        at: performance.now(),
        id: event.pointerId,
      };
      const viewer = viewerRef.current;
      if (viewer) {
        viewer.style.transition = 'none';
        viewer.style.willChange = 'transform, opacity';
      }
    };

    const onPointerMove = (event: PointerEvent): void => {
      if (!start || start.id !== event.pointerId) return;
      if (tocOpenRef.current || viewPrefsRef.current.flow !== 'fixed') return;
      const prefs = viewPrefsRef.current;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      const primary = prefs.direction === 'horizontal' ? dx : dy;
      const secondary = prefs.direction === 'horizontal' ? dy : dx;
      if (Math.abs(primary) < 10 || Math.abs(primary) < Math.abs(secondary)) return;
      const viewer = viewerRef.current;
      if (!viewer) return;
      const axis = prefs.direction === 'horizontal' ? 'X' : 'Y';
      viewer.style.transform = `translate${axis}(${primary * 0.55}px)`;
    };

    const onPointerUp = (event: PointerEvent): void => {
      const gesture = start;
      start = null;
      if (!gesture || gesture.id !== event.pointerId) return;
      if (tocOpenRef.current || viewPrefsRef.current.flow !== 'fixed') {
        snapViewerBack();
        return;
      }
      // Do not turn a page when the drag ended as a selection.
      if (window.getSelection?.()?.toString().trim()) {
        snapViewerBack();
        return;
      }
      const now = performance.now();
      const direction = swipeDirection(
        event.clientX - gesture.x,
        event.clientY - gesture.y,
        now - gesture.at,
        viewPrefsRef.current.direction,
      );
      snapViewerBack();
      if (!direction) return;
      void turn(direction);
    };

    const onPointerCancel = (): void => {
      start = null;
      snapViewerBack();
    };

    viewport.addEventListener('pointerdown', onPointerDown, { passive: true });
    viewport.addEventListener('pointermove', onPointerMove, { passive: true });
    viewport.addEventListener('pointerup', onPointerUp, { passive: true });
    viewport.addEventListener('pointercancel', onPointerCancel, { passive: true });
    return () => {
      if (frameTimer) window.clearTimeout(frameTimer);
      const viewer = viewerRef.current;
      if (viewer) {
        viewer.style.transition = '';
        viewer.style.transform = '';
        viewer.style.opacity = '';
        viewer.style.willChange = '';
      }
      viewport.removeEventListener('pointerdown', onPointerDown);
      viewport.removeEventListener('pointermove', onPointerMove);
      viewport.removeEventListener('pointerup', onPointerUp);
      viewport.removeEventListener('pointercancel', onPointerCancel);
    };
  }, [turn]);

  useEffect(() => {
    if (typeof document === 'undefined' || chrome !== 'full') return;

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented) return;
      if (isEditableTarget(event.target)) return;

      // Ctrl/Cmd+Shift+C is the keyboard twin of the Contents button.
      if (isContentsShortcut(event)) {
        event.preventDefault();
        event.stopPropagation();
        toggleToc();
        return;
      }

      if (event.metaKey || event.ctrlKey || event.altKey) return;

      if (event.key === 'Escape') {
        if (tocOpenRef.current) {
          event.preventDefault();
          closeToc();
        }
        return;
      }
      if (tocOpenRef.current) return;
      const prefs = viewPrefsRef.current;
      if (prefs.flow === 'continuous') {
        if (scrollContinuousByKey(event.key)) event.preventDefault();
        return;
      }
      const direction = pageTurnForKey(event.key, prefs.flow, prefs.direction);
      if (!direction) return;
      event.preventDefault();
      void turn(direction);
    };

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [chrome, closeToc, scrollContinuousByKey, toggleToc, turn]);

  /* ---------------------------------------------------------------- */
  /* Render                                                           */
  /* ---------------------------------------------------------------- */

  if (status === 'fatal') {
    const fatalDetail = t((fatal?.detail ?? 'reader.fatalDetailGeneric') as MessageKey);
    const fatalState = (
      <ReaderState
        kicker={t('reader.kicker')}
        title={t(fatal?.title ?? 'reader.fatalTitle')}
        body={<p>{t('reader.fatalBodyWithDetail', { detail: fatalDetail })}</p>}
        tone="alert"
        action={
          <>
            <a className="rr-reader-state__action" href="/library">
              {t('reader.goToLibrary')}
            </a>
            {deepLinkRef.current ? (
              <button
                type="button"
                className="rr-reader-state__action"
                onClick={() => {
                  clearDeepLinkCfi();
                  window.location.reload();
                }}
              >
                {t('reader.openWithoutCitation')}
              </button>
            ) : null}
            <button
              type="button"
              className="rr-reader-state__action"
              onClick={() => window.location.reload()}
            >
              {t('reader.reloadReader')}
            </button>
          </>
        }
      />
    );

    return compact ? (
      fatalState
    ) : (
      <ReaderProvider handle={handle}>{fatalState}</ReaderProvider>
    );
  }

  const openAppearance = useCallback(() => {
    if (typeof document === 'undefined') return;
    document.querySelector<HTMLElement>('.appearance__trigger')?.click();
  }, []);

  const bar = (
    <ReaderBar
      variant="epub"
      compact={compact}
      dock={dockBar}
      remove={
        compact && onRemove
          ? { label: t('compare.removePane', { title: displayTitle }), onRemove }
          : undefined
      }
      title={displayTitle}
      subtitle={
        chapterTitle || (status === 'opening' ? t('reader.opening') : t('reader.reading'))
      }
      ariaLabel={t('reader.readingControls')}
      toc={{ expanded: tocOpen, disabled: status === 'opening', onOpen: openToc }}
      onSettings={openAppearance}
      download={{
        label: t(bookDownloadLabelKey(book)),
        onDownload: () => {
          void downloadBookSource(book).catch((error: unknown) => {
            console.warn('[reading-room] Could not download the book.', error);
          });
        },
      }}
      mvh={compact ? undefined : <MvhStatus />}
      scale={<EpubScale bookId={book.id} disabled={status === 'opening'} />}
      classes={{
        root: 'rr-epub__bar',
        start: 'rr-epub__bar-start',
        tool: 'rr-epub__tool',
        back: 'rr-epub__home',
        contents: 'rr-epub__contents',
        contentsIcon: 'rr-epub__icon',
        contentsLabel: 'rr-epub__tool-label',
        title: 'rr-epub__title',
        book: 'rr-epub__book',
        subtitle: 'rr-epub__chapter',
        controls: 'rr-epub__controls',
        settings: 'rr-epub__settings',
      }}
      pageNav={
        <ReaderPageNav
          current={pages?.page ?? null}
          total={pages?.total ?? null}
          percent={percent}
          canPrev={!atStart}
          canNext={!atEnd}
          showButtons={effectiveFlow === 'fixed'}
          disabled={status === 'opening'}
          inputId={compact ? `epub-page-${book.id}` : 'epub-page-input'}
          onPrev={() => void turn('prev')}
          onNext={() => void turn('next')}
          onJump={(page) => void goToPage(page)}
          classes={{
            button: 'rr-epub__tool rr-epub__nav',
            form: 'rr-epub__jump',
            input: 'rr-epub__jump-input',
            total: 'rr-epub__jump-total',
            percent: 'rr-epub__percent',
          }}
        />
      }
    />
  );

  // Markdown editing owns the screen; the modal editor dialog is the only
  // surface and the reader must not paint, scroll or persist beneath it.
  if (editorOpen) return null;

  const reader = (
      <section
        className={`rr-epub${compact ? ' rr-epub--compact' : ''}`}
        data-margin={margin}
        data-flow={effectiveFlow}
        data-direction={viewPrefs.direction}
        data-spread={viewPrefs.spread}
        style={
          {
            '--rr-progress': percent,
            // Keep the column at a comfortable measure at every text size.
            '--rr-read-measure': `${Math.round(textSize * 36)}px`,
          } as CSSProperties
        }
        aria-label={t('reader.readerLabel', { title: displayTitle })}
      >
        {bar}

        <div
          className="rr-epub__stage"
          onClick={(event) => {
            // Only the side rails are page-turn click zones; the body column
            // (the viewport) never changes the page on click.
            if (event.target !== event.currentTarget) return;
            if (effectiveFlow !== 'fixed' || viewPrefs.direction !== 'horizontal') return;
            const rect = viewportRef.current?.getBoundingClientRect();
            if (!rect) return;
            if (event.clientX < rect.left) void turn('prev');
            else if (event.clientX > rect.right) void turn('next');
          }}
        >
          <div
            ref={viewportRef}
            className="rr-epub__viewport"
            data-rr-swipe-surface="stage"
            data-rr-swipe-flow={effectiveFlow === 'continuous' ? 'vertical' : 'horizontal'}
            data-rr-swipe-mode={effectiveFlow}
            data-rr-direction={viewPrefs.direction}
            data-rr-spread={viewPrefs.spread}
          >
            <div ref={viewerRef} className="rr-epub__viewer" />

            {status === 'opening' ? (
              <div className="rr-epub__loading" role="status">
                <span className="rr-epub__spinner" aria-hidden="true" />
                <p>{t('reader.openingTitle')}</p>
              </div>
            ) : null}

            {fault ? (
              <ReaderNotice
                role={fault.retry ? 'alert' : 'status'}
                title={t(fault.title)}
                body={t(fault.detail as MessageKey)}
                actions={[
                  ...(fault.retry
                    ? [
                        {
                          id: 'retry',
                          label: t('common.tryAgain'),
                          autoFocus: !compact,
                          onClick: () => void retry(),
                        },
                      ]
                    : []),
                  ...(fault.library
                    ? [{ id: 'library', label: t('reader.library'), href: '/library' }]
                    : []),
                  {
                    id: 'dismiss',
                    label: t('common.dismiss'),
                    onClick: dismissFault,
                  },
                ]}
                classes={{
                  root: `rr-epub__fault rr-epub__fault--${fault.retry ? 'error' : 'notice'}`,
                  title: 'rr-epub__fault-title',
                  body: 'rr-epub__fault-detail',
                  actions: 'rr-epub__fault-actions',
                  action: 'rr-epub__fault-action',
                }}
              />
            ) : null}
          </div>

          {effectiveFlow === 'fixed' && status !== 'opening' && !atStart ? (
            <button
              type="button"
              className="rr-epub__arrow rr-epub__arrow--prev"
              aria-label={t('reader.previousPage')}
              {...prevTap}
            >
              <span aria-hidden="true">‹</span>
            </button>
          ) : null}

          {effectiveFlow === 'fixed' && status !== 'opening' && !atEnd ? (
            <button
              type="button"
              className="rr-epub__arrow rr-epub__arrow--next"
              aria-label={t('reader.nextPage')}
              {...nextTap}
            >
              <span aria-hidden="true">›</span>
            </button>
          ) : null}
        </div>

        {bookmarkTip ? (
          <div
            className="rr-epub__tip"
            role="tooltip"
            style={{ left: `${bookmarkTip.x}px`, top: `${bookmarkTip.y}px` }}
          >
            {bookmarkTip.text}
          </div>
        ) : null}

        {compact ? null : <ReaderLiveRegion announcement={announcement} />}

        <ReaderTocDrawer
          open={tocOpen}
          bookTitle={displayTitle}
          entries={drawerEntries}
          activeId={activeTocId}
          onClose={closeToc}
          onSelect={(entry) => void goToEntry(entry)}
        />

      </section>
  );

  // A compare pane still gets a provider so its own zoom control resolves to
  // this reader's handle via `nearby`; it just must not publish globally,
  // otherwise a second pane would hijack the shared handle.
  return (
    <ReaderProvider handle={handle} publish={!compact}>
      {reader}
    </ReaderProvider>
  );
}
