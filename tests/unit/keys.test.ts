/**
 * BYOK key storage round-trip. The store must never contain the plaintext, the
 * device key must be non-extractable and AES-256-GCM, and replacing, rotating
 * and removing a key must leave old ciphertext unreadable.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearDeviceKeyCache,
  deleteProviderKey,
  getDeviceKey,
  getStoredKeyStatus,
  maskKey,
  readProviderKey,
  storeProviderKey,
} from '../../src/lib/byok/keys';
import { confirmEndpointHost, getConfirmedEndpointHost } from '../../src/lib/byok/http';
import { get, put } from '../../src/lib/db';
import { DEVICE_KEY_ID, keySetting, modelsSetting } from '../../src/lib/byok/storage';

const SECRET = 'sk-test-1234567890abcdef';
const OTHER = 'sk-other-000000000';

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function encryptWith(
  key: CryptoKey,
  provider: string,
  plaintext: string,
) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: new TextEncoder().encode(provider),
    },
    key,
    new TextEncoder().encode(plaintext),
  );
  return {
    version: 1 as const,
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(ciphertext)),
    hint: maskKey(plaintext),
    updatedAt: Date.now(),
  };
}

async function plantExtractableKey(): Promise<CryptoKey> {
  const planted = (await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt'],
  )) as CryptoKey;
  await put('crypto', {
    id: DEVICE_KEY_ID,
    key: planted,
    version: 1,
    algorithm: 'AES-GCM',
    createdAt: Date.now(),
  });
  return planted;
}

beforeEach(async () => {
  const { clear } = await import('../../src/lib/db');
  await clear('settings');
  await clear('crypto');
  clearDeviceKeyCache();
});

describe('provider key encryption', () => {
  it('round-trips a key through AES-GCM without storing plaintext', async () => {
    const saved = await storeProviderKey('deepseek', SECRET);
    expect(saved.hint).toBe('••••…cdef');

    const read = await readProviderKey('deepseek');
    expect(read).toEqual({ state: 'ok', key: SECRET });

    const row = await get('settings', keySetting('deepseek'));
    const serialized = JSON.stringify(row);
    expect(serialized).not.toContain(SECRET);
    expect(row?.value).toMatchObject({ version: 1, hint: '••••…cdef' });
  });

  it('creates a non-extractable AES-256-GCM device key and reuses it', async () => {
    const first = await getDeviceKey();
    expect(first.extractable).toBe(false);
    expect(first.algorithm.name).toBe('AES-GCM');
    expect((first.algorithm as AesKeyAlgorithm).length).toBe(256);
    expect(first.usages).toEqual(expect.arrayContaining(['encrypt', 'decrypt']));

    const second = await getDeviceKey();
    expect(second).toBe(first);
  });

  it('binds the ciphertext to the provider id', async () => {
    await storeProviderKey('deepseek', SECRET);
    const row = await get('settings', keySetting('deepseek'));
    expect(row).toBeDefined();

    // Copy the provider's encrypted row over another provider's slot: the
    // additional-data binding makes it undecryptable, not valid.
    await storeProviderKey('openai', OTHER);
    await put('settings', {
      key: keySetting('openai'),
      value: row?.value,
      updatedAt: Date.now(),
    });

    expect(await readProviderKey('openai')).toEqual({ state: 'unreadable' });
  });

  it('reports the stored hint and removes the key', async () => {
    await storeProviderKey('deepseek', SECRET);
    expect(await getStoredKeyStatus('deepseek')).toMatchObject({ hint: '••••…cdef' });
    await put('settings', {
      key: modelsSetting('deepseek'),
      value: { models: ['deepseek-chat'] },
      updatedAt: Date.now(),
    });

    await deleteProviderKey('deepseek');

    expect(await readProviderKey('deepseek')).toEqual({ state: 'missing' });
    expect(await getStoredKeyStatus('deepseek')).toBeNull();
    expect(await get('settings', modelsSetting('deepseek'))).toBeUndefined();
  });

  it('re-masks hints written by an older build so leading characters never show', async () => {
    await put('settings', {
      key: keySetting('deepseek'),
      value: {
        version: 1,
        iv: 'AAAA',
        ciphertext: 'AAAA',
        hint: 'sk-…cdef',
        updatedAt: 1,
      },
      updatedAt: 1,
    });
    expect(await getStoredKeyStatus('deepseek')).toMatchObject({ hint: '••••…cdef' });
  });

  it('rejects and rotates a planted extractable device key', async () => {
    const planted = await plantExtractableKey();
    expect(planted.extractable).toBe(true);
    await put('settings', {
      key: keySetting('deepseek'),
      value: await encryptWith(planted, 'deepseek', SECRET),
      updatedAt: Date.now(),
    });

    clearDeviceKeyCache();

    // The first migration read must succeed: it rotates the key and re-reads
    // the re-wrapped row instead of decrypting the stale captured record.
    expect(await readProviderKey('deepseek')).toEqual({ state: 'ok', key: SECRET });

    const rotated = await getDeviceKey();
    expect(rotated).not.toBe(planted);
    expect(rotated.extractable).toBe(false);
    expect((rotated.algorithm as AesKeyAlgorithm).length).toBe(256);
    await expect(crypto.subtle.exportKey('raw', rotated)).rejects.toBeDefined();
    const row = await get('crypto', DEVICE_KEY_ID);
    expect((row?.key as CryptoKey).extractable).toBe(false);
  });

  it('deletes a ciphertext that cannot be re-wrapped during rotation', async () => {
    await plantExtractableKey();
    await put('settings', {
      key: keySetting('openai'),
      value: {
        version: 1,
        iv: 'not-base64',
        ciphertext: 'also-not-base64',
        hint: '',
        updatedAt: 1,
      },
      updatedAt: 1,
    });

    clearDeviceKeyCache();
    await getDeviceKey();

    expect(await readProviderKey('openai')).toEqual({ state: 'missing' });
  });

  it('crypto-shreds a captured old ciphertext on delete', async () => {
    await storeProviderKey('deepseek', SECRET);
    await storeProviderKey('openai', OTHER);

    const captured = JSON.parse(
      JSON.stringify(await get('settings', keySetting('deepseek'))),
    ) as { key: string; value: unknown; updatedAt: number };
    const before = await getDeviceKey();
    expect(await readProviderKey('deepseek')).toEqual({ state: 'ok', key: SECRET });

    await deleteProviderKey('deepseek');

    const after = await getDeviceKey();
    expect(after).not.toBe(before);
    expect(after.extractable).toBe(false);

    // Re-insert the exact row an attacker captured before deletion.
    await put('settings', {
      key: captured.key,
      value: captured.value,
      updatedAt: captured.updatedAt,
    });
    expect(await readProviderKey('deepseek')).toEqual({ state: 'unreadable' });

    // The remaining provider key was re-wrapped under the fresh device key.
    expect(await readProviderKey('openai')).toEqual({ state: 'ok', key: OTHER });
  });

  it('rotates the device key when an existing key is replaced', async () => {
    await storeProviderKey('deepseek', SECRET);
    const captured = JSON.parse(
      JSON.stringify(await get('settings', keySetting('deepseek'))),
    ) as { key: string; value: unknown; updatedAt: number };
    const before = await getDeviceKey();

    const saved = await storeProviderKey('deepseek', OTHER);
    expect(saved.hint).toBe('••••…0000');

    const after = await getDeviceKey();
    expect(after).not.toBe(before);
    expect(after.extractable).toBe(false);
    expect(await readProviderKey('deepseek')).toEqual({ state: 'ok', key: OTHER });

    // The ciphertext captured before the replacement cannot be read under the
    // fresh device key.
    await put('settings', {
      key: captured.key,
      value: captured.value,
      updatedAt: captured.updatedAt,
    });
    expect(await readProviderKey('deepseek')).toEqual({ state: 'unreadable' });
  });

  it('clears the endpoint confirmation on replace and on delete', async () => {
    await confirmEndpointHost('deepseek', 'gateway.example');
    await storeProviderKey('deepseek', SECRET);
    // A first save keeps the confirmation the reader just granted.
    expect(await getConfirmedEndpointHost('deepseek')).toBe('gateway.example');

    await storeProviderKey('deepseek', OTHER);
    expect(await getConfirmedEndpointHost('deepseek')).toBeNull();

    await confirmEndpointHost('deepseek', 'gateway.example');
    await deleteProviderKey('deepseek');
    expect(await getConfirmedEndpointHost('deepseek')).toBeNull();
  });

  it('reloads the device key when another tab rotated it without a broadcast', async () => {
    await storeProviderKey('deepseek', SECRET);
    const stale = await getDeviceKey();
    const captured = JSON.parse(
      JSON.stringify(await get('settings', keySetting('deepseek'))),
    ) as { key: string; value: unknown; updatedAt: number };

    // Simulate a sibling tab replacing the `crypto` row while this tab still
    // holds the old key in memory (the BroadcastChannel message was missed).
    const replacement = (await crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    )) as CryptoKey;
    await put('crypto', {
      id: DEVICE_KEY_ID,
      key: replacement,
      version: 1,
      algorithm: 'AES-GCM',
      epoch: 999,
      createdAt: Date.now(),
    });
    await put('settings', {
      key: captured.key,
      value: captured.value,
      updatedAt: captured.updatedAt,
    });

    expect(await readProviderKey('deepseek')).toEqual({ state: 'unreadable' });
    expect(await getDeviceKey()).not.toBe(stale);
    expect((await get('crypto', DEVICE_KEY_ID))?.epoch).toBe(999);
  });

  it('masks only the last four characters, never leading ones', () => {
    const matrix: Array<[string, string]> = [
      ['', ''],
      ['a', '••••'],
      ['1234567890', '••••'],
      ['12345678901', '••••…8901'],
      ['sk-test-1234567890abcdef', '••••…cdef'],
      ['  sk-abcdefghijk  ', '••••…hijk'],
      ['x'.repeat(20), `••••…${'x'.repeat(4)}`],
    ];
    for (const [input, expected] of matrix) {
      expect(maskKey(input)).toBe(expected);
      // No input character may survive in the leading position.
      expect(maskKey(input)).not.toMatch(/^[^•]/);
    }
  });
});
