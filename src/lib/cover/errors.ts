/**
 * Locale-free cover failures.
 *
 * The engine never imports i18n: it reports a stable code plus optional
 * values, and the studio maps each code to a translated message. A code is
 * part of the public API — do not reword one without updating the UI table.
 */

export type CoverErrorCode =
  | 'url-empty'
  | 'url-invalid'
  | 'url-scheme'
  | 'url-credentials'
  | 'url-insecure'
  | 'fetch-network'
  | 'fetch-status'
  | 'fetch-timeout'
  | 'not-image'
  | 'svg'
  | 'source-too-large'
  | 'too-many-pixels'
  | 'decode-failed'
  | 'canvas-unavailable'
  | 'pdf-failed'
  | 'lookup-failed'
  | 'lookup-empty'
  | 'save-failed';

export class CoverError extends Error {
  readonly code: CoverErrorCode;
  readonly vars?: Record<string, string | number>;

  constructor(code: CoverErrorCode, vars?: Record<string, string | number>) {
    super(code);
    this.name = 'CoverError';
    this.code = code;
    this.vars = vars;
  }
}
