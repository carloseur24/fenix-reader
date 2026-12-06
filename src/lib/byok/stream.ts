/**
 * One streaming client for three wire formats.
 *
 *   streamChat({ provider, model, messages, … })  →  async iterator of text
 *
 * Supported dialects:
 *   openai     `data: {...}` SSE on /chat/completions, terminated by `[DONE]`
 *   anthropic  event stream on /messages: `content_block_delta` text deltas
 *   gemini     `streamGenerateContent?alt=sse`: candidates[0].content.parts
 *
 * The parser below is deliberately line-buffered. A JSON object split across
 * two network chunks (`…{"cho` | `ices":[…]}`) is the classic bug; buffering
 * until a newline, and only dispatching on a blank line or EOF, makes chunk
 * boundaries irrelevant.
 *
 * Errors are `ByokError` with a `kind`, the HTTP status when there is one and
 * one actionable sentence in `message`. 401/403/429/CORS each land on a
 * different sentence. An aborted stream throws `kind: 'aborted'`; the caller
 * keeps the text it already rendered.
 */

import type { ChatMessage } from '../contracts';
import {
  abortedError,
  ByokError,
  clipDetail,
  configError,
  httpError,
  isByokError,
  networkError,
  parseError,
  providerMessageFromBody,
  timeoutError,
  toByokError,
} from './errors';
import {
  getConfirmedEndpointHost,
  jsonHeaders,
  MAX_BUFFERED_JSON,
  providerFetch,
  readBodyCapped,
  readErrorBody,
} from './http';
import {
  chatUrl,
  normalizeBaseUrl,
  requireProvider,
  supportsEndpointOverride,
  type ProviderDef,
  type ProviderId,
} from './providers';

/** Same-origin endpoint the optional `proxy/chat-stream.ts` example exposes. */
export const PROXY_PATH = '/api/chat';

/** No bytes for this long means the connection is dead, not thinking. */
const IDLE_TIMEOUT_MS = 90_000;
const MAX_TOKENS = 2_048;

export const MAX_SSE_LINE_BYTES = 256 * 1_024;
export const MAX_SSE_EVENT_BYTES = 1 * 1_048_576;
export const MAX_SSE_STREAM_BYTES = 8 * 1_048_576;
export const MAX_SSE_EVENTS = 10_000;
export const MAX_EMITTED_TEXT = 1 * 1_048_576;

const utf8Encoder = new TextEncoder();

function utf8Length(value: string): number {
  // Most SSE payloads are ASCII; avoid allocating for the common case.
  return /^[\x00-\x7F]*$/.test(value) ? value.length : utf8Encoder.encode(value).byteLength;
}

/** Transport shape; `ChatMessage` is the stored record. Do not duplicate it. */
export type ChatTurn = Pick<ChatMessage, 'role' | 'content'>;

export interface StreamChatArgs {
  provider: ProviderId;
  model: string;
  /** Conversation in order; a leading `system` role is folded into `system`. */
  messages: ChatTurn[];
  /** May be empty only for `keyOptional` providers (Ollama, custom). */
  apiKey?: string | null;
  /**
   * Override the provider base URL. `custom`/`ollama` may use any valid host;
   * a built-in provider needs a matching `settings['byok:endpoint:<id>']`
   * confirmation before its key is sent elsewhere.
   */
  baseUrl?: string;
  temperature?: number;
  /** System instruction. */
  system?: string;
  /** Send through the same-origin `/api/chat` proxy instead of directly. */
  useProxy?: boolean;
  /** Stop button. Aborting the iterator is safe; partial text is kept by the caller. */
  signal?: AbortSignal;
}

export interface StreamSummary {
  /** Provider-specific stop reason (`stop`, `end_turn`, `STOP`, …). */
  finishReason: string | null;
  /**
   * True when the socket ended without `[DONE]`, `message_stop` or a
   * `finish_reason`. The text is still usable, but callers may tell the
   * reader the reply was cut short instead of marking it complete.
   */
  incomplete: boolean;
}

export interface SseEvent {
  event: string;
  data: string;
}

/**
 * Incremental SSE parser. Feed decoded text as it arrives; it returns complete
 * events. `flush()` must be called at EOF: some providers close the socket
 * without a trailing blank line and without `[DONE]`.
 *
 * Exported so Phase 13 can test chunk boundaries directly.
 */
export class SseParser {
  private buffer = '';
  private eventName = '';
  private dataLines: string[] = [];
  private eventBytes = 0;
  private eventCount = 0;
  private readonly label: string;

  constructor(label = 'The provider') {
    this.label = label;
  }

  /** Visible to tests: a rejected overlong line must not be retained here. */
  get pendingLength(): number {
    return this.buffer.length;
  }

  push(chunk: string): SseEvent[] {
    const events: SseEvent[] = [];
    let start = 0;

    while (start < chunk.length) {
      const newline = chunk.indexOf('\n', start);
      if (newline === -1) {
        const rest = chunk.slice(start);
        if (this.buffer.length + rest.length > MAX_SSE_LINE_BYTES) {
          throw parseError(this.label, 'The provider sent an overlong stream line and it was stopped.');
        }
        this.buffer += rest;
        break;
      }

      const segment = chunk.slice(start, newline);
      start = newline + 1;
      if (this.buffer.length + segment.length > MAX_SSE_LINE_BYTES) {
        throw parseError(this.label, 'The provider sent an overlong stream line and it was stopped.');
      }

      let line = this.buffer + segment;
      this.buffer = '';
      if (line.endsWith('\r')) line = line.slice(0, -1);
      if (utf8Length(line) > MAX_SSE_LINE_BYTES) {
        throw parseError(this.label, 'The provider sent an overlong stream line and it was stopped.');
      }
      this.consumeLine(line, events);
    }

    return events;
  }

  flush(): SseEvent[] {
    const events: SseEvent[] = [];

    if (this.buffer) {
      let line = this.buffer;
      this.buffer = '';
      if (line.endsWith('\r')) line = line.slice(0, -1);
      if (utf8Length(line) > MAX_SSE_LINE_BYTES) {
        throw parseError(this.label, 'The provider sent an overlong stream line and it was stopped.');
      }
      this.consumeLine(line, events);
    }

    // A final event that never got its terminating blank line.
    this.dispatch(events);
    return events;
  }

  private consumeLine(line: string, events: SseEvent[]): void {
    if (line === '') {
      this.dispatch(events);
      return;
    }
    if (line.startsWith(':')) return; // comment / heartbeat (OpenRouter sends these)

    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);

    if (field === 'event') this.eventName = value;
    else if (field === 'data') {
      this.dataLines.push(value);
      this.eventBytes += utf8Length(value) + 1;
      if (this.eventBytes > MAX_SSE_EVENT_BYTES) {
        this.dataLines = [];
        throw parseError(this.label, 'The provider sent an overlong stream event and it was stopped.');
      }
    }
    // `id:` and `retry:` carry nothing this client uses.
  }

  private dispatch(events: SseEvent[]): void {
    if (this.dataLines.length === 0) {
      this.eventName = '';
      return;
    }

    this.eventCount += 1;
    if (this.eventCount > MAX_SSE_EVENTS) {
      this.dataLines = [];
      throw parseError(this.label, 'The provider sent too many stream events and it was stopped.');
    }

    const data = this.dataLines.join('\n');
    if (utf8Length(data) > MAX_SSE_EVENT_BYTES) {
      this.dataLines = [];
      throw parseError(this.label, 'The provider sent an overlong stream event and it was stopped.');
    }

    events.push({
      event: this.eventName || 'message',
      data,
    });
    this.eventName = '';
    this.dataLines = [];
    this.eventBytes = 0;
  }
}

/**
 * Whether `PUBLIC_USE_PROXY=true` was present at build time. Vite statically
 * replaces this member expression, so it is `undefined` in a plain build.
 */
export function proxyEnabled(): boolean {
  // Vite replaces `import.meta.env` at build time; in a plain Node test it is
  // simply undefined, which means "off".
  const env = import.meta.env as ImportMetaEnv | undefined;
  return env?.PUBLIC_USE_PROXY === 'true' || env?.PUBLIC_USE_PROXY === '1';
}

function clamp(value: number | undefined, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function textFromContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (typeof part === 'string') return part;
      if (part && typeof part === 'object') {
        const text = (part as Record<string, unknown>).text;
        if (typeof text === 'string') return text;
      }
      return '';
    })
    .join('');
}

function splitSystem(
  messages: ChatTurn[],
  explicit: string | undefined,
): { turns: Array<{ role: 'user' | 'assistant'; content: string }>; system: string } {
  const inlineSystem = messages
    .filter((message) => message.role === 'system' && message.content.trim())
    .map((message) => message.content.trim())
    .join('\n\n');

  const system = [explicit?.trim(), inlineSystem].filter(Boolean).join('\n\n');

  const turns = messages
    .filter((message) => message.role !== 'system' && message.content.trim())
    .map((message) => ({
      role: message.role === 'assistant' ? ('assistant' as const) : ('user' as const),
      content: message.content,
    }));

  return { turns, system };
}

/**
 * Anthropic and Gemini both want alternating roles. Merge neighbours instead
 * of dropping content, and never start an Anthropic conversation with the
 * model's turn.
 */
function alternateTurns(
  turns: Array<{ role: 'user' | 'assistant'; content: string }>,
): Array<{ role: 'user' | 'assistant'; content: string }> {
  const merged: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  for (const turn of turns) {
    const last = merged[merged.length - 1];
    if (last && last.role === turn.role) {
      last.content = `${last.content}\n\n${turn.content}`;
    } else {
      merged.push({ ...turn });
    }
  }
  while (merged.length > 0 && merged[0]!.role === 'assistant') merged.shift();
  return merged;
}

function requestBody(
  provider: ProviderDef,
  args: StreamChatArgs,
  system: string,
  turns: Array<{ role: 'user' | 'assistant'; content: string }>,
): unknown {
  const temperature = typeof args.temperature === 'number' ? args.temperature : 0.7;

  if (turns.length === 0) {
    throw configError('There is no message to send. Type a question first.');
  }

  if (provider.streamFormat === 'anthropic') {
    const messages = alternateTurns(turns);
    return {
      model: args.model,
      max_tokens: MAX_TOKENS,
      temperature: clamp(temperature, 0, 1, 0.7),
      stream: true,
      ...(system ? { system } : {}),
      messages,
    };
  }

  if (provider.streamFormat === 'gemini') {
    const messages = alternateTurns(turns);
    return {
      contents: messages.map((message) => ({
        role: message.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: message.content }],
      })),
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      generationConfig: {
        temperature: clamp(temperature, 0, 2, 0.7),
        maxOutputTokens: MAX_TOKENS,
      },
    };
  }

  // OpenAI-compatible. Reasoning models (o1/o3/o4, gpt-5) reject a
  // non-default temperature, so leave it out for them.
  const reasoningModel = /(^|\/)(o\d|gpt-5)/i.test(args.model);
  return {
    model: args.model,
    messages: [
      ...(system ? [{ role: 'system', content: system }] : []),
      ...turns,
    ],
    stream: true,
    ...(reasoningModel ? {} : { temperature: clamp(temperature, 0, 2, 0.7) }),
  };
}

function addEmitted(current: number, delta: string, label: string): number {
  const next = current + utf8Length(delta);
  if (next > MAX_EMITTED_TEXT) {
    throw parseError(label, 'The reply exceeded the 1 MiB text limit and was stopped.');
  }
  return next;
}

function blockedReason(format: ProviderDef['streamFormat'], reason: string): boolean {
  if (format === 'gemini') {
    return /SAFETY|RECITATION|BLOCKLIST|PROHIBITED|SPII/i.test(reason);
  }
  if (format === 'anthropic') return /refusal/i.test(reason);
  return /content_filter/i.test(reason);
}

function blockedError(label: string, reason: string): ByokError {
  return new ByokError({
    kind: 'http',
    message: `${label} stopped the reply for safety reasons (${reason}). Rephrase the question or choose another model in Settings.`,
  });
}

function streamPayloadError(payload: unknown, label: string): ByokError | null {
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as Record<string, unknown>;
  if (record.type !== 'error' && !record.error) return null;

  const detail = providerMessageFromBody(JSON.stringify(payload));
  const message = detail ?? 'the provider reported an unknown error';

  if (/rate.?limit|too many requests|quota/i.test(message)) {
    return new ByokError({
      kind: 'rate_limit',
      message: `${label} rate-limited the reply mid-stream. Wait a moment, then retry.`,
      detail: detail ?? undefined,
    });
  }
  if (/overloaded|server error|unavailable/i.test(message)) {
    return new ByokError({
      kind: 'http',
      message: `${label} is overloaded right now. Try again in a moment, or switch models in Settings.`,
      detail: detail ?? undefined,
    });
  }
  return new ByokError({
    kind: 'http',
    message: `${label} reported an error mid-reply${detail ? `: ${detail}` : ''}. Try again.`,
    detail: detail ?? undefined,
  });
}

function bufferedReplyText(provider: ProviderDef, payload: unknown): string {
  if (!payload) return '';
  // Gemini without `?alt=sse` returns an array of GenerateContentResponse
  // chunks. A buffering proxy can hand us exactly that.
  if (Array.isArray(payload)) {
    return payload.map((item) => bufferedReplyText(provider, item)).join('');
  }
  if (typeof payload !== 'object') return '';
  const record = payload as Record<string, unknown>;

  if (provider.streamFormat === 'anthropic') {
    const content = record.content;
    if (!Array.isArray(content)) return '';
    return content
      .map((block) => {
        if (!block || typeof block !== 'object') return '';
        const item = block as Record<string, unknown>;
        return item.type === 'text' && typeof item.text === 'string' ? item.text : '';
      })
      .join('');
  }

  if (provider.streamFormat === 'gemini') {
    const candidates = record.candidates;
    if (!Array.isArray(candidates)) return '';
    const first = candidates[0];
    if (!first || typeof first !== 'object') return '';
    const content = (first as Record<string, unknown>).content;
    if (!content || typeof content !== 'object') return '';
    return textFromContent((content as Record<string, unknown>).parts);
  }

  const choices = record.choices;
  if (!Array.isArray(choices) || !choices[0] || typeof choices[0] !== 'object') return '';
  const message = (choices[0] as Record<string, unknown>).message;
  if (!message || typeof message !== 'object') return '';
  return textFromContent((message as Record<string, unknown>).content);
}

async function* readSse(response: Response, resetIdle: () => void, label: string): AsyncGenerator<SseEvent> {
  if (!response.body) {
    throw parseError(label, 'The response had no body.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser(label);
  let totalBytes = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      resetIdle();
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > MAX_SSE_STREAM_BYTES) {
          throw parseError(label, 'The reply exceeded the 8 MiB stream limit and was stopped.');
        }
        for (const event of parser.push(decoder.decode(value, { stream: true }))) {
          yield event;
        }
      }
    }

    const tail = decoder.decode();
    if (tail) {
      for (const event of parser.push(tail)) yield event;
    }
    for (const event of parser.flush()) yield event;
  } finally {
    try {
      await reader.cancel();
    } catch {
      // Already closed, errored, or aborted.
    }
    try {
      reader.releaseLock();
    } catch {
      // Already released by an abort.
    }
  }
}

interface WireRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}

async function confirmedHostFor(
  provider: ProviderDef,
  baseUrl: string | undefined,
): Promise<string | null> {
  const raw = baseUrl?.trim();
  if (!raw || supportsEndpointOverride(provider) || !provider.baseUrl) return null;

  try {
    const requested = new URL(normalizeBaseUrl(raw)).host;
    const defaultHost = new URL(provider.baseUrl).host;
    if (requested === defaultHost) return null;
  } catch {
    // The URL builder reports the validation error with a readable sentence.
    return null;
  }

  return getConfirmedEndpointHost(provider.id);
}

function wireRequest(
  provider: ProviderDef,
  args: StreamChatArgs,
  system: string,
  turns: Array<{ role: 'user' | 'assistant'; content: string }>,
  confirmedHost: string | null,
): WireRequest {
  if (!args.model.trim()) {
    throw configError(`Choose a ${provider.label} model in Chat settings first.`);
  }
  const body = requestBody(provider, args, system, turns);

  if (args.useProxy) {
    return {
      url: PROXY_PATH,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      // The key goes to the same-origin proxy, never to a third party.
      body: JSON.stringify({
        provider: provider.id,
        model: args.model,
        body,
        apiKey: args.apiKey ?? null,
        ...(args.baseUrl?.trim() ? { baseUrl: args.baseUrl.trim() } : {}),
      }),
    };
  }

  return {
    url: chatUrl(provider, args.model, args.baseUrl, { confirmedHost }),
    headers: jsonHeaders(provider, args.apiKey ?? null, 'text/event-stream'),
    body: JSON.stringify(body),
  };
}

function providerOrThrow(id: string): ProviderDef {
  try {
    return requireProvider(id);
  } catch (error) {
    throw configError(error instanceof Error ? error.message : 'Unknown provider.');
  }
}

/**
 * Stream one assistant reply.
 *
 * Yields text deltas. Returns `{ finishReason, incomplete }`; `incomplete` is
 * true when the socket ended without a provider terminator. Throws `ByokError`
 * for every failure; an aborted signal throws
 * `kind: 'aborted'` after whatever was already yielded.
 */
export async function* streamChat(
  args: StreamChatArgs,
): AsyncGenerator<string, StreamSummary, void> {
  const provider = providerOrThrow(args.provider);
  const label = provider.label;

  let request: WireRequest;
  try {
    const { turns, system } = splitSystem(args.messages, args.system);
    const model = args.model.trim();
    if (!model) throw configError(`Choose a ${provider.label} model in Chat settings first.`);
    const confirmedHost = await confirmedHostFor(provider, args.baseUrl);
    request = wireRequest(provider, { ...args, model }, system, turns, confirmedHost);
  } catch (error) {
    if (isByokError(error)) throw error;
    throw configError(error instanceof Error ? error.message : `Could not build the ${label} request.`);
  }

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
    let response: Response;
    try {
      // `providerFetch` fixes `redirect: 'error'`; a 302 must not forward the
      // auth header to a second origin.
      response = await providerFetch(request.url, {
        method: 'POST',
        headers: request.headers,
        body: request.body,
        signal: controller.signal,
      });
    } catch (error) {
      if (args.signal?.aborted) throw abortedError();
      if (idleFired) throw timeoutError(label);
      if (error instanceof TypeError) throw networkError(error, label, provider.id === 'ollama');
      throw toByokError(error, label, provider.id === 'ollama');
    }

    if (!response.ok) {
      const body = await readErrorBody(response);
      throw httpError(response.status, {
        providerLabel: label,
        model: args.model,
        body,
        retryAfter: response.headers.get('retry-after'),
      });
    }

    resetIdle();
    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();

    if (/text\/html|application\/xhtml/i.test(contentType)) {
      const body = await readErrorBody(response);
      throw parseError(
        label,
        `The provider returned a web page instead of a chat stream: ${clipDetail(body, 120)}`,
      );
    }

    // A buffered JSON completion: a proxy or provider ignored `stream: true`.
    if (/application\/json/.test(contentType) && !/text\/event-stream/.test(contentType)) {
      const body = await readBodyCapped(response, MAX_BUFFERED_JSON);
      if (body.tooLarge) {
        throw parseError(label, 'The JSON response exceeded 2 MiB and was stopped.');
      }
      const text = body.text;
      let payload: unknown;
      try {
        payload = JSON.parse(text);
      } catch {
        throw parseError(label, `The provider returned unreadable JSON: ${clipDetail(text, 120)}`);
      }

      const payloadError = streamPayloadError(payload, label);
      if (payloadError) throw payloadError;

      const buffered = bufferedReplyText(provider, payload);
      if (utf8Length(buffered) > MAX_EMITTED_TEXT) {
        throw parseError(label, 'The reply exceeded the 1 MiB text limit and was stopped.');
      }
      if (!buffered.trim()) {
        throw parseError(label, 'The JSON response contained no text.');
      }
      yield buffered;
      return { finishReason: 'stop', incomplete: false };
    }

    if (!response.body) {
      throw parseError(label, 'The response had no readable body.');
    }

    const format = provider.streamFormat;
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

      // `data: null`, `data: 42` and `data: []` are not provider events. They
      // used to reach a property read on `null` and be misreported as network
      // failures; reject them as parse errors instead.
      if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
        throw parseError(label, 'The provider sent a stream event that was not a JSON object.');
      }

      const payloadError = streamPayloadError(payload, label);
      if (payloadError) throw payloadError;

      if (format === 'openai') {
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
      } else if (format === 'anthropic') {
        const record = payload as {
          type?: string;
          delta?: { type?: string; text?: unknown; stop_reason?: unknown };
          content_block?: { type?: string; text?: unknown };
        };
        if (record.type === 'content_block_start' && record.content_block?.type === 'text') {
          const start = textFromContent(record.content_block.text);
          if (start) {
            emitted = addEmitted(emitted, start, label);
            yield start;
          }
        } else if (record.type === 'content_block_delta' && record.delta?.type === 'text_delta') {
          const text = textFromContent(record.delta.text);
          if (text) {
            emitted = addEmitted(emitted, text, label);
            yield text;
          }
        } else if (record.type === 'message_delta') {
          if (typeof record.delta?.stop_reason === 'string') {
            finishReason = record.delta.stop_reason;
            sawTerminator = true;
          }
        } else if (record.type === 'message_stop') {
          sawTerminator = true;
          break;
        }
        // `ping`, `message_start` and thinking deltas carry no answer text.
      } else {
        const record = payload as {
          candidates?: Array<{
            content?: { parts?: unknown };
            finishReason?: unknown;
          }>;
          promptFeedback?: { blockReason?: unknown };
        };

        const blockReason = record.promptFeedback?.blockReason;
        if (typeof blockReason === 'string' && blockReason) {
          throw blockedError(label, blockReason);
        }

        const candidate = record.candidates?.[0];
        const parts = candidate?.content?.parts;
        if (Array.isArray(parts)) {
          for (const part of parts) {
            if (!part || typeof part !== 'object') continue;
            const item = part as { text?: unknown; thought?: unknown };
            // Gemini 2.5 thinking parts are not answer text.
            if (item.thought === true) continue;
            const text = textFromContent(item.text);
            if (text) {
              emitted = addEmitted(emitted, text, label);
              yield text;
            }
          }
        }
        if (typeof candidate?.finishReason === 'string') {
          finishReason = candidate.finishReason;
          sawTerminator = true;
        }
      }
    }

    if (args.signal?.aborted) throw abortedError();

    if (emitted === 0) {
      if (finishReason && blockedReason(format, finishReason)) {
        throw blockedError(label, finishReason);
      }
      if (!sawTerminator) {
        throw parseError(
          label,
          'The stream ended without a [DONE] marker and without any text.',
        );
      }
      throw new ByokError({
        kind: 'http',
        message: `${label} returned an empty reply. Try again, or switch models in Settings.`,
        status: 200,
      });
    }

    if (finishReason && blockedReason(format, finishReason)) {
      // Text arrived before the filter stopped it; keep it, but tell the reader.
      throw blockedError(label, finishReason);
    }

    // Deliberately no text trimming here: a dangling citation marker is a
    // renderer concern, and completed replies must keep every emitted byte.
    return { finishReason, incomplete: !sawTerminator };
  } catch (error) {
    if (args.signal?.aborted) throw abortedError();
    if (idleFired) throw timeoutError(label);
    if (isByokError(error)) throw error;
    if (error instanceof DOMException && error.name === 'AbortError') throw abortedError();
    if (error instanceof TypeError) throw networkError(error, label, provider.id === 'ollama');
    throw toByokError(error, label, provider.id === 'ollama');
  } finally {
    cleanup();
  }
}
