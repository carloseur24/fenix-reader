// @vitest-environment node
/**
 * SEC-21 / SEC-27 / SEC-11 regression surface.
 *
 * URL policy, model-discovery caps, and body-read caps are tested against the
 * exported production helpers. The model discovery test stubs the network but
 * exercises the real parser and cache boundary; no browser or IndexedDB is
 * required because the key is passed explicitly.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readBodyCapped, readErrorBody, MAX_MODELS_BODY } from '../../src/lib/byok/http';
import {
  chatUrl,
  isSafeModelId,
  MAX_DISCOVERED_MODELS,
  modelsUrl,
  requireProvider,
  validateBaseUrl,
} from '../../src/lib/byok/providers';
import { listModels } from '../../src/lib/byok/models';
import { streamChat } from '../../src/lib/byok/stream';

afterEach(() => {
  vi.unstubAllGlobals();
});

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

describe('base URL policy', () => {
  const openai = requireProvider('openai');
  const ollama = requireProvider('ollama');
  const custom = requireProvider('custom');

  it('rejects userinfo, controls, Unicode hosts and non-loopback http', () => {
    for (const raw of [
      'https://user:pass@api.openai.com/v1',
      'https://api.openai.com/v1\u0001',
      'https://exämple.com/v1',
      'https://xn--bcher-kva.example/v1',
    ]) {
      const check = validateBaseUrl(openai, raw, { securePage: true });
      if (raw.includes('xn--')) {
        // Punycode itself is ASCII and valid; only the unconfirmed host fails.
        expect(check.host).toBe('xn--bcher-kva.example');
        expect(check.needsConfirmation).toBe(true);
      } else {
        expect(check.ok).toBe(false);
      }
    }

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

  it('requires confirmation when a built-in host differs from its default', () => {
    const unconfirmed = validateBaseUrl(openai, 'https://gateway.example/v1');
    expect(unconfirmed.ok).toBe(false);
    expect(unconfirmed.needsConfirmation).toBe(true);
    expect(unconfirmed.host).toBe('gateway.example');

    const confirmed = validateBaseUrl(openai, 'https://gateway.example/v1', {
      confirmedHost: 'gateway.example',
    });
    expect(confirmed.ok).toBe(true);
  });

  it('keeps custom and Ollama overrides usable without a host confirmation', () => {
    const customCheck = validateBaseUrl(custom, 'https://vllm.example/v1');
    expect(customCheck.ok).toBe(true);
    expect(customCheck.needsConfirmation).toBe(false);

    const ollamaCheck = validateBaseUrl(ollama, 'http://192.168.1.20:11434');
    expect(ollamaCheck.ok).toBe(true);
  });

  it('does not fetch or expose a key to an unconfirmed built-in host', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const catalog = await listModels('openai', {
      baseUrl: 'https://gateway.example/v1',
      apiKey: 'sk-test',
      force: true,
    });

    expect(catalog.source).toBe('static');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses to build a streaming request for an unconfirmed built-in host', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const iterator = streamChat({
      provider: 'openai',
      model: 'gpt-4.1-mini',
      messages: [{ role: 'user', content: 'hi' }],
      apiKey: 'sk-test',
      baseUrl: 'https://gateway.example/v1',
    });

    await expect(iterator.next()).rejects.toMatchObject({ kind: 'config' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('builds URLs with new URL and keeps the path under the base', () => {
    const google = requireProvider('google');
    expect(modelsUrl(custom, 'https://vllm.example/v1')).toBe(
      'https://vllm.example/v1/models',
    );
    expect(() =>
      chatUrl(google, '../../../v1beta/files', 'https://vllm.example/v1', {
        confirmedHost: 'vllm.example',
      }),
    ).toThrow(/escaped its base path/i);
  });
});

describe('model id validation', () => {
  it('rejects traversal, absolute, empty, prototype and overlong ids', () => {
    for (const id of [
      '..',
      '../escape',
      '../../v1beta/files',
      '/etc/passwd',
      'a//b',
      'a/../b',
      '__proto__',
      'constructor',
      'x'.repeat(201),
      '',
    ]) {
      expect(isSafeModelId(id)).toBe(false);
    }
    expect(isSafeModelId('gpt-4.1-mini')).toBe(true);
    expect(isSafeModelId('tunedModels/my-model')).toBe(true);
  });
});

describe('model discovery caps', () => {
  it('returns at most 500 ids from a 20,000-model list', async () => {
    const ids = Array.from({ length: 20_000 }, (_, index) => `model-${index}`);
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        jsonResponse({ data: ids.map((id) => ({ id })) }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const catalog = await listModels('custom', {
      baseUrl: 'https://models.example/v1',
      apiKey: 'sk-test',
      force: true,
    });

    expect(catalog.source).toBe('discovery');
    expect(catalog.models).toHaveLength(MAX_DISCOVERED_MODELS);
    expect(catalog.models).toEqual(ids.slice(0, MAX_DISCOVERED_MODELS));
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ redirect: 'error' });
  });

  it('drops __proto__, traversal ids and overlong ids without polluting prototypes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({
          data: [
            { id: '__proto__' },
            { id: '../../v1beta/files' },
            { id: '/etc/passwd' },
            { id: 'safe-model' },
          ],
        }),
      ),
    );

    const catalog = await listModels('custom', {
      baseUrl: 'https://models.example/v1',
      apiKey: 'sk-test',
      force: true,
    });

    expect(catalog.models).toEqual(['safe-model']);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.prototype).not.toHaveProperty('polluted');
  });

  it('stops reading a model body at 1 MiB', async () => {
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulled >= 20) {
          controller.close();
          return;
        }
        pulled += 1;
        controller.enqueue(new Uint8Array(64 * 1_024));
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

    const catalog = await listModels('custom', {
      baseUrl: 'https://models.example/v1',
      apiKey: 'sk-test',
      force: true,
    });

    expect(catalog.source).toBe('static');
    expect(pulled * 64 * 1_024).toBeLessThanOrEqual(MAX_MODELS_BODY + 2 * 64 * 1_024);
  });
});

describe('bounded body reads', () => {
  it('reads only the cap plus one chunk and reports tooLarge', async () => {
    let pulled = 0;
    const response = new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          pulled += 1;
          controller.enqueue(new Uint8Array(16 * 1_024));
        },
      }),
    );

    const body = await readBodyCapped(response, 8_192);
    expect(body.tooLarge).toBe(true);
    expect(body.text.length).toBeLessThanOrEqual(8_192);
    expect(pulled).toBeLessThanOrEqual(2);
  });

  it('bounds error bodies at 8 KiB while reading', async () => {
    let pulled = 0;
    const response = new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          pulled += 1;
          controller.enqueue(new Uint8Array(32 * 1_024));
        },
      }),
      { status: 500 },
    );

    const text = await readErrorBody(response);
    expect(text.length).toBeLessThanOrEqual(8_192);
    expect(pulled).toBeLessThanOrEqual(2);
  });
});
