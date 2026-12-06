/**
 * One error taxonomy for every BYOK network path.
 *
 * The rule: each error carries exactly one sentence a reader can act on, the
 * HTTP status when there is one, and enough structure for the UI to decide
 * whether "retry through the local proxy" makes sense. Provider JSON is kept
 * in `detail` for the small print, never as the main message.
 *
 * No imports beyond the key type, no browser API: this file is safe to
 * unit-test in Node.
 */
import type { MessageKey, Vars } from '../../i18n';

export type ByokErrorKind =
  | 'config'
  | 'auth'
  | 'forbidden'
  | 'payment'
  | 'rate_limit'
  | 'http'
  | 'network'
  | 'parse'
  | 'aborted'
  | 'timeout'
  | 'unknown';

export interface ByokErrorInit {
  kind: ByokErrorKind;
  /** i18n key, or a plain sentence for callers outside this module. */
  message: string;
  /** Present when `message` is an i18n key; the UI translates it. */
  messageKey?: MessageKey;
  /** Values for `{token}` placeholders in `messageKey`. */
  messageVars?: Vars;
  /** HTTP status when the failure came from a response. */
  status?: number;
  /** Parsed `retry-after`, in milliseconds. */
  retryAfterMs?: number;
  /** Provider's own message, already trimmed; shown as small print. */
  detail?: string;
  /** True when a same-origin proxy could plausibly fix the failure. */
  proxyRetryable?: boolean;
}

export class ByokError extends Error {
  readonly kind: ByokErrorKind;
  readonly messageKey?: MessageKey;
  readonly messageVars?: Vars;
  readonly status?: number;
  readonly retryAfterMs?: number;
  readonly detail?: string;
  readonly proxyRetryable: boolean;

  constructor(init: ByokErrorInit) {
    super(init.message);
    this.name = 'ByokError';
    this.kind = init.kind;
    this.messageKey = init.messageKey;
    this.messageVars = init.messageVars;
    this.status = init.status;
    this.retryAfterMs = init.retryAfterMs;
    this.detail = init.detail;
    this.proxyRetryable = init.proxyRetryable ?? false;
    // Required when targeting ES5; harmless on modern targets and keeps
    // `instanceof ByokError` working after a transpile.
    Object.setPrototypeOf(this, ByokError.prototype);
  }
}

export function isByokError(value: unknown): value is ByokError {
  return value instanceof ByokError;
}

/** A key-carrying failure: `message` stays greppable while the UI translates. */
function keyedError(
  kind: ByokErrorKind,
  messageKey: MessageKey,
  messageVars: Vars | undefined,
  extra?: Partial<ByokErrorInit>,
): ByokError {
  return new ByokError({
    kind,
    message: messageKey,
    messageKey,
    messageVars,
    ...extra,
  });
}

export function configError(message: string): ByokError {
  return new ByokError({ kind: 'config', message });
}

export function abortedError(): ByokError {
  return keyedError('aborted', 'errors.byokAborted', undefined);
}

export function timeoutError(label: string): ByokError {
  return keyedError(
    'timeout',
    'errors.byokTimeout',
    { provider: label },
    { proxyRetryable: true },
  );
}

export function parseError(label: string, detail?: string): ByokError {
  return keyedError('parse', 'errors.byokParse', { provider: label }, { detail });
}

/** `retry-after` is either delta-seconds or an HTTP date. */
export function parseRetryAfter(value: string | null | undefined): number | undefined {
  if (!value) return undefined;
  const raw = value.trim();
  if (!raw) return undefined;

  if (/^\d+(\.\d+)?$/.test(raw)) {
    return Math.max(0, Math.round(Number(raw) * 1000));
  }
  const at = Date.parse(raw);
  if (!Number.isNaN(at)) return Math.max(0, at - Date.now());
  return undefined;
}

/** `retry-after` in the units the existing rate-limit sentence expects. */
function humanWait(ms: number): string {
  const seconds = Math.ceil(ms / 1000);
  if (seconds < 90) return `${seconds} s`;
  return `${Math.ceil(seconds / 60)} min`;
}

/** Collapse whitespace and cut at a sentence-ish boundary for display. */
export function clipDetail(value: string, max = 220): string {
  const clean = value.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trimEnd()}…`;
}

/**
 * Pull the provider's own message out of an error body. Handles OpenAI,
 * Anthropic, Gemini, OpenRouter and the common `{message}` / `{detail}`
 * shapes; returns null for HTML or unparseable text.
 */
export function providerMessageFromBody(body: string): string | null {
  if (!body) return null;
  const trimmed = body.trim();
  if (!trimmed || trimmed.startsWith('<')) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return clipDetail(trimmed);
  }

  if (typeof parsed === 'string') return clipDetail(parsed);
  if (!parsed || typeof parsed !== 'object') return null;

  const record = parsed as Record<string, unknown>;
  const error = record.error;

  if (typeof error === 'string') return clipDetail(error);
  if (error && typeof error === 'object') {
    const message = (error as Record<string, unknown>).message;
    if (typeof message === 'string' && message.trim()) return clipDetail(message);
  }
  if (typeof record.message === 'string' && record.message.trim()) {
    return clipDetail(record.message);
  }
  if (typeof record.detail === 'string' && record.detail.trim()) {
    return clipDetail(record.detail);
  }
  if (Array.isArray(record.errors)) {
    const first = record.errors[0];
    if (first && typeof first === 'object') {
      const message = (first as Record<string, unknown>).message;
      if (typeof message === 'string' && message.trim()) return clipDetail(message);
    }
  }
  return null;
}

export interface HttpErrorOptions {
  providerLabel: string;
  model?: string;
  /** Raw response body (bounded by the caller). */
  body?: string;
  /** Raw `retry-after` header. */
  retryAfter?: string | null;
}

/** Map an HTTP failure to one actionable sentence. */
export function httpError(status: number, options: HttpErrorOptions): ByokError {
  const { providerLabel: label, model, body, retryAfter } = options;
  const detail = body ? providerMessageFromBody(body) : null;
  const retryAfterMs = parseRetryAfter(retryAfter);
  const provider = { provider: label };

  const finish = (
    kind: ByokErrorKind,
    messageKey: MessageKey,
    messageVars?: Vars,
    extra?: Partial<ByokErrorInit>,
  ): ByokError =>
    keyedError(kind, messageKey, messageVars, {
      status,
      retryAfterMs,
      detail: detail ?? undefined,
      ...extra,
    });

  if (status === 401) {
    return finish('auth', 'errors.byokAuth', provider);
  }
  if (status === 402) {
    return finish('payment', 'errors.byokPayment', provider);
  }
  if (status === 403) {
    return finish(
      'forbidden',
      model ? 'errors.byokForbiddenModel' : 'errors.byokForbidden',
      model ? { ...provider, model } : provider,
    );
  }
  if (status === 404) {
    return finish(
      'http',
      model ? 'errors.byokNotFoundModel' : 'errors.byokNotFound',
      model ? { ...provider, model } : provider,
    );
  }
  if (status === 429) {
    if (retryAfterMs === undefined || retryAfterMs <= 1500) {
      return finish('rate_limit', 'errors.byokRateLimitNoWait', provider);
    }
    return finish('rate_limit', 'errors.byokRateLimit', {
      ...provider,
      wait: humanWait(retryAfterMs),
    });
  }
  if (status === 413) {
    return finish('http', 'errors.byokTooLarge', provider);
  }
  if (status === 408 || status === 504) {
    return finish('http', 'errors.byokTimedOut', { ...provider, status });
  }
  if (status === 400 || status === 422) {
    return finish(
      'http',
      detail ? 'errors.byokBadRequestDetail' : 'errors.byokBadRequest',
      { ...provider, status },
    );
  }
  if (status >= 500) {
    return finish('http', 'errors.byokServer', { ...provider, status });
  }
  return finish('http', 'errors.byokHttp', { ...provider, status });
}

/** A fetch that never reached the provider: CORS, DNS, offline, TLS. */
export function networkError(error: unknown, providerLabel: string, isOllama = false): ByokError {
  const detail =
    error instanceof Error && error.message && error.message !== 'Failed to fetch'
      ? clipDetail(error.message)
      : undefined;

  return keyedError(
    'network',
    isOllama ? 'errors.byokNetworkOllama' : 'errors.byokNetwork',
    { provider: providerLabel },
    {
      detail,
      proxyRetryable: true,
    },
  );
}

/**
 * Last-resort mapping for an unexpected throw. Keeps the UI on one shape and
 * never leaks a raw `TypeError: Failed to fetch` into a paragraph.
 */
export function toByokError(error: unknown, providerLabel: string, isOllama = false): ByokError {
  if (isByokError(error)) return error;
  if (error instanceof DOMException && error.name === 'AbortError') return abortedError();
  if (error instanceof TypeError) return networkError(error, providerLabel, isOllama);

  const detail = error instanceof Error ? error.message : String(error);
  return keyedError('unknown', 'errors.byokUnknown', { provider: providerLabel }, {
    detail: clipDetail(detail),
  });
}
