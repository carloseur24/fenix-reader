/**
 * Persistent PDF highlights: geometry, colour tokens and page rules.
 *
 * A PDF page is a bitmap. The stable way to remember which words were
 * highlighted is to store rectangles as fractions (0–1) of the page's
 * text-layer box. Zoom, device pixel ratio, rotation, a re-render or a switch
 * between single/spread/continuous mode then change only the box the overlay
 * measures against, never the stored numbers.
 *
 * Only same-page selections are supported. A range crossing a page boundary
 * cannot be described by one rect list over one page box, so the caller
 * disables Highlight with one sentence instead of storing a lie.
 *
 * Pure module: no `window`, `document`, pdf.js or React import at module
 * scope, so Astro can import it during the static build.
 */

import type { PdfHighlightColor, PdfHighlightRect } from '../contracts';
import { PDF_HIGHLIGHT_COLORS } from '../contracts';

/** One highlight never stores more than this many rectangles. */
export const MAX_HIGHLIGHT_RECTS = 200;

/** Rects thinner than this fraction of the page are selection noise. */
export const MIN_HIGHLIGHT_RECT_SIDE = 0.001;

/** Four decimals (0.01% of a page) is finer than any screen pixel. */
const RECT_PRECISION = 10_000;

/** The structural slice of a `DOMRect` this module needs. */
export interface HighlightBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Percentage geometry ready for an absolutely positioned overlay span. */
export interface HighlightRectStyle {
  left: string;
  top: string;
  width: string;
  height: string;
}

/**
 * CSS values for the three tints. The reader stylesheet defines the `--hl-*`
 * properties per theme; the fallbacks keep a highlight visible if an older
 * cached sheet has not been replaced yet.
 */
export const HIGHLIGHT_COLOR_TOKENS: Readonly<Record<PdfHighlightColor, string>> = {
  accent: 'var(--hl-accent, var(--accent))',
  amber: 'var(--hl-amber, #C98A2E)',
  teal: 'var(--hl-teal, #2F8F88)',
};

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function roundFraction(value: number): number {
  return Math.round(clamp01(value) * RECT_PRECISION) / RECT_PRECISION;
}

/** Valid `cap`, floored, clamped to 0–`MAX_HIGHLIGHT_RECTS`; bad input = max. */
function rectCap(cap: number): number {
  if (!isFiniteNumber(cap)) return MAX_HIGHLIGHT_RECTS;
  return Math.max(0, Math.min(MAX_HIGHLIGHT_RECTS, Math.floor(cap)));
}

/**
 * Top-to-bottom, then left-to-right. Rects are grouped into visual rows using
 * half the smaller height as tolerance, so slight baseline differences from
 * separate spans do not interleave a line. The grouping loop is deterministic
 * and keeps the comparator transitive, which a tolerance-based `sort` is not.
 */
function readingOrder(rects: readonly PdfHighlightRect[]): PdfHighlightRect[] {
  const byTop = [...rects].sort((a, b) => a.y - b.y || a.x - b.x);
  const rows: PdfHighlightRect[][] = [];
  const centres: number[] = [];

  for (const rect of byTop) {
    const centre = rect.y + rect.h / 2;
    const last = rows.length - 1;
    const anchor = last >= 0 ? rows[last]?.[0] : undefined;
    if (anchor) {
      const tolerance = Math.max(
        MIN_HIGHLIGHT_RECT_SIDE,
        Math.min(rect.h, anchor.h) / 2,
      );
      if (Math.abs(centre - (centres[last] ?? centre)) <= tolerance) {
        rows[last]?.push(rect);
        continue;
      }
    }
    rows.push([rect]);
    centres.push(centre);
  }

  return rows.flatMap((row) => row.sort((a, b) => a.x - b.x || a.y - b.y));
}

function dedupe(rects: readonly PdfHighlightRect[]): PdfHighlightRect[] {
  const seen = new Set<string>();
  const unique: PdfHighlightRect[] = [];
  for (const rect of rects) {
    const key = `${rect.x},${rect.y},${rect.w},${rect.h}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(rect);
  }
  return unique;
}

/**
 * Turn viewport/range rectangles into page-relative highlight rectangles.
 *
 * `pageBox` is the text-layer box the rects were measured against;
 * `clientRects` is `Range.getClientRects()` (or any array-like of boxes).
 * Each rect is clamped to the page, empty and sub-`MIN_HIGHLIGHT_RECT_SIDE`
 * rects are dropped, exact duplicates collapse, and the result is sorted in
 * reading order. The output is capped at `cap` (default 200) after sorting, so
 * the cap keeps the top of the page rather than arbitrary insertion order.
 *
 * Returns `[]` for a missing/zero page box or a bad cap, never throws.
 */
export function normalizeRects(
  pageBox: HighlightBox | null | undefined,
  clientRects: ArrayLike<HighlightBox> | null | undefined,
  cap: number = MAX_HIGHLIGHT_RECTS,
): PdfHighlightRect[] {
  if (!pageBox || !clientRects) return [];
  if (!isFiniteNumber(pageBox.left) || !isFiniteNumber(pageBox.top)) return [];
  if (!isFiniteNumber(pageBox.width) || !isFiniteNumber(pageBox.height)) return [];
  if (pageBox.width <= 0 || pageBox.height <= 0) return [];

  const limit = rectCap(cap);
  if (limit === 0) return [];

  const rects: PdfHighlightRect[] = [];
  const length = Math.max(0, Math.floor(clientRects.length));
  for (let index = 0; index < length; index += 1) {
    const rect = clientRects[index];
    if (!rect) continue;
    if (!isFiniteNumber(rect.left) || !isFiniteNumber(rect.top)) continue;
    if (!isFiniteNumber(rect.width) || !isFiniteNumber(rect.height)) continue;
    if (rect.width <= 0 || rect.height <= 0) continue;

    const x = roundFraction((rect.left - pageBox.left) / pageBox.width);
    const y = roundFraction((rect.top - pageBox.top) / pageBox.height);
    const right = roundFraction(
      (rect.left + rect.width - pageBox.left) / pageBox.width,
    );
    const bottom = roundFraction(
      (rect.top + rect.height - pageBox.top) / pageBox.height,
    );
    const w = right - x;
    const h = bottom - y;

    if (w < MIN_HIGHLIGHT_RECT_SIDE || h < MIN_HIGHLIGHT_RECT_SIDE) continue;
    rects.push({ x, y, w, h });
  }

  return readingOrder(dedupe(rects)).slice(0, limit);
}

/**
 * Repair rectangles read from IndexedDB (a previous build or a devtools edit).
 *
 * Non-objects, non-finite numbers and non-positive sizes are dropped; values
 * are clamped to the page; exact duplicates collapse; reading order and the
 * cap match `normalizeRects`. A highlight with no surviving rects returns
 * `[]` and stays a Notes-only card rather than disappearing.
 */
export function normalizeStoredRects(
  value: unknown,
  cap: number = MAX_HIGHLIGHT_RECTS,
): PdfHighlightRect[] {
  if (!Array.isArray(value)) return [];

  const limit = rectCap(cap);
  if (limit === 0) return [];

  const rects: PdfHighlightRect[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue;
    const raw = entry as Record<string, unknown>;
    if (
      !isFiniteNumber(raw.x) ||
      !isFiniteNumber(raw.y) ||
      !isFiniteNumber(raw.w) ||
      !isFiniteNumber(raw.h)
    ) {
      continue;
    }
    if (raw.w <= 0 || raw.h <= 0) continue;

    const x = roundFraction(raw.x);
    const y = roundFraction(raw.y);
    // Clip both edges, not just the left/top: a corrupt x of -0.1 with a width
    // of 0.3 should keep the visible 0.2, not shift the whole rectangle.
    const right = roundFraction(raw.x + raw.w);
    const bottom = roundFraction(raw.y + raw.h);
    const w = right - x;
    const h = bottom - y;
    if (w < MIN_HIGHLIGHT_RECT_SIDE || h < MIN_HIGHLIGHT_RECT_SIDE) continue;

    rects.push({ x, y, w, h });
  }

  return readingOrder(dedupe(rects)).slice(0, limit);
}

function cssPercent(fraction: number): string {
  const percent = Math.round(clamp01(fraction) * 10_000) / 100;
  return `${percent}%`;
}

/**
 * Inline geometry for one overlay span. Malformed input degrades to a zero-size
 * box instead of emitting `NaN%`, so a corrupt row cannot break the layer.
 */
export function rectStyle(rect: PdfHighlightRect): HighlightRectStyle {
  const rawX = isFiniteNumber(rect?.x) ? rect.x : 0;
  const rawY = isFiniteNumber(rect?.y) ? rect.y : 0;
  const rawW = isFiniteNumber(rect?.w) ? rect.w : 0;
  const rawH = isFiniteNumber(rect?.h) ? rect.h : 0;
  const x = clamp01(rawX);
  const y = clamp01(rawY);
  const w = clamp01(clamp01(rawX + rawW) - x);
  const h = clamp01(clamp01(rawY + rawH) - y);
  return {
    left: cssPercent(x),
    top: cssPercent(y),
    width: cssPercent(w),
    height: cssPercent(h),
  };
}

/**
 * True when a selection starts and ends on the same 1-based page. Invalid or
 * missing pages are not a same-page selection. Used to disable Highlight for a
 * drag that crosses a page boundary.
 */
export function samePageSelection(
  startPage: number | null | undefined,
  endPage: number | null | undefined,
): boolean {
  if (!isFiniteNumber(startPage) || !isFiniteNumber(endPage)) return false;
  const start = Math.floor(startPage);
  const end = Math.floor(endPage);
  return start >= 1 && start === end;
}

/**
 * The CSS colour for a stored tint. Unknown values fall back to `accent`, so a
 * hand-edited or older row can never paint an arbitrary value.
 */
export function highlightColorToken(color: unknown): string {
  return PDF_HIGHLIGHT_COLORS.includes(color as PdfHighlightColor)
    ? HIGHLIGHT_COLOR_TOKENS[color as PdfHighlightColor]
    : HIGHLIGHT_COLOR_TOKENS.accent;
}
