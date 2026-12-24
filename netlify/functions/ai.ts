/**
 * Netlify Function: hosted AI gateway.
 *
 *   POST /api/ai
 *   { mode: "chat" | "quick" | "translate", messages, temperature?, maxTokens? }
 *
 * This is the one path that holds a provider secret. The browser sends only
 * the conversation and limits; it cannot choose the provider, model, base URL
 * or key. The upstream is built from server-only `AI_BASE_URL`, the pinned
 * `AI_MODEL` and `Authorization: Bearer ${AI_API_KEY}`.
 *
 * `chat.ts` remains the public BYOK relay and must never gain a server secret.
 *
 * Controls, in order: POST only, same-origin/`AI_ALLOWED_ORIGINS`, JSON,
 * per-IP rate limit, auth (Supabase access token, or `AI_DEV_TOKEN`), a 2 MiB
 * body cap, monthly/daily budget, daily per-user quota, HTTPS-only upstream on
 * an allowlisted host, no redirects, a 32 MiB stream cap, abort on client
 * disconnect, redacted errors and `Cache-Control: no-store`. Message content
 * is never logged.
 *
 * Auth/quota:
 *   * `AI_REQUIRE_AUTH=true` requires a bearer token. On a public Netlify
 *     context (production, deploy preview, branch deploy) the gate defaults
 *     to on; `AI_REQUIRE_AUTH=false` is the explicit local escape hatch.
 *   * A token is verified against `${SUPABASE_URL}/auth/v1/user` (falling back
 *     to the public project URL/key) and the user id is logged with the usage
 *     row. An invalid token is a 401; an unreachable auth server is a 503.
 *   * A verified user reserves one unit through `consume_quota(kind)` before
 *     any upstream call. A denial is a 429 carrying `remaining`, `limit`,
 *     `plan` and `resetsAt`; the client renders the translated meter sentence,
 *     never this function's text. A quota/RPC outage fails closed with 503.
 *   * The reservation is refunded when the call produces no output tokens
 *     (connect failure, upstream error before streaming, or a stop before the
 *     first text). Input tokens are still recorded. A call that produced
 *     output keeps its unit even if the stream later fails.
 *   * `AI_DEV_TOKEN` is a local-only credential: it bypasses quota and is never
 *     a production value. Anonymous requests are allowed only when the gate is
 *     explicitly off for a local build.
 *
 * One structured usage row is written per accepted request, including
 * failures. Tokens come from the upstream's final SSE `usage` block when
 * present; otherwise a documented character estimate marks the row
 * `estimated: true`. The client cannot supply a token count. The budget guard
 * is per instance until Plan 9 adds a durable sink; see
 * `docs/ops/ai-budget.md`.
 */

import {
  InMemoryBudget,
  budgetBlockedSentence,
  readBudgetLimits,
  type BudgetSnapshot,
} from '../../src/lib/ai/budget';
import {
  StreamUsageMeter,
  createConsoleUsageSink,
  createRequestMeter,
  estimateInputTokens,
  ipDayKeyFor,
  readUsagePrices,
  type RequestMeter,
  type UsageSink,
} from '../../src/lib/ai/usage';
import {
  parseQuotaSnapshot,
  type QuotaKind,
  type QuotaSnapshot,
} from '../../src/lib/usage/types';

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_STREAM_BYTES = 32 * 1024 * 1024;
const MAX_ERROR_BYTES = 8 * 1024;
const MAX_MESSAGES = 100;
const MAX_MESSAGE_CHARS = 256 * 1024;
const MAX_KEY_LENGTH = 4_096;
const MAX_MODEL_LENGTH = 200;
const MAX_TOKENS = 2_048;
const RATE_LIMIT = 30;
const RATE_WINDOW_MS = 60_000;
const DEFAULT_TEMPERATURE = 0.7;

/**
 * One guard and one sink per function instance. Netlify may keep the module
 * warm between requests, which is what makes the monthly counter useful at
 * all; a cold start begins at zero. Plan 9 replaces the sink with a durable
 * one whose `snapshot()` the gateway prefers below.
 */
const localBudget = new InMemoryBudget(readBudgetLimits(process.env));
const usageSink: UsageSink = createConsoleUsageSink();
const usagePrices = readUsagePrices(process.env);

const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F]/;
const KEY_SHAPED =
  /(sk-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{20,}|\b(?:Bearer|Basic)[ \t]+[A-Za-z0-9._~+/=-]{8,})/gi;

type ErrorCode =
  | 'method_not_allowed'
  | 'forbidden'
  | 'unsupported_media_type'
  | 'rate_limited'
  | 'payload_too_large'
  | 'invalid_json'
  | 'invalid_request'
  | 'unauthorized'
  | 'auth_unavailable'
  | 'not_configured'
  | 'quota_exhausted'
  | 'quota_unavailable'
  | 'budget_exhausted'
  | 'upstream_unreachable'
  | 'upstream_redirect'
  | 'upstream_rate_limited'
  | 'upstream_error'
  | 'stream_too_large'
  | 'internal';

type RequestMode = 'chat' | 'quick' | 'translate';
type Role = 'system' | 'user' | 'assistant';

interface FunctionContext {
  /** Netlify sets the caller address; absent under the local emulator. */
  ip?: string;
  /** Optional Functions v2 hook for a best-effort async usage write. */
  waitUntil?: (promise: Promise<unknown>) => void;
}

interface ChatTurn {
  role: Role;
  content: string;
}

interface GatewayConfig {
  upstream: URL;
  apiKey: string;
  model: string;
}

class GatewayFailure extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly detail?: string;
  readonly headers?: Record<string, string>;
  readonly extra?: Record<string, unknown>;

  constructor(
    status: number,
    code: ErrorCode,
    message: string,
    detail?: string,
    headers?: Record<string, string>,
    extra?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'GatewayFailure';
    this.status = status;
    this.code = code;
    this.detail = detail;
    this.headers = headers;
    this.extra = extra;
  }
}

function fail(
  status: number,
  code: ErrorCode,
  message: string,
  options: {
    detail?: string;
    headers?: Record<string, string>;
    extra?: Record<string, unknown>;
  } = {},
): never {
  throw new GatewayFailure(
    status,
    code,
    message,
    options.detail,
    options.headers,
    options.extra,
  );
}

function json(
  status: number,
  code: ErrorCode,
  message: string,
  options: {
    detail?: string;
    headers?: Record<string, string>;
    extra?: Record<string, unknown>;
  } = {},
): Response {
  const body: Record<string, unknown> = { error: message, code };
  if (options.detail) body.detail = options.detail;
  if (options.extra) Object.assign(body, options.extra);

  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      ...(options.headers ?? {}),
    },
  });
}

/**
 * Netlify builds `request.url` from the public host, so its origin is the
 * reader's origin (including Deploy Previews). `AI_ALLOWED_ORIGINS` adds any
 * extra origin explicitly; nothing is derived from a client header.
 */
function allowedOrigins(request: Request): Set<string> {
  const origins = new Set<string>();
  try {
    origins.add(new URL(request.url).origin);
  } catch {
    // A malformed request URL leaves the set empty and fails closed.
  }
  for (const raw of (process.env.AI_ALLOWED_ORIGINS ?? '').split(',')) {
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

async function readResponseText(response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    return '';
  }
  if (!response.body) return '';

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let total = 0;
  let truncated = false;

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;

      const next = total + value.byteLength;
      if (next > maxBytes) {
        const remaining = maxBytes - total;
        if (remaining > 0) text += decoder.decode(value.subarray(0, remaining), { stream: true });
        truncated = true;
        break;
      }
      total = next;
      text += decoder.decode(value, { stream: true });
    }

    if (!truncated) text += decoder.decode();
    return text;
  } catch {
    return text;
  } finally {
    if (truncated) {
      try {
        await reader.cancel();
      } catch {
        // Already closed or aborted.
      }
    }
    try {
      reader.releaseLock();
    } catch {
      // Already released by an abort.
    }
  }
}

function clip(value: string, max = 300): string {
  const clean = value.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

function redact(text: string, apiKey: string): string {
  const withoutKey = apiKey ? text.split(apiKey).join('[redacted]') : text;
  return withoutKey
    .replace(KEY_SHAPED, '[redacted]')
    .replace(/("(?:api[_-]?key|token|secret|authorization)"\s*:\s*")[^"]*(")/gi, '$1[redacted]$2');
}

function allowedHosts(upstream: URL): string[] {
  // Entries are hostnames (for example `opencode.ai`), not origins or URLs.
  const configured = (process.env.AI_ALLOWED_HOSTS ?? '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  // With no explicit list, the configured base URL is the allowlist: the
  // client cannot choose a host. Set AI_ALLOWED_HOSTS to pin the intended
  // host so a changed AI_BASE_URL cannot silently reach a different one.
  return configured.length > 0 ? configured : [upstream.hostname.toLowerCase()];
}

function readConfig(): GatewayConfig {
  const baseUrl = (process.env.AI_BASE_URL ?? '').trim();
  const apiKey = (process.env.AI_API_KEY ?? '').trim();
  const model = (process.env.AI_MODEL ?? '').trim();

  if (!baseUrl || !apiKey || !model) {
    fail(503, 'not_configured', 'The hosted AI is not configured on this server.');
  }
  if (CONTROL_CHARACTERS.test(baseUrl) || /\s/.test(baseUrl)) {
    fail(503, 'not_configured', 'The hosted AI base URL contains whitespace or control characters.');
  }
  if (
    apiKey.length > MAX_KEY_LENGTH ||
    CONTROL_CHARACTERS.test(apiKey) ||
    /[^\u0020-\u007E]/.test(apiKey) ||
    /\s/.test(apiKey)
  ) {
    fail(503, 'not_configured', 'The hosted AI key cannot be sent in an HTTP header.');
  }
  if (
    model.length > MAX_MODEL_LENGTH ||
    CONTROL_CHARACTERS.test(model) ||
    /\s/.test(model)
  ) {
    fail(503, 'not_configured', 'The hosted AI model id is not valid.');
  }

  let upstream: URL | null = null;
  try {
    upstream = new URL(`${baseUrl.replace(/\/+$/, '')}/chat/completions`);
  } catch {
    fail(503, 'not_configured', 'The hosted AI base URL is not valid.');
  }
  if (!upstream) {
    fail(503, 'not_configured', 'The hosted AI base URL is not valid.');
  }
  const target = upstream;

  if (target.protocol !== 'https:') {
    fail(503, 'not_configured', 'The hosted AI base URL must use HTTPS.');
  }
  if (target.username || target.password || target.search || target.hash) {
    fail(503, 'not_configured', 'The hosted AI base URL must not contain credentials, a query or a fragment.');
  }
  if (!allowedHosts(target).includes(target.hostname.toLowerCase())) {
    fail(503, 'not_configured', 'The hosted AI host is not in AI_ALLOWED_HOSTS.');
  }

  return { upstream: target, apiKey, model };
}

function readMode(value: unknown): RequestMode {
  if (value === undefined || value === null) return 'chat';
  if (value === 'chat' || value === 'quick' || value === 'translate') return value;
  fail(400, 'invalid_request', 'The mode must be chat, quick or translate.');
}

function readMessages(value: unknown): ChatTurn[] {
  if (!Array.isArray(value) || value.length === 0) {
    fail(400, 'invalid_request', 'Send at least one message.');
  }
  if (value.length > MAX_MESSAGES) {
    fail(400, 'invalid_request', `Send at most ${MAX_MESSAGES} messages.`);
  }

  const turns: ChatTurn[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      fail(400, 'invalid_request', 'Each message must be an object.');
    }
    const record = item as Record<string, unknown>;
    const role = record.role;
    const content = record.content;
    if (role !== 'system' && role !== 'user' && role !== 'assistant') {
      fail(400, 'invalid_request', 'Each message role must be system, user or assistant.');
    }
    if (typeof content !== 'string') {
      fail(400, 'invalid_request', 'Each message content must be a string.');
    }
    if (content.length > MAX_MESSAGE_CHARS) {
      fail(413, 'payload_too_large', 'One message is too large for the hosted AI.');
    }
    turns.push({ role, content });
  }
  return turns;
}

function readOptionalNumber(value: unknown, label: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail(400, 'invalid_request', `${label} must be a finite number.`);
  }
  return value;
}

function clampNumber(
  value: number | undefined,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function defaultMaxTokens(mode: RequestMode): number {
  return mode === 'quick' ? 320 : MAX_TOKENS;
}

function timingSafeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) {
    diff |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return diff === 0;
}

/* ------------------------------------------------------------------ */
/* Auth and daily quota                                                */
/* ------------------------------------------------------------------ */

interface SupabaseEndpoint {
  /** Project origin, no trailing slash. */
  readonly url: string;
  readonly anonKey: string;
}

type AuthContext =
  | { kind: 'anonymous' }
  | { kind: 'dev' }
  | {
      kind: 'user';
      readonly userId: string;
      readonly token: string;
      readonly endpoint: SupabaseEndpoint;
    };

interface QuotaHold {
  readonly endpoint: SupabaseEndpoint;
  readonly token: string;
  /** Capability issued by `consume_quota`; never forwarded to the browser. */
  readonly reservationId: string;
  /** Set before the refund/token write so a late catch cannot double-count. */
  settled: boolean;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The Supabase project used for token verification and quota RPCs.
 *
 * `SUPABASE_URL` / `SUPABASE_ANON_KEY` are the explicit server-only names; a
 * deployment that only sets the public pair still works because the anon key is
 * public by design. No service key is used: the quota RPCs run with the user's
 * own JWT, so `auth.uid()` is the reader, never the gateway.
 */
function readSupabaseEndpoint(): SupabaseEndpoint | null {
  const rawUrl = (
    process.env.SUPABASE_URL ??
    process.env.PUBLIC_SUPABASE_URL ??
    ''
  ).trim();
  const anonKey = (
    process.env.SUPABASE_ANON_KEY ??
    process.env.PUBLIC_SUPABASE_ANON_KEY ??
    ''
  ).trim();

  if (!rawUrl || !anonKey) return null;
  if (CONTROL_CHARACTERS.test(anonKey) || /\s/.test(anonKey)) return null;

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }

  if (url.protocol !== 'https:') {
    const local =
      url.protocol === 'http:' &&
      (url.hostname === 'localhost' ||
        url.hostname === '127.0.0.1' ||
        url.hostname === '::1' ||
        url.hostname === '[::1]');
    if (!local) return null;
  }
  if (url.username || url.password || url.search || url.hash) return null;

  return { url: url.origin, anonKey };
}

/** Public Netlify contexts are not dev machines: the auth gate defaults on. */
function isPublicDeploy(): boolean {
  const context = (process.env.CONTEXT ?? '').trim().toLowerCase();
  return (
    context === 'production' ||
    context === 'deploy-preview' ||
    context === 'branch-deploy'
  );
}

function authRequired(): boolean {
  const flag = (process.env.AI_REQUIRE_AUTH ?? '').trim().toLowerCase();
  if (flag === 'true') return true;
  if (flag === 'false') return false;
  // A configured dev token is a credential gate by itself; a browser request
  // without a bearer token must not slip through it.
  if ((process.env.AI_DEV_TOKEN ?? '').trim()) return true;
  return isPublicDeploy();
}

/** `AbortSignal.timeout` exists on Node 22; a missing one simply means no cap. */
function requestSignal(milliseconds: number): AbortSignal | undefined {
  const factory = (
    AbortSignal as unknown as {
      timeout?: (value: number) => AbortSignal;
    }
  ).timeout;
  return typeof factory === 'function'
    ? factory.call(AbortSignal, milliseconds)
    : undefined;
}

/**
 * Verify a Supabase access token with the project's own auth server. Returns
 * the user id only for a valid token; an invalid token is a 401 and an
 * unreachable/misconfigured auth service fails closed with 503.
 */
async function verifySupabaseUser(
  endpoint: SupabaseEndpoint,
  token: string,
): Promise<string> {
  const response = await fetch(`${endpoint.url}/auth/v1/user`, {
    method: 'GET',
    headers: {
      apikey: endpoint.anonKey,
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
    redirect: 'error',
    signal: requestSignal(6000),
  }).catch(() => null);

  if (!response) {
    fail(503, 'auth_unavailable', 'Sign-in is unavailable right now. Try again.');
  }

  if (response.status === 401 || response.status === 403) {
    fail(401, 'unauthorized', 'Sign in to use the hosted AI.', {
      headers: { 'WWW-Authenticate': 'Bearer' },
    });
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    fail(503, 'auth_unavailable', 'Sign-in is unavailable right now. Try again.');
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    fail(503, 'auth_unavailable', 'Sign-in is unavailable right now. Try again.');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    fail(503, 'auth_unavailable', 'Sign-in is unavailable right now. Try again.');
  }

  const id = (payload as Record<string, unknown>).id;
  if (typeof id !== 'string' || !UUID_PATTERN.test(id)) {
    fail(503, 'auth_unavailable', 'Sign-in is unavailable right now. Try again.');
  }

  return id;
}

/**
 * Auth seam. A Supabase access token is verified server-side; `AI_DEV_TOKEN`
 * is the local test credential and bypasses quota intentionally. Public Netlify
 * contexts require a token unless `AI_REQUIRE_AUTH=false` is set explicitly.
 */
async function authorize(request: Request): Promise<AuthContext> {
  const devToken = (process.env.AI_DEV_TOKEN ?? '').trim();
  const header = request.headers.get('authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  const token = match?.[1]?.trim() ?? '';

  if (devToken && token && timingSafeEqual(token, devToken)) {
    return { kind: 'dev' };
  }

  if (!token) {
    if (authRequired()) {
      fail(401, 'unauthorized', 'Sign in to use the hosted AI.', {
        headers: { 'WWW-Authenticate': 'Bearer' },
      });
    }
    return { kind: 'anonymous' };
  }

  const endpoint = readSupabaseEndpoint();
  if (!endpoint) {
    fail(
      503,
      'not_configured',
      'Sign-in is not configured on this server; hosted AI is unavailable.',
    );
  }

  const userId = await verifySupabaseUser(endpoint, token);
  return { kind: 'user', userId, token, endpoint };
}

class QuotaRpcFailure extends Error {
  readonly status: number;

  constructor(status: number) {
    super('quota rpc failed');
    this.name = 'QuotaRpcFailure';
    this.status = status;
  }
}

/**
 * One PostgREST RPC as the signed-in user. The URL is built from the configured
 * project origin and a fixed function name, never from request input.
 */
async function callQuotaRpc(
  endpoint: SupabaseEndpoint,
  token: string,
  fn: string,
  body: Record<string, unknown>,
): Promise<unknown> {
  const response = await fetch(`${endpoint.url}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      apikey: endpoint.anonKey,
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: requestSignal(6000),
  }).catch(() => null);

  if (!response) {
    throw new QuotaRpcFailure(0);
  }

  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new QuotaRpcFailure(response.status);
  }

  // `refund_quota` and `record_usage_tokens` return void (204/empty); only
  // `consume_quota` returns JSON. Treat an empty success as a success.
  if (response.status === 204) return null;

  let text: string;
  try {
    text = await response.text();
  } catch {
    throw new QuotaRpcFailure(0);
  }
  if (!text.trim()) return null;

  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new QuotaRpcFailure(0);
  }
}

async function consumeQuota(
  auth: Extract<AuthContext, { kind: 'user' }>,
  kind: QuotaKind,
): Promise<QuotaSnapshot> {
  let payload: unknown = null;

  try {
    payload = await callQuotaRpc(auth.endpoint, auth.token, 'consume_quota', {
      p_kind: kind,
    });
  } catch (error) {
    if (error instanceof QuotaRpcFailure && error.status === 401) {
      fail(401, 'unauthorized', 'Sign in to use the hosted AI.', {
        headers: { 'WWW-Authenticate': 'Bearer' },
      });
    }
    fail(
      503,
      'quota_unavailable',
      'Usage limits are unavailable right now. Try again.',
    );
  }

  const snapshot = parseQuotaSnapshot(payload, kind);
  if (!snapshot) {
    fail(
      503,
      'quota_unavailable',
      'Usage limits are unavailable right now. Try again.',
    );
  }
  return snapshot;
}

async function recordQuotaTokens(
  hold: QuotaHold,
  tokensIn: number,
  tokensOut: number,
): Promise<void> {
  if (tokensIn <= 0 && tokensOut <= 0) return;

  await callQuotaRpc(hold.endpoint, hold.token, 'record_usage_tokens', {
    p_reservation: hold.reservationId,
    p_tokens_in: Math.max(0, Math.round(tokensIn)),
    p_tokens_out: Math.max(0, Math.round(tokensOut)),
  });
}

async function refundQuota(hold: QuotaHold): Promise<void> {
  await callQuotaRpc(hold.endpoint, hold.token, 'refund_quota', {
    p_reservation: hold.reservationId,
  });
}

/** Machine-readable count exposed to the meter; `unlimited` means a null cap. */
function quotaHeaders(quota: QuotaSnapshot): Record<string, string> {
  return {
    'X-Usage-Kind': quota.kind,
    'X-Usage-Plan': quota.plan,
    'X-Usage-Limit': quota.limit === null ? 'unlimited' : String(quota.limit),
    'X-Usage-Used': quota.used === null ? '0' : String(quota.used),
    'X-Usage-Remaining':
      quota.remaining === null ? 'unlimited' : String(quota.remaining),
    'X-Usage-Resets-At': quota.resetsAt,
  };
}

/** OpenCode Go requires a stable `x-opencode-session` for routing and cache. */
function sessionFor(apiKey: string, host: string): string {
  const input = `${apiKey}|${host}`;
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `fenix-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function isOpencodeHost(host: string): boolean {
  return host === 'opencode.ai' || host.endsWith('.opencode.ai');
}

function upstreamHeaders(config: GatewayConfig): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
    'Accept-Encoding': 'identity',
    'User-Agent': 'fenix-reader-hosted/0.1',
    Authorization: `Bearer ${config.apiKey}`,
  };
  if (isOpencodeHost(config.upstream.hostname)) {
    headers['x-opencode-session'] = sessionFor(config.apiKey, config.upstream.hostname);
  }
  return headers;
}

function upstreamFailure(
  status: number,
  raw: string,
  apiKey: string,
  retryAfter: string | null,
): GatewayFailure {
  const detail = clip(redact(raw, apiKey), MAX_ERROR_BYTES) || undefined;
  // No message content, prompt text or key ever reaches the log.
  console.warn(JSON.stringify({ event: 'ai_upstream_error', status }));

  if (status === 429) {
    const safeRetry = /^\d{1,5}$/.test(retryAfter ?? '') ? retryAfter ?? undefined : undefined;
    return new GatewayFailure(
      429,
      'upstream_rate_limited',
      'The AI service is busy. Try again in a moment.',
      detail,
      safeRetry ? { 'Retry-After': safeRetry } : undefined,
    );
  }
  if (status === 401 || status === 402 || status === 403) {
    return new GatewayFailure(
      502,
      'upstream_error',
      'The AI service is not available right now. Try again later.',
      detail,
    );
  }
  return new GatewayFailure(
    502,
    'upstream_error',
    'The AI service is unavailable right now. Try again in a moment.',
    detail,
  );
}

/**
 * Copy the upstream body to the client, cap it at 32 MiB, feed a usage meter,
 * and cancel the upstream reader when the client disconnects or the response
 * is cancelled. `settle` runs exactly once with the stream outcome so the
 * gateway records one row even for a cut or failed reply.
 */
function cappedStream(
  source: ReadableStream<Uint8Array>,
  requestSignal: AbortSignal,
  meter: StreamUsageMeter,
  settle: (outcome: 'ok' | 'error' | 'aborted') => void,
): ReadableStream<Uint8Array> {
  const reader = source.getReader();
  const decoder = new TextDecoder();
  const controller = new AbortController();
  let seen = 0;
  let cleaned = false;
  let finished = false;

  const forwardAbort = () => controller.abort(requestSignal.reason);

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    requestSignal.removeEventListener('abort', forwardAbort);
  };

  const finish = (outcome: 'ok' | 'error' | 'aborted') => {
    if (finished) return;
    finished = true;
    try {
      const tail = decoder.decode();
      if (tail) meter.push(tail);
    } catch {
      // A broken decoder tail must not hide the stream outcome.
    }
    try {
      settle(outcome);
    } catch {
      // Metering must never break the reader's stream.
    }
  };

  if (requestSignal.aborted) forwardAbort();
  else requestSignal.addEventListener('abort', forwardAbort, { once: true });

  return new ReadableStream<Uint8Array>({
    async pull(out) {
      try {
        const { value, done } = await reader.read();
        if (done) {
          cleanup();
          finish('ok');
          try {
            out.close();
          } catch {
            // The client cancelled while the final chunk was in flight.
          }
          return;
        }
        if (!value) return;

        seen += value.byteLength;
        if (seen > MAX_STREAM_BYTES) {
          cleanup();
          controller.abort(new Error('Stream too large'));
          await reader.cancel().catch(() => undefined);
          console.warn(JSON.stringify({ event: 'ai_stream_too_large', bytes: seen }));
          finish('error');
          try {
            out.error(new Error('The upstream stream exceeded 32 MiB.'));
          } catch {
            // The client cancelled before the cap was reached.
          }
          return;
        }

        meter.push(decoder.decode(value, { stream: true }));
        out.enqueue(value);
      } catch (error) {
        cleanup();
        finish(requestSignal.aborted ? 'aborted' : 'error');
        try {
          out.error(error);
        } catch {
          // The stream is already closed or cancelled.
        }
      }
    },
    async cancel(reason) {
      cleanup();
      controller.abort(reason);
      await reader.cancel(reason).catch(() => undefined);
      finish('aborted');
    },
  });
}

interface RequestState {
  /** Set once the request has a mode and a sink row is owed. */
  meter: RequestMeter | null;
  /** Set only after a verified user's quota reservation succeeded. */
  quota: QuotaHold | null;
}

/** Best-effort async sink write that outlives the response when possible. */
function backgroundWriter(
  context: FunctionContext,
): (promise: Promise<unknown>) => void {
  return (promise) => {
    try {
      if (typeof context.waitUntil === 'function') {
        context.waitUntil(promise.catch(() => undefined));
        return;
      }
    } catch {
      // Fall through to fire-and-forget.
    }
    void promise.catch(() => undefined);
  };
}

function retryAfterSeconds(resetsAt: string | null): string | undefined {
  if (!resetsAt) return undefined;
  const milliseconds = Date.parse(resetsAt) - Date.now();
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) return undefined;
  return String(Math.ceil(milliseconds / 1000));
}

/**
 * Close a reservation exactly once.
 *
 * Tokens are always recorded (they are the fair-use log, not the call counter).
 * The unit is refunded when the call produced no output tokens: a connection
 * failure, an upstream error before streaming, or a stop before the first text.
 * A call that produced output keeps its unit even if the stream later fails.
 */
function settleQuotaHold(
  state: RequestState,
  tokensIn: number,
  tokensOut: number,
  background: (promise: Promise<unknown>) => void,
): void {
  const hold = state.quota;
  if (!hold || hold.settled) return;
  hold.settled = true;

  if (tokensIn > 0 || tokensOut > 0) {
    background(recordQuotaTokens(hold, tokensIn, tokensOut));
  }
  if (tokensOut <= 0) {
    background(refundQuota(hold));
  }
}

async function handle(
  request: Request,
  context: FunctionContext,
  state: RequestState,
): Promise<Response> {
  if (request.method !== 'POST') {
    fail(405, 'method_not_allowed', 'The hosted AI only accepts POST.', {
      headers: { Allow: 'POST' },
    });
  }
  if (!isSameOrigin(request)) {
    fail(403, 'forbidden', 'The hosted AI only accepts same-origin requests.');
  }
  if (!isJsonContentType(request.headers.get('content-type'))) {
    fail(415, 'unsupported_media_type', 'The hosted AI only accepts Content-Type: application/json.');
  }

  const client = (
    context.ip ??
    request.headers.get('x-nf-client-connection-ip') ??
    'unknown'
  ).slice(0, 128);
  if (rateLimited(client)) {
    fail(429, 'rate_limited', 'Too many AI requests. Try again in a minute.', {
      headers: { 'Retry-After': '60' },
    });
  }

  const auth = await authorize(request);
  const config = readConfig();
  const background = backgroundWriter(context);

  const text = await readBodyText(request);
  if (text === null) {
    fail(413, 'payload_too_large', 'The request is too large for the hosted AI.');
  }

  let payload: unknown = null;
  try {
    payload = JSON.parse(text);
  } catch {
    fail(400, 'invalid_json', 'The hosted AI expected a JSON request body.');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    fail(400, 'invalid_request', 'The hosted AI expected a JSON object.');
  }

  // Only these four fields are read. A client `apiKey`, `baseUrl`, `provider`,
  // `model`, `tokens` or arbitrary URL is ignored by construction.
  const record = payload as Record<string, unknown>;
  const mode = readMode(record.mode);
  const messages = readMessages(record.messages);
  const temperature = readOptionalNumber(record.temperature, 'temperature');
  const maxTokens = readOptionalNumber(record.maxTokens, 'maxTokens');

  const at = Date.now();
  const inputTokens = estimateInputTokens(messages);
  const meter = createRequestMeter({
    sink: usageSink,
    mode,
    model: config.model,
    ipDayKey: ipDayKeyFor(client, at),
    inputTokens,
    ...(auth.kind === 'user' ? { userId: auth.userId } : {}),
    prices: usagePrices,
    background,
    // Keep the per-instance guard current even when a durable sink is used.
    onRecord: (entry) => {
      if (entry.outcome === 'budget') return;
      localBudget.record({
        estimatedUsd: entry.estimatedUsd,
        tokensIn: entry.tokensIn,
        tokensOut: entry.tokensOut,
        at: entry.at,
      });
    },
  });
  state.meter = meter;

  // A durable sink (Plan 9) answers first; the console sink cannot, so the
  // per-instance guard is the fallback. The message is shown verbatim by the
  // client for a 402, so it carries the remaining count. A sink outage must
  // not take down the AI: fall back to the local guard instead.
  let sinkBudget: BudgetSnapshot | null = null;
  try {
    sinkBudget = await (usageSink.snapshot?.(at, inputTokens) ?? null);
  } catch {
    sinkBudget = null;
  }
  const budgetSnapshot = sinkBudget ?? localBudget.snapshot(at, inputTokens);
  if (budgetSnapshot.blocked) {
    meter.finalize({
      outcome: 'budget',
      status: 402,
      tokensIn: 0,
      tokensOut: 0,
      estimated: true,
    });
    const retryAfter = retryAfterSeconds(budgetSnapshot.resetsAt);
    fail(402, 'budget_exhausted', budgetBlockedSentence(budgetSnapshot), {
      ...(retryAfter ? { headers: { 'Retry-After': retryAfter } } : {}),
      extra: {
        reason: budgetSnapshot.reason,
        remaining: {
          requests: budgetSnapshot.remainingRequests,
          tokens: budgetSnapshot.remainingTokens,
          usd: budgetSnapshot.remainingUsd,
        },
        resetsAt: budgetSnapshot.resetsAt,
      },
    });
  }

  // Daily per-user quota. It runs after the global budget guard so a budget
  // stop never burns a reader's allowance. Only a verified user has a bucket;
  // the dev-token and anonymous local paths stay unmetered and are denied in
  // production by the auth gate above.
  let quota: QuotaSnapshot | null = null;
  if (auth.kind === 'user') {
    const quotaKind: QuotaKind = mode;
    quota = await consumeQuota(auth, quotaKind);

    if (!quota.allowed) {
      const retryAfter = retryAfterSeconds(quota.resetsAt);
      fail(429, 'quota_exhausted', "Today's AI allowance is used up.", {
        headers: {
          ...quotaHeaders(quota),
          ...(retryAfter ? { 'Retry-After': retryAfter } : {}),
        },
        extra: {
          allowed: false,
          kind: quota.kind,
          plan: quota.plan,
          remaining: quota.remaining,
          limit: quota.limit,
          used: quota.used,
          resetsAt: quota.resetsAt,
        },
      });
    }

    if (!quota.reservationId) {
      // An allowed reservation without its refund capability is not usable:
      // fail closed rather than leave a unit that can never be released.
      fail(
        503,
        'quota_unavailable',
        'Usage limits are unavailable right now. Try again.',
      );
    }

    state.quota = {
      endpoint: auth.endpoint,
      token: auth.token,
      reservationId: quota.reservationId,
      settled: false,
    };
  }

  const upstreamBody = {
    model: config.model,
    messages,
    stream: true,
    // OpenAI-compatible providers return the exact token usage on the final
    // SSE chunk only when asked. OpenCode Go and DeepSeek both support it; an
    // older server that rejects an unknown field fails before any streaming
    // and the gateway reports a 502, which is visible in local testing.
    stream_options: { include_usage: true },
    temperature: clampNumber(temperature, 0, 2, DEFAULT_TEMPERATURE),
    max_tokens: Math.floor(
      clampNumber(maxTokens, 1, MAX_TOKENS, defaultMaxTokens(mode)),
    ),
  };

  let upstream: Response | null = null;
  try {
    upstream = await fetch(config.upstream, {
      method: 'POST',
      headers: upstreamHeaders(config),
      body: JSON.stringify(upstreamBody),
      redirect: 'manual',
      signal: request.signal,
    });
  } catch {
    if (request.signal.aborted) {
      meter.finalize({
        outcome: 'aborted',
        status: 499,
        tokensIn: 0,
        tokensOut: 0,
        estimated: true,
      });
      settleQuotaHold(state, 0, 0, background);
      return new Response(null, {
        status: 499,
        headers: { 'Cache-Control': 'no-store' },
      });
    }
    fail(502, 'upstream_unreachable', 'The AI service could not be reached. Try again.');
  }
  if (!upstream) {
    fail(502, 'upstream_unreachable', 'The AI service could not be reached. Try again.');
  }

  if (upstream.status >= 300 && upstream.status < 400) {
    await upstream.body?.cancel().catch(() => undefined);
    fail(502, 'upstream_redirect', 'The AI service redirected; the gateway does not follow redirects.');
  }
  if (upstream.status === 204) {
    await upstream.body?.cancel().catch(() => undefined);
    fail(502, 'upstream_error', 'The AI service returned no reply.');
  }
  const body = upstream.body;
  if (!upstream.ok || !body) {
    const raw = await readResponseText(upstream, MAX_ERROR_BYTES);
    throw upstreamFailure(
      upstream.status || 502,
      raw,
      config.apiKey,
      upstream.headers.get('retry-after'),
    );
  }

  const contentType = (upstream.headers.get('content-type') ?? '').toLowerCase();
  if (!/text\/event-stream/i.test(contentType)) {
    const raw = await readResponseText(upstream, MAX_ERROR_BYTES);
    throw upstreamFailure(
      502,
      `The AI service returned ${clip(contentType || 'no content type', 80)} instead of a stream. ${raw}`,
      config.apiKey,
      null,
    );
  }

  const streamUsage = new StreamUsageMeter(meter.inputTokens);
  const streamed = cappedStream(body, request.signal, streamUsage, (outcome) => {
    const totals = streamUsage.finish();
    meter.finalize({
      outcome,
      status: outcome === 'aborted' ? 499 : 200,
      tokensIn: totals.tokensIn,
      tokensOut: totals.tokensOut,
      estimated: totals.estimated,
      ...(totals.usd !== undefined ? { providerUsd: totals.usd } : {}),
    });
    settleQuotaHold(state, totals.tokensIn, totals.tokensOut, background);
  });

  return new Response(streamed, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Content-Type-Options': 'nosniff',
      'X-Accel-Buffering': 'no',
      'Cross-Origin-Resource-Policy': 'same-origin',
      ...(quota ? quotaHeaders(quota) : {}),
    },
  });
}

export default async function handler(
  request: Request,
  context: FunctionContext = {},
): Promise<Response> {
  const state: RequestState = { meter: null, quota: null };
  const background = backgroundWriter(context);

  try {
    return await handle(request, context, state);
  } catch (error) {
    if (error instanceof GatewayFailure) {
      state.meter?.finalize({
        outcome: error.status === 402 ? 'budget' : 'error',
        status: error.status,
        tokensIn: 0,
        tokensOut: 0,
        estimated: true,
      });
      // A reservation that never streamed output goes back to the reader.
      settleQuotaHold(state, 0, 0, background);
      if (error.status >= 500) {
        console.warn(
          JSON.stringify({ event: 'ai_gateway_error', code: error.code, status: error.status }),
        );
      }
      return json(error.status, error.code, error.message, {
        detail: error.detail,
        headers: error.headers,
        extra: error.extra,
      });
    }

    state.meter?.finalize({
      outcome: 'error',
      status: 500,
      tokensIn: 0,
      tokensOut: 0,
      estimated: true,
    });
    settleQuotaHold(state, 0, 0, background);
    console.error(
      JSON.stringify({
        event: 'ai_gateway_failure',
        name: error instanceof Error ? error.name : 'unknown',
      }),
    );
    return json(500, 'internal', 'The hosted AI failed unexpectedly. Try again.');
  }
}

export const config = {
  path: '/api/ai',
};
