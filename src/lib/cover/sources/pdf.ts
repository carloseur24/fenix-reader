/**
 * First-page rasteriser for PDF covers.
 *
 * The page is rendered to cover the 600 × 900 frame, then centre-cropped. The
 * result is still a raw raster: the caller runs `renderCover` so the same tone,
 * transform and WebP rules apply as for every other source.
 */
import type { PDFPageProxy, RenderTask } from 'pdfjs-dist';
import { awaitPdfDocument, beginPdfDocument, type PdfLoadHandle } from '../../pdf/document';
import { CoverError } from '../errors';
import { COVER_HEIGHT, COVER_MIME, COVER_QUALITY, COVER_WIDTH } from '../types';

export const PDF_FIRST_PAGE_TIMEOUT_MS = 30_000;

function abortReason(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  const error = new Error('The PDF render was aborted.');
  error.name = 'AbortError';
  return error;
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new CoverError('pdf-failed', { reason: 'canvas-unavailable' }));
        },
        COVER_MIME,
        COVER_QUALITY,
      );
    } catch {
      reject(new CoverError('pdf-failed', { reason: 'canvas-unavailable' }));
    }
  });
}

export async function renderPdfFirstPage(
  blob: Blob,
  options: { signal?: AbortSignal } = {},
): Promise<Blob> {
  const signal = options.signal;
  if (signal?.aborted) throw abortReason(signal);

  let handle: PdfLoadHandle | undefined;
  let page: PDFPageProxy | undefined;
  let renderTask: RenderTask | undefined;
  let timedOut = false;

  // Idempotent: every path (success, failure, timeout, abort) ends with the
  // worker task destroyed and the page cache released.
  const teardown = () => {
    if (renderTask) {
      try {
        renderTask.cancel();
      } catch {
        // The render may already have settled.
      }
      renderTask = undefined;
    }
    if (page) {
      const current = page;
      page = undefined;
      try {
        current.cleanup();
      } catch {
        // A page torn down mid-render may already be cleaned.
      }
    }
    if (handle) {
      const current = handle;
      handle = undefined;
      void current.task.destroy().catch(() => undefined);
    }
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      teardown();
      reject(new CoverError('pdf-failed', { reason: 'timeout' }));
    }, PDF_FIRST_PAGE_TIMEOUT_MS);
  });

  let onAbort: (() => void) | undefined;
  const aborted = signal
    ? new Promise<never>((_, reject) => {
        onAbort = () => {
          teardown();
          reject(abortReason(signal));
        };
        signal.addEventListener('abort', onAbort, { once: true });
      })
    : null;

  const work = (async (): Promise<Blob> => {
    try {
      const data = new Uint8Array(await blob.arrayBuffer());
      handle = await beginPdfDocument(data);
      const doc = await awaitPdfDocument(handle);
      page = await doc.getPage(1);

      const base = page.getViewport({ scale: 1 });
      if (!(base.width > 0) || !(base.height > 0)) {
        throw new CoverError('pdf-failed', { reason: 'empty-page' });
      }

      const scale = Math.max(COVER_WIDTH / base.width, COVER_HEIGHT / base.height);
      const viewport = page.getViewport({ scale });

      if (typeof document === 'undefined') {
        throw new CoverError('pdf-failed', { reason: 'canvas-unavailable' });
      }
      const canvas = document.createElement('canvas');
      canvas.width = COVER_WIDTH;
      canvas.height = COVER_HEIGHT;
      const context = canvas.getContext('2d', { alpha: false });
      if (!context) throw new CoverError('pdf-failed', { reason: 'canvas-unavailable' });
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, COVER_WIDTH, COVER_HEIGHT);

      // The viewport covers the frame; a half-overflow shift centres the crop
      // without asking pdf.js for a second, clipped viewport.
      renderTask = page.render({
        canvas,
        viewport,
        transform: [
          1,
          0,
          0,
          1,
          (COVER_WIDTH - viewport.width) / 2,
          (COVER_HEIGHT - viewport.height) / 2,
        ],
        background: '#ffffff',
      });
      await renderTask.promise;
      renderTask = undefined;

      return await canvasToBlob(canvas);
    } finally {
      const currentRender = renderTask;
      renderTask = undefined;
      if (currentRender) {
        try {
          currentRender.cancel();
        } catch {
          // Already settled.
        }
      }
      const currentPage = page;
      page = undefined;
      if (currentPage) {
        try {
          currentPage.cleanup();
        } catch {
          // A page torn down mid-render may already be cleaned.
        }
      }
      const currentHandle = handle;
      handle = undefined;
      if (currentHandle) {
        try {
          await currentHandle.task.destroy();
        } catch {
          // Destroying twice is harmless for us and fatal for the promise.
        }
      }
    }
  })();

  try {
    return await Promise.race(aborted ? [work, timeout, aborted] : [work, timeout]);
  } catch (error) {
    if (error instanceof CoverError) throw error;
    if (timedOut) throw new CoverError('pdf-failed', { reason: 'timeout' });
    if (signal?.aborted) throw abortReason(signal);
    if (error instanceof Error && error.name === 'AbortError') throw error;
    throw new CoverError('pdf-failed', {
      reason: error instanceof Error ? error.message : 'unknown',
    });
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (signal && onAbort) signal.removeEventListener('abort', onAbort);
    teardown();
  }
}
