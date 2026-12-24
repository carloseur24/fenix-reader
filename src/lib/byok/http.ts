/**
 * Small HTTP helpers shared by model discovery and the streaming client.
 *
 * Keeping header construction in one place means a provider's auth style
 * (`bearer` | `x-api-key` | `gemini`) is implemented once, and the extra
 * headers a provider demands (Anthropic's version + browser-access headers)
 * cannot be forgotten in one of the two call sites.
 */

import { del, get, put } from '../db';
import type { EndpointOptions, ProviderDef } from './providers';

export const REQUEST_TIMEOUT_MS = 30_000;
export const MAX_ERROR_BODY = 8_192;
export const MAX_MODELS_BODY = 1_048_576;
export const MAX_BUFFERED_JSON = 2 * 1_048_576;

/**
 * Every provider request goes through this wrapper. `redirect: 'error'` is a
 * security control, not a preference: a cross-origin 302 must never be allowed
 * to forward `Authorization`, `x-api-key` or `x-goog-api-key`. The hosted
 * gateway transport (`src/lib/ai/transport.ts`) reuses it so the no-redirect
 * rule is defined once.
 */
export function providerFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<Response> {
  return fetch(input, { ...init, redirect: 'error' });
}

export interface CappedBody {
  text: string;
  /** True when the response exceeded `maxBytes`; `text` is a bounded prefix. */
  tooLarge: boolean;
  /** Bytes observed before the cap or the end of the body. */
  bytes: number;
}

/**
 * Read at most `maxBytes` of a response body. The body is streamed so a
 * malicious or misrouted endpoint cannot make `response.text()` allocate
 * hundreds of megabytes before the caller can reject it.
 */
export async function readBodyCapped(response: Response, maxBytes: number): Promise<CappedBody> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    try {
      await response.body?.cancel();
    } catch {
      // Already closed or locked; the caller only needs the size verdict.
    }
    return { text: '', tooLarge: true, bytes: declared };
  }

  if (!response.body) {
    try {
      const text = await response.text();
      return {
        text: text.length > maxBytes ? text.slice(0, maxBytes) : text,
        tooLarge: text.length > maxBytes,
        bytes: text.length,
      };
    } catch {
      return { text: '', tooLarge: false, bytes: 0 };
    }
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  let tooLarge = false;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;

      const nextBytes = bytes + value.byteLength;
      if (nextBytes > maxBytes) {
        const remaining = maxBytes - bytes;
        if (remaining > 0) text += decoder.decode(value.subarray(0, remaining), { stream: true });
        bytes = nextBytes;
        tooLarge = true;
        break;
      }

      bytes = nextBytes;
      text += decoder.decode(value, { stream: true });
    }

    if (!tooLarge) text += decoder.decode();
    return { text, tooLarge, bytes };
  } catch {
    return { text, tooLarge, bytes };
  } finally {
    if (tooLarge) {
      try {
        await reader.cancel();
      } catch {
        // Already errored or closed.
      }
    }
    try {
      reader.releaseLock();
    } catch {
      // Already released by an abort.
    }
  }
}

/** Auth + provider-required headers. An empty key is legal for local servers. */
export function authHeaders(provider: ProviderDef, apiKey: string | null): Record<string, string> {
  const headers: Record<string, string> = { ...(provider.headers ?? {}) };
  const key = apiKey?.trim() ?? '';

  switch (provider.authStyle) {
    case 'bearer':
      // Ollama and a keyless local server simply get no Authorization header.
      if (key) headers.Authorization = `Bearer ${key}`;
      break;
    case 'x-api-key':
      if (key) headers['x-api-key'] = key;
      break;
    case 'gemini':
      if (key) headers['x-goog-api-key'] = key;
      break;
  }

  return headers;
}

export function jsonHeaders(
  provider: ProviderDef,
  apiKey: string | null,
  accept = 'application/json',
): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Accept: accept,
    ...authHeaders(provider, apiKey),
  };
}

/** Bound an error body so a misrouted ELB HTML page cannot fill the rail. */
export async function readErrorBody(response: Response, max = MAX_ERROR_BODY): Promise<string> {
  const body = await readBodyCapped(response, max);
  return body.text.length > max ? body.text.slice(0, max) : body.text;
}

/**
 * The endpoint a reader explicitly confirmed, per built-in provider. Stored in
 * `settings` rather than `ChatPrefs` so the frozen preference contract keeps
 * its shape. A confirmation names a host, not a full URL: changing the path on
 * the same host still targets the same credential recipient.
 */
export const ENDPOINT_CONFIRMATION_PREFIX = 'byok:endpoint:';

function endpointSetting(providerId: string): string {
  return `${ENDPOINT_CONFIRMATION_PREFIX}${providerId}`;
}

export async function getConfirmedEndpointHost(providerId: string): Promise<string | null> {
  try {
    const row = await get('settings', endpointSetting(providerId));
    const value = row?.value as { host?: unknown } | undefined;
    return value && typeof value.host === 'string' ? value.host : null;
  } catch {
    return null;
  }
}

export async function confirmEndpointHost(providerId: string, host: string): Promise<void> {
  await put('settings', {
    key: endpointSetting(providerId),
    value: { host, confirmedAt: Date.now() },
    updatedAt: Date.now(),
  });
}

export async function clearEndpointConfirmation(providerId: string): Promise<void> {
  await del('settings', endpointSetting(providerId)).catch(() => {
    /* Advisory; an unmatched confirmation fails closed at request time. */
  });
}

/** Re-export for callers that only need the validation options type. */
export type { EndpointOptions };

export function looksLikeHtml(contentType: string | null, text: string): boolean {
  if (contentType && /text\/html|application\/xhtml/i.test(contentType)) return true;
  return /^\s*<(!doctype|html|head|body|\?xml)/i.test(text);
}

export interface Deadline {
  signal: AbortSignal;
  timedOut: () => boolean;
  /** Abort early (user pressed Stop, or a stream stalled). */
  abort: (reason?: unknown) => void;
  clear: () => void;
}

/**
 * A timeout that also honours a caller's AbortSignal.
 *
 * Use it around the *whole* operation you want bounded (headers + body), then
 * `clear()` in `finally`. Streaming replies should use their own idle timer
 * instead: a long answer is not a hung request.
 */
export function createDeadline(
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Deadline {
  const controller = new AbortController();
  let timedOut = false;

  const forwardAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal?.aborted) forwardAbort();
  else externalSignal?.addEventListener('abort', forwardAbort, { once: true });

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException('Request timed out', 'TimeoutError'));
  }, timeoutMs);

  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    abort(reason?: unknown) {
      controller.abort(reason);
    },
    clear() {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', forwardAbort);
    },
  };
}
