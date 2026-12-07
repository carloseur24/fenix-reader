/**
 * EPUB reading zoom: it is a percentage of the chosen text size, so the value
 * reaches the page as a font size rather than as a transform on bitmaps.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_APPEARANCE } from '../../src/lib/contracts';
import {
  DEFAULT_ZOOM,
  ZOOM_MAX,
  ZOOM_MIN,
  clampZoom,
  effectiveFontSize,
  nextZoomStep,
  normalizeAppearance,
} from '../../src/lib/appearance/resolve';
import { ZOOM_STEPS as PDF_ZOOM_STEPS, DEFAULT_ZOOM_INDEX } from '../../src/lib/pdf/view';
import { ZOOM_STEPS } from '../../src/lib/reader/zoom';
import { appearanceCss } from '../../src/lib/epub/fonts';

describe('reading zoom', () => {
  it('defaults to 100 % for rows written before zoom existed', () => {
    const appearance = normalizeAppearance({ font: 'lora', size: 22 });
    expect(appearance.zoom).toBe(DEFAULT_ZOOM);
    expect(appearance.font).toBe('lora');
    expect(appearance.size).toBe(22);
  });

  it('allows text sizes up to 40 px', () => {
    expect(normalizeAppearance({ size: 40 }).size).toBe(40);
    expect(normalizeAppearance({ size: 99 }).size).toBe(40);
    expect(normalizeAppearance({ size: 30 }).size).toBe(30);
  });

  it('clamps out-of-range and invalid percentages', () => {
    expect(clampZoom(10)).toBe(ZOOM_MIN);
    expect(clampZoom(900)).toBe(ZOOM_MAX);
    expect(clampZoom(Number.NaN)).toBe(DEFAULT_ZOOM);
    expect(normalizeAppearance({ ...DEFAULT_APPEARANCE, zoom: 140 }).zoom).toBe(140);
  });

  it('steps through the shared table and stops at both ends', () => {
    expect(nextZoomStep(100, 1)).toBe(125);
    expect(nextZoomStep(100, -1)).toBe(80);
    expect(nextZoomStep(80, -1)).toBe(65);
    expect(nextZoomStep(65, -1)).toBe(50);
    expect(nextZoomStep(ZOOM_MAX, 1)).toBe(ZOOM_MAX);
    expect(nextZoomStep(ZOOM_MIN, -1)).toBe(ZOOM_MIN);
    // A value outside the table still moves to the next familiar step.
    expect(nextZoomStep(103, 1)).toBe(125);
    expect(nextZoomStep(103, -1)).toBe(100);
  });

  it('offers the PDF toolbar and the EPUB panel the same percentages', () => {
    expect(PDF_ZOOM_STEPS.map((ratio) => Math.round(ratio * 100))).toEqual([...ZOOM_STEPS]);
    expect(PDF_ZOOM_STEPS[DEFAULT_ZOOM_INDEX]).toBe(1);
  });

  it('scales the base size instead of scaling an image', () => {
    const base = { ...DEFAULT_APPEARANCE, size: 20, zoom: 150 };
    expect(effectiveFontSize(base)).toBe(30);
    expect(effectiveFontSize({ ...DEFAULT_APPEARANCE, size: 20, zoom: 100 })).toBe(20);
  });

  it('writes the zoomed size into the rendition stylesheet', () => {
    const css = appearanceCss({ ...DEFAULT_APPEARANCE, size: 20, zoom: 150 });
    expect(css).toContain('font-size: 30px !important');
  });
});
