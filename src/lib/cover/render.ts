/**
 * The 600 × 900 normalizer shared by every cover source.
 *
 * `drawCoverToCanvas` is the synchronous editor preview and reuses the caller's
 * canvas. `renderCover` is the persisted path: decode, draw, tone, encode. The
 * remote bytes never reach an `<img>` or storage; only these pixels do.
 */
import { decodeCoverBlob, type DecodedCoverImage } from './decode';
import { CoverError } from './errors';
import { clampTransform, computeCoverScale } from './geometry';
import { applySharpen, applyToneAndSaturation } from './tone';
import {
  COVER_HEIGHT,
  COVER_MIME,
  COVER_QUALITY,
  COVER_WIDTH,
  DEFAULT_COVER_ADJUSTMENTS,
  DEFAULT_COVER_TRANSFORM,
  type CoverAdjustments,
  type CoverDrawOptions,
  type CoverRenderResult,
  type CoverTransform,
} from './types';

function abortReason(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  const error = new Error('The cover render was aborted.');
  error.name = 'AbortError';
  return error;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw abortReason(signal);
}

function coverContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  let context: CanvasRenderingContext2D | null = null;
  try {
    context = canvas.getContext('2d', { alpha: false });
  } catch {
    context = null;
  }
  if (!context) throw new CoverError('canvas-unavailable');
  return context;
}

function needsPixels(adjustments: CoverAdjustments): boolean {
  return (
    adjustments.brightness !== 0 ||
    adjustments.contrast !== 0 ||
    adjustments.saturation !== 0 ||
    adjustments.highlights !== 0 ||
    adjustments.shadows !== 0 ||
    adjustments.sharpen > 0
  );
}

function paintCover(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  image: DecodedCoverImage,
  transform: CoverTransform,
  adjustments: CoverAdjustments,
): void {
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);

  const clamped = clampTransform(transform, image.info.width, image.info.height, width, height);
  const scale = computeCoverScale(
    image.info.width,
    image.info.height,
    clamped,
    width,
    height,
  );

  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.translate(
    width / 2 + clamped.offsetX * width,
    height / 2 + clamped.offsetY * height,
  );
  context.rotate((clamped.rotation * Math.PI) / 180);
  // The source is centred in the rotated frame; `rotatedSize` already made the
  // cover-fit scale account for the swap at 90°/270°.
  context.drawImage(
    image.source,
    -(image.info.width * scale) / 2,
    -(image.info.height * scale) / 2,
    image.info.width * scale,
    image.info.height * scale,
  );
  context.restore();

  if (needsPixels(adjustments)) {
    let pixels: ImageData;
    try {
      pixels = context.getImageData(0, 0, width, height);
    } catch {
      throw new CoverError('canvas-unavailable');
    }
    applyToneAndSaturation(pixels.data, adjustments);
    if (adjustments.sharpen > 0) {
      applySharpen(pixels.data, width, height, adjustments.sharpen);
    }
    context.putImageData(pixels, 0, 0);
  }

  const vignette = Math.min(100, Math.max(0, adjustments.vignette)) / 100;
  if (vignette > 0) {
    const centerX = width / 2;
    const centerY = height / 2;
    const gradient = context.createRadialGradient(
      centerX,
      centerY,
      Math.min(width, height) * 0.35,
      centerX,
      centerY,
      Math.hypot(width, height) / 2,
    );
    gradient.addColorStop(0, 'rgba(0, 0, 0, 0)');
    gradient.addColorStop(1, `rgba(0, 0, 0, ${vignette * 0.55})`);

    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);
    context.restore();
  }
}

/**
 * Draw the current editor state into `canvas` synchronously. The backing size
 * comes from the canvas itself; the studio keeps one 600 × 900 canvas and
 * redraws it, so no allocation happens per frame.
 */
export function drawCoverToCanvas(
  canvas: HTMLCanvasElement,
  image: DecodedCoverImage,
  transform: CoverTransform = DEFAULT_COVER_TRANSFORM,
  adjustments: CoverAdjustments = DEFAULT_COVER_ADJUSTMENTS,
): void {
  const width = canvas.width;
  const height = canvas.height;
  if (width < 1 || height < 1) return;
  paintCover(coverContext(canvas), width, height, image, transform, adjustments);
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new CoverError('canvas-unavailable'));
        },
        COVER_MIME,
        COVER_QUALITY,
      );
    } catch {
      reject(new CoverError('canvas-unavailable'));
    }
  });
}

/**
 * Async persisted path: decode, normalize to 600 × 900 and re-encode. The
 * decoded source is always closed, even when drawing or encoding fails.
 */
export async function renderCover(options: CoverDrawOptions): Promise<CoverRenderResult> {
  throwIfAborted(options.signal);

  const image = await decodeCoverBlob(options.blob);
  try {
    throwIfAborted(options.signal);

    if (typeof document === 'undefined') throw new CoverError('canvas-unavailable');
    const canvas = document.createElement('canvas');
    canvas.width = COVER_WIDTH;
    canvas.height = COVER_HEIGHT;

    drawCoverToCanvas(
      canvas,
      image,
      options.transform ?? DEFAULT_COVER_TRANSFORM,
      options.adjustments ?? DEFAULT_COVER_ADJUSTMENTS,
    );
    throwIfAborted(options.signal);

    const blob = await canvasToBlob(canvas);
    throwIfAborted(options.signal);

    return { blob, width: COVER_WIDTH, height: COVER_HEIGHT, type: blob.type };
  } finally {
    image.close();
  }
}
