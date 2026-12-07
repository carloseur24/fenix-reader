/**
 * One zoom ladder for every reader format.
 *
 * The percentage means the same thing on both surfaces — "as large as this
 * format can make it" — even though the mechanism differs:
 *   - EPUB has no bitmap, so the percentage multiplies the chosen text size;
 *   - PDF multiplies the page's fit scale, because the page is an image.
 *
 * Keeping the table here is what makes 80 %, 100 %, 125 % … line up in the PDF
 * toolbar and the appearance panel instead of drifting apart.
 *
 * No browser APIs: safe to import during the static build.
 */

/** 100 is each format's neutral point (base text size, or fit width/page). */
export const ZOOM_STEPS = [50, 65, 80, 100, 125, 150, 200, 250, 300, 400] as const;

export const DEFAULT_ZOOM_PERCENT = 100;
export const ZOOM_MIN = ZOOM_STEPS[0];
export const ZOOM_MAX = ZOOM_STEPS[ZOOM_STEPS.length - 1];

/** 50–400 %, whole percentage points. */
export function clampZoomPercent(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_ZOOM_PERCENT;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(value)));
}

/**
 * Next step in `direction`. A value that is not on the ladder (an older build,
 * a hand-edited row) snaps to the neighbouring familiar percentage instead of
 * getting stuck between steps.
 */
export function nextZoomPercent(current: number, direction: 1 | -1): number {
  const value = clampZoomPercent(current);
  const index = ZOOM_STEPS.indexOf(value as (typeof ZOOM_STEPS)[number]);
  if (index >= 0) {
    const next = Math.min(ZOOM_STEPS.length - 1, Math.max(0, index + direction));
    return ZOOM_STEPS[next];
  }
  if (direction > 0) {
    return ZOOM_STEPS.find((step) => step > value) ?? ZOOM_MAX;
  }
  return [...ZOOM_STEPS].reverse().find((step) => step < value) ?? ZOOM_MIN;
}

/** Index on the shared ladder, for index-based consumers such as the PDF view. */
export function zoomStepIndex(percent: number): number {
  const index = ZOOM_STEPS.indexOf(clampZoomPercent(percent) as (typeof ZOOM_STEPS)[number]);
  return index >= 0 ? index : 0;
}
