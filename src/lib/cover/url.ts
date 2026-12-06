/**
 * URL intake and the validating fetch used by every remote cover source.
 *
 * The browser never renders the remote bytes: `fetchCoverBlob` returns a blob
 * rebuilt from a sniffed raster payload, so a lying `Content-Type`, an SVG
 * payload or an oversized response stops here.
 */
import { CoverError } from './errors';
import { isSvg, sniffImageType, type RasterImageType } from './sniff';
import { MAX_COVER_SOURCE_BYTES } from './types';

export const DEFAULT_COVER_FETCH_TIMEOUT_MS = 15_000;

const RASTER_MIME: Record<RasterImageType, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
};

function abortReason(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  const error = new Error('The request was aborted.');
  error.name = 'AbortError';
  return error;
}

/**
 * Validate `raw` before any network request. `secureContext` is passed in
 * explicitly so the rule is testable and never depends on the current window.
 */
export function parseCoverUrl(raw: string, secureContext: boolean): URL {
  const value = raw.trim();
  if (!value) throw new CoverError('url-empty');

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new CoverError('url-invalid');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new CoverError('url-scheme', { scheme: url.protocol });
  }
  if (url.username || url.password) {
    throw new CoverError('url-credentials');
  }
  if (url.protocol === 'http:' && secureContext) {
    throw new CoverError('url-insecure');
  }

  return url;
}

/**
 * Fetch, cap and sniff one remote image.
 *
 * Timeouts are reported as `fetch-timeout`; an external abort is rethrown as
 * the caller's abort reason so the studio can ignore a superseded request.
 */
export async function fetchCoverBlob(
  url: URL,
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<Blob> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new CoverError('url-scheme', { scheme: url.protocol });
  }
  if (url.username || url.password) {
    throw new CoverError('url-credentials');
  }

  const external = options.signal;
  if (external?.aborted) throw abortReason(external);

  const timeoutMs = options.timeoutMs ?? DEFAULT_COVER_FETCH_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort(abortReason(external as AbortSignal));
  external?.addEventListener('abort', onExternalAbort, { once: true });

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const failure = (error: unknown): unknown => {
    if (timedOut) return new CoverError('fetch-timeout', { timeoutMs });
    if (external?.aborted) return abortReason(external);
    if (error instanceof CoverError) return error;
    return new CoverError('fetch-network');
  };

  try {
    let response: Response;
    try {
      response = await fetch(url.href, {
        mode: 'cors',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'follow',
        signal: controller.signal,
      });
    } catch (error) {
      throw failure(error);
    }

    if (!response.ok) {
      throw new CoverError('fetch-status', { status: response.status });
    }

    const declared = Number.parseInt(response.headers.get('content-length') ?? '', 10);
    if (Number.isFinite(declared) && declared > MAX_COVER_SOURCE_BYTES) {
      throw new CoverError('source-too-large', {
        bytes: declared,
        limit: MAX_COVER_SOURCE_BYTES,
      });
    }

    let blob: Blob;
    try {
      blob = await response.blob();
    } catch (error) {
      throw failure(error);
    }

    if (blob.size > MAX_COVER_SOURCE_BYTES) {
      throw new CoverError('source-too-large', {
        bytes: blob.size,
        limit: MAX_COVER_SOURCE_BYTES,
      });
    }

    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = new Uint8Array(await blob.arrayBuffer());
    } catch (error) {
      throw failure(error);
    }
    const type = sniffImageType(bytes);
    if (external?.aborted) throw abortReason(external);
    if (timedOut) throw new CoverError('fetch-timeout', { timeoutMs });
    if (type) {
      return new Blob([bytes], { type: RASTER_MIME[type] });
    }
    if (isSvg(bytes)) throw new CoverError('svg');
    throw new CoverError('not-image');
  } finally {
    clearTimeout(timer);
    external?.removeEventListener('abort', onExternalAbort);
  }
}
