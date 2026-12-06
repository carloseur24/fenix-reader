import type { ReaderHandle } from '../../src/lib/contracts';
import type { ImportResult } from '../../src/lib/epub/ingest';

/**
 * The two hooks the app publishes only when the URL carries `?e2e=1`.
 * Declared for the Playwright specs; nothing outside tests should rely on them.
 */
declare global {
  interface Window {
    __rrReader?: ReaderHandle | null;
    __rrIngest?: (file: File) => Promise<ImportResult>;
  }
}

export {};
