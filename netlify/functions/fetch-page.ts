/**
 * Netlify Function: guarded page/image/robots fetcher for the web import.
 *
 *   POST /api/fetch-page
 *   { url: string, mode?: "html" | "image" | "robots" }
 *
 * This function is the SSRF boundary. It accepts only same-origin JSON, caps
 * the request and the response, resolves DNS before every hop, refuses every
 * private/reserved address, follows at most three redirects with manual
 * revalidation, and never sends cookies or authorization upstream.
 *
 * HTML comes back as `text/plain` (never executable); images come back as a
 * canonical raster type with `Cache-Control: no-store`. Upstream bodies are
 * never echoed on failure.
 */
import { lookup } from 'node:dns/promises';
import type { LookupAddress } from 'node:dns';
import { isPublicIp, parseIpLiteral } from '../../src/lib/web/ip';
import { tryValidatePublicUrl } from '../../src/lib/web/url';

const MAX_REQUEST_BYTES = 8 * 1024;
const MAX_HTML_BYTES = 10 * 1024 * 1024;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_ROBOTS_BYTES = 512 * 1024;
const FETCH_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 3;
const RATE_LIMIT = 120;
const RATE_WINDOW_MS = 60_000;

const USER_AGENT =
  'fenix-reader/0.1 (public page import; +https://github.com/carloseur24/fenix-reader)';
const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F]/;

const HTML_TYPES = new Set(['text/html', 'application/xhtml+xml']);
const IMAGE_TYPES = new Map([
  ['image/jpeg', 'image/jpeg'],
  ['image/jpg', 'image/jpeg'],
  ['image/pjpeg', 'image/jpeg'],
  ['image/png', 'image/png'],
  ['image/x-png', 'image/png'],
  ['image/webp', 'image/webp'],
  ['image/avif', 'image/avif'],
  ['image/gif', 'image/gif'],
]);
const ROBOTS_TYPES = new Set(['text/plain']);

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

type FetchMode = 'html' | 'image' | 'robots';

type ErrorCode =
  | 'method_not_allowed'
  | 'forbidden_origin'
  | 'unsupported_media_type'
  | 'rate_limited'
  | 'body_too_large'
  | 'invalid_json'
  | 'invalid_request'
  | 'invalid_url'
  | 'blocked_address'
  | 'invalid_redirect'
  | 'too_many_redirects'
  | 'dns_failed'
  | 'timeout'
  | 'upstream_unavailable'
  | 'upstream_status'
  | 'unsupported_content_type'
  | 'response_too_large';

interface FunctionContext {
  /** Netlify sets the caller address; absent under the local emulator. */
  ip?: string;
}

interface FetchPageSuccess {
  bytes: Uint8Array;
  contentType: string;
  finalUrl: URL;
}

class FetchFailure extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly extra: Record<string, unknown>;

  constructor(
    code: ErrorCode,
    status: number,
    message: string,
    extra: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'FetchFailure';
    this.code = code;
    this.status = status;
    this.extra = extra;
  }
}

function json(
  status: number,
  code: ErrorCode,
  message: string,
  extra: Record<string, unknown> = {},
): Response {
  return new Response(JSON.stringify({ error: message, code, ...extra }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  });
}

/**
 * Netlify builds `request.url` from the public host, so its origin is the
 * reader's origin (including Deploy Previews). `PROXY_ALLOWED_ORIGINS` adds
 * any extra origin explicitly; nothing is derived from a client header.
 */
function allowedOrigins(request: Request): Set<string> {
  const origins = new Set<string>();
  try {
    origins.add(new URL(request.url).origin);
  } catch {
    // A malformed request URL leaves the set empty and fails closed.
  }
  for (const raw of (process.env.PROXY_ALLOWED_ORIGINS ?? '').split(',')) {
    const value = raw.trim();
    if (!value) continue;
    try {
      const url = new URL(value);
      if (url.protocol === 'http:' || url.protocol === 'https:') origins.add(url.origin);
    } catch {
      // Ignore an unparseable configuration value.
    }
  }
  return origins;
}

function isSameOrigin(request: Request): boolean {
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return false;

  const origin = request.headers.get('origin');
  if (!origin) return false;

  try {
    return allowedOrigins(request).has(new URL(origin).origin);
  } catch {
    return false;
  }
}

function isJsonContentType(value: string | null): boolean {
  return (value ?? '').split(';')[0]?.trim().toLowerCase() === 'application/json';
}

const rateBuckets = new Map<string, number[]>();

function rateLimited(key: string): boolean {
  const now = Date.now();
  const cutoff = now - RATE_WINDOW_MS;
  const bucket = (rateBuckets.get(key) ?? []).filter((stamp) => stamp > cutoff);

  if (bucket.length >= RATE_LIMIT) {
    rateBuckets.set(key, bucket);
    return true;
  }
  bucket.push(now);
  rateBuckets.set(key, bucket);

  // Best-effort: an instance is short-lived, but the map must not grow.
  if (rateBuckets.size > 2_000) {
    for (const [candidate, stamps] of rateBuckets) {
      if (!stamps.some((stamp) => stamp > cutoff)) rateBuckets.delete(candidate);
    }
  }
  return false;
}

async function readBodyText(request: Request): Promise<string | null> {
  const declared = Number(request.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > MAX_REQUEST_BYTES) return null;
  if (!request.body) return '';

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > MAX_REQUEST_BYTES) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Already released by a cancel.
    }
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

interface Deadline {
  signal: AbortSignal;
  timedOut(): boolean;
  cancel(): void;
}

function createDeadline(ms: number, parent?: AbortSignal): Deadline {
  const controller = new AbortController();
  let expired = false;
  const timer = setTimeout(() => {
    expired = true;
    controller.abort();
  }, ms);
  const onAbort = (): void => controller.abort();

  if (parent) {
    if (parent.aborted) controller.abort();
    else parent.addEventListener('abort', onAbort, { once: true });
  }

  return {
    signal: controller.signal,
    timedOut: () => expired,
    cancel() {
      clearTimeout(timer);
      parent?.removeEventListener('abort', onAbort);
    },
  };
}

function normalizeHostname(hostname: string): string {
  return hostname.replace(/^\[/, '').replace(/\]$/, '').replace(/\.$/, '');
}

/**
 * Resolve and classify every address the hostname returns. One private answer
 * blocks the host, so a split-horizon DNS trick cannot smuggle a request in.
 * The dial itself repeats DNS resolution; this check is the gate before it.
 */
async function checkPublicTarget(url: URL): Promise<'ok' | 'blocked' | 'dns_failed'> {
  const host = normalizeHostname(url.hostname);
  if (!host) return 'blocked';

  // IP literals are refused by the shared URL validator too. Repeat the rule
  // here so the function stays safe if its caller ever changes.
  if (parseIpLiteral(host)) return 'blocked';

  let addresses: LookupAddress[];
  try {
    addresses = await lookup(host, { all: true, order: 'verbatim' });
  } catch {
    return 'dns_failed';
  }
  if (addresses.length === 0) return 'dns_failed';

  for (const address of addresses) {
    const parsed = parseIpLiteral(address.address);
    if (!parsed || !isPublicIp(parsed)) return 'blocked';
  }
  return 'ok';
}

function normalizeContentType(value: string | null): string {
  return (value ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
}

function canonicalType(mode: FetchMode, contentType: string): string | null {
  if (mode === 'html') return HTML_TYPES.has(contentType) ? contentType : null;
  if (mode === 'image') return IMAGE_TYPES.get(contentType) ?? null;
  return ROBOTS_TYPES.has(contentType) ? contentType : null;
}

function capFor(mode: FetchMode): number {
  if (mode === 'html') return MAX_HTML_BYTES;
  if (mode === 'image') return MAX_IMAGE_BYTES;
  return MAX_ROBOTS_BYTES;
}

function headersFor(mode: FetchMode): Record<string, string> {
  const accept =
    mode === 'image'
      ? 'image/avif,image/webp,image/png,image/jpeg,image/gif;q=0.9,*/*;q=0.1'
      : mode === 'robots'
        ? 'text/plain;q=1,*/*;q=0.1'
        : 'text/html,application/xhtml+xml;q=0.9,text/plain;q=0.1';

  // No Cookie, Authorization or client headers are forwarded. `identity`
  // avoids a compressed body expanding past the byte cap.
  return {
    'User-Agent': USER_AGENT,
    Accept: accept,
    'Accept-Language': 'en,es;q=0.8',
    'Accept-Encoding': 'identity',
    'Cache-Control': 'no-cache',
  };
}

type ReadResult =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; reason: 'too_large' | 'aborted' | 'failed' };

async function readCapped(response: Response, limit: number): Promise<ReadResult> {
  const declared = Number(response.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > limit) {
    try {
      await response.body?.cancel();
    } catch {
      // The size alone decides.
    }
    return { ok: false, reason: 'too_large' };
  }
  if (!response.body) return { ok: true, bytes: new Uint8Array(0) };

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, reason: 'too_large' };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, reason: 'aborted' };
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Already released by a cancel.
    }
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: merged };
}

async function cancelBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Nothing else to do.
  }
}

function isRedirect(status: number): boolean {
  return REDIRECT_STATUSES.has(status);
}

/**
 * Fetch one target, handling up to three redirects. Every hop is revalidated
 * with the same public-URL rules and a fresh DNS check; HTTPS may not fall
 * back to HTTP.
 */
async function fetchPage(
  target: URL,
  mode: FetchMode,
  deadline: Deadline,
): Promise<FetchPageSuccess> {
  let current = target;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const validation = tryValidatePublicUrl(current.href);
    if (!validation.ok) {
      throw new FetchFailure(
        hop === 0 ? 'invalid_url' : 'invalid_redirect',
        400,
        hop === 0
          ? validation.message
          : 'The page redirected to an address that cannot be imported.',
        { reason: validation.code },
      );
    }
    current = validation.url;

    const targetState = await checkPublicTarget(current);
    if (targetState === 'blocked') {
      throw new FetchFailure(
        'blocked_address',
        403,
        'That address is private or reserved and cannot be imported.',
      );
    }
    if (targetState === 'dns_failed') {
      throw new FetchFailure('dns_failed', 502, 'That address could not be resolved.');
    }

    let response: Response;
    try {
      response = await fetch(current, {
        method: 'GET',
        headers: headersFor(mode),
        redirect: 'manual',
        signal: deadline.signal,
      });
    } catch {
      throw new FetchFailure(
        deadline.timedOut() ? 'timeout' : 'upstream_unavailable',
        deadline.timedOut() ? 504 : 502,
        deadline.timedOut()
          ? 'The page took too long to answer.'
          : 'The page could not be reached.',
      );
    }

    if (isRedirect(response.status)) {
      const location = response.headers.get('location');
      await cancelBody(response);

      if (hop === MAX_REDIRECTS) {
        throw new FetchFailure(
          'too_many_redirects',
          502,
          'The page redirected too many times.',
        );
      }
      if (!location || CONTROL_CHARACTERS.test(location)) {
        throw new FetchFailure(
          'invalid_redirect',
          502,
          'The page redirected to an invalid address.',
        );
      }

      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        throw new FetchFailure(
          'invalid_redirect',
          502,
          'The page redirected to an invalid address.',
        );
      }
      if (current.protocol === 'https:' && next.protocol === 'http:') {
        throw new FetchFailure(
          'invalid_redirect',
          502,
          'The page redirected to an insecure address.',
        );
      }

      const nextValidation = tryValidatePublicUrl(next.href);
      if (!nextValidation.ok) {
        throw new FetchFailure(
          'invalid_redirect',
          502,
          'The page redirected to an address that cannot be imported.',
          { reason: nextValidation.code },
        );
      }
      current = nextValidation.url;
      continue;
    }

    if (!response.ok) {
      await cancelBody(response);
      throw new FetchFailure(
        'upstream_status',
        502,
        'The page returned an error.',
        { upstreamStatus: response.status },
      );
    }

    const contentType = normalizeContentType(response.headers.get('content-type'));
    const type = canonicalType(mode, contentType);
    if (!type) {
      await cancelBody(response);
      throw new FetchFailure(
        'unsupported_content_type',
        415,
        mode === 'image'
          ? 'That address did not return a supported image.'
          : mode === 'robots'
            ? 'That address did not return a robots.txt file.'
            : 'That address did not return a readable HTML page.',
      );
    }

    const read = await readCapped(response, capFor(mode));
    if (!read.ok) {
      if (read.reason === 'too_large') {
        throw new FetchFailure(
          'response_too_large',
          413,
          'The response is too large to import.',
        );
      }
      throw new FetchFailure(
        deadline.timedOut() ? 'timeout' : 'upstream_unavailable',
        deadline.timedOut() ? 504 : 502,
        deadline.timedOut()
          ? 'The page took too long to answer.'
          : 'The page could not be read.',
      );
    }
    if (read.bytes.byteLength === 0 && mode !== 'robots') {
      throw new FetchFailure(
        'upstream_unavailable',
        502,
        'The page returned no content.',
      );
    }

    return { bytes: read.bytes, contentType: type, finalUrl: current };
  }

  throw new FetchFailure('too_many_redirects', 502, 'The page redirected too many times.');
}

const CHARSET_ALIASES: Record<string, string> = {
  'iso-8859-1': 'windows-1252',
  latin1: 'windows-1252',
  'us-ascii': 'utf-8',
  utf8: 'utf-8',
};

function charsetFromContentType(value: string | null): string | null {
  const match = /charset\s*=\s*["']?([^"';,\s]+)["']?/i.exec(value ?? '');
  return match?.[1]?.trim().toLowerCase() ?? null;
}

function sniffMetaCharset(bytes: Uint8Array): string | null {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 2_048));
  const match = /<meta[^>]+charset\s*=\s*["']?\s*([a-z0-9._-]+)/i.exec(head);
  return match?.[1]?.toLowerCase() ?? null;
}

function decodeHtml(bytes: Uint8Array, contentType: string | null): string {
  const label = charsetFromContentType(contentType) ?? sniffMetaCharset(bytes) ?? 'utf-8';
  const normalized = CHARSET_ALIASES[label] ?? label;
  try {
    return new TextDecoder(normalized, { fatal: false }).decode(bytes);
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }
}

function textResponse(text: string): Response {
  return new Response(text, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  });
}

function imageResponse(bytes: Uint8Array, contentType: string): Response {
  // Copy into a plain ArrayBuffer: a Response never receives a view into a
  // larger buffer, and the body is exactly the capped bytes.
  const body = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(body).set(bytes);

  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(bytes.byteLength),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  });
}

export default async function handler(
  request: Request,
  context: FunctionContext = {},
): Promise<Response> {
  if (request.method !== 'POST') {
    return json(405, 'method_not_allowed', 'The fetch endpoint only accepts POST.');
  }
  if (!isSameOrigin(request)) {
    return json(403, 'forbidden_origin', 'The fetch endpoint only accepts same-origin requests.');
  }
  if (!isJsonContentType(request.headers.get('content-type'))) {
    return json(
      415,
      'unsupported_media_type',
      'The fetch endpoint only accepts Content-Type: application/json.',
    );
  }

  const client = (context.ip ?? 'unknown').slice(0, 128);
  if (rateLimited(client)) {
    return json(429, 'rate_limited', 'Too many fetches. Try again in a minute.');
  }

  const text = await readBodyText(request);
  if (text === null) {
    return json(413, 'body_too_large', 'The fetch request is too large.');
  }

  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return json(400, 'invalid_json', 'The fetch endpoint expected a JSON request body.');
  }
  if (!payload || typeof payload !== 'object') {
    return json(400, 'invalid_request', 'The fetch endpoint expected a JSON object.');
  }

  const record = payload as Record<string, unknown>;
  const rawUrl = typeof record.url === 'string' ? record.url : '';
  if (!rawUrl) return json(400, 'invalid_request', 'A url is required.');

  const mode =
    record.mode === undefined
      ? 'html'
      : record.mode === 'html' || record.mode === 'image' || record.mode === 'robots'
        ? record.mode
        : null;
  if (!mode) return json(400, 'invalid_request', 'Unknown fetch mode.');

  const validation = tryValidatePublicUrl(rawUrl);
  if (!validation.ok) {
    if (validation.code === 'ip-literal' || validation.code === 'localhost') {
      return json(
        403,
        'blocked_address',
        'That address is private or reserved and cannot be imported.',
        { reason: validation.code },
      );
    }
    return json(400, 'invalid_url', validation.message, { reason: validation.code });
  }

  const deadline = createDeadline(FETCH_TIMEOUT_MS, request.signal);
  try {
    const result = await fetchPage(validation.url, mode, deadline);

    if (mode === 'image') {
      return imageResponse(result.bytes, result.contentType);
    }
    if (mode === 'robots') {
      return textResponse(new TextDecoder('utf-8', { fatal: false }).decode(result.bytes));
    }
    return textResponse(decodeHtml(result.bytes, result.contentType));
  } catch (error) {
    if (error instanceof FetchFailure) {
      return json(error.status, error.code, error.message, error.extra);
    }
    return json(502, 'upstream_unavailable', 'The page could not be reached.');
  } finally {
    deadline.cancel();
  }
}

export const config = {
  path: '/api/fetch-page',
};
