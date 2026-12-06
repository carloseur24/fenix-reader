/**
 * Geometry is the contract between the editor preview and the saved render:
 * rotation swaps the fitted axes and panning never exposes a blank edge.
 */
import { describe, expect, it } from 'vitest';
import { coverWarnings } from '../../src/lib/cover/decode';
import {
  clampTransform,
  computeCoverScale,
  rotatedSize,
} from '../../src/lib/cover/geometry';
import type { CoverTransform } from '../../src/lib/cover/types';

const WIDTH = 600;
const HEIGHT = 900;

function transform(overrides: Partial<CoverTransform> = {}): CoverTransform {
  return { rotation: 0, zoom: 1, offsetX: 0, offsetY: 0, ...overrides };
}

describe('rotatedSize', () => {
  it('keeps axes for 0 and 180 degrees', () => {
    expect(rotatedSize(1000, 1500, 0)).toEqual({ width: 1000, height: 1500 });
    expect(rotatedSize(1000, 1500, 180)).toEqual({ width: 1000, height: 1500 });
  });

  it('swaps axes for 90 and 270 degrees', () => {
    expect(rotatedSize(1000, 1500, 90)).toEqual({ width: 1500, height: 1000 });
    expect(rotatedSize(1000, 1500, 270)).toEqual({ width: 1500, height: 1000 });
  });
});

describe('computeCoverScale', () => {
  it('cover-fits both axes at zoom 1', () => {
    expect(computeCoverScale(1000, 1500, transform(), WIDTH, HEIGHT)).toBeCloseTo(0.6);
    expect(computeCoverScale(1000, 1000, transform(), WIDTH, HEIGHT)).toBeCloseTo(0.9);
    expect(computeCoverScale(1500, 1000, transform(), WIDTH, HEIGHT)).toBeCloseTo(0.9);
  });

  it('uses the rotated dimensions', () => {
    expect(computeCoverScale(1000, 1500, transform({ rotation: 90 }), WIDTH, HEIGHT)).toBeCloseTo(
      0.9,
    );
  });

  it('multiplies the fit by zoom and never drops below cover-fit', () => {
    expect(computeCoverScale(1000, 1500, transform({ zoom: 2 }), WIDTH, HEIGHT)).toBeCloseTo(1.2);
    expect(computeCoverScale(1000, 1500, transform({ zoom: 0.5 }), WIDTH, HEIGHT)).toBeCloseTo(0.6);
  });

  it('returns 0 for degenerate dimensions', () => {
    expect(computeCoverScale(0, 1500, transform(), WIDTH, HEIGHT)).toBe(0);
    expect(computeCoverScale(1000, 1500, transform(), 0, HEIGHT)).toBe(0);
  });
});

describe('clampTransform', () => {
  it('clamps zoom into the editor range', () => {
    expect(clampTransform(transform({ zoom: 9 }), 1000, 1500, WIDTH, HEIGHT).zoom).toBe(4);
    expect(clampTransform(transform({ zoom: 0.2 }), 1000, 1500, WIDTH, HEIGHT).zoom).toBe(1);
  });

  it('clamps pan to the overflow so no edge is blank', () => {
    // 2000×1000 covers a 600×900 frame at 0.9: 1800×900, so horizontal
    // overflow is 1200 px total and vertical overflow is zero.
    const wide = clampTransform(transform({ offsetX: 5, offsetY: -5 }), 2000, 1000, WIDTH, HEIGHT);
    expect(wide.offsetX).toBeCloseTo(1);
    expect(wide.offsetY).toBe(0);

    const tall = clampTransform(transform({ offsetX: -5, offsetY: 5 }), 1000, 2000, WIDTH, HEIGHT);
    expect(tall.offsetX).toBe(0);
    expect(tall.offsetY).toBeCloseTo(1 / 6);
  });

  it('accounts for rotation when clamping', () => {
    // Rotated 2000×1000 becomes 1000×2000; the fit is 0.6, giving 600×1200.
    const rotated = clampTransform(
      transform({ rotation: 90, offsetY: 9 }),
      2000,
      1000,
      WIDTH,
      HEIGHT,
    );
    expect(rotated.offsetX).toBe(0);
    expect(rotated.offsetY).toBeCloseTo((1200 - HEIGHT) / 2 / HEIGHT);
  });

  it('grows the pan budget with zoom', () => {
    const zoomed = clampTransform(transform({ zoom: 2, offsetX: 9, offsetY: 9 }), 1000, 1500, WIDTH, HEIGHT);
    expect(zoomed.offsetX).toBeCloseTo(0.5);
    expect(zoomed.offsetY).toBeCloseTo(0.5);
  });

  it('treats non-finite offsets as zero', () => {
    const safe = clampTransform(
      transform({ offsetX: Number.NaN, offsetY: Number.POSITIVE_INFINITY }),
      2000,
      1000,
      WIDTH,
      HEIGHT,
    );
    expect(safe.offsetX).toBe(0);
    expect(safe.offsetY).toBe(0);
  });
});

describe('coverWarnings', () => {
  it('is silent at or above the recommended size', () => {
    expect(coverWarnings(400, 600)).toEqual([]);
    expect(coverWarnings(600, 900)).toEqual([]);
    expect(coverWarnings(1440, 600)).toEqual([]); // exactly 2.4:1
  });

  it('warns when either side is below 400×600', () => {
    expect(coverWarnings(399, 600)).toEqual(['low-resolution']);
    expect(coverWarnings(400, 599)).toEqual(['low-resolution']);
  });

  it('warns above 2.4:1 and below 1:2.4', () => {
    expect(coverWarnings(1441, 600)).toEqual(['very-wide']);
    expect(coverWarnings(300, 1000)).toEqual(['low-resolution', 'very-tall']);
    expect(coverWarnings(500, 1201)).toEqual(['very-tall']);
  });

  it('ignores degenerate dimensions', () => {
    expect(coverWarnings(0, 0)).toEqual([]);
    expect(coverWarnings(-4, 900)).toEqual([]);
  });
});
