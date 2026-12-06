// @vitest-environment node
/**
 * Phase 5/8b regression surface for `proxy/chat-stream.ts` and the platform
 * controls that protect the static preview.
 *
 * The real `POST` handler is imported and driven with Web `Request`/`Response`
 * objects (global in Node 22+). Every upstream is a local HTTP server, so no
 * provider key and no real vendor endpoint is involved.
 *
 * `vi.hoisted` runs before the static imports: the module refuses to load
 * without an explicit loopback `HOST` (an unset value means Astro's `0.0.0.0`
 * default), so the test process declares the safe local mode first.
 */
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.HOST = '127.0.0.1';
  delete process.env.PROXY_HOST;
  delete process.env.PROXY_TOKEN;
  process.env.PROXY_PUBLIC_ORIGIN = 'http://127.0.0.1:4321';
  delete process.env.PROXY_ALLOWED_ORIGINS;
});

// @ts-ignore -- plain ESM preview server; no declaration file is emitted.
import { hasHiddenSegment, isShellPath } from '../../scripts/preview.mjs';
import { assertProxyConfig, POST, resolveConfig } from '../../proxy/chat-stream';

const ORIGIN = 'http://127.0.0.1:4321';
const ENDPOINT = `${ORIGIN}/api/chat`;

const ENV_KEYS = [
  'HOST',
  'PROXY_HOST',
  'PROXY_TOKEN',
  'PROXY_ALLOW_NON_LOOPBACK',
  'PROXY_ALLOWED_HOSTS',
  'PROXY_ALLOW_HTTP',
  'PROXY_TRUST_PROXY',
  'PROXY_PUBLIC_ORIGIN',
  'PROXY_ALLOWED_ORIGINS',
] as const;

const savedEnv = new Map<string, string | undefined>();
for (const key of ENV_KEYS) savedEnv.set(key, process.env[key]);

const servers: Server[] = [];
let clientCounter = 0;

function nextClient(): string {
  clientCounter += 1;
  return `10.${(clientCounter >> 16) & 255}.${(clientCounter >> 8) & 255}.${clientCounter & 255}`;
}

async function listen(
  handler: (request: IncomingMessage, response: ServerResponse) => void,
): Promise<number> {
  const server = createServer(handler);
  server.on('clientError', (_error, socket) => socket.destroy());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('The test server did not bind.');
  return address.port;
}

async function closeAll(): Promise<void> {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections?.();
          server.close(() => resolve());
        }),
    ),
  );
}

beforeEach(() => {
  // The safe local mode, declared explicitly for every case.
  process.env.HOST = '127.0.0.1';
  delete process.env.PROXY_HOST;
  delete process.env.PROXY_TOKEN;
  process.env.PROXY_PUBLIC_ORIGIN = ORIGIN;
  delete process.env.PROXY_ALLOWED_ORIGINS;
  delete process.env.PROXY_ALLOW_NON_LOOPBACK;
  delete process.env.PROXY_ALLOWED_HOSTS;
  delete process.env.PROXY_ALLOW_HTTP;
  delete process.env.PROXY_TRUST_PROXY;
});

afterEach(async () => {
  await closeAll();
  for (const key of ENV_KEYS) {
    const value = savedEnv.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

interface Payload {
  provider: string;
  model?: string;
  body?: unknown;
  apiKey?: string;
  baseUrl?: string;
}

interface RequestOptions {
  headers?: Record<string, string>;
  clientAddress?: string;
  method?: string;
  url?: string;
}

function makeRequest(payload: Payload, options: RequestOptions = {}): Request {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    origin: ORIGIN,
    'sec-fetch-site': 'same-origin',
    ...(options.headers ?? {}),
  };

  const method = options.method ?? 'POST';
  return new Request(options.url ?? ENDPOINT, {
    method,
    headers,
    ...(method === 'GET' || method === 'HEAD'
      ? {}
      : { body: JSON.stringify(payload) }),
  });
}

async function call(payload: Payload, options: RequestOptions = {}): Promise<Response> {
  return POST({
    request: makeRequest(payload, options),
    clientAddress: options.clientAddress ?? nextClient(),
  });
}

async function bodyText(response: Response): Promise<string> {
  return response.text();
}

function okStream(response: ServerResponse, text = 'data: [DONE]\n\n'): void {
  response.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
  });
  response.end(text);
}

describe('provider lookup', () => {
  it('returns 400 for __proto__, constructor and other prototype keys', async () => {
    for (const provider of [
      '__proto__',
      'constructor',
      'prototype',
      'toString',
      'hasOwnProperty',
    ]) {
      const response = await call({ provider, model: 'm', body: {} });
      expect(response.status, provider).toBe(400);
      expect(await bodyText(response), provider).toContain('Unknown provider');
    }
  });
});

describe('upstream address policy', () => {
  it('blocks a custom endpoint on loopback even when it is allowlisted', async () => {
    let hits = 0;
    const port = await listen((_request, response) => {
      hits += 1;
      okStream(response);
    });

    process.env.PROXY_ALLOWED_HOSTS = '127.0.0.1';
    const response = await call({
      provider: 'custom',
      model: 'm',
      baseUrl: `https://127.0.0.1:${port}`,
      body: {},
    });

    expect(response.status).toBe(400);
    expect(await bodyText(response)).toMatch(/blocked address/);
    expect(hits).toBe(0);
  });

  it('blocks the cloud metadata address', async () => {
    process.env.PROXY_ALLOWED_HOSTS = '169.254.169.254';
    const response = await call({
      provider: 'custom',
      model: 'm',
      baseUrl: 'https://169.254.169.254/latest/meta-data/',
      body: {},
    });

    expect(response.status).toBe(400);
    expect(await bodyText(response)).toMatch(/169\.254\.169\.254/);
  });

  it('blocks decimal, hex, octal, short and IPv6-mapped loopback forms', async () => {
    process.env.PROXY_ALLOWED_HOSTS = [
      '127.0.0.1',
      '127.1',
      '2130706433',
      '0x7f000001',
      '0177.0.0.1',
      '0.0.0.0',
      '::ffff:7f00:1',
      '::ffff:127.0.0.1',
      '::1',
    ].join(',');

    const forms = [
      '127.1',
      '2130706433',
      '0x7f000001',
      '0177.0.0.1',
      '0.0.0.0',
      '[::ffff:127.0.0.1]',
      '[::1]',
    ];

    for (const form of forms) {
      const response = await call({
        provider: 'custom',
        model: 'm',
        baseUrl: `https://${form}/v1`,
        body: {},
      });
      const text = await bodyText(response);
      expect(response.status, `${form}: ${text}`).toBe(400);
      expect(text, form).toMatch(/blocked address/i);
    }
  });
});

describe('CSRF and method gate', () => {
  it('rejects text/plain without touching the upstream', async () => {
    let hits = 0;
    const port = await listen((_request, response) => {
      hits += 1;
      okStream(response);
    });

    const response = await call(
      {
        provider: 'ollama',
        model: 'm',
        baseUrl: `http://127.0.0.1:${port}`,
        body: {},
      },
      { headers: { 'content-type': 'text/plain' } },
    );

    expect(response.status).toBe(415);
    expect(hits).toBe(0);
  });

  it('rejects a cross-origin request', async () => {
    const response = await call(
      { provider: 'ollama', model: 'm', baseUrl: 'http://127.0.0.1:1', body: {} },
      { headers: { origin: 'https://evil.example' } },
    );
    expect(response.status).toBe(403);
  });

  it('rejects Sec-Fetch-Site: cross-site and a missing Origin', async () => {
    const crossSite = await call(
      { provider: 'ollama', model: 'm', baseUrl: 'http://127.0.0.1:1', body: {} },
      { headers: { 'sec-fetch-site': 'cross-site' } },
    );
    expect(crossSite.status).toBe(403);

    const noOrigin = await call(
      { provider: 'ollama', model: 'm', baseUrl: 'http://127.0.0.1:1', body: {} },
      { headers: { origin: '' } },
    );
    expect(noOrigin.status).toBe(403);
  });

  it('rejects GET and OPTIONS with 405', async () => {
    for (const method of ['GET', 'OPTIONS']) {
      const response = await call(
        { provider: 'ollama', model: 'm', body: {} },
        { method },
      );
      expect(response.status, method).toBe(405);
      expect(response.headers.get('allow')).toBe('POST');
      expect(response.headers.get('cache-control')).toBe('no-store');
    }
  });
});

describe('origin gate', () => {
  it('does not trust an origin derived from the request URL/Host', async () => {
    process.env.PROXY_PUBLIC_ORIGIN = 'https://reader.example';
    // The old check compared Origin with request.url, so this pair passed. The
    // request URL is Host-derived in a standalone Node server (DNS rebinding).
    const response = await call(
      { provider: '__proto__', model: 'm', body: {} },
      {
        url: 'https://evil.example/api/chat',
        headers: { origin: 'https://evil.example' },
      },
    );
    expect(response.status).toBe(403);
  });

  it('accepts only configured origins, independent of the request URL', async () => {
    process.env.PROXY_PUBLIC_ORIGIN = 'https://reader.example';

    const allowed = await call(
      { provider: '__proto__', model: 'm', body: {} },
      {
        url: 'http://127.0.0.1:4321/api/chat',
        headers: { origin: 'https://reader.example' },
      },
    );
    expect(allowed.status).toBe(400);

    const lookalike = await call(
      { provider: '__proto__', model: 'm', body: {} },
      { headers: { origin: 'https://reader.example.evil' } },
    );
    expect(lookalike.status).toBe(403);
  });

  it('supports a comma-separated origin allowlist', async () => {
    delete process.env.PROXY_PUBLIC_ORIGIN;
    process.env.PROXY_ALLOWED_ORIGINS = 'https://one.example, https://two.example';

    const response = await call(
      { provider: '__proto__', model: 'm', body: {} },
      { headers: { origin: 'https://two.example' } },
    );
    expect(response.status).toBe(400);
  });

  it('refuses to serve when no origin is configured', async () => {
    delete process.env.PROXY_PUBLIC_ORIGIN;
    delete process.env.PROXY_ALLOWED_ORIGINS;

    const response = await call({ provider: '__proto__', model: 'm', body: {} });
    expect(response.status).toBe(503);
    expect(await bodyText(response)).toMatch(/PROXY_PUBLIC_ORIGIN/);
  });
});

describe('redirects', () => {
  it('does not follow a 302 to a second origin', async () => {
    let targetHits = 0;
    const targetPort = await listen((_request, response) => {
      targetHits += 1;
      okStream(response, 'stolen');
    });

    let sourceHits = 0;
    const sourcePort = await listen((_request, response) => {
      sourceHits += 1;
      response.writeHead(302, {
        location: `http://127.0.0.1:${targetPort}/stolen`,
      });
      response.end();
    });

    const response = await call({
      provider: 'ollama',
      model: 'm',
      baseUrl: `http://127.0.0.1:${sourcePort}`,
      body: {},
    });

    expect(response.status).toBe(502);
    expect(await bodyText(response)).toContain('does not follow redirects');
    expect(sourceHits).toBe(1);
    expect(targetHits).toBe(0);
  });
});

describe('limits', () => {
  it('rate-limits 10 requests per minute from one client', async () => {
    const port = await listen((_request, response) => okStream(response));
    const clientAddress = '10.90.0.2';

    const responses = await Promise.all(
      Array.from({ length: 30 }, () =>
        call(
          {
            provider: 'ollama',
            model: 'm',
            baseUrl: `http://127.0.0.1:${port}`,
            body: {},
          },
          { clientAddress },
        ),
      ),
    );

    const statuses = responses.map((response) => response.status);
    const allowed = statuses.filter((status) => status === 200).length;
    const limited = statuses.filter((status) => status === 429).length;

    expect(allowed).toBe(10);
    expect(limited).toBe(20);
  });

  it('keys the limiter on x-forwarded-for when PROXY_TRUST_PROXY is enabled', async () => {
    process.env.PROXY_TRUST_PROXY = 'true';
    const port = await listen((_request, response) => okStream(response));
    const adapterAddress = '10.92.0.1';
    const forwardedFor = '203.0.113.77';

    const responses = await Promise.all(
      Array.from({ length: 11 }, () =>
        call(
          { provider: 'ollama', model: 'm', baseUrl: `http://127.0.0.1:${port}`, body: {} },
          { clientAddress: adapterAddress, headers: { 'x-forwarded-for': forwardedFor } },
        ),
      ),
    );
    const statuses = responses.map((response) => response.status);
    expect(statuses.filter((status) => status === 200)).toHaveLength(10);
    expect(statuses.filter((status) => status === 429)).toHaveLength(1);

    // A different forwarded client gets its own bucket, even though every
    // request reaches Node from the same proxy address.
    const otherClient = await call(
      { provider: 'ollama', model: 'm', baseUrl: `http://127.0.0.1:${port}`, body: {} },
      { clientAddress: adapterAddress, headers: { 'x-forwarded-for': '203.0.113.78' } },
    );
    expect(otherClient.status).toBe(200);
  });

  it('ignores x-forwarded-for unless PROXY_TRUST_PROXY is enabled', async () => {
    const port = await listen((_request, response) => okStream(response));
    const adapterAddress = '10.92.0.2';

    const responses = await Promise.all(
      Array.from({ length: 11 }, (_, index) =>
        call(
          { provider: 'ollama', model: 'm', baseUrl: `http://127.0.0.1:${port}`, body: {} },
          {
            clientAddress: adapterAddress,
            headers: { 'x-forwarded-for': `198.51.100.${index + 10}` },
          },
        ),
      ),
    );
    const statuses = responses.map((response) => response.status);
    expect(statuses.filter((status) => status === 200)).toHaveLength(10);
    expect(statuses.filter((status) => status === 429)).toHaveLength(1);
  });

  it('does not let cross-origin traffic exhaust the same-origin bucket', async () => {
    const clientAddress = '10.91.0.7';
    const payload = { provider: '__proto__', model: 'm', body: {} };

    for (let index = 0; index < 15; index += 1) {
      const response = await call(payload, {
        clientAddress,
        headers: { origin: 'https://evil.example' },
      });
      expect(response.status, `cross-origin attempt ${index}`).toBe(403);
    }

    // The bucket is untouched: this reaches the provider guard (400), not 429.
    const sameOrigin = await call(payload, { clientAddress });
    expect(sameOrigin.status).toBe(400);
  });

  it('does not count unauthenticated requests against the bucket', async () => {
    const token = 'a'.repeat(32);
    process.env.PROXY_TOKEN = token;
    const clientAddress = '10.91.0.8';
    const payload = { provider: '__proto__', model: 'm', body: {} };

    for (let index = 0; index < 15; index += 1) {
      const response = await call(payload, { clientAddress });
      expect(response.status, `unauthenticated attempt ${index}`).toBe(401);
    }

    const authorized = await call(payload, {
      clientAddress,
      headers: { 'x-proxy-token': token },
    });
    expect(authorized.status).toBe(400);
  });

  it('truncates a 16 MiB error body to 8 KiB and redacts keys', async () => {
    const payload = `sk-live1234567890 ${'a'.repeat(16 * 1024 * 1024)}`;
    const port = await listen((_request, response) => {
      response.on('error', () => undefined);
      response.writeHead(500, { 'content-type': 'text/plain' });
      response.end(payload);
    });

    const response = await call({
      provider: 'ollama',
      model: 'm',
      baseUrl: `http://127.0.0.1:${port}`,
      body: {},
    });

    expect(response.status).toBe(500);
    const text = await bodyText(response);
    expect(text.length).toBeLessThanOrEqual(8 * 1024);
    expect(text).not.toContain('sk-live1234567890');
    expect(text).toContain('[redacted]');
  });

  it('caps a chunked request body at 2 MiB while reading', async () => {
    const chunk = new Uint8Array(512 * 1024).fill(0x78);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let index = 0; index < 5; index += 1) controller.enqueue(chunk);
        controller.close();
      },
    });

    const request = new Request(ENDPOINT, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: ORIGIN,
        'sec-fetch-site': 'same-origin',
      },
      body: stream,
      duplex: 'half',
    } as RequestInit & { duplex: 'half' });

    const response = await POST({ request, clientAddress: nextClient() });
    expect(response.status).toBe(413);
  });

  it('decodes a compressed success stream and forwards identity bytes', async () => {
    const compressed = gzipSync(Buffer.from('data: {"delta":"hi"}\n\ndata: [DONE]\n\n'));
    const port = await listen((_request, response) => {
      response.writeHead(200, {
        'content-type': 'text/event-stream',
        'content-encoding': 'gzip',
      });
      response.end(compressed);
    });

    const response = await call({
      provider: 'ollama',
      model: 'm',
      baseUrl: `http://127.0.0.1:${port}`,
      body: {},
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('content-encoding')).toBeNull();
    expect(await bodyText(response)).toContain('data: [DONE]');
  });

  it(
    'caps a 40 MiB gzip stream at 32 MiB of decompressed bytes',
    async () => {
      // Highly compressible, so the compressed body is small and the 32 MiB
      // limit can only be enforced after inflation.
      const inflated = Buffer.alloc(40 * 1024 * 1024, 0x61);
      const compressed = gzipSync(inflated);
      expect(compressed.byteLength).toBeLessThan(1024 * 1024);

      const port = await listen((_request, response) => {
        response.writeHead(200, {
          'content-type': 'text/event-stream',
          'content-encoding': 'gzip',
        });
        response.end(compressed);
      });

      const response = await call({
        provider: 'ollama',
        model: 'm',
        baseUrl: `http://127.0.0.1:${port}`,
        body: {},
      });

      expect(response.status).toBe(200);
      await expect(bodyText(response)).rejects.toThrow(/32 MiB/);
    },
    60_000,
  );

  it('rejects a Content-Encoding it cannot bound', async () => {
    const port = await listen((_request, response) => {
      response.writeHead(200, {
        'content-type': 'text/event-stream',
        'content-encoding': 'compress',
      });
      response.end('opaque');
    });

    const response = await call({
      provider: 'ollama',
      model: 'm',
      baseUrl: `http://127.0.0.1:${port}`,
      body: {},
    });

    expect(response.status).toBe(502);
    expect(await bodyText(response)).toMatch(/unsupported Content-Encoding/);
  });
});

describe('bind configuration', () => {
  it('treats an unset bind as 0.0.0.0 and refuses without a token', () => {
    const unset = resolveConfig({});
    expect(unset.host).toBe('0.0.0.0');
    expect(() => assertProxyConfig(unset)).toThrow(/PROXY_TOKEN/);
    expect(() => assertProxyConfig(resolveConfig({}))).toThrow(/HOST=127\.0\.0\.1/);
    expect(() => assertProxyConfig(resolveConfig({ HOST: '0.0.0.0' }))).toThrow(
      /PROXY_TOKEN/,
    );
    // The explicit opt-in is not a substitute for the token...
    expect(() =>
      assertProxyConfig(resolveConfig({ PROXY_ALLOW_NON_LOOPBACK: 'true' })),
    ).toThrow(/PROXY_TOKEN/);
    // ...but with a token it is accepted (the token, not the flag, is the gate).
    expect(() =>
      assertProxyConfig(
        resolveConfig({
          PROXY_HOST: '0.0.0.0',
          PROXY_TOKEN: 'a'.repeat(32),
          PROXY_ALLOW_NON_LOOPBACK: 'true',
        }),
      ),
    ).not.toThrow();

    expect(() => assertProxyConfig(resolveConfig({ HOST: '127.0.0.1' }))).not.toThrow();
  });

  it('does not let PROXY_HOST=127.0.0.1 mask an unset or empty HOST', () => {
    // The Phase 8b harness case: Astro binds every interface when HOST is
    // absent, so a loopback PROXY_HOST declaration must not skip the token.
    for (const env of [
      { PROXY_HOST: '127.0.0.1' },
      { PROXY_HOST: '127.0.0.1', HOST: '' },
      { PROXY_HOST: '127.0.0.1', HOST: '   ' },
      { PROXY_HOST: 'localhost' },
    ]) {
      const config = resolveConfig(env);
      expect(config.host, JSON.stringify(env)).toBe('0.0.0.0');
      expect(() => assertProxyConfig(config), JSON.stringify(env)).toThrow(/PROXY_TOKEN/);
    }

    // Both declarations loopback: the no-token local mode stays available.
    expect(() =>
      assertProxyConfig(resolveConfig({ HOST: '127.0.0.1', PROXY_HOST: '127.0.0.1' })),
    ).not.toThrow();
  });

  it('refuses a non-loopback bind without a token', () => {
    expect(() => assertProxyConfig(resolveConfig({ PROXY_HOST: '0.0.0.0' }))).toThrow(
      /PROXY_TOKEN/,
    );
    expect(() =>
      assertProxyConfig(resolveConfig({ PROXY_HOST: '0.0.0.0', PROXY_TOKEN: 'short' })),
    ).toThrow(/at least/);
    expect(() =>
      assertProxyConfig(
        resolveConfig({ PROXY_HOST: '0.0.0.0', PROXY_TOKEN: 'a'.repeat(32) }),
      ),
    ).not.toThrow();
    // HOST is the real bind: a loopback PROXY_HOST cannot authorize a
    // non-loopback HOST, while a non-loopback PROXY_HOST still blocks.
    expect(() =>
      assertProxyConfig(resolveConfig({ HOST: '0.0.0.0', PROXY_HOST: '127.0.0.1' })),
    ).toThrow(/PROXY_TOKEN/);
    expect(() =>
      assertProxyConfig(resolveConfig({ HOST: '127.0.0.1', PROXY_HOST: '0.0.0.0' })),
    ).toThrow(/PROXY_TOKEN/);
  });

  it('returns 503 instead of serving when the runtime config is unsafe', async () => {
    process.env.PROXY_HOST = '0.0.0.0';
    delete process.env.PROXY_TOKEN;

    const response = await call({ provider: 'ollama', model: 'm', body: {} });
    expect(response.status).toBe(503);
  });

  it('returns 503 when PROXY_HOST=127.0.0.1 masks an unset HOST', async () => {
    process.env.PROXY_HOST = '127.0.0.1';
    delete process.env.HOST;
    delete process.env.PROXY_TOKEN;

    const response = await call({ provider: 'ollama', model: 'm', body: {} });
    expect(response.status).toBe(503);
  });

  it('refuses a real HOST=0.0.0.0 bind with no token', async () => {
    process.env.HOST = '0.0.0.0';
    delete process.env.PROXY_HOST;
    delete process.env.PROXY_TOKEN;

    const response = await call({ provider: 'ollama', model: 'm', body: {} });
    expect(response.status).toBe(503);
    expect(await bodyText(response)).toContain('misconfigured');
  });

  it('serves the loopback no-token local mode', async () => {
    process.env.HOST = '127.0.0.1';
    delete process.env.PROXY_TOKEN;

    // Passing the bind/auth/origin gates reaches the provider guard.
    const response = await call({ provider: '__proto__', model: 'm', body: {} });
    expect(response.status).toBe(400);
  });

  it('enforces PROXY_TOKEN when a token is configured', async () => {
    const token = 'a'.repeat(32);
    process.env.PROXY_HOST = '0.0.0.0';
    process.env.PROXY_TOKEN = token;

    const payload = { provider: '__proto__', model: 'm', body: {} };
    expect((await call(payload)).status).toBe(401);
    expect(
      (await call(payload, { headers: { 'x-proxy-token': 'b'.repeat(32) } })).status,
    ).toBe(401);
    // Auth passes, then the prototype guard rejects the provider.
    expect((await call(payload, { headers: { 'x-proxy-token': token } })).status).toBe(400);
    expect(
      (await call(payload, { headers: { authorization: `Bearer ${token}` } })).status,
    ).toBe(400);
  });
});

describe('platform hardening artifacts', () => {
  const readRepoFile = (relative: string): string =>
    readFileSync(new URL(`../../${relative}`, import.meta.url), 'utf8');

  it('routes preview:astro through the hardened preview server', () => {
    const pkg = JSON.parse(readRepoFile('package.json')) as {
      scripts?: Record<string, string>;
    };
    expect(pkg.scripts?.['preview:astro']).toBe('node scripts/preview.mjs');
    expect(pkg.scripts?.['preview']).toBe('node scripts/preview.mjs');
    expect(pkg.scripts?.['preview:astro']).not.toContain('astro preview');
  });

  it('has no astro passthrough and documents that astro preview is unsupported', () => {
    const pkg = JSON.parse(readRepoFile('package.json')) as {
      scripts?: Record<string, string>;
    };
    // `npm run astro -- preview` was the documented bypass; no script may
    // re-expose the CLI's raw preview server.
    expect(pkg.scripts?.astro).toBeUndefined();
    expect(pkg.scripts?.['test:security']).toBe('vitest run tests/security');

    const readme = readRepoFile('README.md');
    expect(readme).toMatch(/astro preview[^\n]*unsupported/i);
    expect(readme).toContain('npm run preview');

    // The security suite is part of the default run and the CI gate.
    expect(readRepoFile('vitest.config.ts')).toContain('tests/security/**/*.test.ts');
    expect(readRepoFile('.github/workflows/ci.yml')).toContain('npm run test:security');
  });

  it('allows root .well-known but denies every other dotfile path', () => {
    for (const probe of [
      '/.htaccess',
      '/.env',
      '/.env.local',
      '/.git/config',
      '/read/.htaccess',
      '/.well-known/.env',
      '/.well-known/../.env',
    ]) {
      expect(hasHiddenSegment(probe), probe).toBe(true);
    }
    expect(hasHiddenSegment('/.well-known/acme-challenge/token')).toBe(false);
    expect(hasHiddenSegment('/.well-known')).toBe(false);
  });

  it('treats /read/offlineX as a book id, not as the shell asset directory', () => {
    expect(isShellPath('/read/offline')).toBe(true);
    expect(isShellPath('/read/offline/index.html')).toBe(true);
    expect(isShellPath('/read/offlineX')).toBe(false);
    expect(isShellPath('/read/offlineX/chapter')).toBe(false);
    expect(isShellPath('/read/abc')).toBe(false);
  });

  it('denies env, git and other dotfiles in .htaccess and keeps HSTS opt-in', () => {
    const htaccess = readRepoFile('public/.htaccess');

    // The rewrite is the primary control: it sees intermediate directories too.
    expect(htaccess).toMatch(/RewriteRule\s+"\(\^\|\/\)\\\./);
    // `.well-known` stays reachable for ACME.
    expect(htaccess).toContain('well-known');
    // Dotfiles are denied even without mod_rewrite.
    expect(htaccess).toMatch(/<FilesMatch "\^\\\./);

    const hstsLines = htaccess
      .split('\n')
      .filter((line) => line.includes('Strict-Transport-Security'));
    expect(hstsLines.length).toBeGreaterThan(0);
    for (const line of hstsLines) {
      expect(line.trim().startsWith('#'), `HSTS must stay commented: ${line}`).toBe(true);
    }
  });
});

describe('happy path', () => {
  it('streams a loopback ollama response with no-store', async () => {
    let receivedContentType: string | null = null;
    const port = await listen((request, response) => {
      receivedContentType = request.headers['content-type'] ?? null;
      okStream(response, 'data: {"delta":"hi"}\n\ndata: [DONE]\n\n');
    });

    const response = await call({
      provider: 'ollama',
      model: 'llama3.2',
      baseUrl: `http://127.0.0.1:${port}`,
      body: { model: 'llama3.2', messages: [], stream: true },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await bodyText(response)).toContain('data: [DONE]');
    expect(receivedContentType).toBe('application/json');
  });
});
