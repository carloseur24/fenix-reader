/**
 * PDF page-fit preference.
 *
 * A PDF page has a fixed aspect ratio, so no single layout can both show the
 * whole sheet and fill a tall phone. The reader therefore offers three honest
 * modes and remembers the reader's choice in `settings['reader:pdf-fit']`,
 * beside the appearance and EPUB view preferences.
 *
 *   page  — whole page visible, letterboxed evenly.
 *   width — page width equals the viewport; the rest scrolls vertically.
 *   fill  — the page covers the viewport, cropping the margins (and possibly
 *           the text); it is labelled as cropping in the toolbar.
 *
 * With nothing stored the default follows the screen: `width` under 700 px
 * (a phone is width-limited, so this is the mode that uses the most of it),
 * `page` at or above 700 px (a desktop has room for the whole sheet).
 *
 * No browser API touches module scope: Astro imports this during the build.
 */
import { get, put } from '../db';

export const PDF_FIT_KEY = 'reader:pdf-fit';

export type PdfFit = 'page' | 'width' | 'fill';

export const PDF_FIT_MODES: readonly PdfFit[] = ['page', 'width', 'fill'];

/** Below this viewport width the width-limited default is `width`. */
export const PDF_FIT_BREAKPOINT = 700;

export function isPdfFit(value: unknown): value is PdfFit {
  return value === 'page' || value === 'width' || value === 'fill';
}

/** The default for a viewport, or for the current window when it is omitted. */
export function defaultPdfFit(viewportWidth?: number): PdfFit {
  const width =
    typeof viewportWidth === 'number' && Number.isFinite(viewportWidth) && viewportWidth > 0
      ? viewportWidth
      : typeof window !== 'undefined'
        ? window.innerWidth
        : 1024;
  return width < PDF_FIT_BREAKPOINT ? 'width' : 'page';
}

/**
 * In-memory snapshot plus an emitter, so the PDF toolbar and the appearance
 * panel can never disagree. `null` means "no explicit choice yet"; readers
 * apply `defaultPdfFit()` in that case.
 */
let current: PdfFit | null = null;
/** Guards a slow load from overwriting a newer save in the same session. */
let revision = 0;
const listeners = new Set<(fit: PdfFit | null) => void>();

function emit(next: PdfFit | null): void {
  for (const listener of Array.from(listeners)) {
    try {
      listener(next);
    } catch {
      // A broken subscriber must not stop the others or the write.
    }
  }
}

/** Synchronous snapshot for first paint and for a reader's boot path. */
export function getPdfFit(): PdfFit | null {
  return current;
}

export function subscribePdfFit(listener: (fit: PdfFit | null) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The stored choice, or `null` when the reader has never picked one. */
export async function loadPdfFit(): Promise<PdfFit | null> {
  const startedAt = revision;
  try {
    const row = await get('settings', PDF_FIT_KEY);
    if (revision !== startedAt) return current;
    const saved = isPdfFit(row?.value) ? row.value : null;
    if (saved !== current) {
      current = saved;
      emit(saved);
    }
  } catch {
    // Missing or unreadable storage: fall back to the viewport default.
  }
  return current;
}

/**
 * Persist one mode. The snapshot updates before the write so the toolbar and
 * the appearance panel react in the same turn; a failed write leaves the
 * current session working.
 */
export async function savePdfFit(fit: PdfFit): Promise<void> {
  if (fit !== current) {
    revision += 1;
    current = fit;
    emit(fit);
  }
  try {
    await put('settings', {
      key: PDF_FIT_KEY,
      value: fit,
      updatedAt: Date.now(),
    });
  } catch {
    // Private mode or a full quota: the in-memory choice still applies.
  }
}
