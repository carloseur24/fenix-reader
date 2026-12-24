/**
 * Shared SSE and request-shape helpers for every AI transport.
 *
 * Both the BYOK client (`src/lib/byok/stream.ts`) and the hosted client
 * (`src/lib/ai/transport.ts`) read the same OpenAI-compatible event stream and
 * enforce the same limits. Keeping the parser here means a chunk boundary bug
 * is fixed once, and the hosted path cannot drift from the BYOK path.
 *
 * This module is import-safe in a plain Node test and in the Astro build: no
 * `window`, no fetch, no storage at module scope.
 */

import { parseError } from '../byok/errors';
import type { ChatMessage } from '../contracts';

/** No bytes for this long means the connection is dead, not thinking. */
export const IDLE_TIMEOUT_MS = 90_000;

/**
 * Hard ceiling for any single reply. Callers may ask for fewer tokens (quick
 * define/translate uses 320); nothing may ask for more.
 */
export const MAX_TOKENS = 2_048;

export const MAX_SSE_LINE_BYTES = 256 * 1_024;
export const MAX_SSE_EVENT_BYTES = 1 * 1_048_576;
export const MAX_SSE_STREAM_BYTES = 8 * 1_048_576;
export const MAX_SSE_EVENTS = 10_000;
export const MAX_EMITTED_TEXT = 1 * 1_048_576;

/** Request classification the hosted gateway uses for future metering. */
export type AiRequestMode = 'chat' | 'quick' | 'translate';

/** Transport shape; `ChatMessage` is the stored record. Do not duplicate it. */
export type ChatTurn = Pick<ChatMessage, 'role' | 'content'>;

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

const utf8Encoder = new TextEncoder();

export function utf8Length(value: string): number {
  // Most SSE payloads are ASCII; avoid allocating for the common case.
  return /^[\x00-\x7F]*$/.test(value) ? value.length : utf8Encoder.encode(value).byteLength;
}

export function clampNumber(
  value: number | undefined,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

/**
 * The one place the reply budget is clamped: 1..`MAX_TOKENS`, integral.
 * `undefined` means the provider default (2,048 for Anthropic/Gemini; no field
 * for OpenAI-compatible requests, whose default was previously unset).
 */
export function clampMaxTokens(value: number | undefined): number {
  return Math.floor(clampNumber(value, 1, MAX_TOKENS, MAX_TOKENS));
}

/**
 * Incremental SSE parser. Feed decoded text as it arrives; it returns complete
 * events. `flush()` must be called at EOF: some providers close the socket
 * without a trailing blank line and without `[DONE]`.
 *
 * Exported so the transport tests can feed every chunk boundary directly.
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

/** Flatten the OpenAI/Gemini `content` variants to text. */
export function textFromContent(content: unknown): string {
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

/**
 * Fold a leading `system` role (and any other system turns) into one system
 * instruction. Both transports send the same shape upstream.
 */
export function splitSystem(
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

/** Count emitted text against the 1 MiB ceiling shared by both transports. */
export function addEmitted(current: number, delta: string, label: string): number {
  const next = current + utf8Length(delta);
  if (next > MAX_EMITTED_TEXT) {
    throw parseError(label, 'The reply exceeded the 1 MiB text limit and was stopped.');
  }
  return next;
}

/**
 * Read an SSE response, resetting the caller's idle watchdog on every chunk.
 * The 8 MiB cap is the client-side ceiling; the gateway separately caps the
 * upstream at 32 MiB before it reaches this reader.
 */
export async function* readSse(
  response: Response,
  resetIdle: () => void,
  label: string,
): AsyncGenerator<SseEvent> {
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
