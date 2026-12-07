/**
 * Netlify Function: same-origin streaming proxy for the `custom` provider.
 *
 * Some OpenAI-compatible gateways answer GET /models with CORS headers but
 * refuse the browser preflight for POST /chat/completions (OpenCode's
 * `https://opencode.ai/inference/openai/v1` is one). The reader is a static
 * site, so this function gives the browser a same-origin endpoint instead:
 *
 *   POST /api/chat
 *   { provider: "custom", model, body, apiKey, baseUrl }
 *
 * The contract is the one `src/lib/byok/stream.ts` already sends when
 * `useProxy` is true. Only `custom` is accepted, the upstream host is
 * allowlisted (`PROXY_ALLOWED_HOSTS`, default `opencode.ai`), HTTPS is
 * required, redirects are refused and every buffer is capped.
 *
 * This is a public relay: each request spends the caller's own key, which is
 * forwarded once and never stored or logged. Do not add a server-side secret
 * here. The same-origin gate is the CSRF control.
 */

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_STREAM_BYTES = 32 * 1024 * 1024;
const MAX_ERROR_BYTES = 8 * 1024;
const MAX_KEY_LENGTH = 4_096;
const MAX_MODEL_LENGTH = 200;
const RATE_LIMIT = 30;
const RATE_WINDOW_MS = 60_000;

const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F]/;
const DEFAULT_ALLOWED_HOSTS = ['opencode.ai'];

interface FunctionContext {
  /** Netlify sets the caller address; absent under the local emulator. */
  ip?: string;
}

interface ProxyTarget {
  url: URL;
  apiKey: string;
}

function json(status: number, message: string): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function allowedHosts(): string[] {
  const configured = (process.env.PROXY_ALLOWED_HOSTS ?? '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  return configured.length > 0 ? configured : DEFAULT_ALLOWED_HOSTS;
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
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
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
      if (total > MAX_BODY_BYTES) {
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

function buildTarget(record: Record<string, unknown>): ProxyTarget | Response {
  if (record.provider !== 'custom') {
    return json(400, 'The hosted proxy only forwards the custom provider.');
  }

  const model = typeof record.model === 'string' ? record.model.trim() : '';
  if (!model) return json(400, 'A model id is required.');
  if (model.length > MAX_MODEL_LENGTH) return json(400, 'That model id is too long.');

  const apiKey = typeof record.apiKey === 'string' ? record.apiKey.trim() : '';
  if (apiKey.length > MAX_KEY_LENGTH) return json(400, 'That API key is too long.');
  if (CONTROL_CHARACTERS.test(apiKey) || /[^\u0020-\u007E]/.test(apiKey)) {
    return json(400, 'That API key contains characters that cannot be sent in an HTTP header.');
  }

  const baseUrl = typeof record.baseUrl === 'string' ? record.baseUrl.trim() : '';
  if (!baseUrl) return json(400, 'This provider needs an https base URL.');
  if (CONTROL_CHARACTERS.test(baseUrl)) return json(400, 'The base URL contains control characters.');

  let upstream: URL;
  try {
    upstream = new URL(`${baseUrl.replace(/\/+$/, '')}/chat/completions`);
  } catch {
    return json(400, 'The proxy could not build a valid upstream URL.');
  }

  if (upstream.protocol !== 'https:') {
    return json(400, 'The hosted proxy only reaches HTTPS endpoints.');
  }
  if (upstream.username || upstream.password) {
    return json(400, 'The upstream URL must not contain a username or password.');
  }
  if (!allowedHosts().includes(upstream.hostname.toLowerCase())) {
    return json(
      400,
      `Add ${upstream.hostname} to PROXY_ALLOWED_HOSTS before using it as a custom endpoint.`,
    );
  }
  if (record.body === null || typeof record.body !== 'object') {
    return json(400, 'The provider request body is missing.');
  }

  return { url: upstream, apiKey };
}

const KEY_SHAPED =
  /(sk-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{20,}|\b(?:Bearer|Basic)[ \t]+[A-Za-z0-9._~+/=-]{8,})/gi;

/**
 * OpenCode Go requires a stable `x-opencode-session` so it can route and cache
 * prompts. The reader has no server-side conversation id here, so the proxy
 * derives one from the account + endpoint: stable across every request a
 * reader makes, and never sent anywhere except the allowlisted host.
 */
function sessionFor(apiKey: string, host: string): string {
  const input = `${apiKey}|${host}`;
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `fenix-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

/** A gateway that requires session affinity (OpenCode Go) needs this header. */
function isOpencodeHost(host: string): boolean {
  return host === 'opencode.ai' || host.endsWith('.opencode.ai');
}


function redact(text: string, apiKey: string): string {
  const withoutKey = apiKey ? text.split(apiKey).join('[redacted]') : text;
  return withoutKey
    .replace(KEY_SHAPED, '[redacted]')
    .replace(/("(?:api[_-]?key|token|secret|authorization)"\s*:\s*")[^"]*(")/gi, '$1[redacted]$2');
}

function cappedStream(source: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  let seen = 0;
  return source.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        seen += chunk.byteLength;
        if (seen > MAX_STREAM_BYTES) {
          controller.error(new Error('The upstream response exceeded 32 MiB.'));
          return;
        }
        controller.enqueue(chunk);
      },
    }),
  );
}

export default async function handler(
  request: Request,
  context: FunctionContext = {},
): Promise<Response> {
  if (request.method !== 'POST') {
    return json(405, 'The proxy only accepts POST.');
  }
  if (!isSameOrigin(request)) {
    return json(403, 'The proxy only accepts same-origin requests.');
  }
  if (!isJsonContentType(request.headers.get('content-type'))) {
    return json(415, 'The proxy only accepts Content-Type: application/json.');
  }

  const client = (context.ip ?? 'unknown').slice(0, 128);
  if (rateLimited(client)) {
    return json(429, 'Too many proxy requests. Try again in a minute.');
  }

  const text = await readBodyText(request);
  if (text === null) return json(413, 'The request is too large for the proxy.');

  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return json(400, 'The proxy expected a JSON request body.');
  }
  if (!payload || typeof payload !== 'object') {
    return json(400, 'The proxy expected a JSON object.');
  }

  const record = payload as Record<string, unknown>;
  const target = buildTarget(record);
  if (target instanceof Response) return target;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
    'Accept-Encoding': 'identity',
    'User-Agent': 'fenix-reader/0.1',
  };
  if (target.apiKey) headers.Authorization = `Bearer ${target.apiKey}`;
  if (isOpencodeHost(target.url.hostname)) {
    headers['x-opencode-session'] = sessionFor(target.apiKey, target.url.hostname);
  }

  let upstream: Response;
  try {
    upstream = await fetch(target.url, {
      method: 'POST',
      headers,
      body: JSON.stringify(record.body),
      redirect: 'manual',
      signal: request.signal,
    });
  } catch {
    return json(502, 'The proxy could not reach the custom endpoint.');
  }

  if (upstream.status >= 300 && upstream.status < 400) {
    await upstream.body?.cancel().catch(() => undefined);
    return json(502, 'The custom endpoint redirected; the proxy does not follow redirects.');
  }

  if (upstream.status === 204) {
    await upstream.body?.cancel().catch(() => undefined);
    return new Response(null, {
      status: 204,
      headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
    });
  }

  if (!upstream.ok || !upstream.body) {
    const raw = await upstream.text().catch(() => '');
    const body = redact(raw.slice(0, MAX_ERROR_BYTES), target.apiKey);
    return new Response(body || JSON.stringify({ error: 'The custom endpoint failed.' }), {
      status: upstream.status || 502,
      headers: {
        'Content-Type': upstream.headers.get('content-type') ?? 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  return new Response(cappedStream(upstream.body), {
    status: upstream.status,
    headers: {
      'Content-Type': upstream.headers.get('content-type') ?? 'text/event-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Accel-Buffering': 'no',
    },
  });
}

export const config = {
  path: '/api/chat',
};
