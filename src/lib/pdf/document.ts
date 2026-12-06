/**
 * The only place fenixReader talks to pdf.js.
 *
 * Two things are load-bearing here:
 *
 * 1. The worker URL. The package is ESM: the root import resolves
 *    `build/pdf.mjs` and the worker is its sibling `build/pdf.worker.mjs`
 *    (the unminified ESM worker paired with that entry). Both files must come
 *    from the same release — pdfjs-dist 6.5.438 ships them together.
 *    pdf.js resolves `GlobalWorkerOptions.workerSrc` itself and silently falls
 *    back to a "fake worker" on the main thread when the URL is wrong. That
 *    fallback still renders small files, so the mistake survives a smoke test
 *    and then freezes the tab on a real book. Vite's `?url` import is the
 *    specifier form that survives both `astro dev` and `astro build`: a bare
 *    `new URL('pdfjs-dist/build/…', import.meta.url)` is not rewritten for
 *    package paths. The worker is a module worker (pdf.js v6 constructs it with
 *    `{ type: 'module' }`), which is exactly what the emitted `.mjs` is.
 *
 * 2. Ownership. `getDocument({ data })` transfers the typed array to the worker,
 *    so the caller must not touch the buffer afterwards. The returned loading
 *    task owns the document and the worker; destroying it is the only complete
 *    teardown (`PDFDocumentProxy` has no public `destroy()` in v6).
 */
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.mjs?url';

export interface PdfLoadHandle {
  /** Destroy this to cancel loading and terminate the worker. */
  task: PDFDocumentLoadingTask;
  doc: Promise<PDFDocumentProxy>;
}

/** A worker that loads but never answers would otherwise spin the skeleton forever. */
const WORKER_START_TIMEOUT_MS = 20_000;

/** A pathological page must end on the error card, not on "Rendering…". */
export const PAGE_RENDER_TIMEOUT_MS = 10_000;

/** The PDF spec allows the header anywhere in the first 1024 bytes. */
export function looksLikePdf(buffer: ArrayBuffer): boolean {
  const head = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 1024));
  const marker = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
  for (let i = 0; i <= head.length - marker.length; i += 1) {
    let match = true;
    for (let j = 0; j < marker.length; j += 1) {
      if (head[i + j] !== marker[j]) {
        match = false;
        break;
      }
    }
    if (match) return true;
  }
  return false;
}

export async function beginPdfDocument(data: Uint8Array): Promise<PdfLoadHandle> {
  let pdfjs: typeof import('pdfjs-dist');
  try {
    const module = await import('pdfjs-dist');
    // Assign a local first so TypeScript keeps the dynamic import's type.
    pdfjs = module;
  } catch (cause) {
    const error = new Error(
      'The PDF engine module could not be loaded. Check the connection and reload once.',
    );
    error.name = 'PdfEngineError';
    if (cause instanceof Error) error.message = `${error.message} (${cause.message})`;
    throw error;
  }

  // Set explicitly on every open: a second document after a hot reload must not
  // inherit a stale worker URL. Same-origin assets are used as-is by pdf.js.
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

  // `isEvalSupported` is absent from pdfjs-dist 6.5.438's generated type and
  // build (the evaluator was removed). Keep the explicit false in the options
  // for the documented contract, but do not let an old/new type shape turn
  // the security intent into a compile error.
  const init = {
    data,
    // Offline-first: never make pdf.js fetch standard fonts from a CDN.
    // Missing fonts fall back to the system stack and the text still renders.
    useSystemFonts: true,
    // A PDF function was JavaScript. The reader has no feature that needs
    // evaluated code; if a build still honours the switch, it is off.
    isEvalSupported: false,
    // XFA forms are a second document format with its own scripting surface.
    // The reader renders pages only; XFA stays disabled.
    enableXfa: false,
    // Bound image decode before a single page can allocate a 100k x 100k
    // bitmap. 16M pixels is the same ceiling the canvas path already uses.
    maxImageSize: 16_777_216,
  } as unknown as Parameters<typeof pdfjs.getDocument>[0];

  const task = pdfjs.getDocument(init);

  return { task, doc: task.promise };
}

/**
 * Await one page render with a hard deadline.
 *
 * pdf.js has no per-page timeout: a malformed content stream can leave
 * `renderTask.promise` pending forever while the skeleton says "Rendering".
 * On timeout the task is cancelled (the pending promise then rejects, and the
 * handler below has already settled) and the caller's catch shows the PDF
 * error sentence.
 */
export function renderPdfPage(task: RenderTask, ms = PAGE_RENDER_TIMEOUT_MS): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        task.cancel();
      } catch {
        // Already finished or destroyed.
      }
      const error = new Error(`Page render exceeded ${ms} ms.`);
      error.name = 'PdfRenderTimeout';
      reject(error);
    }, ms);

    task.promise.then(
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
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

/**
 * Await the document, but treat a worker that never reports progress as a
 * worker failure. pdf.js rejects when the worker script cannot load at all,
 * but a worker that loads and never answers has no built-in timeout: without
 * this the reader would sit on its skeleton forever. Progress means the worker
 * is alive; parsing after that may legitimately take a long time, so the
 * watchdog stops at the first event.
 */
export function awaitPdfDocument(handle: PdfLoadHandle): Promise<PDFDocumentProxy> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const stopTimer = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      stopTimer();
      action();
    };

    timer = setTimeout(() => {
      finish(() => {
        const error = new Error(
          'The PDF worker did not report ready within 20 seconds. Reload the page to start a fresh worker.',
        );
        error.name = 'PdfWorkerError';
        reject(error);
      });
    }, WORKER_START_TIMEOUT_MS);

    // Attach before awaiting the document so a fast local parse cannot miss the
    // event. Any progress proves the worker started; parsing may then take as
    // long as it needs.
    handle.task.onProgress = () => stopTimer();

    handle.doc.then(
      (doc) => finish(() => resolve(doc)),
      (error) => finish(() => reject(error)),
    );
  });
}
