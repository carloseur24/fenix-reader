/**
 * Re-export Phase 3's reader boundary for the appearance panel.
 *
 * Astro mounts each `client:only` island as its own React root, so the hook is
 * backed by a window-level registry (see reader-context.tsx) and updates the
 * panel when a rendition appears. Keeping the import in one place makes it
 * obvious that the panel never reaches into epub.js.
 */
import { useReaderHandle } from '../../components/epub/reader-context';
import type { ReaderHandle } from '../contracts';

/** Phase 3's handle when the reader engine is mounted, otherwise null. */
export function useOptionalReaderHandle(): ReaderHandle | null {
  return useReaderHandle();
}
