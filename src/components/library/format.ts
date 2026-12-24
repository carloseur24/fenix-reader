/**
 * Shelf copy: progress, time left, byte sizes, URLs.
 *
 * The percentage is real (written by Phase 3's progress row). The time left is
 * an estimate derived from the ingest word count and a stated reading speed —
 * hence the `~`, and hence the number is omitted rather than guessed when the
 * word count is missing (PDFs, damaged EPUBs).
 *
 * Display strings are assembled from the dictionary so Spanish word order and
 * decimal separators survive: numbers go through `Intl.NumberFormat` with the
 * active locale and are passed as `{token}` values, never concatenated into an
 * English sentence.
 */
import { getLocale, t } from '../../i18n';

/** Widely used adult reading speed for prose. */
const AVG_READING_WPM = 240;

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

function numberLocale(): string {
  return getLocale() === 'es' ? 'es' : 'en';
}

function formatNumber(value: number, digits = 0): string {
  return new Intl.NumberFormat(numberLocale(), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

export function clampPercent(percent: number): number {
  if (!Number.isFinite(percent)) return 0;
  return Math.min(1, Math.max(0, percent));
}

/** `0–100`, for `aria-valuenow` and the bar width. */
export function percentValue(percent: number): number {
  return Math.round(clampPercent(percent) * 100);
}

/**
 * `240 MB`, `2.0 GB`, or the localised "unknown" when the browser withheld
 * the number. Mirrors the pure formatter in `lib/storage/estimate.ts` but
 * localises the unit line and the decimal separator at the call site, because
 * `src/lib/**` is outside this pass.
 */
export function formatBytes(bytes?: number | null): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    return t('shelf.bytesUnknown');
  }
  if (bytes < 1024) {
    return t('shelf.bytes', { value: formatNumber(Math.round(bytes)), unit: 'B' });
  }

  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }

  const digits = value >= 10 ? 0 : 1;
  return t('shelf.bytes', { value: formatNumber(value, digits), unit: BYTE_UNITS[unit] });
}

/** `45m`, `3h`, `3h 20m` — the unit words differ per locale. */
export function formatDuration(minutes: number): string {
  const total = Math.max(1, Math.round(minutes));
  if (total < 60) return t('shelf.durationMinutes', { minutes: formatNumber(total) });

  const hours = Math.floor(total / 60);
  const rest = Math.round((total % 60) / 5) * 5;
  if (rest === 60) return t('shelf.durationHours', { hours: formatNumber(hours + 1) });
  return rest >= 10
    ? t('shelf.durationHoursMinutes', {
        hours: formatNumber(hours),
        minutes: formatNumber(rest),
      })
    : t('shelf.durationHours', { hours: formatNumber(hours) });
}

/**
 * The card's one-liner: `42% · ~3h left`, `Not started`, `Finished`.
 * Without a word count it degrades to `42% read` instead of inventing hours.
 */
export function progressLabel(percent: number, words?: number): string {
  const safe = clampPercent(percent);
  if (safe <= 0) return t('shelf.notStarted');
  if (safe >= 0.995) return t('shelf.finished');

  const value = Math.max(1, percentValue(safe));
  if (!words || words <= 0) return t('shelf.progressRead', { percent: formatNumber(value) });

  const totalMinutes = words / AVG_READING_WPM;
  const remaining = totalMinutes * (1 - safe);
  if (remaining < 1) return t('shelf.progressAlmostDone', { percent: formatNumber(value) });
  return t('shelf.progressLeft', {
    percent: formatNumber(value),
    duration: formatDuration(remaining),
  });
}

/** The reader route reads its id from the address bar (see lib/navigation.ts). */
export function readUrl(bookId: string): string {
  return `/read/${encodeURIComponent(bookId)}`;
}

/**
 * The source-domain chip for a web import.
 *
 * A missing or malformed provenance URL returns null instead of throwing:
 * the shelf must still render a book whose row predates the field or whose
 * URL was written by hand.
 */
export function sourceDomain(url?: string): string | null {
  if (!url) return null;
  try {
    const host = new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
    return host || null;
  } catch {
    return null;
  }
}
