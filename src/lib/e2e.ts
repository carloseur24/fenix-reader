/**
 * Test-only window hooks.
 *
 * Installed only when the page URL carries `?e2e=1`, and never otherwise.
 * Exactly two names are published:
 *
 *   window.__rrReader  → the frozen `ReaderHandle` (null until a rendition is
 *                        live; EPUB only, PDFs intentionally have no handle)
 *   window.__rrIngest  → `ingestFile`, so Playwright can feed malformed bytes
 *                        without driving the file picker 200 times
 *
 * The reader handle is read through the existing window registry that
 * `components/epub/reader-context.tsx` publishes for sibling islands, so this
 * module adds no second path through the reader.
 *
 * Imported from `src/pwa.ts` (loaded by every page). The ingest module is a
 * dynamic import so a normal session never downloads it for this.
 */
import type { ReaderHandle } from './contracts';
import type { ImportResult } from './epub/ingest';

interface ReaderRegistry {
  handle: ReaderHandle | null;
}

interface E2eWindow extends Window {
  __rrReader?: ReaderHandle | null;
  __rrIngest?: (file: File) => Promise<ImportResult>;
  __rrReaderHandleRegistry?: ReaderRegistry;
}

export function installE2eHooks(): void {
  if (typeof window === 'undefined') return;

  let enabled = false;
  try {
    enabled = new URLSearchParams(window.location.search).get('e2e') === '1';
  } catch {
    enabled = false;
  }
  if (!enabled) return;

  const host = window as E2eWindow;

  // An accessor, not a snapshot: the rendition mounts after this module runs.
  Object.defineProperty(host, '__rrReader', {
    configurable: true,
    enumerable: false,
    get() {
      return host.__rrReaderHandleRegistry?.handle ?? null;
    },
  });

  host.__rrIngest = async (file: File): Promise<ImportResult> => {
    const { ingestFile } = await import('./epub/ingest');
    return ingestFile(file);
  };
}

installE2eHooks();
