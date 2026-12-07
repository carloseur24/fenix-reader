// @vitest-environment node
/**
 * Regression surface for the Netlify Function at `/api/chat`.
 *
 * The handler is imported directly and driven with Web `Request`/`Response`
 * objects; the upstream is a mocked `fetch`, so no key and no vendor endpoint
 * is involved. The gates that matter are: same-origin, JSON-only, `custom`
 * only, HTTPS-only, host allowlist, no redirects, and a streamed success.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import handler from '../../netlify/functions/chat';

const ORIGIN = 'https://reader.example';
const ENDPOINT = `${ORIGIN}/api/chat`;
const BASE_URL = 'https://opencode.ai/inference/openai/v1';

const ENV_KEYS = ['PROXY_ALLOWED_HOSTS', 'PROXY_ALLOWED_ORIGINS'] as const;
const savedEnv = new Map<string, string | undefined>();
for (const key of ENV_KEYS) savedEnv.set(key, process.env[key]);

beforeEach(() => {
  for (const key of ENV_KEYS) delete process.env[key];
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = savedEnv.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  vi.unstubAllGlobals();
});

function request(
  body: unknown,
  init: { origin?: string | null; url?: string; headers?: Record<string, string> } = {},
): Request {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    ...init.headers,
  };
  const origin = init.origin === undefined ? ORIGIN : init.origin;
  if (origin) headers.origin = origin;
  headers['sec-fetch-site'] = 'same-origin';

  return new Request(init.url ?? ENDPOINT, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

function payload(overrides: Record<string, unknown> = {}) {
  return {
    provider: 'custom',
    model: 'gpt-5',
    apiKey: 'sk-test-key-1234567890',
    baseUrl: BASE_URL,
    body: { model: 'gpt-5', messages: [], stream: true },
    ...overrides,
  };
}

describe('netlify /api/chat', () => {
  it('rejects anything but POST', async () => {
    const response = await handler(new Request(ENDPOINT, { method: 'GET' }), { ip: '1.1.1.1' });
    expect(response.status).toBe(405);
  });

  it('rejects a missing or foreign Origin', async () => {
    const missing = await handler(request(payload(), { origin: null }), { ip: '1.1.1.2' });
    expect(missing.status).toBe(403);

    const foreign = await handler(request(payload(), { origin: 'https://evil.example' }), {
      ip: '1.1.1.3',
    });
    expect(foreign.status).toBe(403);
  });

  it('rejects a non-JSON content type', async () => {
    const response = await handler(
      request(payload(), { headers: { 'content-type': 'text/plain' } }),
      { ip: '1.1.1.4' },
    );
    expect(response.status).toBe(415);
  });

  it('forwards only the custom provider', async () => {
    const response = await handler(request(payload({ provider: 'openai' })), { ip: '1.1.1.5' });
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: expect.stringContaining('custom provider'),
    });
  });

  it('rejects plaintext HTTP and non-allowlisted hosts', async () => {
    const http = await handler(request(payload({ baseUrl: 'http://opencode.ai/v1' })), {
      ip: '1.1.1.6',
    });
    expect(http.status).toBe(400);

    const host = await handler(request(payload({ baseUrl: 'https://evil.example/v1' })), {
      ip: '1.1.1.7',
    });
    expect(host.status).toBe(400);
    await expect(host.json()).resolves.toMatchObject({
      error: expect.stringContaining('PROXY_ALLOWED_HOSTS'),
    });
  });

  it('streams a successful SSE reply with the bearer key', async () => {
    const encoder = new TextEncoder();
    let seenUrl = '';
    let seenAuth = '';
    let seenSession = '';
    let seenUserAgent = '';

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: URL | string, init?: RequestInit) => {
        seenUrl = String(url);
        const headers = (init?.headers ?? {}) as Record<string, string>;
        seenAuth = headers.Authorization ?? '';
        seenSession = headers['x-opencode-session'] ?? '';
        seenUserAgent = headers['User-Agent'] ?? '';
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"hi"}}]}\n\n'));
              controller.enqueue(encoder.encode('data: [DONE]\n\n'));
              controller.close();
            },
          }),
          { status: 200, headers: { 'content-type': 'text/event-stream' } },
        );
      }),
    );

    const response = await handler(request(payload()), { ip: '1.1.1.8' });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/event-stream');
    expect(seenUrl).toBe(`${BASE_URL}/chat/completions`);
    expect(seenAuth).toBe('Bearer sk-test-key-1234567890');
    expect(seenSession).toMatch(/^fenix-[0-9a-f]{8}$/);
    expect(seenUserAgent).toBe('fenix-reader/0.1');
    await expect(response.text()).resolves.toContain('[DONE]');
  });

  it('sends a stable session id and never derives it per request', async () => {
    const sessions: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: URL | string, init?: RequestInit) => {
        sessions.push(((init?.headers ?? {}) as Record<string, string>)['x-opencode-session'] ?? '');
        return new Response('data: [DONE]\n\n', { status: 200 });
      }),
    );

    await handler(request(payload()), { ip: '1.1.1.12' });
    await handler(request(payload()), { ip: '1.1.1.13' });
    expect(sessions).toHaveLength(2);
    expect(sessions[0]).toBe(sessions[1]);
    expect(sessions[0]).not.toBe('');
  });

  it('passes the upstream error through and redacts the key', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({ error: 'invalid key sk-test-key-1234567890' }),
          { status: 401, headers: { 'content-type': 'application/json' } },
        ),
      ),
    );

    const response = await handler(request(payload()), { ip: '1.1.1.9' });
    const text = await response.text();
    expect(response.status).toBe(401);
    expect(text).not.toContain('sk-test-key-1234567890');
    expect(text).toContain('[redacted]');
  });

  it('refuses a redirected upstream', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 302, headers: { location: 'https://evil.example' } })),
    );

    const response = await handler(request(payload()), { ip: '1.1.1.10' });
    expect(response.status).toBe(502);
  });

  it('accepts an explicit extra origin from PROXY_ALLOWED_ORIGINS', async () => {
    process.env.PROXY_ALLOWED_ORIGINS = 'https://preview.example';
    vi.stubGlobal('fetch', vi.fn(async () => new Response('data: [DONE]\n\n', { status: 200 })));

    const response = await handler(
      request(payload(), { origin: 'https://preview.example', url: ENDPOINT }),
      { ip: '1.1.1.11' },
    );
    expect(response.status).toBe(200);
  });
});
