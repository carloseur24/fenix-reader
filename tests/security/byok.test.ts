// @vitest-environment happy-dom
/**
 * Phase 8b Cluster D regressions for the BYOK surface.
 *
 *   R-07  a tab that stays open through another tab's delete must not keep
 *         decrypting with the shredded device key;
 *   R-08  a `?key=…` base URL is rejected and never persisted in plaintext;
 *   R-18  a manually typed model id is revalidated at `chatUrl()` time;
 *   R-19  replacement rotates the device key and clears endpoint trust.
 *
 * R-19 has its IndexedDB assertions in `tests/unit/keys.test.ts`; this file
 * keeps the cross-tab and URL regressions next to the other security probes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clear, get, put } from '../../src/lib/db';
import { DEFAULT_PREFS, loadPrefs, savePrefs } from '../../src/lib/byok/prefs';
import {
  chatUrl,
  isSafeModelId,
  requireProvider,
  validateBaseUrl,
} from '../../src/lib/byok/providers';
import { keySetting, PREFS_SETTING } from '../../src/lib/byok/storage';
import { streamChat } from '../../src/lib/byok/stream';

const FIRST = 'sk-first-abcdefghijklmnop';

beforeEach(async () => {
  await clear('settings');
  await clear('crypto');
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** One tab = one fresh copy of the keys module and its in-memory cache. */
async function openTab() {
  vi.resetModules();
  return import('../../src/lib/byok/keys');
}

function snapshot(row: { key: string; value: unknown; updatedAt?: number } | undefined) {
  if (!row) throw new Error('expected a stored row');
  return JSON.parse(JSON.stringify(row)) as {
    key: string;
    value: unknown;
    updatedAt: number;
  };
}

describe('R-07 cross-tab crypto-shred', () => {
  it('returns unreadable in a tab that was open before another tab deleted the key', async () => {
    const tabA = await openTab();
    const tabB = await openTab();

    await tabA.storeProviderKey('openai', FIRST);
    const captured = snapshot(await get('settings', keySetting('openai')));

    // Tab B caches the current device key by decrypting the live row.
    expect(await tabB.readProviderKey('openai')).toEqual({ state: 'ok', key: FIRST });

    const rotations: unknown[] = [];
    const channel = new BroadcastChannel(tabA.DEVICE_KEY_CHANNEL);
    channel.onmessage = (event) => rotations.push(event.data);

    await tabA.deleteProviderKey('openai');
    // BroadcastChannel delivery is a macrotask.
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(rotations).toContainEqual(expect.objectContaining({ type: 'rotated' }));

    // Re-insert the ciphertext captured while the old key was live.
    await put('settings', {
      key: captured.key,
      value: captured.value,
      updatedAt: captured.updatedAt,
    });

    expect(await tabB.readProviderKey('openai')).toEqual({ state: 'unreadable' });
    channel.close();
  });
});

describe('R-08 base URL query and fragment', () => {
  it('rejects a key-shaped query and strips it before prefs are stored', async () => {
    const custom = requireProvider('custom');
    const secret = 'sk-live-query-secret-1234';
    const raw = `https://gw.example/v1?key=${secret}`;

    const check = validateBaseUrl(custom, raw);
    expect(check.ok).toBe(false);
    expect(check.error).toMatch(/query string or fragment/i);
    // The error is rendered in Settings; it must not echo the secret.
    expect(check.error).not.toContain(secret);

    expect(validateBaseUrl(custom, `https://gw.example/v1#key=${secret}`).ok).toBe(false);

    const saved = await savePrefs({ ...DEFAULT_PREFS, baseUrls: { custom: raw } });
    expect(saved.baseUrls.custom).toBe('https://gw.example/v1');

    const row = await get('settings', PREFS_SETTING);
    const serialized = JSON.stringify(row);
    expect(serialized).not.toContain(secret);
    expect(serialized).not.toContain('?key');
    expect((await loadPrefs()).baseUrls.custom).toBe('https://gw.example/v1');
  });

  it('does not fetch when a base URL carries a query string', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const iterator = streamChat({
      provider: 'custom',
      model: 'test-model',
      messages: [{ role: 'user', content: 'hi' }],
      apiKey: 'sk-test',
      baseUrl: 'https://gw.example/v1?key=secret',
    });

    await expect(iterator.next()).rejects.toMatchObject({ kind: 'config' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('S-07 malformed and userinfo base URLs', () => {
  it('never persists a secret from an unparseable or credential-bearing URL', async () => {
    const secret = 'sk-live-malformed-secret-9876';
    const saved = await savePrefs({
      ...DEFAULT_PREFS,
      baseUrls: {
        custom: `https://gw.example:99999/v1?key=${secret}`,
        ollama: `https://user:${secret}@host.example/v1`,
        openai: `https://gw.example/v1#${secret}`,
      },
    });

    // Unparseable port: the query cannot be located reliably, so the whole
    // override is dropped. Userinfo is a credential, so it is dropped too.
    expect(saved.baseUrls.custom).toBeUndefined();
    expect(saved.baseUrls.ollama).toBeUndefined();
    // A parseable fragment is stripped; the host/path survives.
    expect(saved.baseUrls.openai).toBe('https://gw.example/v1');

    const row = await get('settings', PREFS_SETTING);
    expect(JSON.stringify(row)).not.toContain(secret);
    expect((await loadPrefs()).baseUrls.ollama).toBeUndefined();
  });

  it('drops the same secrets from a legacy row written before this fix', async () => {
    const secret = 'sk-live-legacy-secret-5432';
    await put('settings', {
      key: PREFS_SETTING,
      value: {
        ...DEFAULT_PREFS,
        baseUrls: {
          custom: `https://gw.example:99999/v1?key=${secret}`,
          ollama: `https://user:${secret}@host.example/v1`,
        },
      },
      updatedAt: Date.now(),
    });

    const loaded = await loadPrefs();
    expect(loaded.baseUrls.custom).toBeUndefined();
    expect(loaded.baseUrls.ollama).toBeUndefined();
    // Loading does not write; the next save persists the cleaned shape and
    // removes the legacy secret from the prefs row.
    await savePrefs(loaded);
    const row = await get('settings', PREFS_SETTING);
    expect(JSON.stringify(row)).not.toContain(secret);
  });
});

describe('R-18 manual model id', () => {
  it('refuses traversal and unsafe segments at chatUrl time', () => {
    const google = requireProvider('google');

    for (const id of [
      '../../v1beta/files',
      '..',
      '../x',
      '/etc/passwd',
      'a//b',
      'a/../b',
      '__proto__',
      'bad\u0000id',
    ]) {
      expect(isSafeModelId(id)).toBe(false);
      expect(() => chatUrl(google, id)).toThrow();
    }

    expect(chatUrl(google, 'gemini-2.5-flash')).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse',
    );
  });

  it('does not fetch with a traversal model id', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const iterator = streamChat({
      provider: 'google',
      model: '../../v1beta/files',
      messages: [{ role: 'user', content: 'hi' }],
      apiKey: 'sk-test',
    });

    await expect(iterator.next()).rejects.toMatchObject({ kind: 'config' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
