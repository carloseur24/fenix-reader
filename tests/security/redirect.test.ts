// @vitest-environment node
/**
 * SEC-04 regression: provider transports must not follow redirects.
 *
 * Two local servers: A answers every request with a 302 to B. The client must
 * reject, and B must observe zero requests for every auth header style.
 */
import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonHeaders, providerFetch } from '../../src/lib/byok/http';
import { requireProvider } from '../../src/lib/byok/providers';
import { listModels } from '../../src/lib/byok/models';
import { streamChat } from '../../src/lib/byok/stream';
import { ByokError } from '../../src/lib/byok/errors';

const servers: Server[] = [];

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  return address.port;
}

async function closeAll(): Promise<void> {
  await Promise.all(
    servers.splice(0).map(
      (server) => new Promise<void>((resolve) => server.close(() => resolve())),
    ),
  );
}

afterEach(async () => {
  vi.unstubAllGlobals();
  await closeAll();
});

interface Harness {
  portA: number;
  hitsB: () => number;
  hitsA: () => number;
  headersA: () => Array<Record<string, string | string[] | undefined>>;
}

async function redirectHarness(): Promise<Harness> {
  let hitsB = 0;
  let hitsA = 0;
  const headersA: Array<Record<string, string | string[] | undefined>> = [];

  const b = createServer((_request, response) => {
    hitsB += 1;
    response.end('redirect target should never be reached');
  });
  const portB = await listen(b);

  const a = createServer((request, response) => {
    hitsA += 1;
    headersA.push(request.headers);
    response.writeHead(302, {
      Location: `http://127.0.0.1:${portB}/stolen`,
    });
    response.end();
  });
  const portA = await listen(a);

  return { portA, hitsB: () => hitsB, hitsA: () => hitsA, headersA: () => headersA };
}

async function consume(
  iterator: AsyncGenerator<string, unknown, void>,
): Promise<unknown> {
  try {
    for await (const _delta of iterator) {
      // A redirect must fail before any text is produced.
    }
  } catch (error) {
    return error;
  }
  throw new Error('expected the stream to reject');
}

describe('provider redirect refusal', () => {
  it('does not forward Authorization or x-api-key / x-goog-api-key through a 302', async () => {
    const harness = await redirectHarness();

    for (const id of ['openai', 'anthropic', 'google'] as const) {
      const provider = requireProvider(id);
      const headers = jsonHeaders(provider, 'sk-test-secret');
      const headerNames = Object.keys(headers).map((name) => name.toLowerCase());
      expect(
        headerNames.some((name) =>
          ['authorization', 'x-api-key', 'x-goog-api-key'].includes(name),
        ),
      ).toBe(true);

      const error = await providerFetch(
        `http://127.0.0.1:${harness.portA}/v1/models`,
        { headers },
      ).then(
        () => null,
        (thrown: unknown) => thrown,
      );

      expect(error).not.toBeNull();
    }

    const headers = harness.headersA();
    expect(harness.hitsA()).toBe(3);
    expect(harness.hitsB()).toBe(0);
    expect(headers[0]?.authorization).toBe('Bearer sk-test-secret');
    expect(headers[1]?.['x-api-key']).toBe('sk-test-secret');
    expect(headers[2]?.['x-goog-api-key']).toBe('sk-test-secret');
  });

  it('does not follow a redirect from the streaming client', async () => {
    const harness = await redirectHarness();
    const error = await consume(
      streamChat({
        provider: 'custom',
        model: 'test-model',
        messages: [{ role: 'user', content: 'hi' }],
        apiKey: 'sk-test-secret',
        baseUrl: `http://127.0.0.1:${harness.portA}/v1`,
      }),
    );

    expect(error).toBeInstanceOf(ByokError);
    expect(harness.hitsA()).toBe(1);
    expect(harness.hitsB()).toBe(0);
  });

  it('does not follow a redirect from model discovery', async () => {
    const harness = await redirectHarness();
    const catalog = await listModels('custom', {
      baseUrl: `http://127.0.0.1:${harness.portA}/v1`,
      apiKey: 'sk-test-secret',
      force: true,
    });

    expect(catalog.source).toBe('static');
    expect(harness.hitsA()).toBe(1);
    expect(harness.hitsB()).toBe(0);
  });
});
