/**
 * URL intake and the validating fetch. Every remote byte path is exercised
 * with a mocked `fetch`: no test touches the network.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CoverError } from '../../src/lib/cover/errors';
import { fetchCoverBlob, parseCoverUrl } from '../../src/lib/cover/url';
import { MAX_COVER_SOURCE_BYTES } from '../../src/lib/cover/types';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
const GARBAGE = new Uint8Array([0x00, 0x01, 0x02, 0x03]);

function codeOf(run: () => unknown): string | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    expect(error).toBeInstanceOf(CoverError);
    return (error as CoverError).code;
  }
}

async function rejectionCode(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    expect(error).toBeInstanceOf(CoverError);
    return (error as CoverError).code;
  }
}

function fakeResponse(
  body: Uint8Array<ArrayBuffer>,
  init: { status?: number; contentLength?: number; type?: string } = {},
): Response {
  const status = init.status ?? 200;
  const headers = new Headers();
  if (init.type) headers.set('content-type', init.type);
  if (init.contentLength !== undefined) headers.set('content-length', String(init.contentLength));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers,
    blob: async () => new Blob([body], { type: init.type ?? '' }),
  } as unknown as Response;
}

function stubFetch(handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) {
  const mock = vi.fn(handler);
  vi.stubGlobal('fetch', mock);
  return mock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('parseCoverUrl', () => {
  it('trims and accepts http/https URLs', () => {
    expect(parseCoverUrl('  https://example.com/a.jpg  ', false).href).toBe(
      'https://example.com/a.jpg',
    );
    expect(parseCoverUrl('http://example.com/a.jpg', false).protocol).toBe('http:');
  });

  it('rejects an empty value', () => {
    expect(codeOf(() => parseCoverUrl('', false))).toBe('url-empty');
    expect(codeOf(() => parseCoverUrl('   \n\t ', false))).toBe('url-empty');
  });

  it('rejects values that are not absolute URLs', () => {
    expect(codeOf(() => parseCoverUrl('example.com/a.jpg', false))).toBe('url-invalid');
    expect(codeOf(() => parseCoverUrl('https://', false))).toBe('url-invalid');
    expect(codeOf(() => parseCoverUrl('http://exa mple.com/a.jpg', false))).toBe('url-invalid');
  });

  it('allows only http and https schemes', () => {
    for (const raw of [
      'javascript:alert(1)',
      'data:image/png;base64,AAAA',
      'file:///etc/passwd',
      'ftp://example.com/a.jpg',
      'blob:https://example.com/123',
    ]) {
      expect(codeOf(() => parseCoverUrl(raw, false))).toBe('url-scheme');
    }
  });

  it('refuses embedded credentials', () => {
    expect(codeOf(() => parseCoverUrl('https://user:pass@example.com/a.jpg', false))).toBe(
      'url-credentials',
    );
    expect(codeOf(() => parseCoverUrl('https://user@example.com/a.jpg', false))).toBe(
      'url-credentials',
    );
  });

  it('refuses http on a secure page but keeps https', () => {
    expect(codeOf(() => parseCoverUrl('http://example.com/a.jpg', true))).toBe('url-insecure');
    expect(parseCoverUrl('https://example.com/a.jpg', true).protocol).toBe('https:');
  });
});

describe('fetchCoverBlob', () => {
  it('fetches with the privacy options and returns a sniffed raster blob', async () => {
    const mock = stubFetch(async () => fakeResponse(PNG, { type: 'text/html' }));
    const blob = await fetchCoverBlob(new URL('https://example.test/a.jpg'));

    expect(blob.type).toBe('image/png');
    expect(blob.size).toBe(PNG.length);
    expect(mock).toHaveBeenCalledWith(
      'https://example.test/a.jpg',
      expect.objectContaining({
        mode: 'cors',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'follow',
      }),
    );
  });

  it('maps a network rejection to fetch-network', async () => {
    stubFetch(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(rejectionCode(fetchCoverBlob(new URL('https://example.test/a.jpg')))).resolves.toBe(
      'fetch-network',
    );
  });

  it('maps a non-2xx response to fetch-status', async () => {
    stubFetch(async () => fakeResponse(GARBAGE, { status: 404 }));
    await expect(rejectionCode(fetchCoverBlob(new URL('https://example.test/a.jpg')))).resolves.toBe(
      'fetch-status',
    );
  });

  it('refuses an oversized Content-Length before reading the body', async () => {
    let blobRead = false;
    const mock = vi.fn(async () => {
      const response = fakeResponse(JPEG, { contentLength: MAX_COVER_SOURCE_BYTES + 1 });
      return Object.assign(response, {
        blob: async () => {
          blobRead = true;
          return new Blob([JPEG]);
        },
      });
    });
    vi.stubGlobal('fetch', mock);

    await expect(rejectionCode(fetchCoverBlob(new URL('https://example.test/a.jpg')))).resolves.toBe(
      'source-too-large',
    );
    expect(blobRead).toBe(false);
  });

  it('refuses an oversized body when Content-Length is absent or lies', async () => {
    stubFetch(async () =>
      ({
        ok: true,
        status: 200,
        headers: new Headers(),
        blob: async () => ({ size: MAX_COVER_SOURCE_BYTES + 1 }),
      }) as unknown as Response,
    );

    await expect(rejectionCode(fetchCoverBlob(new URL('https://example.test/a.jpg')))).resolves.toBe(
      'source-too-large',
    );
  });

  it('refuses SVG even when the server claims an image type', async () => {
    stubFetch(async () => fakeResponse(Uint8Array.from(SVG), { type: 'image/svg+xml' }));
    await expect(rejectionCode(fetchCoverBlob(new URL('https://example.test/a.svg')))).resolves.toBe(
      'svg',
    );
  });

  it('refuses unknown bytes even when the server claims an image type', async () => {
    stubFetch(async () => fakeResponse(GARBAGE, { type: 'image/jpeg' }));
    await expect(rejectionCode(fetchCoverBlob(new URL('https://example.test/a.jpg')))).resolves.toBe(
      'not-image',
    );
  });

  it('maps its own timeout to fetch-timeout', async () => {
    stubFetch(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
            once: true,
          });
        }),
    );

    await expect(
      rejectionCode(fetchCoverBlob(new URL('https://example.test/a.jpg'), { timeoutMs: 5 })),
    ).resolves.toBe('fetch-timeout');
  });

  it('rethrows an external abort instead of mapping it to a CoverError', async () => {
    stubFetch(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
            once: true,
          });
        }),
    );

    const controller = new AbortController();
    const pending = fetchCoverBlob(new URL('https://example.test/a.jpg'), {
      signal: controller.signal,
    });
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});
