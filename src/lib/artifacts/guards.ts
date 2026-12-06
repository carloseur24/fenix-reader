/**
 * Small runtime guards shared by the artifacts panel and its stores.
 *
 * Rows in IndexedDB can predate a build (or be hand-edited in devtools), so the
 * panel never trusts a stored number or string to have the shape the frozen
 * contracts promise. These helpers return `null` instead of throwing; callers
 * decide whether "no value" means a fallback or an omitted optional field.
 *
 * No browser API at module scope.
 */

/** A 1-based integer page, or null. */
export function pageNumber(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) return null;
  return Math.floor(value);
}

/** A 0–1 percentage, clamped, or null. */
export function percentNumber(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.min(1, Math.max(0, value));
}

/**
 * One line, collapsed whitespace, clipped to `limit` with an ellipsis.
 * Used for excerpts and for sanitising a selection before it becomes a quote.
 */
export function clipText(value: unknown, limit: number): string {
  if (typeof value !== 'string') return '';
  const collapsed = value.replace(/\s+/gu, ' ').trim();
  if (!collapsed) return '';
  if (!Number.isFinite(limit) || limit < 1) return collapsed;
  const characters = Array.from(collapsed);
  if (characters.length <= limit) return collapsed;
  return `${characters.slice(0, Math.floor(limit)).join('').trimEnd()}…`;
}

/**
 * A one-sentence error for the panel. A database helper may already throw a
 * reader-facing sentence (`This device is out of storage for the library.`);
 * that is preferred, but a stack trace or an empty message is not.
 */
export function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error) {
    const message = error.message.trim();
    if (message && message.length <= 180 && !message.includes('\n')) return message;
  }
  return fallback;
}

/**
 * Resolve with null if `promise` has not settled in time. The underlying
 * operation is not cancelled — it may be a rendition read that cannot be
 * aborted — but the caller stops waiting and can fall back.
 */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise<T | null>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(null);
    }, ms);

    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}
