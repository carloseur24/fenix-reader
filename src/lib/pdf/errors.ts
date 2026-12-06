/**
 * Turn every PDF failure into one readable card with a next step.
 *
 * The renderer can fail in five very different places: the stored bytes are
 * not a PDF, the PDF is encrypted, the PDF is damaged, the file is too big to
 * hold in memory, or the browser refused a canvas. A blank reader is never an
 * acceptable outcome, so each one maps to a title, a plain-language cause and
 * an action the reader can actually take.
 *
 * This module is pure logic: it emits i18n **keys**, never sentences. The
 * renderer translates them with `useT()`, so the catalogue stays localisable
 * and this file never imports the locale store.
 *
 * `detail` is the raw name/message and is rendered only in development.
 */
import type { MessageKey } from '../../i18n';

/** Refuse before decoding: each page is rasterised, and mobile tabs die above this. */
export const MAX_PDF_BYTES = 128 * 1024 * 1024;

export interface PdfProblem {
  title: MessageKey;
  body: MessageKey;
  /** Values for `{token}` placeholders in `body`. */
  vars?: Record<string, string | number>;
  /** Offer the recovery action. Deterministic file problems set this to false. */
  retry: boolean;
  /**
   * Worker/engine failures need a full page reload (it also resets pdf.js's
   * global fake-worker flag); document/page failures only need a reopen.
   */
  reload?: boolean;
  detail?: string;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return 'an unknown size';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const megabytes = bytes / (1024 * 1024);
  return `${megabytes >= 10 ? Math.round(megabytes) : megabytes.toFixed(1)} MB`;
}

function detailOf(error: unknown): string | undefined {
  if (error instanceof Error) {
    return error.message ? `${error.name}: ${error.message}` : error.name;
  }
  const text = String(error ?? '').trim();
  return text || undefined;
}

export function tooLargeProblem(bytes: number): PdfProblem {
  return {
    title: 'errors.pdfTooLargeTitle',
    body: 'errors.pdfTooLargeBody',
    vars: {
      size: formatBytes(bytes),
      limit: formatBytes(MAX_PDF_BYTES),
    },
    retry: false,
    detail: `size: ${bytes} bytes`,
  };
}

export function notPdfProblem(detail?: string): PdfProblem {
  return {
    title: 'errors.pdfNotPdfTitle',
    body: 'errors.pdfNotPdfBody',
    retry: false,
    detail,
  };
}

export function encryptedProblem(detail?: string): PdfProblem {
  return {
    title: 'errors.pdfEncryptedTitle',
    body: 'errors.pdfEncryptedBody',
    retry: false,
    detail,
  };
}

function corruptedProblem(detail?: string): PdfProblem {
  return {
    title: 'errors.pdfCorruptedTitle',
    body: 'errors.pdfCorruptedBody',
    retry: false,
    detail,
  };
}

function missingProblem(detail?: string): PdfProblem {
  return {
    title: 'errors.pdfMissingTitle',
    body: 'errors.pdfMissingBody',
    retry: false,
    detail,
  };
}

function workerProblem(detail?: string): PdfProblem {
  return {
    title: 'errors.pdfWorkerTitle',
    body: 'errors.pdfWorkerBody',
    retry: true,
    reload: true,
    detail,
  };
}

function engineProblem(detail?: string): PdfProblem {
  return {
    title: 'errors.pdfEngineTitle',
    body: 'errors.pdfEngineBody',
    retry: true,
    reload: true,
    detail,
  };
}

function memoryProblem(detail?: string): PdfProblem {
  return {
    title: 'errors.pdfMemoryTitle',
    body: 'errors.pdfMemoryBody',
    retry: true,
    detail,
  };
}

export function pageTooLargeProblem(detail?: string): PdfProblem {
  return {
    title: 'errors.pdfPageTooLargeTitle',
    body: 'errors.pdfPageTooLargeBody',
    retry: true,
    detail,
  };
}

function cancelledProblem(detail?: string): PdfProblem {
  return {
    title: 'errors.pdfCancelledTitle',
    body: 'errors.pdfCancelledBody',
    retry: true,
    detail,
  };
}

export function emptyPdfProblem(detail?: string): PdfProblem {
  return {
    title: 'errors.pdfEmptyTitle',
    body: 'errors.pdfEmptyBody',
    retry: false,
    detail,
  };
}

function genericProblem(detail?: string): PdfProblem {
  return {
    title: 'errors.pdfGenericTitle',
    body: 'errors.pdfGenericBody',
    retry: true,
    detail,
  };
}

/**
 * Map a thrown value to the card. Name checks come first because pdf.js wraps
 * worker errors and the message text is not stable between releases.
 */
export function describePdfFailure(error: unknown): PdfProblem {
  const name = error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message : String(error ?? '');
  const detail = detailOf(error);

  if (name === 'PasswordException' || /password/i.test(message)) {
    return encryptedProblem(detail);
  }
  if (name === 'PdfEngineError') return engineProblem(detail);
  if (name === 'InvalidPDFException' || name === 'FormatError' || name === 'XRefParseException') {
    return corruptedProblem(detail);
  }
  if (name === 'MissingPDFException') return missingProblem(detail);
  if (name === 'NotAPdfError') return notPdfProblem(detail);
  if (name === 'AbortException') return cancelledProblem(detail);
  if (/fake worker|worker/i.test(name) || /fake worker|worker/i.test(message)) {
    return workerProblem(detail);
  }
  if (/memory|allocation|array buffer|out of memory/i.test(message)) {
    return memoryProblem(detail);
  }
  if (/canvas|too large/i.test(message)) return pageTooLargeProblem(detail);
  return genericProblem(detail);
}
