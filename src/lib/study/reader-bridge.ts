/**
 * Read-only peek at the reader boundary, for code that runs outside the
 * reader's React subtree (the study prompt builder is called from the chat
 * island, not from a component under `ReaderProvider`).
 *
 * `src/components/epub/reader-context.tsx` publishes the frozen `ReaderHandle`
 * on `window.__rrReaderHandleRegistry` precisely so sibling islands can reach
 * it. Hooks cannot be used in a non-component module, so this file reads the
 * same registry directly. If Phase 3 ever renames the key, every consumer here
 * degrades to "no current chapter" — it never throws and never blocks a send.
 *
 * No browser API at module scope.
 */

import type { ReaderHandle, ReaderLocation } from '../contracts';

const REGISTRY_KEY = '__rrReaderHandleRegistry' as const;

interface HandleRegistry {
  handle: ReaderHandle | null;
}

function registry(): HandleRegistry | null {
  if (typeof window === 'undefined') return null;
  const target = window as unknown as Record<string, unknown>;
  const value = target[REGISTRY_KEY];
  if (!value || typeof value !== 'object') return null;
  return value as HandleRegistry;
}

/** The live reader handle, or null before a reader (EPUB or PDF) mounts. */
export function peekReaderHandle(): ReaderHandle | null {
  const handle = registry()?.handle ?? null;
  return handle && typeof handle.getLocation === 'function' ? handle : null;
}

export function peekReaderLocation(): ReaderLocation | null {
  const handle = peekReaderHandle();
  if (!handle) return null;
  try {
    const location = handle.getLocation();
    if (!location) return null;
    if (typeof location.cfi === 'string' && location.cfi.startsWith('epubcfi(')) {
      return { cfi: location.cfi };
    }
    if (typeof location.page === 'number' && Number.isFinite(location.page)) {
      return { page: location.page };
    }
    return null;
  } catch {
    return null;
  }
}

/** Current section text for the TOC-only fallback. Never throws, never hangs. */
export async function peekChapterText(timeoutMs = 450): Promise<string> {
  const handle = peekReaderHandle();
  if (!handle) return '';
  try {
    const value = handle.getChapterText();
    if (typeof value === 'string') return value;
    return await new Promise<string>((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve('');
      }, timeoutMs);
      Promise.resolve(value).then(
        (text) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(typeof text === 'string' ? text : '');
        },
        () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve('');
        },
      );
    });
  } catch {
    return '';
  }
}

/**
 * Spine section index encoded in an EPUB CFI: the second path step of
 * `epubcfi(/6/14[chap1]!/4/2)` is `14`, and epub.js generates it as
 * `(spineIndex + 1) * 2` (see `generateChapterComponent` in epubcfi.js).
 */
export function spineIndexFromCfi(cfi: string | undefined): number | null {
  if (!cfi || !cfi.startsWith('epubcfi(')) return null;
  const path = cfi.slice('epubcfi('.length).split('!')[0] ?? '';
  const steps = path.split('/').filter(Boolean);
  if (steps.length < 2) return null;
  const second = Number.parseInt((steps[1] ?? '').replace(/\[.*$/, ''), 10);
  if (!Number.isFinite(second) || second < 2 || second % 2 !== 0) return null;
  return second / 2 - 1;
}

/** Jump helpers used by citation chips and Phase 10's artifact bridge. */
export function goToEpubSection(handle: ReaderHandle, cfi?: string, spineIndex?: number): void {
  try {
    if (cfi && cfi.startsWith('epubcfi(')) {
      void handle.goTo({ cfi });
      return;
    }
    if (typeof spineIndex === 'number' && Number.isFinite(spineIndex)) {
      // ReaderHandle treats `page` as a 1-based spine section for EPUBs.
      void handle.goTo({ page: Math.max(0, Math.floor(spineIndex)) + 1 });
    }
  } catch {
    // A closed rendition is not a reason to break the rail.
  }
}

/** Fallback for a PDF surface that mounted before the shared handle did. */
export function goToPdfPage(page: number): void {
  if (typeof window === 'undefined') return;
  if (!Number.isFinite(page)) return;
  const target = Math.max(1, Math.round(page));
  window.dispatchEvent(new CustomEvent('rr:go-to-page', { detail: { page: target } }));
}
