/**
 * Decode one image source and report its real dimensions.
 *
 * The decoded source is either an `ImageBitmap` or a detached `<img>` with an
 * object URL. Every successful call owns a resource: the caller must invoke
 * `close()` in a `finally`. Sources over 24 MP (or 12 000 px on a side) are
 * rejected after decode, before the render pipeline allocates a canvas for
 * them.
 */
import { CoverError } from './errors';
import { isSvg, sniffImageType, type RasterImageType } from './sniff';
import {
  MAX_COVER_SOURCE_BYTES,
  MAX_COVER_SOURCE_PIXELS,
  MAX_COVER_SOURCE_SIDE,
  MIN_RECOMMENDED_COVER_HEIGHT,
  MIN_RECOMMENDED_COVER_WIDTH,
  type CoverImageInfo,
  type CoverWarning,
} from './types';

export interface DecodedCoverImage {
  source: CanvasImageSource;
  info: CoverImageInfo;
  close(): void;
}

const HEADER_BYTES = 512;

const RASTER_MIME: Record<RasterImageType, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
};

function assertDimensions(width: number, height: number): void {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0 ||
    width * height > MAX_COVER_SOURCE_PIXELS ||
    width > MAX_COVER_SOURCE_SIDE ||
    height > MAX_COVER_SOURCE_SIDE
  ) {
    throw new CoverError('too-many-pixels', {
      width,
      height,
      pixels: MAX_COVER_SOURCE_PIXELS,
      side: MAX_COVER_SOURCE_SIDE,
    });
  }
}

function imageInfo(blob: Blob, width: number, height: number, type: string): CoverImageInfo {
  return { width, height, type, bytes: blob.size };
}

async function decodeWithImageElement(blob: Blob, type: string): Promise<DecodedCoverImage> {
  const objectUrl = URL.createObjectURL(blob);
  const image = new Image();

  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new CoverError('decode-failed'));
      image.src = objectUrl;
    });

    assertDimensions(image.naturalWidth, image.naturalHeight);

    let closed = false;
    return {
      source: image,
      info: imageInfo(blob, image.naturalWidth, image.naturalHeight, type),
      close() {
        if (closed) return;
        closed = true;
        image.onload = null;
        image.onerror = null;
        URL.revokeObjectURL(objectUrl);
        image.src = '';
      },
    };
  } catch (error) {
    URL.revokeObjectURL(objectUrl);
    throw error instanceof CoverError ? error : new CoverError('decode-failed');
  }
}

export async function decodeCoverBlob(blob: Blob): Promise<DecodedCoverImage> {
  if (blob.size > MAX_COVER_SOURCE_BYTES) {
    throw new CoverError('source-too-large', {
      bytes: blob.size,
      limit: MAX_COVER_SOURCE_BYTES,
    });
  }
  if (blob.size === 0) throw new CoverError('not-image');

  let header: Uint8Array;
  try {
    header = new Uint8Array(await blob.slice(0, HEADER_BYTES).arrayBuffer());
  } catch {
    throw new CoverError('decode-failed');
  }
  const sniffed = sniffImageType(header);
  if (!sniffed) {
    if (isSvg(header)) throw new CoverError('svg');
    throw new CoverError('not-image');
  }

  // `blob.type` is what the caller says it has (a canvas encode reports the
  // real type). Fall back to the sniffed type when the blob carries none.
  const type = blob.type || RASTER_MIME[sniffed];

  if (typeof createImageBitmap === 'function') {
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    } catch {
      try {
        // Older Safari rejects the options bag; orientation is a best effort.
        bitmap = await createImageBitmap(blob);
      } catch {
        bitmap = null;
      }
    }

    if (bitmap) {
      try {
        assertDimensions(bitmap.width, bitmap.height);
      } catch (error) {
        bitmap.close();
        throw error;
      }

      let closed = false;
      return {
        source: bitmap,
        info: imageInfo(blob, bitmap.width, bitmap.height, type),
        close() {
          if (closed) return;
          closed = true;
          bitmap?.close();
        },
      };
    }
  }

  return decodeWithImageElement(blob, type);
}

/**
 * Advisory, never blocking: a small or extremely narrow source still renders,
 * the studio just tells the reader it will look soft or cropped.
 */
export function coverWarnings(width: number, height: number): CoverWarning[] {
  const warnings: CoverWarning[] = [];
  if (!(width > 0) || !(height > 0)) return warnings;

  if (width < MIN_RECOMMENDED_COVER_WIDTH || height < MIN_RECOMMENDED_COVER_HEIGHT) {
    warnings.push('low-resolution');
  }

  const aspect = width / height;
  if (aspect > 2.4) warnings.push('very-wide');
  if (aspect < 1 / 2.4) warnings.push('very-tall');

  return warnings;
}
