/**
 * Tone maths is pure and exact enough to test without a canvas: the identity
 * curve, the direction of every control and the sharpen no-op on flat areas.
 */
import { describe, expect, it } from 'vitest';
import { applySharpen, applyToneAndSaturation, buildToneLut } from '../../src/lib/cover/tone';

describe('buildToneLut', () => {
  it('has 256 entries and is the identity at zero', () => {
    const lut = buildToneLut({ brightness: 0, contrast: 0, highlights: 0, shadows: 0 });
    expect(lut).toHaveLength(256);
    for (let i = 0; i < 256; i += 1) {
      expect(lut[i]).toBe(i);
    }
  });

  it('moves midtones with brightness in the expected direction', () => {
    const up = buildToneLut({ brightness: 100, contrast: 0, highlights: 0, shadows: 0 });
    const down = buildToneLut({ brightness: -100, contrast: 0, highlights: 0, shadows: 0 });
    expect(up[128]).toBeGreaterThan(128);
    expect(down[128]).toBeLessThan(128);
  });

  it('widens and narrows contrast around middle grey', () => {
    const up = buildToneLut({ brightness: 0, contrast: 100, highlights: 0, shadows: 0 });
    const down = buildToneLut({ brightness: 0, contrast: -100, highlights: 0, shadows: 0 });
    expect(up[64]).toBeLessThan(64);
    expect(up[192]).toBeGreaterThan(192);
    expect(down[64]).toBeGreaterThan(64);
    expect(down[192]).toBeLessThan(192);
  });

  it('lifts shadows and recovers highlights', () => {
    const shadows = buildToneLut({ brightness: 0, contrast: 0, highlights: 0, shadows: 100 });
    const highlights = buildToneLut({ brightness: 0, contrast: 0, highlights: -100, shadows: 0 });
    expect(shadows[16]).toBeGreaterThan(16);
    expect(highlights[240]).toBeLessThan(240);
  });
});

describe('applyToneAndSaturation', () => {
  it('is a no-op when every adjustment is neutral', () => {
    const data = new Uint8ClampedArray([10, 20, 30, 255, 200, 100, 50, 128]);
    const before = Array.from(data);
    applyToneAndSaturation(data, {
      brightness: 0,
      contrast: 0,
      saturation: 0,
      highlights: 0,
      shadows: 0,
      sharpen: 0,
      vignette: 0,
    });
    expect(Array.from(data)).toEqual(before);
  });

  it('makes an image greyscale at saturation -100 and preserves alpha', () => {
    const data = new Uint8ClampedArray([100, 150, 200, 128]);
    applyToneAndSaturation(data, {
      brightness: 0,
      contrast: 0,
      saturation: -100,
      highlights: 0,
      shadows: 0,
      sharpen: 0,
      vignette: 0,
    });

    expect(data[0]).toBe(data[1]);
    expect(data[1]).toBe(data[2]);
    expect(data[0]).toBe(143);
    expect(data[3]).toBe(128);
  });

  it('keeps alpha when saturation increases', () => {
    const data = new Uint8ClampedArray([100, 150, 200, 77]);
    applyToneAndSaturation(data, {
      brightness: 0,
      contrast: 0,
      saturation: 100,
      highlights: 0,
      shadows: 0,
      sharpen: 0,
      vignette: 0,
    });
    expect(data[3]).toBe(77);
    expect(data[0]).not.toBe(100);
  });
});

describe('applySharpen', () => {
  function flat(size: number): Uint8ClampedArray {
    const data = new Uint8ClampedArray(size * size * 4);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 120;
      data[i + 1] = 120;
      data[i + 2] = 120;
      data[i + 3] = 200;
    }
    return data;
  }

  it('is a no-op at amount 0', () => {
    const data = flat(4);
    const before = Array.from(data);
    applySharpen(data, 4, 4, 0);
    expect(Array.from(data)).toEqual(before);
  });

  it('is a no-op on flat areas', () => {
    const data = flat(8);
    const before = Array.from(data);
    applySharpen(data, 8, 8, 100);
    expect(Array.from(data)).toEqual(before);
  });

  it('changes pixels around an edge and leaves alpha alone', () => {
    const width = 6;
    const height = 4;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const value = x < 3 ? 100 : 180;
        const index = (y * width + x) * 4;
        data[index] = value;
        data[index + 1] = value;
        data[index + 2] = value;
        data[index + 3] = 222;
      }
    }

    const before = Array.from(data);
    applySharpen(data, width, height, 100);

    expect(Array.from(data)).not.toEqual(before);
    for (let i = 3; i < data.length; i += 4) {
      expect(data[i]).toBe(222);
    }
  });

  it('ignores malformed dimensions', () => {
    const data = flat(4);
    const before = Array.from(data);
    applySharpen(data, 0, 4, 50);
    applySharpen(data, 4.5, 4, 50);
    expect(Array.from(data)).toEqual(before);
  });
});
