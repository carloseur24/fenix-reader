/**
 * Optional same-origin streaming proxy — hardened, local-only, not a route.
 *
 * There is deliberately nothing under `src/pages/api/` in the default build:
 * the app is `output: 'static'` and adding an API route without an adapter
 * breaks `astro build`. This file is the escape hatch for a provider that
 * refuses browser CORS requests. `proxy/README.md` has the deployment
 * checklist; read it before copying this file into `src/pages/api/chat.ts`.
 *
 * Security model (all enforced below):
 *   - an explicit loopback `PROXY_HOST`/`HOST` is required for the no-token
 *     mode. An unset value is treated as non-loopback because Astro's
 *     standalone server defaults `HOST` to `0.0.0.0`; a non-loopback bind
 *     makes the module throw at startup unless `PROXY_TOKEN` is set;
 *   - same-origin CSRF gate (`Origin` + `Sec-Fetch-Site`) against an explicit
 *     `PROXY_PUBLIC_ORIGIN`/`PROXY_ALLOWED_ORIGINS` allowlist, never against
 *     the request's Host-derived URL; JSON-only POST;
 *   - per-IP rate limit applied only after the auth and origin gates;
 *   - request/stream/error-body byte caps (the stream cap counts decompressed
 *     bytes), idle + total deadlines, no redirect following, and
 *     `Cache-Control: no-store`;
 *   - upstream hosts are allowlisted, DNS is resolved and classified, and the
 *     validated address is pinned for the TCP connection. Every address a name
 *     resolves to must pass: a DNS answer that also contains a private address
 *     rejects the whole name (rebinding defence).
 *
 * Contract with `src/lib/byok/stream.ts`:
 *   POST /api/chat
 *   { provider, model, body, apiKey, baseUrl? }
 *     - `body` is the provider-specific JSON body the client already built
 *       (OpenAI chat, Anthropic messages, or Gemini contents);
 *     - `apiKey` is sent per request, used once, and never stored or logged;
 *     - `baseUrl` is only honoured for `ollama` and `custom`.
 *   The response is the provider's own status and SSE stream, unchanged.
 *
 * This is a local convenience. It still spends the key it is given: do not
 * expose it publicly, and do not enable it on a host you do not control.
 */

import { timingSafeEqual } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import { request as httpRequest, type ClientRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest, type RequestOptions } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { Readable, Transform } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';

export const prerender = false;

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_STREAM_BYTES = 32 * 1024 * 1024;
const MAX_ERROR_BYTES = 8 * 1024;
const MAX_KEY_LENGTH = 4_096;
const MAX_MODEL_LENGTH = 200;
const IDLE_TIMEOUT_MS = 30_000;
const TOTAL_DEADLINE_MS = 10 * 60_000;
const RATE_LIMIT = 10;
const RATE_WINDOW_MS = 60_000;
const MIN_TOKEN_LENGTH = 16;
const DNS_TIMEOUT_MS = 5_000;
const MAX_DNS_ANSWERS = 32;
const MAX_CLIENT_KEY_LENGTH = 128;
const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F]/;

type AuthStyle = 'bearer' | 'x-api-key' | 'gemini';

interface Target {
  id: string;
  url: (model: string, baseUrl: string) => string;
  auth: AuthStyle;
  headers?: Record<string, string>;
  /** Base URL is required for this provider. */
  needsBase?: boolean;
  /** Exact upstream hostname, or `null` for the two user-supplied providers. */
  host: string | null;
}

/**
 * A deliberately duplicated mini-table: this file must stay copy-pasteable
 * with no imports from the app. Keep the URLs in sync with
 * `src/lib/byok/providers.ts`.
 */
const TARGET_LIST: Record<string, Target> = {
  openai: {
    id: 'openai',
    url: () => 'https://api.openai.com/v1/chat/completions',
    auth: 'bearer',
    host: 'api.openai.com',
  },
  anthropic: {
    id: 'anthropic',
    url: () => 'https://api.anthropic.com/v1/messages',
    auth: 'x-api-key',
    host: 'api.anthropic.com',
    headers: {
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
  },
  google: {
    id: 'google',
    url: (model) =>
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeModel(model)}:streamGenerateContent?alt=sse`,
    auth: 'gemini',
    host: 'generativelanguage.googleapis.com',
  },
  deepseek: {
    id: 'deepseek',
    url: () => 'https://api.deepseek.com/chat/completions',
    auth: 'bearer',
    host: 'api.deepseek.com',
  },
  openrouter: {
    id: 'openrouter',
    url: () => 'https://openrouter.ai/api/v1/chat/completions',
    auth: 'bearer',
    host: 'openrouter.ai',
  },
  ollama: {
    id: 'ollama',
    url: (_model, baseUrl) =>
      `${(baseUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '')}/v1/chat/completions`,
    auth: 'bearer',
    host: null,
  },
  custom: {
    id: 'custom',
    url: (_model, baseUrl) => `${baseUrl.replace(/\/+$/, '')}/chat/completions`,
    auth: 'bearer',
    needsBase: true,
    host: null,
  },
};

/**
 * `__proto__` and `constructor` must be a 400, not a lookup that walks the
 * prototype chain and returns a function. The map has no prototype at all and
 * every read is additionally guarded by `Object.hasOwn`.
 */
const TARGETS: Record<string, Target> = Object.freeze(
  Object.assign(Object.create(null) as Record<string, Target>, TARGET_LIST),
);

const PROTOTYPE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const OLLAMA_LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

export interface ProxyConfig {
  /**
   * The hostname the Node server is expected to bind. An unset or empty
   * `HOST` resolves to `0.0.0.0` (the Astro standalone default), even when
   * `PROXY_HOST` says loopback: `PROXY_HOST` does not control Astro's bind.
   */
  host: string;
  /** Bearer/x-proxy-token secret. Required for a non-loopback bind. */
  token: string;
  /** Extra hostnames `custom` may reach. */
  allowedHosts: readonly string[];
  /** Allow plaintext HTTP for an allowlisted `custom` host. */
  allowHttp: boolean;
  /**
   * Trust `x-forwarded-for`/`x-real-ip` for the rate-limit key. Only enable
   * behind a reverse proxy that overwrites those headers: a direct client can
   * spoof them and rotate the bucket key.
   */
  trustProxy: boolean;
  /** First configured browser origin, kept for readability. */
  publicOrigin: string | null;
  /** Explicit origins accepted by the same-origin gate. Empty refuses all. */
  allowedOrigins: readonly string[];
  /** Explicit acknowledgement that a non-loopback bind is intended. */
  allowNonLoopback: boolean;
}

type Env = Record<string, string | undefined>;

function envValue(env: Env, key: string): string {
  return (env[key] ?? '').trim();
}

function parseBoolean(value: string): boolean {
  return /^(1|true|yes)$/i.test(value);
}

/**
 * A browser `Origin` is always scheme + host + port. Normalising the
 * configuration through `URL.origin` makes `https://app.example/` and
 * `https://app.example` compare equal and rejects a path, query or userinfo,
 * none of which can appear in an Origin header.
 */
function normalizeOrigin(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function normalizeHostname(raw: string): string {
  let host = raw.trim().toLowerCase();
  if (!host) return '';
  if (host.startsWith('[')) {
    const close = host.indexOf(']');
    if (close !== -1) host = host.slice(1, close);
  } else if ((host.match(/:/g) ?? []).length === 1) {
    const colon = host.indexOf(':');
    if (/^\d+$/.test(host.slice(colon + 1))) host = host.slice(0, colon);
  }
  return host.replace(/\.+$/, '');
}

function isLoopbackBindHost(host: string): boolean {
  const value = normalizeHostname(host);
  if (value === 'localhost') return true;
  const literal = resolveLiteral(value);
  return Boolean(literal && addressIsLoopback(literal.address));
}

/** Read the environment once per request so tests and restarts see changes. */
export function resolveConfig(env: Env = process.env): ProxyConfig {
  // `HOST` is Astro's actual bind variable; `PROXY_HOST` is only the handler's
  // declaration. An unset/empty `HOST` therefore means Astro binds every
  // interface (`0.0.0.0`/`::`), no matter what `PROXY_HOST` says. Treat it as
  // non-loopback instead of letting `PROXY_HOST=127.0.0.1` mask the real bind.
  const hostEnv = envValue(env, 'HOST');
  const proxyHost = envValue(env, 'PROXY_HOST');
  let host: string;
  if (!hostEnv) {
    host = '0.0.0.0';
  } else if (!isLoopbackBindHost(hostEnv)) {
    host = hostEnv.toLowerCase();
  } else if (proxyHost && !isLoopbackBindHost(proxyHost)) {
    // Least-safe value wins: a declared mismatch still requires a token.
    host = proxyHost.toLowerCase();
  } else {
    host = hostEnv.toLowerCase();
  }

  const allowedHosts = envValue(env, 'PROXY_ALLOWED_HOSTS')
    .split(',')
    .map(normalizeHostname)
    .filter(Boolean);

  const allowedOrigins = [
    ...new Set(
      [envValue(env, 'PROXY_PUBLIC_ORIGIN'), ...envValue(env, 'PROXY_ALLOWED_ORIGINS').split(',')]
        .map(normalizeOrigin)
        .filter((value): value is string => value !== null),
    ),
  ];

  return {
    host,
    token: envValue(env, 'PROXY_TOKEN'),
    allowedHosts,
    allowHttp: parseBoolean(envValue(env, 'PROXY_ALLOW_HTTP')),
    trustProxy: parseBoolean(envValue(env, 'PROXY_TRUST_PROXY')),
    publicOrigin: allowedOrigins[0] ?? null,
    allowedOrigins,
    allowNonLoopback: parseBoolean(envValue(env, 'PROXY_ALLOW_NON_LOOPBACK')),
  };
}

/**
 * Fail closed. In a copied route this runs at module load, so a standalone
 * server that was pointed at `0.0.0.0` without a token never finishes starting.
 */
export function assertProxyConfig(config: ProxyConfig = resolveConfig()): void {
  if (config.token && config.token.length < MIN_TOKEN_LENGTH) {
    throw new Error(
      `PROXY_TOKEN must be at least ${MIN_TOKEN_LENGTH} characters. Generate one with: openssl rand -hex 32`,
    );
  }
  if (!isLoopbackBindHost(config.host) && !config.token) {
    throw new Error(
      `Refusing to start the chat proxy on ${config.host} without PROXY_TOKEN. ` +
        'Astro standalone defaults HOST to 0.0.0.0 when it is unset or empty, so set ' +
        'HOST=127.0.0.1 for the no-token local mode (PROXY_HOST=127.0.0.1 alone is not ' +
        'enough). For any other bind, set a long random PROXY_TOKEN; ' +
        'PROXY_ALLOW_NON_LOOPBACK=true alone is not enough.',
    );
  }
}

// Startup gate. Throwing here aborts the server module graph on purpose.
assertProxyConfig();

function encodeModel(model: string): string {
  return model
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
}

/** Keep `..`/absolute/empty segments out of the provider URL path. */
function isSafeModelId(model: string): boolean {
  if (!model || model.length > MAX_MODEL_LENGTH) return false;
  if (/[\u0000-\u001F\u007F\\?#\s]/.test(model)) return false;
  if (model.startsWith('/')) return false;
  return model
    .split('/')
    .every((part) => Boolean(part) && part !== '.' && part !== '..');
}

function json(status: number, message: string, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extra,
    },
  });
}

function methodNotAllowed(): Response {
  return json(405, 'The proxy only accepts POST.', { Allow: 'POST' });
}

export function GET(): Response {
  return methodNotAllowed();
}

export function OPTIONS(): Response {
  return methodNotAllowed();
}

function authHeaders(target: Target, apiKey: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
    // Do not let the upstream compress a stream we forward byte-for-byte.
    'Accept-Encoding': 'identity',
    ...(target.headers ?? {}),
  };
  if (!apiKey) return headers;

  if (target.auth === 'bearer') headers.Authorization = `Bearer ${apiKey}`;
  else if (target.auth === 'x-api-key') headers['x-api-key'] = apiKey;
  else headers['x-goog-api-key'] = apiKey;

  return headers;
}

/* -------------------------------------------------------------------------- */
/* Address policy                                                             */
/* -------------------------------------------------------------------------- */

interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

function ipv4Octets(address: string): number[] | null {
  const parts = address.split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : Number.NaN));
  if (octets.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) return null;
  return octets;
}

/**
 * WHATWG URL already canonicalises `127.1`, `2130706433`, `0x7f000001` and
 * `0177.0.0.1` for http(s) URLs. This parser is the belt to that suspender: it
 * also catches a hostname that arrives through an environment variable or a
 * future URL parser change.
 */
function parseLegacyIpv4(host: string): string | null {
  if (!/^[0-9a-fx.]+$/i.test(host)) return null;
  const parts = host.split('.');
  if (parts.length === 0 || parts.length > 4) return null;

  const numbers: number[] = [];
  for (const part of parts) {
    if (!part) return null;
    let value: number;
    if (/^0x[0-9a-f]+$/i.test(part)) value = Number.parseInt(part.slice(2), 16);
    else if (/^0[0-7]+$/.test(part)) value = Number.parseInt(part.slice(1), 8);
    else if (/^(0|[1-9][0-9]*)$/.test(part)) value = Number(part);
    else return null;
    if (!Number.isSafeInteger(value) || value < 0) return null;
    numbers.push(value);
  }

  const last = numbers.pop();
  if (last === undefined || numbers.some((value) => value > 255)) return null;
  const remaining = 4 - numbers.length;
  if (last >= 256 ** remaining) return null;

  const bytes = [...numbers];
  for (let index = remaining - 1; index >= 0; index -= 1) {
    bytes.push((last >>> (8 * index)) & 255);
  }
  return bytes.join('.');
}

function resolveLiteral(hostname: string): ResolvedAddress | null {
  const host = normalizeHostname(hostname);
  if (!host) return null;

  const family = isIP(host);
  if (family === 4) return { address: host, family: 4 };
  if (family === 6) return { address: host, family: 6 };

  const legacy = parseLegacyIpv4(host);
  if (legacy) return { address: legacy, family: 4 };
  return null;
}

/** A numeric-looking host we could not parse must not fall through to DNS. */
function looksLikeIpLiteral(host: string): boolean {
  if (host.includes(':')) return true;
  const parts = host.split('.');
  if (parts.some((part) => part === '')) return true;
  return parts.every((part) => /^(?:0x[0-9a-f]+|[0-9]+)$/i.test(part));
}

function ipv4IsBlocked(octets: readonly number[]): boolean {
  const [a, b, c, d] = octets;
  if (a === undefined || b === undefined || c === undefined || d === undefined) return true;

  if (a === 0 || a === 10 || a === 127) return true; // this-net, private, loopback
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64/10 shared / metadata
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // private
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 incl. Oracle metadata
  if (a === 192 && b === 0 && c === 2) return true; // documentation
  if (a === 192 && b === 88 && c === 99) return true; // 6to4 relay anycast
  if (a === 192 && b === 168) return true; // private
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // documentation
  if (a === 203 && b === 0 && c === 113) return true; // documentation
  if (a === 168 && b === 63 && c === 129 && d === 16) return true; // Azure wireserver/metadata
  if (a >= 224) return true; // multicast, reserved, broadcast
  return false;
}

function expandIpv6(address: string): number[] | null {
  const value = address.toLowerCase();
  if (value.includes('%')) return null; // zone ids are never acceptable

  const pieces = value.split('::');
  if (pieces.length > 2) return null;

  const parse = (part: string): string[] => (part ? part.split(':') : []);
  const head = parse(pieces[0] ?? '');
  const tail = pieces.length === 2 ? parse(pieces[1] ?? '') : [];
  if (pieces.length === 2) {
    const missing = 8 - head.length - tail.length;
    if (missing < 0) return null;
    head.push(...Array<string>(missing).fill('0'), ...tail);
  }
  if (head.length !== 8) return null;

  const groups: number[] = [];
  for (const group of head) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    groups.push(Number.parseInt(group, 16));
  }
  return groups;
}

function ipv6IsBlocked(groups: readonly number[]): boolean {
  const g0 = groups[0] ?? 0;
  const g1 = groups[1] ?? 0;

  // ::ffff:0:0/96 — IPv4-mapped. Classify the embedded IPv4 address.
  if (g0 === 0 && g1 === 0 && groups[2] === 0 && groups[3] === 0 && groups[4] === 0 && groups[5] === 0xffff) {
    return ipv4IsBlocked([(groups[6] ?? 0) >> 8, (groups[6] ?? 0) & 255, (groups[7] ?? 0) >> 8, (groups[7] ?? 0) & 255]);
  }

  // ::/96 (unspecified, loopback, IPv4-compatible) is always blocked.
  if (g0 === 0 && g1 === 0 && groups[2] === 0 && groups[3] === 0 && groups[4] === 0 && groups[5] === 0) {
    return true;
  }

  // 64:ff9b::/96 — NAT64. Classify the embedded IPv4 address.
  if (g0 === 0x0064 && g1 === 0xff9b && groups[2] === 0 && groups[3] === 0 && groups[4] === 0 && groups[5] === 0) {
    return ipv4IsBlocked([(groups[6] ?? 0) >> 8, (groups[6] ?? 0) & 255, (groups[7] ?? 0) >> 8, (groups[7] ?? 0) & 255]);
  }

  if (g0 === 0x0064 && g1 === 0xff9b && groups[2] === 1) return true; // local-use NAT64
  if (g0 === 0x0100) return true; // 100::/64 discard
  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 unique-local
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g0 & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (g0 === 0x2001 && g1 === 0x0db8) return true; // documentation
  if (g0 === 0x2001 && g1 === 0x0000) return true; // Teredo
  if (g0 === 0x2001 && g1 === 0x0002) return true; // benchmarking
  if (g0 === 0x2002) return true; // 6to4 (can embed private IPv4)
  if ((g0 & 0xfff0) === 0x3ff0) return true; // 3fff::/20 documentation

  // Only global unicast 2000::/3 is acceptable.
  return (g0 & 0xe000) !== 0x2000;
}

function addressIsBlocked(address: string): boolean {
  const literal = resolveLiteral(address);
  if (!literal) return true;
  if (literal.family === 4) {
    const octets = ipv4Octets(literal.address);
    return !octets || ipv4IsBlocked(octets);
  }
  const groups = expandIpv6(literal.address);
  return !groups || ipv6IsBlocked(groups);
}

function addressIsLoopback(address: string): boolean {
  const literal = resolveLiteral(address);
  if (!literal) return false;
  if (literal.family === 4) {
    const octets = ipv4Octets(literal.address);
    return Boolean(octets && octets[0] === 127);
  }
  const groups = expandIpv6(literal.address);
  if (!groups) return false;
  // ::1 or ::ffff:127.0.0.1.
  if (groups.every((group, index) => (index === 7 ? group === 1 : group === 0))) return true;
  return (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0xffff &&
    (groups[6] ?? 0) === 0x7f00 &&
    (groups[7] ?? 0) >= 1 &&
    (groups[7] ?? 0) <= 0xffff
  );
}

class ProxyError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ProxyError';
    this.status = status;
  }
}

function isJsonContentType(value: string | null): boolean {
  return (value ?? '').split(';')[0]?.trim().toLowerCase() === 'application/json';
}

function isSameOrigin(request: Request, config: ProxyConfig): boolean {
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return false;

  const origin = request.headers.get('origin');
  if (!origin) return false;

  // Never compare against `request.url`: in a standalone Node server that URL
  // is built from the attacker-controlled Host header (DNS rebinding). Only an
  // operator-configured origin is trusted.
  let actual: string;
  try {
    actual = new URL(origin).origin;
  } catch {
    return false;
  }

  return config.allowedOrigins.includes(actual);
}

function safeEqual(provided: string, expected: string): boolean {
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function isAuthorized(request: Request, config: ProxyConfig): boolean {
  if (!config.token) return true;
  const headerToken = (request.headers.get('x-proxy-token') ?? '').trim();
  const authorization = request.headers.get('authorization') ?? '';
  const bearer = /^Bearer[ \t]+(.+)$/i.exec(authorization)?.[1]?.trim() ?? '';
  const provided = headerToken || bearer;
  return provided.length > 0 && safeEqual(provided, config.token);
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

  if (rateBuckets.size > 5_000) {
    for (const [candidate, stamps] of rateBuckets) {
      if (!stamps.some((stamp) => stamp > cutoff)) rateBuckets.delete(candidate);
    }
  }
  return false;
}

function clientKey(request: Request, context: ProxyContext, config: ProxyConfig): string {
  // Explicit trust wins over the adapter address: behind a reverse proxy every
  // request shares the proxy's loopback address, so the bucket would be global.
  // The trust boundary is the proxy itself: it must overwrite these headers.
  // Do not enable this when clients can reach Node directly.
  if (config.trustProxy) {
    const forwarded = request.headers.get('x-forwarded-for');
    const real = request.headers.get('x-real-ip');
    const headerKey = forwarded?.split(',')[0]?.trim() || real?.trim();
    if (headerKey) return headerKey.slice(0, MAX_CLIENT_KEY_LENGTH);
  }
  const key = context.clientAddress || 'local';
  return key.slice(0, MAX_CLIENT_KEY_LENGTH);
}

type BodyResult =
  | { ok: true; text: string }
  | { ok: false; status: number; message: string };

async function readRequestBody(request: Request): Promise<BodyResult> {
  const declared = Number(request.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    await request.body?.cancel().catch(() => undefined);
    return { ok: false, status: 413, message: 'The request is too large for the local proxy.' };
  }

  if (!request.body) return { ok: true, text: '' };

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;

      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, status: 413, message: 'The request is too large for the local proxy.' };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, message: 'The proxy could not read the request body.' };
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
  return { ok: true, text: new TextDecoder().decode(merged) };
}

/* -------------------------------------------------------------------------- */
/* Upstream resolution                                                        */
/* -------------------------------------------------------------------------- */

interface PinnedTarget {
  url: URL;
  address: string;
  family: 4 | 6;
}

/** `dns.lookup` has no abort option, so bound it explicitly. */
async function lookupBounded(host: string): Promise<ResolvedAddress[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error(`DNS lookup for ${host} timed out.`)),
        DNS_TIMEOUT_MS,
      );
      (timer as { unref?: () => void }).unref?.();
    });
    const resolved = await Promise.race([
      dnsLookup(host, { all: true, verbatim: true }),
      timeout,
    ]);
    return resolved.map((entry) => ({
      address: entry.address,
      family: entry.family === 6 ? 6 : 4,
    }));
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function pinUpstream(url: URL, target: Target, config: ProxyConfig): Promise<PinnedTarget> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ProxyError(400, 'The upstream URL must start with http:// or https://.');
  }
  if (url.username || url.password) {
    throw new ProxyError(400, 'The upstream URL must not contain a username or password.');
  }

  const host = normalizeHostname(url.hostname);
  if (!host) throw new ProxyError(400, 'The upstream URL has no host.');

  if (target.host) {
    if (url.protocol !== 'https:') throw new ProxyError(400, `The ${target.id} endpoint must use HTTPS.`);
    if (host !== target.host) {
      throw new ProxyError(400, `The ${target.id} endpoint must be ${target.host}.`);
    }
    if (url.port && url.port !== '443') {
      throw new ProxyError(400, `The ${target.id} endpoint must use port 443.`);
    }
  } else if (target.id === 'ollama') {
    if (!OLLAMA_LOOPBACK_HOSTS.has(host)) {
      throw new ProxyError(
        400,
        'Ollama must point at localhost, 127.0.0.1 or [::1]; the proxy will not reach another host for it.',
      );
    }
  } else {
    if (!config.allowedHosts.includes(host)) {
      throw new ProxyError(
        400,
        `Add ${host} to PROXY_ALLOWED_HOSTS before using it as a custom endpoint.`,
      );
    }
    if (url.protocol !== 'https:' && !(config.allowHttp && url.protocol === 'http:')) {
      throw new ProxyError(
        400,
        'A custom endpoint must use HTTPS. Set PROXY_ALLOW_HTTP=1 only for a host you control.',
      );
    }
  }

  const literal = resolveLiteral(host);
  let addresses: ResolvedAddress[];

  if (literal) {
    addresses = [literal];
  } else if (looksLikeIpLiteral(host)) {
    throw new ProxyError(400, `The endpoint ${host} is not a valid IP address.`);
  } else {
    try {
      addresses = await lookupBounded(host);
    } catch {
      throw new ProxyError(502, `The proxy could not resolve ${host}.`);
    }
    if (addresses.length === 0 || addresses.length > MAX_DNS_ANSWERS) {
      throw new ProxyError(502, `The proxy could not resolve ${host}.`);
    }
  }

  for (const entry of addresses) {
    if (target.id === 'ollama') {
      if (!addressIsLoopback(entry.address)) {
        throw new ProxyError(400, `${host} must resolve only to loopback addresses.`);
      }
    } else if (addressIsBlocked(entry.address)) {
      throw new ProxyError(
        400,
        `The endpoint ${host} resolves to a blocked address (${entry.address}).`,
      );
    }
  }

  // Prefer IPv4 for a multi-answer loopback name: local servers commonly bind
  // 127.0.0.1 only, while `localhost` may answer with ::1 first.
  const pinned =
    target.id === 'ollama'
      ? (addresses.find((entry) => entry.family === 4) ?? addresses[0])
      : addresses[0];
  if (!pinned) throw new ProxyError(502, `The proxy could not resolve ${host}.`);

  return { url, address: pinned.address, family: pinned.family };
}

interface UpstreamHandle {
  request: ClientRequest;
  response: IncomingMessage;
}

function openUpstream(
  target: PinnedTarget,
  headers: Record<string, string>,
  body: string,
  clientSignal: AbortSignal,
): Promise<UpstreamHandle> {
  const url = target.url;
  const hostname = normalizeHostname(url.hostname);

  const pinnedLookup: LookupFunction = (_hostname, options, callback) => {
    // `net.connect` may ask for all addresses (Happy Eyeballs). Either shape
    // must return only the address we validated and pinned.
    if ((options as { all?: boolean }).all === true) {
      callback(null, [{ address: target.address, family: target.family }]);
    } else {
      callback(null, target.address, target.family);
    }
  };

  const options: RequestOptions = {
    protocol: url.protocol,
    hostname,
    port: url.port || (url.protocol === 'https:' ? 443 : 80),
    path: `${url.pathname}${url.search}`,
    method: 'POST',
    headers: {
      ...headers,
      'Content-Length': Buffer.byteLength(body),
    },
    lookup: pinnedLookup,
    // Prevent a pooled socket from being reused for a different pinned target.
    agent: false,
    // TLS SNI and certificate validation use the real hostname, not the IP.
    ...(url.protocol === 'https:' ? { servername: hostname } : {}),
  };

  return new Promise<UpstreamHandle>((resolve, reject) => {
    let settled = false;
    let deadline: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      if (deadline !== undefined) clearTimeout(deadline);
      clientSignal.removeEventListener('abort', onAbort);
    };

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };

    const onAbort = () => {
      request.destroy(new Error('The client disconnected.'));
    };

    const request = (url.protocol === 'https:' ? httpsRequest : httpRequest)(
      options,
      (response) => {
        settled = true;
        // A body read may end much later than the request upload. Clean up on
        // the response lifecycle, not on ClientRequest 'close' (which fires as
        // soon as the upload finishes).
        response.once('end', cleanup);
        response.once('close', cleanup);
        response.once('error', cleanup);
        // Prevent an unhandled 'error' during the tiny gap before the body is
        // consumed (or for a 3xx we destroy immediately).
        response.on('error', () => undefined);
        resolve({ request, response });
      },
    );

    request.on('error', fail);
    request.setTimeout(IDLE_TIMEOUT_MS, () => {
      request.destroy(new Error('The upstream connection was idle for 30 seconds.'));
    });

    deadline = setTimeout(() => {
      request.destroy(new Error('The upstream stream exceeded its 10 minute deadline.'));
    }, TOTAL_DEADLINE_MS);
    (deadline as { unref?: () => void }).unref?.();

    if (clientSignal.aborted) {
      onAbort();
    } else {
      clientSignal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      request.end(body);
    } catch (error) {
      fail(error instanceof Error ? error : new Error('The upstream request could not start.'));
      request.destroy();
    }
  });
}

function cappedStream(
  source: ReadableStream<Uint8Array>,
  onExceeded: () => void,
): ReadableStream<Uint8Array> {
  let seen = 0;
  return source.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        seen += chunk.byteLength;
        if (seen > MAX_STREAM_BYTES) {
          onExceeded();
          controller.error(new Error('The upstream response exceeded 32 MiB.'));
          return;
        }
        controller.enqueue(chunk);
      },
    }),
  );
}

/**
 * We ask for `Accept-Encoding: identity`, but an upstream may compress anyway.
 * A cap applied to compressed bytes is meaningless (40 MiB of zeros is a few
 * KiB of gzip), so known encodings are decoded first and the cap runs on the
 * decompressed stream. Anything else is refused rather than forwarded opaque.
 */
function decoderFor(encoding: string): Transform | null {
  switch (encoding) {
    case 'gzip':
    case 'x-gzip':
      return createGunzip();
    case 'deflate':
      return createInflate();
    case 'br':
      return createBrotliDecompress();
    default:
      return null;
  }
}

const KEY_SHAPED =
  /(sk-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{20,}|\b(?:Bearer|Basic)[ \t]+[A-Za-z0-9._~+/=-]{8,})/gi;

function redact(text: string, apiKey: string): string {
  let value = apiKey ? text.split(apiKey).join('[redacted]') : text;
  value = value
    .replace(KEY_SHAPED, '[redacted]')
    .replace(/("(?:api[_-]?key|token|secret|authorization)"\s*:\s*")[^"]*(")/gi, '$1[redacted]$2');
  return value;
}

function headerValue(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

async function readErrorBody(response: IncomingMessage, apiKey: string): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;

  try {
    for await (const chunk of response) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      const room = MAX_ERROR_BYTES - total;
      if (room <= 0) break;
      chunks.push(buffer.subarray(0, room));
      total += Math.min(buffer.length, room);
      if (buffer.length > room) break;
    }
  } catch {
    // A truncated or reset error body is still worth passing on.
  }

  response.destroy();
  return redact(Buffer.concat(chunks).toString('utf8'), apiKey);
}

/* -------------------------------------------------------------------------- */
/* Handler                                                                    */
/* -------------------------------------------------------------------------- */

export interface ProxyContext {
  request: Request;
  /** Astro provides this on the Node adapter; used for the rate-limit key. */
  clientAddress?: string;
}

export async function POST(context: ProxyContext): Promise<Response> {
  const { request } = context;
  const config = resolveConfig();

  if (request.method !== 'POST') return methodNotAllowed();

  try {
    assertProxyConfig(config);
  } catch {
    return json(503, 'The proxy is misconfigured and refused the request.');
  }

  // Authenticate and check the origin before spending a rate-limit slot: an
  // unauthenticated or cross-origin caller must not be able to exhaust a
  // legitimate reader's per-IP bucket.
  if (!isAuthorized(request, config)) {
    return json(401, 'A valid proxy token is required.');
  }
  if (config.allowedOrigins.length === 0) {
    return json(
      503,
      'The proxy is misconfigured: set PROXY_PUBLIC_ORIGIN to the browser origin that may use it.',
    );
  }
  if (!isSameOrigin(request, config)) {
    return json(403, 'The proxy only accepts same-origin requests.');
  }
  if (!isJsonContentType(request.headers.get('content-type'))) {
    return json(415, 'The proxy only accepts Content-Type: application/json.');
  }
  if (rateLimited(clientKey(request, context, config))) {
    return json(429, 'Too many proxy requests. Try again in a minute.');
  }

  const bodyResult = await readRequestBody(request);
  if (!bodyResult.ok) return json(bodyResult.status, bodyResult.message);

  let payload: unknown;
  try {
    payload = JSON.parse(bodyResult.text);
  } catch {
    return json(400, 'The proxy expected a JSON request body.');
  }

  if (!payload || typeof payload !== 'object') {
    return json(400, 'The proxy expected a JSON object.');
  }

  const record = payload as Record<string, unknown>;
  const providerId = typeof record.provider === 'string' ? record.provider : '';

  if (
    !providerId ||
    providerId.length > 64 ||
    PROTOTYPE_KEYS.has(providerId) ||
    !Object.hasOwn(TARGETS, providerId)
  ) {
    return json(400, `Unknown provider "${providerId}".`);
  }

  const target = TARGETS[providerId];
  if (!target) return json(400, `Unknown provider "${providerId}".`);

  const model = typeof record.model === 'string' ? record.model.trim() : '';
  if (!model) return json(400, 'A model id is required.');
  if (!isSafeModelId(model)) return json(400, 'That model id is not valid.');

  const apiKey = typeof record.apiKey === 'string' ? record.apiKey.trim() : '';
  if (apiKey.length > MAX_KEY_LENGTH) return json(400, 'That API key is too long.');
  if (CONTROL_CHARACTERS.test(apiKey) || /[^\u0020-\u007E]/.test(apiKey)) {
    return json(400, 'That API key contains characters that cannot be sent in an HTTP header.');
  }

  const baseUrl = typeof record.baseUrl === 'string' ? record.baseUrl.trim() : '';
  if (target.needsBase && !baseUrl) {
    return json(400, 'This provider needs an http(s) base URL.');
  }
  if (CONTROL_CHARACTERS.test(baseUrl)) {
    return json(400, 'The base URL contains control characters.');
  }

  const body = record.body;
  if (!body || typeof body !== 'object') {
    return json(400, 'The provider request body is missing.');
  }

  let upstreamUrl: URL;
  try {
    upstreamUrl = new URL(target.url(model, baseUrl));
  } catch {
    return json(400, 'The proxy could not build a valid upstream URL.');
  }

  let pinned: PinnedTarget;
  try {
    pinned = await pinUpstream(upstreamUrl, target, config);
  } catch (error) {
    if (error instanceof ProxyError) return json(error.status, error.message);
    return json(400, 'The upstream endpoint is not allowed.');
  }

  let upstream: UpstreamHandle;
  try {
    upstream = await openUpstream(
      pinned,
      authHeaders(target, apiKey),
      JSON.stringify(body),
      request.signal,
    );
  } catch {
    return json(502, `The proxy could not reach ${providerId}.`);
  }

  const { request: upstreamRequest, response } = upstream;

  // Never follow a redirect. Node's http client does not follow one by
  // default; refusing 3xx explicitly is the equivalent of `redirect: 'error'`
  // and keeps the provider key away from a second origin.
  if (response.statusCode && response.statusCode >= 300 && response.statusCode < 400) {
    response.destroy();
    return json(
      502,
      `The ${providerId} endpoint redirected; the proxy does not follow redirects.`,
    );
  }

  const status = response.statusCode ?? 502;

  if (status < 200 || status >= 300) {
    const encoding = headerValue(response.headers['content-encoding']);
    if (encoding && encoding.toLowerCase() !== 'identity') {
      // We must inspect and redact an error body. A compressed body cannot be
      // inspected safely, so drop it rather than pass opaque key material on.
      response.destroy();
      return json(502, `The ${providerId} endpoint sent a compressed error body.`);
    }

    const errorBody = await readErrorBody(response, apiKey);
    const contentType = headerValue(response.headers['content-type']) ?? 'application/json; charset=utf-8';
    const retryAfter = headerValue(response.headers['retry-after']);

    return new Response(errorBody, {
      status,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        ...(retryAfter ? { 'Retry-After': retryAfter } : {}),
      },
    });
  }

  if (status === 204) {
    return new Response(null, {
      status,
      headers: {
        'Content-Type': headerValue(response.headers['content-type']) ?? 'text/event-stream',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  const encodingHeader = headerValue(response.headers['content-encoding']);
  const encoding = (encodingHeader ?? '').trim().toLowerCase();
  let decoded: Readable = response;

  if (encoding && encoding !== 'identity') {
    const decoder = decoderFor(encoding);
    if (!decoder) {
      response.destroy();
      upstreamRequest.destroy();
      return json(
        502,
        `The ${providerId} endpoint used an unsupported Content-Encoding; the proxy will not forward it.`,
      );
    }
    // `pipe` does not forward errors. Destroying the decoder turns a truncated
    // upstream body into an error on the stream the browser is reading.
    response.once('error', () => decoder.destroy());
    decoder.on('error', () => {
      response.destroy();
      upstreamRequest.destroy();
    });
    decoded = response.pipe(decoder);
  }

  const source = Readable.toWeb(decoded) as ReadableStream<Uint8Array>;
  const stream = cappedStream(source, () => {
    decoded.destroy();
    upstreamRequest.destroy();
  });

  return new Response(stream, {
    status,
    headers: {
      'Content-Type': headerValue(response.headers['content-type']) ?? 'text/event-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      // Ask common reverse proxies not to buffer a token stream.
      'X-Accel-Buffering': 'no',
      // The body was decoded above, so no Content-Encoding is forwarded. A
      // browser must never see a compressed stream it cannot attribute to a
      // bounded decompressed size.
    },
  });
}
