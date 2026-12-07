/**
 * Geometry shared by the PDF renderers.
 *
 * The fixed view (one page or a spread) and the continuous view (a lazy strip)
 * must agree on zoom steps, clamping and pair boundaries, otherwise switching
 * modes would land on a different page.
 */

/**
 * Multipliers on top of the fit scale. 1 (index 1) is the default, so
 * "100%" always means fit width/page, not 72 dpi.
 *
 * The percentages come from the shared reader zoom ladder so the PDF toolbar
 * and the EPUB appearance panel offer the same steps.
 */
import {
  DEFAULT_ZOOM_PERCENT,
  ZOOM_STEPS as ZOOM_PERCENT_STEPS,
  zoomStepIndex,
} from '../reader/zoom';

export const ZOOM_STEPS = ZOOM_PERCENT_STEPS.map((percent) => percent / 100) as readonly number[];
export const DEFAULT_ZOOM_INDEX = zoomStepIndex(DEFAULT_ZOOM_PERCENT);

/** Safari refuses canvases over 16,777,216 px; stay under it on every browser. */
export const MAX_CANVAS_AREA = 16_777_216;
export const MAX_CANVAS_SIDE = 16_384;
export const MAX_DEVICE_PIXEL_RATIO = 3;

/** A PDF page pair is one visual sheet; this is the gap between the two. */
export const SPREAD_GAP = 12;

/**
 * Render at the device's pixel ratio, capped so a 3× phone plus a 4× zoom
 * cannot exceed the canvas limits. Returns 0 when even 1 CSS px per unit is
 * too big for the device.
 */
export function pixelScale(cssWidth: number, cssHeight: number, devicePixelRatio: number): number {
  const fits = (scale: number) => {
    const width = cssWidth * scale;
    const height = cssHeight * scale;
    return (
      width <= MAX_CANVAS_SIDE &&
      height <= MAX_CANVAS_SIDE &&
      width * height <= MAX_CANVAS_AREA
    );
  };

  // Browser zoom produces ratios like 1.1 or 1.43, so do not assume the ratio
  // sits on a 0.25 grid: step down but always test 1.0 before giving up.
  let scale = Math.min(Math.max(devicePixelRatio, 1), MAX_DEVICE_PIXEL_RATIO);
  while (scale > 1) {
    if (fits(scale)) return scale;
    scale = Math.max(1, scale - 0.25);
  }
  return fits(1) ? 1 : 0;
}

export function clampPage(value: number, total: number): number {
  if (!Number.isFinite(value) || total < 1) return 1;
  return Math.min(total, Math.max(1, Math.round(value)));
}

/**
 * First page of the pair/single that contains `page`. Pairs are [1,2], [3,4],
 * … so a saved page 8 still shows the 7–8 spread.
 */
export function spreadStart(page: number, total: number, spread: 1 | 2): number {
  const clamped = clampPage(page, total);
  if (spread === 1) return clamped;
  return Math.min(total, Math.floor((clamped - 1) / 2) * 2 + 1);
}

/** Last page shown for a spread that starts at `start`. */
export function spreadEnd(start: number, total: number, spread: 1 | 2): number {
  return spread === 2 ? Math.min(total, start + 1) : start;
}

/** The pages painted into one fixed view. */
export function spreadPages(start: number, total: number, spread: 1 | 2): number[] {
  const end = spreadEnd(start, total, spread);
  const pages: number[] = [];
  for (let page = start; page <= end; page += 1) pages.push(page);
  return pages;
}
