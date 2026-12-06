/**
 * The one streaming client, across all three wire formats.
 *
 * The parser is fed at every chunk boundary (one character at a time) as well
 * as through `streamChat`, because the classic SSE bug is a JSON object split
 * across two network reads.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_EMITTED_TEXT,
  MAX_SSE_EVENT_BYTES,
  MAX_SSE_EVENTS,
  MAX_SSE_LINE_BYTES,
  MAX_SSE_STREAM_BYTES,
  SseParser,
  streamChat,
} from '../../src/lib/byok/stream';
import { readErrorBody } from '../../src/lib/byok/http';
import { requireProvider, validateBaseUrl } from '../../src/lib/byok/providers';
import { ByokError } from '../../src/lib/byok/errors';

function sse(parts: string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) controller.enqueue(encoder.encode(part));
      controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}

async function shouldThrow(
  iterator: AsyncGenerator<string, unknown, void>,
): Promise<ByokError> {
  try {
    await iterator.next();
  } catch (error) {
    expect(error).toBeInstanceOf(ByokError);
    return error as ByokError;
  }
  throw new Error('expected the iterator to throw');
}

function stubFetch(response: Response): void {
  vi.stubGlobal('fetch', vi.fn(async () => response));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('SseParser', () => {
  it('reassembles a line split across chunks', () => {
    const parser = new SseParser();
    const wire =
      'event: message\ndata: {"choices":[{"delta":{"content":"Hel' +
      'lo"}}]}\n\ndata: [DONE]\n\n';
    const events = [];
    for (const char of wire) events.push(...parser.push(char));
    expect(events).toEqual([
      { event: 'message', data: '{"choices":[{"delta":{"content":"Hello"}}]}' },
      { event: 'message', data: '[DONE]' },
    ]);
  });

  it('handles CRLF and comments without inventing events', () => {
    const parser = new SseParser();
    const events = parser.push(': keep-alive\r\ndata: one\r\n\r\ndata: two\r\n\r\n');
    expect(events.map((event) => event.data)).toEqual(['one', 'two']);
  });

  it('flushes an event that has no terminating blank line', () => {
    const parser = new SseParser();
    expect(parser.push('data: tail')).toEqual([]);
    expect(parser.flush()).toEqual([{ event: 'message', data: 'tail' }]);
  });

  it('joins multi-line data fields', () => {
    const parser = new SseParser();
    expect(parser.push('data: a\ndata: b\n\n')).toEqual([
      { event: 'message', data: 'a\nb' },
    ]);
  });
});

describe('streamChat — OpenAI wire', () => {
  it('yields deltas and stops on [DONE]', async () => {
    stubFetch(
      sse([
        'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":" world"}}]}\n\n',
        'data: [DONE]\n\n',
      ]),
    );

    const deltas: string[] = [];
    const result = await (async () => {
      const iterator = streamChat({
        provider: 'deepseek',
        model: 'deepseek-chat',
        messages: [{ role: 'user', content: 'hi' }],
        apiKey: 'sk-test',
      });
      let step = await iterator.next();
      while (!step.done) {
        deltas.push(step.value);
        step = await iterator.next();
      }
      return step.value;
    })();

    expect(deltas.join('')).toBe('Hello world');
    expect(result.finishReason).toBeNull();
    expect(result.incomplete).toBe(false);
  });

  it('keeps a reply whose stream ends without [DONE] and marks it incomplete', async () => {
    stubFetch(sse(['data: {"choices":[{"delta":{"content":"unterminated"}}]}']));
    const iterator = streamChat({
      provider: 'deepseek',
      model: 'deepseek-chat',
      messages: [{ role: 'user', content: 'hi' }],
      apiKey: 'sk-test',
    });
    const deltas: string[] = [];
    let step = await iterator.next();
    while (!step.done) {
      deltas.push(step.value);
      step = await iterator.next();
    }
    expect(deltas).toEqual(['unterminated']);
    expect(step.value).toMatchObject({ finishReason: null, incomplete: true });
  });

  it('reports a stream that ends with neither text nor a terminator', async () => {
    stubFetch(sse([]));
    const error = await shouldThrow(
      streamChat({
        provider: 'deepseek',
        model: 'deepseek-chat',
        messages: [{ role: 'user', content: 'hi' }],
        apiKey: 'sk-test',
      }),
    );
    expect(error.kind).toBe('parse');
  });

  it('yields partial text and throws aborted when stopped mid-stream', async () => {
    const encoder = new TextEncoder();
    const controllerRef: { current: ReadableStreamDefaultController<Uint8Array> | null } = {
      current: null,
    };
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controllerRef.current = controller;
        controller.enqueue(
          encoder.encode('data: {"choices":[{"delta":{"content":"first"}}]}\n\n'),
        );
      },
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
    })));

    const abort = new AbortController();
    const iterator = streamChat({
      provider: 'deepseek',
      model: 'deepseek-chat',
      messages: [{ role: 'user', content: 'hi' }],
      apiKey: 'sk-test',
      signal: abort.signal,
    });

    const first = await iterator.next();
    expect(first.value).toBe('first');

    abort.abort();
    controllerRef.current?.error(new DOMException('aborted', 'AbortError'));
    await expect(iterator.next()).rejects.toMatchObject({ kind: 'aborted' });
  });

  it('rejects HTML returned instead of a chat stream', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>blocked</html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })),
    );
    const error = await shouldThrow(
      streamChat({
        provider: 'deepseek',
        model: 'deepseek-chat',
        messages: [{ role: 'user', content: 'hi' }],
        apiKey: 'sk-test',
      }),
    );
    expect(error.kind).toBe('parse');
    expect(error.detail).toMatch(/web page/i);
  });
});

describe('streamChat — Anthropic wire', () => {
  it('reads content_block_delta text', async () => {
    stubFetch(
      sse([
        'event: message_start\ndata: {"type":"message_start"}\n\n',
        'event: content_block_start\ndata: {"type":"content_block_start","content_block":{"type":"text","text":""}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Borrowed"}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":" fire"}}\n\n',
        'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n',
        'event: message_stop\ndata: {"type":"message_stop"}\n\n',
      ]),
    );

    const iterator = streamChat({
      provider: 'anthropic',
      model: 'claude-sonnet-4-20250514',
      messages: [{ role: 'user', content: 'hi' }],
      apiKey: 'sk-ant-test',
    });
    const deltas: string[] = [];
    let step = await iterator.next();
    while (!step.done) {
      deltas.push(step.value);
      step = await iterator.next();
    }
    expect(deltas.join('')).toBe('Borrowed fire');
    expect(step.value.finishReason).toBe('end_turn');
  });
});

describe('streamChat — Gemini wire', () => {
  it('reads candidates[0].content.parts text and finishReason', async () => {
    stubFetch(
      sse([
        'data: {"candidates":[{"content":{"parts":[{"text":"Gemini"}]}}]}\n\n',
        'data: {"candidates":[{"content":{"parts":[{"text":" reply"}]},"finishReason":"STOP"}]}\n\n',
      ]),
    );

    const iterator = streamChat({
      provider: 'google',
      model: 'gemini-2.5-flash',
      messages: [{ role: 'user', content: 'hi' }],
      apiKey: 'AIza-test',
    });
    const deltas: string[] = [];
    let step = await iterator.next();
    while (!step.done) {
      deltas.push(step.value);
      step = await iterator.next();
    }
    expect(deltas.join('')).toBe('Gemini reply');
    expect(step.value.finishReason).toBe('STOP');
  });
});

describe('stream transport hardening', () => {
  it('sets redirect: error on the provider request', async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        sse([
          'data: {"choices":[{"delta":{"content":"ok"}}]}\n\n',
          'data: [DONE]\n\n',
        ]),
    );
    vi.stubGlobal('fetch', fetchMock);

    const iterator = streamChat({
      provider: 'deepseek',
      model: 'deepseek-chat',
      messages: [{ role: 'user', content: 'hi' }],
      apiKey: 'sk-test',
    });
    while (!(await iterator.next()).done) {
      // consume
    }

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ redirect: 'error' });
  });

  it('treats data: null and other non-object payloads as parse errors', async () => {
    for (const payload of ['null', '42', '"text"', '[]']) {
      stubFetch(sse([`data: ${payload}\n\n`]));
      const error = await shouldThrow(
        streamChat({
          provider: 'deepseek',
          model: 'deepseek-chat',
          messages: [{ role: 'user', content: 'hi' }],
          apiKey: 'sk-test',
        }),
      );
      expect(error.kind).toBe('parse');
    }
  });

  it('never trims a dangling marker from a completed reply', async () => {
    stubFetch(
      sse([
        'data: {"choices":[{"delta":{"content":"[ch 3 · §Ti"}}]}\n\n',
        'data: [DONE]\n\n',
      ]),
    );
    const iterator = streamChat({
      provider: 'deepseek',
      model: 'deepseek-chat',
      messages: [{ role: 'user', content: 'hi' }],
      apiKey: 'sk-test',
    });
    const deltas: string[] = [];
    let step = await iterator.next();
    while (!step.done) {
      deltas.push(step.value);
      step = await iterator.next();
    }
    expect(deltas.join('')).toBe('[ch 3 · §Ti');
    expect(step.value.incomplete).toBe(false);
  });

  it('rejects a 32 MiB line with a parse error and retains no buffer', () => {
    const parser = new SseParser('Test provider');
    const chunk = 'x'.repeat(32 * 1_024 * 1_024);
    let error: unknown;
    try {
      parser.push(chunk);
    } catch (thrown) {
      error = thrown;
    }
    expect(error).toBeInstanceOf(ByokError);
    expect((error as ByokError).kind).toBe('parse');
    expect(parser.pendingLength).toBe(0);
  });

  it('stops a 32 MiB line delivered in 64 KiB network chunks without reading it all', async () => {
    const encoder = new TextEncoder();
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent === 0) {
          sent += 1;
          controller.enqueue(encoder.encode('data: '));
          return;
        }
        if (sent > 512) {
          controller.close();
          return;
        }
        sent += 1;
        controller.enqueue(encoder.encode('x'.repeat(64 * 1_024)));
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(body, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        }),
      ),
    );

    const error = await shouldThrow(
      streamChat({
        provider: 'deepseek',
        model: 'deepseek-chat',
        messages: [{ role: 'user', content: 'hi' }],
        apiKey: 'sk-test',
      }),
    );

    expect(error.kind).toBe('parse');
    expect(error.detail).toMatch(/overlong stream line/i);
    // The cap is 256 KiB: four 64 KiB chunks plus the prefix is enough to reject.
    expect(sent).toBeLessThan(10);
  });

  it('stops after 10,000 events even when the server sends 200,000', () => {
    const parser = new SseParser('Test provider');
    const block = 'data: {"choices":[{"delta":{"content":"x"}}]}\n\n'.repeat(1_000);
    let error: unknown;
    try {
      for (let index = 0; index < 200; index += 1) parser.push(block);
    } catch (thrown) {
      error = thrown;
    }
    expect(error).toBeInstanceOf(ByokError);
    expect((error as ByokError).kind).toBe('parse');
    expect((error as ByokError).detail).toMatch(/too many stream events/i);
  });

  it('stops a stream that exceeds the 8 MiB total cap', async () => {
    const encoder = new TextEncoder();
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= 9_000) {
          controller.close();
          return;
        }
        sent += 1;
        controller.enqueue(encoder.encode(`: ${'x'.repeat(1_023)}\n`));
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(body, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        }),
      ),
    );
    const error = await shouldThrow(
      streamChat({
        provider: 'deepseek',
        model: 'deepseek-chat',
        messages: [{ role: 'user', content: 'hi' }],
        apiKey: 'sk-test',
      }),
    );
    expect(error.kind).toBe('parse');
    expect(error.detail).toMatch(/stream limit/i);
    expect(sent).toBeLessThan(9_000);
  });

  it('caps a buffered JSON response while reading it', async () => {
    const text = JSON.stringify({
      choices: [{ message: { content: 'x'.repeat(2 * 1_048_576 + 1) } }],
    });
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= 64) {
          controller.close();
          return;
        }
        const start = sent * 65_536;
        sent += 1;
        controller.enqueue(new TextEncoder().encode(text.slice(start, start + 65_536)));
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(body, {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    const error = await shouldThrow(
      streamChat({
        provider: 'deepseek',
        model: 'deepseek-chat',
        messages: [{ role: 'user', content: 'hi' }],
        apiKey: 'sk-test',
      }),
    );
    expect(error.kind).toBe('parse');
    expect(error.detail).toMatch(/2 MiB/i);
    expect(sent).toBeLessThan(64);
  });

  it('caps an error body at 8 KiB while reading it', async () => {
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= 32) {
          controller.close();
          return;
        }
        sent += 1;
        controller.enqueue(new Uint8Array(64 * 1_024));
      },
    });
    const text = await readErrorBody(new Response(body, { status: 500 }));
    expect(text.length).toBeLessThanOrEqual(8_192);
    expect(sent).toBeLessThanOrEqual(2);
  });

  it('caps emitted text at 1 MiB across many small events', async () => {
    const chunk = 'x'.repeat(200 * 1_024);
    const parts: string[] = [];
    for (let index = 0; index < 6; index += 1) {
      parts.push(
        `data: ${JSON.stringify({ choices: [{ delta: { content: chunk } }] })}\n\n`,
      );
    }
    stubFetch(sse(parts));
    const iterator = streamChat({
      provider: 'deepseek',
      model: 'deepseek-chat',
      messages: [{ role: 'user', content: 'hi' }],
      apiKey: 'sk-test',
    });
    let error: unknown;
    try {
      let step = await iterator.next();
      while (!step.done) step = await iterator.next();
    } catch (thrown) {
      error = thrown;
    }
    expect(error).toBeInstanceOf(ByokError);
    expect((error as ByokError).kind).toBe('parse');
    expect((error as ByokError).detail).toMatch(/1 MiB/i);
  });

  it('uses the documented stream cap values', () => {
    expect(MAX_SSE_LINE_BYTES).toBe(256 * 1_024);
    expect(MAX_SSE_EVENT_BYTES).toBe(1 * 1_048_576);
    expect(MAX_SSE_STREAM_BYTES).toBe(8 * 1_048_576);
    expect(MAX_SSE_EVENTS).toBe(10_000);
    expect(MAX_EMITTED_TEXT).toBe(1 * 1_048_576);
  });
});

describe('endpoint validation', () => {
  const openai = requireProvider('openai');
  const ollama = requireProvider('ollama');
  const defaultHost = new URL(openai.baseUrl).host;

  it('accepts the built-in host without confirmation', () => {
    const check = validateBaseUrl(openai, openai.baseUrl);
    expect(check.ok).toBe(true);
    expect(check.host).toBe(defaultHost);
    expect(check.needsConfirmation).toBe(false);
  });

  it('rejects userinfo, control characters and Unicode hosts', () => {
    expect(validateBaseUrl(openai, 'https://user:pass@api.openai.com/v1').ok).toBe(false);
    expect(validateBaseUrl(openai, 'https://api.openai.com/v1\u0001').ok).toBe(false);
    expect(validateBaseUrl(openai, 'https://exämple.com/v1').ok).toBe(false);
    expect(validateBaseUrl(openai, 'https://api.openai.com.evil.test/v1').ok).toBe(false);
  });

  it('rejects non-loopback http on a secure page but allows loopback', () => {
    expect(
      validateBaseUrl(openai, 'http://gateway.example/v1', { securePage: true }).ok,
    ).toBe(false);
    expect(
      validateBaseUrl(ollama, 'http://localhost:11434', { securePage: true }).ok,
    ).toBe(true);
    expect(
      validateBaseUrl(ollama, 'http://127.0.0.1:11434', { securePage: true }).ok,
    ).toBe(true);
  });

  it('requires host confirmation for a built-in override and shows punycode', () => {
    const unconfirmed = validateBaseUrl(openai, 'https://xn--bcher-kva.example/v1');
    expect(unconfirmed.ok).toBe(false);
    expect(unconfirmed.needsConfirmation).toBe(true);
    expect(unconfirmed.host).toBe('xn--bcher-kva.example');

    const confirmed = validateBaseUrl(openai, 'https://xn--bcher-kva.example/v1', {
      confirmedHost: 'xn--bcher-kva.example',
    });
    expect(confirmed.ok).toBe(true);
  });
});
