/**
 * Pixel tone pipeline.
 *
 * One 256-entry LUT carries brightness, contrast, highlights and shadows so a
 * frame costs four lookups per pixel, not four curve evaluations. Saturation is
 * a luma mix and sharpening is a separable box-blur unsharp mask; both work in
 * place so the renderer can hand over `ImageData.data` directly.
 */
import type { CoverAdjustments } from './types';

function clampPercent(value: number, min = -100, max = 100): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(max, Math.max(min, value));
}

/** Build the 256-entry tone curve. All-zero adjustments return the identity. */
export function buildToneLut(
  adjustments: Pick<CoverAdjustments, 'brightness' | 'contrast' | 'highlights' | 'shadows'>,
): Uint8ClampedArray {
  const brightness = clampPercent(adjustments.brightness) / 100;
  const contrast = clampPercent(adjustments.contrast) / 100;
  const highlights = clampPercent(adjustments.highlights) / 100;
  const shadows = clampPercent(adjustments.shadows) / 100;

  // Symmetric enough to feel linear to the eye; ±100 reaches roughly 3× and
  // 0.33× around middle grey instead of collapsing to pure black/white.
  const contrastGain = contrast >= 0 ? 1 + contrast * 2 : 1 + contrast * 0.67;

  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i += 1) {
    let value = i / 255;

    value += brightness * 0.25;
    value = (value - 0.5) * contrastGain + 0.5;

    const highlightWeight = value * value;
    const shadowWeight = (1 - value) * (1 - value);
    value += shadows * 0.18 * shadowWeight;
    value += highlights * 0.18 * highlightWeight;

    lut[i] = Math.round(Math.min(1, Math.max(0, value)) * 255);
  }
  return lut;
}

/** Apply tone and saturation to RGBA bytes in place. Alpha is untouched. */
export function applyToneAndSaturation(
  data: Uint8ClampedArray,
  adjustments: CoverAdjustments,
): void {
  const toneActive =
    adjustments.brightness !== 0 ||
    adjustments.contrast !== 0 ||
    adjustments.highlights !== 0 ||
    adjustments.shadows !== 0;
  const saturation = clampPercent(adjustments.saturation) / 100;
  const saturationGain = 1 + saturation;

  if (!toneActive && saturation === 0) return;

  const lut = buildToneLut(adjustments);

  for (let i = 0; i < data.length; i += 4) {
    let red = toneActive ? lut[data[i]] : data[i];
    let green = toneActive ? lut[data[i + 1]] : data[i + 1];
    let blue = toneActive ? lut[data[i + 2]] : data[i + 2];

    if (saturation !== 0) {
      const luma = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
      red = luma + (red - luma) * saturationGain;
      green = luma + (green - luma) * saturationGain;
      blue = luma + (blue - luma) * saturationGain;
    }

    data[i] = red;
    data[i + 1] = green;
    data[i + 2] = blue;
  }
}

/**
 * Unsharp mask with a 3×3 separable box blur. The mask is built from the
 * original pixels, never from the partially written output.
 */
export function applySharpen(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  amount: number,
): void {
  const strength = clampPercent(amount, 0, 100) / 100;
  if (strength <= 0) return;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) return;

  const pixels = width * height;
  if (data.length < pixels * 4) return;

  const horizontal = new Float32Array(pixels * 3);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const left = row + Math.max(0, x - 1);
      const right = row + Math.min(width - 1, x + 1);
      const target = (row + x) * 3;
      for (let channel = 0; channel < 3; channel += 1) {
        horizontal[target + channel] =
          (data[left * 4 + channel] +
            data[(row + x) * 4 + channel] +
            data[right * 4 + channel]) /
          3;
      }
    }
  }

  const blurred = new Float32Array(pixels * 3);
  for (let y = 0; y < height; y += 1) {
    const up = Math.max(0, y - 1);
    const down = Math.min(height - 1, y + 1);
    for (let x = 0; x < width; x += 1) {
      const target = (y * width + x) * 3;
      const upIndex = (up * width + x) * 3;
      const midIndex = (y * width + x) * 3;
      const downIndex = (down * width + x) * 3;
      for (let channel = 0; channel < 3; channel += 1) {
        blurred[target + channel] =
          (horizontal[upIndex + channel] +
            horizontal[midIndex + channel] +
            horizontal[downIndex + channel]) /
          3;
      }
    }
  }

  const gain = strength * 1.2;
  for (let pixel = 0; pixel < pixels; pixel += 1) {
    for (let channel = 0; channel < 3; channel += 1) {
      const index = pixel * 4 + channel;
      const original = data[index];
      data[index] = original + (original - blurred[pixel * 3 + channel]) * gain;
    }
  }
}
