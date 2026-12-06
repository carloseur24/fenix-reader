/**
 * Position plumbing for the EPUB reader: storage keys, progress writes, the
 * generated-locations cache, TOC resolution and `?cfi=` deep links.
 *
 * The rules encoded here are the ones a resume feature lives or dies by:
 *
 *  - `progress` is keyed by `bookId` and holds the CFI of the page the reader
 *    was looking at, plus a percentage derived from generated locations.
 *  - Locations are generated once per book and stored as the exact string
 *    `book.locations.save()` returns. Regenerating them on every open is the
 *    difference between instant and "why is this book thinking".
 *  - A deep link wins over stored progress, but it is not written back until
 *    the reader turns a page. Otherwise merely clicking a citation would
 *    destroy the position the reader actually left.
 *
 * No browser API at module scope: this module is imported by the static build.
 */
import { get, put } from '../db';
import type { Progress } from '../contracts';
import type { EpubLocations, EpubNavItem } from './epub-types';

export const LOCATIONS_KEY_PREFIX = 'locations:';
export const PROGRESS_DEBOUNCE_MS = 400;

/** Characters per generated location. Unchanged: the stored cache depends on it. */
export const LOCATIONS_CHARS = 1600;
/** Above this, walk the spine only once the main thread is quiet. */
export const LARGE_BOOK_SECTIONS = 100;
/** An idle slot that never arrives (busy tab) must not postpone the page map forever. */
export const LOCATIONS_IDLE_TIMEOUT_MS = 3000;

/* ------------------------------------------------------------------ */
/* Storage                                                             */
/* ------------------------------------------------------------------ */

export function locationsKey(bookId: string): string {
  return `${LOCATIONS_KEY_PREFIX}${bookId}`;
}

/** The serialized locations for this book, or null when it was never built. */
export async function loadStoredLocations(bookId: string): Promise<string | null> {
  try {
    const row = await get('settings', locationsKey(bookId));
    if (!row || typeof row.value !== 'string') return null;
    const value = row.value.trim();
    return value.length > 2 ? value : null;
  } catch {
    // A bad settings row must never stop a book from opening.
    return null;
  }
}

export async function saveStoredLocations(bookId: string, serialized: string): Promise<void> {
  if (!serialized || serialized === '[]') return;
  await put('settings', {
    key: locationsKey(bookId),
    value: serialized,
    updatedAt: Date.now(),
  });
}

/**
 * Resolve in an idle slot, or after `timeoutMs` when the tab stays busy.
 *
 * `requestIdleCallback` is absent in Safari; a short timer is the honest
 * fallback there. A hidden tab throttles both, which is fine: nothing is
 * painting and the generation can wait.
 */
export function waitForIdle(timeoutMs = LOCATIONS_IDLE_TIMEOUT_MS): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  return new Promise<void>((resolve) => {
    let settled = false;
    let timer = 0;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      if (timer) window.clearTimeout(timer);
      resolve();
    };
    const idle = (
      window as Window & {
        requestIdleCallback?: (
          callback: () => void,
          options?: { timeout: number },
        ) => number;
      }
    ).requestIdleCallback;
    if (typeof idle === 'function') {
      try {
        idle(finish, { timeout: timeoutMs });
        // requestIdleCallback's own timeout is advisory on some engines; keep
        // a hard bound so the page map is never silently skipped.
        timer = window.setTimeout(finish, timeoutMs + 250);
        return;
      } catch {
        // Fall through to the timer.
      }
    }
    timer = window.setTimeout(finish, 32);
  });
}

/**
 * Build the page map only after the first page is on screen and the main
 * thread is idle.
 *
 * `locations.generate` enqueues one spine section at a time and awaits each
 * load, so it yields by itself; what it must not do is start on the same tick
 * as the first paint or the CFI re-anchor. A >100-section book (the phone case:
 * 137 sections) gets extra idle hops before the queue starts, so input and the
 * web font settle first. Only the percentage readout and the resume re-anchor
 * consume the result, and both work without it.
 */
export async function generateLocationsInIdle(
  locations: Pick<EpubLocations, 'generate'>,
  sectionCount: number,
): Promise<void> {
  await waitForIdle();
  if (sectionCount > LARGE_BOOK_SECTIONS) {
    await waitForIdle();
    await waitForIdle();
  }
  await locations.generate(LOCATIONS_CHARS);
}

export async function loadStoredProgress(bookId: string): Promise<Progress | undefined> {
  try {
    const row = await get('progress', bookId);
    if (!row || row.bookId !== bookId) return undefined;
    // A row damaged by an older build must not send `display()` a number where
    // it expects a CFI string.
    if (row.cfi !== undefined && typeof row.cfi !== 'string') return undefined;
    if (typeof row.percent !== 'number' || !Number.isFinite(row.percent)) {
      return { ...row, percent: 0 };
    }
    return row;
  } catch {
    return undefined;
  }
}

/**
 * Write the reading position and bump `books.lastOpenedAt`.
 *
 * Called from the 400 ms debounce and, undebounced, from the pagehide /
 * visibilitychange flush. Progress is written first so a storage quota failure
 * while touching the book row cannot lose the position.
 */
export async function persistReaderProgress(
  bookId: string,
  cfi: string,
  percent: number,
): Promise<Progress> {
  const updatedAt = Date.now();
  const progress: Progress = {
    bookId,
    cfi,
    percent: clampPercent(percent),
    updatedAt,
  };

  await put('progress', progress);

  // Re-read the row instead of trusting the copy loaded at mount: the shelf
  // may have replaced the cover in another tab while this book was open.
  const current = await get('books', bookId);
  if (current) {
    await put('books', { ...current, lastOpenedAt: updatedAt });
  }

  return progress;
}

/* ------------------------------------------------------------------ */
/* Percentages                                                         */
/* ------------------------------------------------------------------ */

export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * `percentageFromCfi` when locations are available, the location's own
 * percentage otherwise. Never throws and never returns NaN.
 */
export function progressPercent(
  locations: EpubLocations | null | undefined,
  cfi: string,
  fallback: number,
): number {
  if (locations && cfi) {
    try {
      if (locations.length() > 0) {
        const value = locations.percentageFromCfi(cfi);
        if (typeof value === 'number' && Number.isFinite(value)) {
          return clampPercent(value);
        }
      }
    } catch {
      // Fall through to the location's own percentage.
    }
  }
  return clampPercent(fallback);
}

/* ------------------------------------------------------------------ */
/* Table of contents                                                   */
/* ------------------------------------------------------------------ */

export interface TocEntry {
  href: string;
  label: string;
  depth: number;
  /** Spine index for the entry's target, or null when it could not be resolved. */
  spineIndex: number | null;
}

/** Flatten the nested nav tree into drawer rows, preserving reading order. */
export function flattenToc(
  items: readonly EpubNavItem[],
  resolveSpineIndex: (href: string) => number | null,
): TocEntry[] {
  const entries: TocEntry[] = [];

  const walk = (list: readonly EpubNavItem[], depth: number): void => {
    if (depth > 8) return;
    for (const item of list) {
      const href = typeof item.href === 'string' ? item.href : '';
      const label = cleanLabel(item.label ?? '');
      if (href) {
        entries.push({
          href,
          label: label || `Section ${entries.length + 1}`,
          depth,
          spineIndex: resolveSpineIndex(href),
        });
      }
      if (Array.isArray(item.subitems) && item.subitems.length > 0) {
        walk(item.subitems, depth + 1);
      }
    }
  };

  walk(items, 0);
  return entries;
}

/**
 * The chapter a location belongs to.
 *
 * Matching by spine index beats matching by href because nav hrefs are
 * relative to the nav document (`../Text/ch1.xhtml`) while spine hrefs are
 * relative to the OPF (`text/ch1.xhtml`). For a section that contains several
 * nav entries, the earliest one wins so the bar shows the chapter, not the
 * last subsection.
 */
export function activeTocEntry(
  entries: readonly TocEntry[],
  href: string,
  spineIndex: number | null,
): TocEntry | null {
  if (entries.length === 0) return null;

  if (spineIndex !== null && Number.isFinite(spineIndex)) {
    let best: TocEntry | null = null;
    for (const entry of entries) {
      if (entry.spineIndex === null || entry.spineIndex > spineIndex) continue;
      if (best === null || entry.spineIndex > (best.spineIndex ?? -1)) {
        best = entry;
      }
    }
    if (best) return best;
  }

  const wanted = normalizeHref(href);
  return entries.find((entry) => normalizeHref(entry.href) === wanted) ?? null;
}

/** Last-resort chapter label when the book has no usable nav. */
export function labelFromHref(href: string): string {
  let file = href.split('#')[0]?.split('/').pop() ?? '';
  try {
    file = decodeURIComponent(file);
  } catch {
    // Keep the encoded name when it is not valid percent-encoding.
  }
  const stem = file.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
  return stem || 'This book';
}

export function normalizeHref(href: string): string {
  let value = href.split('#')[0] ?? '';
  try {
    value = decodeURIComponent(value);
  } catch {
    // Keep the raw value when it is not valid percent-encoding.
  }
  value = value.replace(/\\/g, '/');
  while (value.startsWith('./') || value.startsWith('/')) {
    value = value.startsWith('./') ? value.slice(2) : value.slice(1);
  }
  while (value.startsWith('../')) {
    value = value.slice(3);
  }
  return value.toLowerCase();
}

/** Labels arrive as text, but some books put inline markup in the nav. */
export function cleanLabel(label: string): string {
  return normalizeWhitespace(stripMarkup(label));
}

/* ------------------------------------------------------------------ */
/* Text helpers (used by getChapterText)                               */
/* ------------------------------------------------------------------ */

export function stripMarkup(input: string): string {
  return input.replace(/<[^>]*>/g, ' ');
}

export function normalizeWhitespace(input: string): string {
  return input.replace(/\s+/g, ' ').trim();
}

/* ------------------------------------------------------------------ */
/* Deep links                                                          */
/* ------------------------------------------------------------------ */

/**
 * `?cfi=epubcfi(...)` from a citation. Returns null for anything that is not a
 * CFI so a typo cannot send the reader to a random page.
 */
export function readDeepLinkCfi(search: string): string | null {
  let raw: string | null = null;
  try {
    raw = new URLSearchParams(search).get('cfi');
  } catch {
    return null;
  }
  if (!raw) return null;
  const cfi = raw.trim();
  if (!cfi.startsWith('epubcfi(') || !cfi.endsWith(')')) return null;
  return cfi;
}

/**
 * Drop `?cfi=` from the address bar after the reader actually turns a page.
 *
 * Without this, reloading after reading on from a citation would jump back to
 * the citation: the stale query would still outrank the progress row.
 */
export function clearDeepLinkCfi(): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('cfi')) return;
    url.searchParams.delete('cfi');
    const next = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState(window.history.state, '', next);
  } catch {
    // A history implementation that refuses replaceState changes nothing about
    // the reading experience; the cfi just stays in the address bar.
  }
}
