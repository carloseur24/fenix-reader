/**
 * Typed converter failures.
 *
 * The converter stays locale-free: `code` is the stable value, and
 * `src/lib/epub/ingest.ts` maps it to a typed i18n key before the shelf sees
 * it. `detail` is developer text and is never rendered.
 */

export type MarkdownConvertErrorCode =
  | 'empty'
  | 'too-large'
  | 'too-many-chapters'
  | 'too-many-headings'
  | 'epub-too-large'
  | 'parse-failed'
  | 'package-failed'
  | 'aborted';

export class MarkdownConvertError extends Error {
  readonly code: MarkdownConvertErrorCode;

  constructor(code: MarkdownConvertErrorCode, detail?: string) {
    super(detail ?? code);
    this.name = 'MarkdownConvertError';
    this.code = code;
  }
}

/**
 * Cross-chunk-safe check. A dynamic import can, in principle, evaluate a
 * module twice in a poorly deduplicated build; the name/code shape still
 * identifies the failure without relying on one class object.
 */
export function isMarkdownConvertError(value: unknown): value is MarkdownConvertError {
  if (value instanceof MarkdownConvertError) return true;
  if (value === null || typeof value !== 'object') return false;
  const candidate = value as { name?: unknown; code?: unknown };
  return candidate.name === 'MarkdownConvertError' && typeof candidate.code === 'string';
}
