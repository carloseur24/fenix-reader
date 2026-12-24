/**
 * Rich-mode image pipeline for the web import.
 *
 * A page image is never handed to the reader as it arrived. It is fetched
 * through the same guarded `/api/fetch-page` function used for HTML, its magic
 * bytes are sniffed, SVG/GIF/unknown payloads are refused, the shared cover
 * decoder proves the dimensions, and the pixels are redrawn into a bounded
 * canvas and re-encoded as WebP (or JPEG when WebP is unavailable).
 *
 * Every image is optional. A failure becomes a `FailedWebImage` that the EPUB
 * builder renders as a caption placeholder; it never fails the import.
 */
import { decodeCoverBlob } from '../cover/decode';
import { CoverError } from '../cover/errors';
import { isSvg, sniffImageType, type RasterImageType } from '../cover/sniff';

/** One image the caller selected from `ExtractedArticle.images`. */
export interface WebImageCandidate {
  /** Stable ref inside one extracted article (`img-1`, …). */
  ref: string;
  /** Absolute `http:`/`https:` URL. */
  src: string;
  alt: string;
  caption?: string;
}

/** A validated, downscaled, re-encoded image ready for the EPUB builder. */
export interface PreparedWebImage {
  ref: string;
  blob: Blob;
  width: number;
  height: number;
  mime: 'image/webp' | 'image/jpeg';
  bytes: number;
}

export type WebImageFailureReason =
  | 'fetch'
  | 'status'
  | 'too-large'
  | 'svg'
  | 'gif'
  | 'unknown'
  | 'decode'
  | 'encode'
  | 'total-limit';

export interface FailedWebImage {
  ref: string;
  alt: string;
  caption?: string;
  reason: WebImageFailureReason;
}

export type WebImageWarning =
  | 'image-limit'
  | 'image-total-limit'
  | 'image-failed';

export interface WebImageSet {
  images: PreparedWebImage[];
  failed: FailedWebImage[];
  warnings: WebImageWarning[];
  totalBytes: number;
}

export type WebImageFetcher = (url: string, signal?: AbortSignal) => Promise<Blob>;

export interface PrepareWebImagesOptions {
  signal?: AbortSignal;
  /** Replace the guarded proxy in tests. */
  fetchImage?: WebImageFetcher;
  /** Defaults to 20. Extra candidates are skipped, not placeholders. */
  maxImages?: number;
  /** Defaults to 12 MiB. */
  maxTotalBytes?: number;
  /** Defaults to 2 MiB, before and after re-encoding. */
  maxBytesPerImage?: number;
  /** Defaults to 24 MP; the cover decoder enforces the same ceiling. */
  maxPixels?: number;
  /** Defaults to 1,600 px on the longest side. */
  maxSide?: number;
  /** Parallel downloads. Defaults to 4. */
  concurrency?: number;
  onProgress?: (done: number, total: number) => void;
}

export const WEB_IMAGE_MAX_COUNT = 20;
export const WEB_IMAGE_MAX_TOTAL_BYTES = 12 * 1024 * 1024;
export const WEB_IMAGE_MAX_BYTES = 2 * 1024 * 1024;
export const WEB_IMAGE_MAX_PIXELS = 24_000_000;
export const WEB_IMAGE_MAX_SIDE = 1_600;

const FETCH_ENDPOINT = '/api/fetch-page';
const DEFAULT_TIMEOUT_MS = 20_000;

const RASTER_MIME: Record<RasterImageType, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
};

export type WebImageErrorCode =
  | 'fetch'
  | 'status'
  | 'too-large'
  | 'svg'
  | 'gif'
  | 'unknown'
  | 'decode'
  | 'encode';

/** One image failure, carrying a stable code instead of a localized sentence. */
export class WebImageError extends Error {
  readonly code: WebImageErrorCode;
  readonly status?: number;

  constructor(code: WebImageErrorCode, status?: number) {
    super(code);
    this.name = 'WebImageError';
    this.code = code;
    this.status = status;
  }
}

function abortReason(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  const error = new Error('The image request was aborted.');
  error.name = 'AbortError';
  return error;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw abortReason(signal);
}

function positiveInteger(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : fallback;
}

/**
 * Fetch one image through the guarded function and return only a
 * magic-byte-confirmed raster Blob.
 *
 * The proxy already caps the response at 2 MiB and canonicalises the MIME
 * type; this repeats the checks because a same-origin endpoint is still an
 * external boundary. GIF is refused outright: animated content is not a
 * comfortable reading image, and the decoder would only show one frame.
 */
export async function fetchWebImage(
  url: string,
  options: { signal?: AbortSignal; timeoutMs?: number; maxBytes?: number } = {},
): Promise<Blob> {
  const external = options.signal;
  throwIfAborted(external);

  const maxBytes = positiveInteger(options.maxBytes, WEB_IMAGE_MAX_BYTES);
  const timeoutMs = positiveInteger(options.timeoutMs, DEFAULT_TIMEOUT_MS);
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort(abortReason(external as AbortSignal));
  external?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    let response: Response;
    try {
      response = await fetch(FETCH_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, mode: 'image' }),
        credentials: 'same-origin',
        signal: controller.signal,
      });
    } catch {
      if (external?.aborted) throw abortReason(external);
      throw new WebImageError('fetch');
    }

    if (!response.ok) {
      throw new WebImageError('status', response.status);
    }

    const declared = Number.parseInt(response.headers.get('content-length') ?? '', 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new WebImageError('too-large');
    }

    let blob: Blob;
    try {
      blob = await response.blob();
    } catch {
      if (external?.aborted) throw abortReason(external);
      throw new WebImageError('fetch');
    }

    if (external?.aborted) throw abortReason(external);
    if (timedOut) throw new WebImageError('fetch');
    if (blob.size > maxBytes) throw new WebImageError('too-large');

    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await blob.arrayBuffer());
    } catch {
      if (external?.aborted) throw abortReason(external);
      throw new WebImageError('fetch');
    }
    if (external?.aborted) throw abortReason(external);
    if (timedOut) throw new WebImageError('fetch');

    const type = sniffImageType(bytes);
    if (type === 'gif') throw new WebImageError('gif');
    if (!type) {
      throw new WebImageError(isSvg(bytes) ? 'svg' : 'unknown');
    }

    // Rebuild the blob from the sniffed bytes: the declared type is never
    // trusted, even when it came from our own function. The bytes are copied
    // into a plain ArrayBuffer so the BlobPart type is exact under TS 7.
    const part = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(part).set(bytes);
    return new Blob([part], { type: RASTER_MIME[type] });
  } finally {
    clearTimeout(timer);
    external?.removeEventListener('abort', onExternalAbort);
  }
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), type, quality);
    } catch {
      resolve(null);
    }
  });
}

async function encodeCanvas(
  canvas: HTMLCanvasElement,
  maxBytes: number,
): Promise<{ blob: Blob; mime: 'image/webp' | 'image/jpeg' }> {
  const webp = await canvasToBlob(canvas, 'image/webp', 0.82);
  if (webp && webp.type === 'image/webp' && webp.size <= maxBytes) {
    return { blob: webp, mime: 'image/webp' };
  }

  if (webp && webp.type === 'image/webp') {
    const lower = await canvasToBlob(canvas, 'image/webp', 0.7);
    if (lower && lower.type === 'image/webp' && lower.size <= maxBytes) {
      return { blob: lower, mime: 'image/webp' };
    }
  }

  const jpeg = await canvasToBlob(canvas, 'image/jpeg', 0.84);
  if (jpeg && jpeg.type === 'image/jpeg' && jpeg.size <= maxBytes) {
    return { blob: jpeg, mime: 'image/jpeg' };
  }

  throw new WebImageError(jpeg ? 'too-large' : 'encode');
}

function failureReason(error: unknown): WebImageFailureReason {
  if (error instanceof WebImageError) {
    switch (error.code) {
      case 'svg':
        return 'svg';
      case 'gif':
        return 'gif';
      case 'too-large':
        return 'too-large';
      case 'status':
        return 'status';
      case 'decode':
        return 'decode';
      case 'encode':
        return 'encode';
      case 'unknown':
        return 'unknown';
      default:
        return 'fetch';
    }
  }

  if (error instanceof CoverError) {
    if (error.code === 'too-many-pixels' || error.code === 'source-too-large') {
      return 'too-large';
    }
    if (error.code === 'svg') return 'svg';
    if (error.code === 'not-image') return 'unknown';
    return 'decode';
  }

  return 'fetch';
}

async function prepareOne(
  candidate: WebImageCandidate,
  options: Required<
    Pick<PrepareWebImagesOptions, 'maxBytesPerImage' | 'maxPixels' | 'maxSide'>
  > & { signal?: AbortSignal; fetchImage: WebImageFetcher },
): Promise<PreparedWebImage> {
  throwIfAborted(options.signal);

  const blob = await options.fetchImage(candidate.src, options.signal);
  throwIfAborted(options.signal);
  if (blob.size > options.maxBytesPerImage) throw new WebImageError('too-large');

  // Repeat the magic-byte gate here as well: an injected fetcher (tests or a
  // future preview path) must not be able to hand the decoder an SVG/GIF.
  let header: Uint8Array;
  try {
    header = new Uint8Array(await blob.slice(0, 512).arrayBuffer());
  } catch {
    throw new WebImageError('fetch');
  }
  const sniffed = sniffImageType(header);
  if (sniffed === 'gif') throw new WebImageError('gif');
  if (!sniffed) throw new WebImageError(isSvg(header) ? 'svg' : 'unknown');

  const decoded = await decodeCoverBlob(blob);
  try {
    throwIfAborted(options.signal);

    const { width, height } = decoded.info;
    if (width * height > options.maxPixels) throw new WebImageError('too-large');

    const scale = Math.min(1, options.maxSide / Math.max(width, height));
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));

    if (typeof document === 'undefined') throw new WebImageError('encode');
    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new WebImageError('encode');

    // A JPEG fallback has no alpha channel; white is the reading background.
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, targetWidth, targetHeight);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(decoded.source, 0, 0, targetWidth, targetHeight);

    const encoded = await encodeCanvas(canvas, options.maxBytesPerImage);
    throwIfAborted(options.signal);

    return {
      ref: candidate.ref,
      blob: encoded.blob,
      width: targetWidth,
      height: targetHeight,
      mime: encoded.mime,
      bytes: encoded.blob.size,
    };
  } finally {
    decoded.close();
  }
}

type Preparation =
  | { ok: true; image: PreparedWebImage }
  | { ok: false; candidate: WebImageCandidate; reason: WebImageFailureReason };

async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;

  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await task(items[index]);
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(Math.max(1, limit), items.length) }, () => worker()),
  );
  return results;
}

/**
 * Download and normalise every selected image.
 *
 * The first `maxImages` candidates are attempted. A failed download, unsafe
 * format, oversized source or decoder error becomes an entry in `failed`; a
 * later image that would push the archive over `maxTotalBytes` is also moved
 * there. The caller turns those refs into caption placeholders.
 */
export async function prepareWebImages(
  candidates: readonly WebImageCandidate[],
  options: PrepareWebImagesOptions = {},
): Promise<WebImageSet> {
  const maxImages = positiveInteger(options.maxImages, WEB_IMAGE_MAX_COUNT);
  const maxTotalBytes = positiveInteger(
    options.maxTotalBytes,
    WEB_IMAGE_MAX_TOTAL_BYTES,
  );
  const maxBytesPerImage = positiveInteger(
    options.maxBytesPerImage,
    WEB_IMAGE_MAX_BYTES,
  );
  const maxPixels = positiveInteger(options.maxPixels, WEB_IMAGE_MAX_PIXELS);
  const maxSide = positiveInteger(options.maxSide, WEB_IMAGE_MAX_SIDE);
  const concurrency = positiveInteger(options.concurrency, 4);
  const fetchImage: WebImageFetcher =
    options.fetchImage ?? ((url, signal) => fetchWebImage(url, { signal }));

  const selected = candidates.slice(0, maxImages);
  const warnings = new Set<WebImageWarning>();
  if (candidates.length > maxImages) warnings.add('image-limit');

  const prepared: PreparedWebImage[] = [];
  const failed: FailedWebImage[] = [];
  let done = 0;

  if (selected.length === 0) {
    return { images: [], failed: [], warnings: [...warnings], totalBytes: 0 };
  }

  const results = await mapLimit<WebImageCandidate, Preparation>(
    selected,
    concurrency,
    async (candidate) => {
      try {
        const image = await prepareOne(candidate, {
          signal: options.signal,
          fetchImage,
          maxBytesPerImage,
          maxPixels,
          maxSide,
        });
        return { ok: true, image };
      } catch (error) {
        if (options.signal?.aborted) throw abortReason(options.signal);
        return { ok: false, candidate, reason: failureReason(error) };
      } finally {
        done += 1;
        options.onProgress?.(done, selected.length);
      }
    },
  );

  let totalBytes = 0;
  for (const result of results) {
    if (!result.ok) {
      failed.push({
        ref: result.candidate.ref,
        alt: result.candidate.alt,
        caption: result.candidate.caption,
        reason: result.reason,
      });
      warnings.add('image-failed');
      continue;
    }

    if (totalBytes + result.image.bytes > maxTotalBytes) {
      failed.push({
        ref: result.image.ref,
        alt: selected.find((candidate) => candidate.ref === result.image.ref)?.alt ?? '',
        caption: selected.find((candidate) => candidate.ref === result.image.ref)?.caption,
        reason: 'total-limit',
      });
      warnings.add('image-total-limit');
      continue;
    }

    prepared.push(result.image);
    totalBytes += result.image.bytes;
  }

  return { images: prepared, failed, warnings: [...warnings], totalBytes };
}
