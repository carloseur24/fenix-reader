/**
 * Hosted transport: post one request to the same-origin `/api/ai` gateway and
 * parse the OpenAI-compatible SSE it streams back.
 *
 * The gateway owns `AI_BASE_URL`, `AI_API_KEY` and `AI_MODEL`; the browser
 * sends only the conversation, the request mode, the limits and the caller's
 * Supabase access token. There is no client key, base URL, provider or
 * arbitrary URL on this path. The shared SSE parser lives in
 * `src/lib/ai/stream.ts`, so hosted and BYOK replies hit the same
 * chunk-boundary and size rules.
 *
 * Errors keep the `ByokError` taxonomy: auth, payment, rate limit, http,
 * network, parse, timeout and aborted. The caller keeps partial text exactly
 * as it does on the BYOK path.
 */

import type { MessageKey } from '../../i18n';
import {
  abortedError,
  ByokError,
  clipDetail,
  configError,
  isByokError,
  parseError,
  parseRetryAfter,
  providerMessageFromBody,
  timeoutError,
  toByokError,
} from '../byok/errors';
import { providerFetch, readErrorBody } from '../byok/http';
import { PLAN_BY_ID } from '../plans/catalog';
import { emitUsage, requestUsageRefresh } from '../usage/events';
import {
  parseQuotaHeaders,
  parseQuotaSnapshot,
  resetCountdown,
  type QuotaKind,
  type QuotaSnapshot,
} from '../usage/types';
import { getAiConfig } from './config';
import {
  addEmitted,
  clampMaxTokens,
  clampNumber,
  IDLE_TIMEOUT_MS,
  readSse,
  splitSystem,
  textFromContent,
  type AiRequestMode,
  type ChatTurn,
  type StreamSummary,
} from './stream';

export interface HostedStreamArgs {
  /** Conversation in order; a leading `system` role is folded into `system`. */
  messages: ChatTurn[];
  /** System instruction. */
  system?: string;
  temperature?: number;
  /** Upper bound on the reply; the gateway clamps it to 2,048 again. */
  maxTokens?: number;
  /** Request classification for the gateway's future usage metering. */
  mode?: AiRequestMode;
  /**
   * Bearer token when the gateway requires auth. `streamChat` fills the current
   * Supabase access token automatically; a local test may pass `AI_DEV_TOKEN`.
   */
  authToken?: string;
  /** Stop button. Aborting the iterator is safe; partial text is kept. */
  signal?: AbortSignal;
}

export interface HostedRequest {
  url: string;
  body: string;
}

const KEY_SHAPED =
  /(sk-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{20,}|\b(?:Bearer|Basic)[ \t]+[A-Za-z0-9._~+/=-]{8,})/gi;

/** Defense in depth for a provider error forwarded mid-stream. */
function redactKeyShapes(value: string): string {
  return value.replace(KEY_SHAPED, '[redacted]');
}

function requestMode(mode: AiRequestMode | undefined): AiRequestMode {
  return mode === 'quick' || mode === 'translate' ? mode : 'chat';
}

/**
 * Build the exact body the gateway accepts. Unknown caller fields are dropped
 * here, which is the client half of the "no client key or URL" rule.
 */
export function buildHostedRequest(args: HostedStreamArgs): HostedRequest {
  const config = getAiConfig();
  const { turns, system } = splitSystem(args.messages, args.system);
  if (turns.length === 0) {
    throw configError('There is no message to send. Type a question first.');
  }

  const messages = [
    ...(system ? [{ role: 'system' as const, content: system }] : []),
    ...turns,
  ];

  const body: Record<string, unknown> = {
    mode: requestMode(args.mode),
    messages,
  };
  if (typeof args.temperature === 'number' && Number.isFinite(args.temperature)) {
    body.temperature = clampNumber(args.temperature, 0, 2, 0.7);
  }
  if (typeof args.maxTokens === 'number' && Number.isFinite(args.maxTokens)) {
    body.maxTokens = clampMaxTokens(args.maxTokens);
  }

  return { url: config.gatewayPath, body: JSON.stringify(body) };
}

function humanWait(ms: number): string {
  const seconds = Math.ceil(ms / 1000);
  if (seconds < 90) return `${seconds} s`;
  return `${Math.ceil(seconds / 60)} min`;
}

/** The browser says there is no network; Node tests have no `navigator`. */
function browserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/**
 * A hosted fetch that never reached the gateway. `navigator.onLine` separates
 * a genuinely offline reader from a gateway/network failure, and both get one
 * sentence plus Retry in the UI. The raw `TypeError` stays in `detail`.
 */
function hostedNetworkError(error: unknown): ByokError {
  const offline = browserOffline();
  const detail =
    error instanceof Error &&
    error.message &&
    error.message !== 'Failed to fetch'
      ? clipDetail(error.message)
      : undefined;

  return new ByokError({
    kind: 'network',
    message: offline
      ? 'You are offline and the hosted AI cannot be reached.'
      : 'The hosted AI could not be reached.',
    messageKey: offline ? 'ask.hostedOffline' : 'ask.hostedUnavailable',
    ...(detail ? { detail } : {}),
  });
}

/** The BYOK parse sentence points at Settings; hosted has no such field. */
function hostedParseError(error: ByokError): ByokError {
  return new ByokError({
    kind: 'parse',
    message: 'The hosted AI sent a reply that could not be read.',
    messageKey: 'ask.hostedParse',
    ...(error.detail ? { detail: error.detail } : {}),
  });
}

/**
 * The gateway writes its own safe, reader-facing sentence for a budget stop.
 * Keep it as the plain `message` fallback (a running agent may surface it
 * before i18n is available), while `messageKey` renders the translated copy
 * with the machine-readable remaining count. Only a JSON `error` string is
 * accepted; HTML, provider bodies and overlong text fall back to the fixed
 * sentences below.
 */
function gatewaySentence(body: string): string | null {
  if (!body) return null;
  try {
    const parsed = JSON.parse(body) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const value = (parsed as Record<string, unknown>).error;
    if (typeof value !== 'string') return null;
    const clean = redactKeyShapes(value.replace(/\s+/g, ' ').trim());
    return clean && clean.length <= 240 ? clean : null;
  } catch {
    return null;
  }
}

/**
 * Read the machine-readable remaining count when the gateway provides one.
 * The budget body nests `{ requests, tokens, usd }`; a future quota body may
 * send a bare number. Zero is a valid answer.
 */
function remainingCount(body: string): number | null {
  if (!body) return null;
  try {
    const parsed = JSON.parse(body) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const remaining = (parsed as Record<string, unknown>).remaining;

    if (typeof remaining === 'number' && Number.isFinite(remaining) && remaining >= 0) {
      return Math.floor(remaining);
    }
    if (remaining && typeof remaining === 'object' && !Array.isArray(remaining)) {
      const requests = (remaining as Record<string, unknown>).requests;
      if (typeof requests === 'number' && Number.isFinite(requests) && requests >= 0) {
        return Math.floor(requests);
      }
    }
  } catch {
    // Not JSON: no count to read.
  }
  return null;
}

function jsonRecord(body: string): Record<string, unknown> | null {
  if (!body) return null;
  try {
    const parsed = JSON.parse(body) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** The gateway mode and the quota bucket are the same three names. */
function quotaKindFor(mode: AiRequestMode | undefined): QuotaKind {
  return mode === 'quick' || mode === 'translate' ? mode : 'chat';
}

function gatewayQuota(body: string, kind: QuotaKind): QuotaSnapshot | null {
  const record = jsonRecord(body);
  return record ? parseQuotaSnapshot(record, kind) : null;
}

function quotaFromHeaders(headers: Headers): QuotaSnapshot | null {
  return parseQuotaHeaders((name) => headers.get(name));
}

/**
 * A daily-quota denial is not the per-minute rate limiter. It renders the same
 * meter sentence ("Free plan · 0 left today. Resets in 6h."), never the
 * gateway's raw text, and keeps the machine fields out of the visible line.
 */
function quotaDeniedError(
  quota: QuotaSnapshot,
  retryAfterMs: number | undefined,
): ByokError {
  // A zero limit is "not included", not "used up": show the same sentence the
  // meter shows for that plan.
  if (quota.limit === 0) {
    return new ByokError({
      kind: 'rate_limit',
      status: 429,
      ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
      message: 'AI is not included in this plan.',
      messageKey: 'usage.unavailable',
    });
  }

  const countdown = resetCountdown(quota.resetsAt);
  const pro = quota.plan !== 'brasa';

  let messageKey: MessageKey;
  if (pro) {
    messageKey =
      countdown === null
        ? 'usage.proQuotaExhausted'
        : countdown.soon
          ? 'usage.proQuotaExhaustedSoon'
          : 'usage.proQuotaExhaustedHours';
  } else {
    messageKey =
      countdown === null
        ? 'usage.quotaExhausted'
        : countdown.soon
          ? 'usage.quotaExhaustedSoon'
          : 'usage.quotaExhaustedHours';
  }

  const vars: Record<string, string | number> = {};
  if (pro) vars.plan = PLAN_BY_ID[quota.plan].name;
  if (countdown && !countdown.soon) vars.hours = countdown.hours;

  return new ByokError({
    kind: 'rate_limit',
    status: 429,
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    message: "Today's AI allowance is used up.",
    messageKey,
    ...(Object.keys(vars).length > 0 ? { messageVars: vars } : {}),
  });
}

/**
 * Map a gateway HTTP failure to the shared taxonomy. The gateway returns its
 * own safe sentence; the provider's raw text never reaches this client.
 */
function hostedHttpError(
  status: number,
  body: string,
  retryAfter: string | null,
  mode: AiRequestMode,
): ByokError {
  const rawDetail = providerMessageFromBody(body);
  const detail = rawDetail ? redactKeyShapes(rawDetail) : undefined;
  const retryAfterMs = parseRetryAfter(retryAfter);

  if (status === 401) {
    return new ByokError({
      kind: 'auth',
      status,
      message: 'Sign in again to keep using hosted AI.',
      messageKey: 'ask.hostedAuth',
      detail,
    });
  }
  if (status === 402) {
    const sentence = gatewaySentence(body);
    const remaining = remainingCount(body);
    return new ByokError({
      kind: 'payment',
      status,
      message:
        sentence ?? 'The hosted AI has reached its budget for now. Try again later.',
      messageKey:
        remaining !== null ? 'ask.hostedBudgetRemaining' : 'ask.hostedBudget',
      ...(remaining !== null ? { messageVars: { count: remaining } } : {}),
      ...(sentence ? {} : { detail }),
    });
  }
  if (status === 403) {
    return new ByokError({
      kind: 'forbidden',
      status,
      message: 'The hosted AI refused this request.',
      messageKey: 'ask.hostedForbidden',
      detail,
    });
  }
  if (status === 429) {
    const rejection = jsonRecord(body);
    if (rejection && rejection.code === 'quota_exhausted') {
      const quota = parseQuotaSnapshot(rejection, quotaKindFor(mode));
      if (quota) return quotaDeniedError(quota, retryAfterMs);
    }

    const remaining = remainingCount(body);
    const wait =
      retryAfterMs !== undefined && retryAfterMs > 1500
        ? humanWait(retryAfterMs)
        : null;
    return new ByokError({
      kind: 'rate_limit',
      status,
      retryAfterMs,
      message: 'Too many AI requests. Try again in a moment.',
      messageKey:
        remaining !== null
          ? 'ask.hostedQuotaRemaining'
          : wait
            ? 'ask.hostedQuotaWait'
            : 'ask.hostedQuota',
      ...(remaining !== null
        ? { messageVars: { count: remaining } }
        : wait
          ? { messageVars: { wait } }
          : {}),
      detail,
    });
  }
  if (status === 413) {
    return new ByokError({
      kind: 'http',
      status,
      message: 'That request is too large for the hosted AI.',
      messageKey: 'ask.hostedTooLarge',
      detail,
    });
  }
  if (status >= 500) {
    return new ByokError({
      kind: 'http',
      status,
      message: 'The hosted AI is unavailable right now. Try again in a moment.',
      messageKey: 'ask.hostedUnavailable',
      detail,
    });
  }
  return new ByokError({
    kind: 'http',
    status,
    message: 'The hosted AI rejected the request. Try again.',
    messageKey: 'ask.hostedRejected',
    detail,
  });
}

function blockedError(label: string, reason: string): ByokError {
  return new ByokError({
    kind: 'http',
    message: `${label} stopped the reply for safety reasons; rephrase the question.`,
    messageKey: 'ask.hostedBlocked',
    detail: reason,
  });
}

/** An error object inside the SSE stream, not an HTTP failure. */
function streamPayloadError(payload: unknown, label: string): ByokError | null {
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as Record<string, unknown>;
  if (record.type !== 'error' && !record.error) return null;

  const rawDetail = providerMessageFromBody(JSON.stringify(payload));
  const detail = rawDetail ? redactKeyShapes(rawDetail) : null;
  const message = detail ?? 'the hosted AI reported an unknown error';

  if (/rate.?limit|too many requests|quota/i.test(message)) {
    return new ByokError({
      kind: 'rate_limit',
      message: `${label} rate-limited the reply mid-stream. Wait a moment, then retry.`,
      messageKey: 'ask.hostedQuota',
      detail: detail ?? undefined,
    });
  }
  if (/overloaded|server error|unavailable/i.test(message)) {
    return new ByokError({
      kind: 'http',
      message: `${label} is overloaded right now. Try again in a moment.`,
      messageKey: 'ask.hostedUnavailable',
      detail: detail ?? undefined,
    });
  }
  return new ByokError({
    kind: 'http',
    message: `${label} reported an error mid-reply. Try again.`,
    messageKey: 'ask.hostedRejected',
    detail: detail ?? undefined,
  });
}

/**
 * Stream one hosted reply.
 *
 * Yields text deltas. Returns `{ finishReason, incomplete }`; `incomplete` is
 * true when the gateway closed without a terminator. Throws `ByokError` for
 * every failure; an aborted signal throws `kind: 'aborted'` after whatever was
 * already yielded.
 */
export async function* streamHostedChat(
  args: HostedStreamArgs,
): AsyncGenerator<string, StreamSummary, void> {
  const config = getAiConfig();
  const label = config.hostedProviderLabel || 'The AI service';

  const request = (() => {
    try {
      return buildHostedRequest(args);
    } catch (error) {
      if (isByokError(error)) throw error;
      throw configError(
        error instanceof Error ? error.message : 'Could not build the hosted AI request.',
      );
    }
  })();

  // One controller serves the user's Stop and our idle watchdog.
  const controller = new AbortController();
  const forwardAbort = () => controller.abort(args.signal?.reason);
  if (args.signal?.aborted) forwardAbort();
  else args.signal?.addEventListener('abort', forwardAbort, { once: true });

  let idleFired = false;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;

  const resetIdle = () => {
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      idleFired = true;
      controller.abort(new DOMException('Idle timeout', 'TimeoutError'));
    }, IDLE_TIMEOUT_MS);
  };

  const cleanup = () => {
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    args.signal?.removeEventListener('abort', forwardAbort);
  };

  resetIdle();

  try {
    const token = args.authToken?.trim() ?? '';
    if (token && /[\u0000-\u001F\u007F]/.test(token)) {
      throw configError('The hosted AI auth token is not valid.');
    }

    const response = await (async () => {
      try {
        // `providerFetch` fixes `redirect: 'error'`: a 302 must not turn the
        // gateway call into a cross-origin request with the bearer token.
        return await providerFetch(request.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: request.body,
          signal: controller.signal,
          cache: 'no-store',
          credentials: 'same-origin',
        });
      } catch (error) {
        if (args.signal?.aborted) throw abortedError();
        if (idleFired) throw timeoutError(label);
        if (error instanceof TypeError) throw hostedNetworkError(error);
        throw toByokError(error, label);
      }
    })();

    if (!response.ok) {
      const body = await readErrorBody(response);
      const kind = quotaKindFor(requestMode(args.mode));
      // The gateway sets the same machine fields on a 429 body and headers.
      // Emitting before the throw lets an open meter drop to zero immediately.
      const snapshot =
        quotaFromHeaders(response.headers) ?? gatewayQuota(body, kind);
      if (snapshot) emitUsage(snapshot);
      throw hostedHttpError(
        response.status,
        body,
        response.headers.get('retry-after'),
        requestMode(args.mode),
      );
    }

    // A successful reservation carries the post-consumption count. The meter
    // updates from the event without waiting for its next focus refresh.
    const reserved = quotaFromHeaders(response.headers);
    if (reserved) emitUsage(reserved);

    resetIdle();
    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    if (contentType && !/text\/event-stream/i.test(contentType)) {
      const body = await readErrorBody(response);
      throw parseError(
        label,
        `The gateway returned ${clipDetail(contentType, 60)} instead of a stream: ${clipDetail(redactKeyShapes(body), 120)}`,
      );
    }

    if (!response.body) {
      throw parseError(label, 'The gateway returned no readable body.');
    }

    let finishReason: string | null = null;
    let sawTerminator = false;
    let emitted = 0;

    for await (const event of readSse(response, resetIdle, label)) {
      const data = event.data.trim();
      if (!data) continue;
      if (data === '[DONE]') {
        sawTerminator = true;
        break;
      }

      let payload: unknown;
      try {
        payload = JSON.parse(data);
      } catch {
        // A keep-alive or a truncated chunk. The next event may be fine.
        continue;
      }

      if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
        throw parseError(label, 'The gateway sent a stream event that was not a JSON object.');
      }

      const payloadError = streamPayloadError(payload, label);
      if (payloadError) throw payloadError;

      const record = payload as {
        choices?: Array<{
          delta?: { content?: unknown };
          message?: { content?: unknown };
          finish_reason?: unknown;
        }>;
      };
      const choice = record.choices?.[0];
      const delta = textFromContent(choice?.delta?.content ?? choice?.message?.content);
      if (delta) {
        emitted = addEmitted(emitted, delta, label);
        yield delta;
      }
      if (typeof choice?.finish_reason === 'string') {
        finishReason = choice.finish_reason;
        sawTerminator = true;
      }
    }

    if (args.signal?.aborted) throw abortedError();

    if (emitted === 0) {
      if (finishReason && /content_filter/i.test(finishReason)) {
        throw blockedError(label, finishReason);
      }
      if (!sawTerminator) {
        throw parseError(label, 'The stream ended without a [DONE] marker and without any text.');
      }
      throw new ByokError({
        kind: 'http',
        status: 200,
        message: `${label} returned an empty reply. Try again.`,
        messageKey: 'ask.hostedEmpty',
      });
    }

    if (finishReason && /content_filter/i.test(finishReason)) {
      // Text arrived before the filter stopped it; keep it, but tell the reader.
      throw blockedError(label, finishReason);
    }

    return { finishReason, incomplete: !sawTerminator };
  } catch (error) {
    if (args.signal?.aborted) throw abortedError();
    if (idleFired) throw timeoutError(label);
    if (isByokError(error)) {
      // The shared parser's sentence points at Settings; hosted has none.
      if (error.kind === 'parse') throw hostedParseError(error);
      throw error;
    }
    if (error instanceof DOMException && error.name === 'AbortError') throw abortedError();
    if (error instanceof TypeError) throw hostedNetworkError(error);
    throw toByokError(error, label);
  } finally {
    cleanup();
    // A failed upstream may have been refunded by the gateway after the
    // response headers were sent. Ask the meter to re-read once the stream
    // settles so the count is correct without waiting for a focus event.
    requestUsageRefresh();
  }
}
