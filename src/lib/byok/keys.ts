/**
 * Provider keys: encrypted at rest with WebCrypto, never in localStorage.
 *
 * Model:
 *   - one non-extractable AES-256-GCM CryptoKey per browser profile, created
 *     on first use and rotated when a provider key is deleted or replaced,
 *     stored (structured-cloned) in the `crypto` store as `device-key` with a
 *     monotonic `epoch`;
 *   - a BroadcastChannel tells sibling tabs to drop their cached key, and the
 *     epoch is re-checked before every read/write as the backstop for a missed
 *     message;
 *   - every provider key encrypted with a fresh random 12-byte IV, with the
 *     provider id bound in as AES-GCM additional data — copying the
 *     `key:openai` row over `key:deepseek` makes it undecryptable, not valid;
 *   - the ciphertext lives in `settings['key:<provider>']` as `{iv, ciphertext}`
 *     plus a last-four-only `••••…abcd` hint for the UI;
 *   - decryption happens on demand, in memory, at request time. Nothing here
 *     writes a plaintext key to storage.
 *
 * What this protects: a stolen disk, a copied IndexedDB folder, a cloud backup.
 * What it cannot protect: code running in this page (including a compromised
 * dependency or a malicious extension), or anyone using this unlocked browser
 * profile. The settings copy says this in plain words; do not soften it.
 */

import { all, del, get, put, type SettingRecord } from '../db';
import { configError, isByokError } from './errors';
import { clearEndpointConfirmation } from './http';
import { requireProvider, type ProviderDef } from './providers';
import {
  DEVICE_KEY_ID,
  keySetting,
  modelsSetting,
  providerFromKeySetting,
} from './storage';

export interface EncryptedKeyRecord {
  version: 1;
  /** Base64 of the 12-byte AES-GCM IV. */
  iv: string;
  /** Base64 of the ciphertext (includes the GCM tag). */
  ciphertext: string;
  /** `••••…abcd`; display-only. */
  hint: string;
  updatedAt: number;
}

export interface StoredKeyStatus {
  provider: string;
  hint: string;
  updatedAt: number;
}

export type KeyRead =
  | { state: 'missing' }
  | { state: 'unreadable' }
  | { state: 'ok'; key: string };

const textEncoder = new TextEncoder();

/**
 * Cross-tab invalidation. A `delete` (or replace) rotates the device key and
 * posts here so sibling tabs drop their cached copy. The epoch in the `crypto`
 * row is the backstop for a tab that was suspended, closed, or missed the
 * message: before any read/write we compare the row's epoch with the cached
 * one and reload when they differ.
 */
export const DEVICE_KEY_CHANNEL = 'reading-room:device-key';

let deviceKeyPromise: Promise<CryptoKey> | null = null;
let deviceKeyEpoch: number | null = null;
let deviceKeyChannelRef: BroadcastChannel | null = null;

function subtle(): SubtleCrypto {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw configError(
      'Key encryption needs a secure page. Open fenixReader over HTTPS or on localhost.',
    );
  }
  return crypto.subtle;
}

function isAesGcmKey(value: unknown): value is CryptoKey {
  if (typeof CryptoKey === 'undefined' || !(value instanceof CryptoKey)) return false;
  const algorithm = value.algorithm as AesKeyAlgorithm;
  return (
    algorithm.name === 'AES-GCM' &&
    algorithm.length === 256 &&
    value.extractable === false &&
    value.usages.includes('encrypt') &&
    value.usages.includes('decrypt')
  );
}

/**
 * A key that can still unwrap existing rows, even if it is not acceptable as
 * the device key (for example a planted extractable AES-GCM key). Rotation
 * uses this to re-encrypt what it can before replacing the row.
 */
function canUnwrapWith(value: unknown): value is CryptoKey {
  if (typeof CryptoKey === 'undefined' || !(value instanceof CryptoKey)) return false;
  const algorithm = value.algorithm as AesKeyAlgorithm;
  return algorithm.name === 'AES-GCM' && value.usages.includes('decrypt');
}

async function generateDeviceKey(): Promise<CryptoKey> {
  return (await subtle().generateKey(
    { name: 'AES-GCM', length: 256 },
    // Non-extractable: the raw bytes can never be read back by page script.
    false,
    ['encrypt', 'decrypt'],
  )) as CryptoKey;
}

/**
 * The device key. Created once per browser profile; two tabs opening the app
 * for the first time at the same moment are serialised with the Web Locks API
 * when it exists, so they cannot generate two different keys.
 */
export function getDeviceKey(): Promise<CryptoKey> {
  // Install the cross-tab listener before publishing a key: another tab's
  // delete must clear this cache even if this tab never rotates.
  deviceKeyChannel();
  if (!deviceKeyPromise) {
    deviceKeyPromise = withDeviceKeyLock(loadOrCreateDeviceKey).catch((error: unknown) => {
      deviceKeyPromise = null;
      deviceKeyEpoch = null;
      throw error;
    });
  }
  return deviceKeyPromise;
}

function readEpoch(record: unknown): number {
  if (!record || typeof record !== 'object') return 0;
  const epoch = (record as { epoch?: unknown }).epoch;
  return typeof epoch === 'number' && Number.isFinite(epoch) && epoch >= 0
    ? Math.floor(epoch)
    : 0;
}

function deviceKeyChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!deviceKeyChannelRef) {
    try {
      deviceKeyChannelRef = new BroadcastChannel(DEVICE_KEY_CHANNEL);
      deviceKeyChannelRef.onmessage = (event: MessageEvent) => {
        const data = event.data as { type?: unknown } | null;
        if (data && data.type === 'rotated') clearDeviceKeyCache();
      };
    } catch {
      // Older browsers without BroadcastChannel still get the epoch check.
      deviceKeyChannelRef = null;
    }
  }
  return deviceKeyChannelRef;
}

function announceDeviceKeyRotation(epoch: number): void {
  try {
    deviceKeyChannel()?.postMessage({ type: 'rotated', epoch });
  } catch {
    /* The epoch check is the backstop. */
  }
}

/**
 * Publish a key together with the epoch it belongs to. Callers hold the
 * device-key lock while rotating, so the row and this cache cannot disagree.
 */
function publishDeviceKey(key: CryptoKey, epoch: number): CryptoKey {
  deviceKeyEpoch = epoch;
  return key;
}

/**
 * A cached key is only valid for the epoch in the `crypto` row. Compare before
 * encrypting or decrypting: a missed broadcast must not make this tab keep
 * using the key another tab has already shredded.
 */
async function ensureDeviceKeyCurrent(): Promise<CryptoKey> {
  const cached = await getDeviceKey();
  const row = await get('crypto', DEVICE_KEY_ID).catch(() => undefined);
  if (deviceKeyEpoch === readEpoch(row)) return cached;

  clearDeviceKeyCache();
  return getDeviceKey();
}

async function withDeviceKeyLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (locks && typeof locks.request === 'function') {
    return locks.request('reading-room:device-key', fn);
  }
  return fn();
}

async function saveDeviceKey(key: CryptoKey, epoch: number): Promise<void> {
  try {
    await put('crypto', {
      id: DEVICE_KEY_ID,
      key,
      version: 1,
      algorithm: 'AES-GCM',
      epoch,
      createdAt: Date.now(),
    });
  } catch {
    throw configError(
      'Could not save the encryption key on this device. Storage may be full or blocked; clear space and reload.',
    );
  }
}

async function encryptRecord(
  deviceKey: CryptoKey,
  providerId: string,
  plaintext: string,
): Promise<EncryptedKeyRecord> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await subtle().encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: textEncoder.encode(providerId),
    },
    deviceKey,
    textEncoder.encode(plaintext),
  );
  return {
    version: 1,
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
    hint: maskKey(plaintext),
    updatedAt: Date.now(),
  };
}

async function decryptRecord(
  deviceKey: CryptoKey,
  providerId: string,
  record: EncryptedKeyRecord,
): Promise<string> {
  const plaintext = await subtle().decrypt(
    {
      name: 'AES-GCM',
      iv: base64ToBytes(record.iv),
      additionalData: textEncoder.encode(providerId),
    },
    deviceKey,
    base64ToBytes(record.ciphertext),
  );
  return new TextDecoder().decode(plaintext);
}

/**
 * Replace the device key and re-wrap every provider ciphertext under it.
 *
 * Any row that cannot be decrypted with the previous key is corrupt (or was
 * encrypted under a key this profile no longer has). Keeping it would leave a
 * ciphertext that can never become readable, so it is deleted and the reader
 * is asked to paste that key again.
 *
 * Must run under the device-key lock (or before the cache is published).
 */
async function rotateDeviceKey(
  excludeProvider?: string,
): Promise<{ key: CryptoKey; epoch: number }> {
  const existing = await get('crypto', DEVICE_KEY_ID);
  const oldKey = existing && canUnwrapWith(existing.key) ? existing.key : null;
  const fresh = await generateDeviceKey();
  const epoch = readEpoch(existing) + 1;

  // If the store cannot be read, abort rather than generating a key that
  // orphans every ciphertext we failed to enumerate.
  const rows: SettingRecord[] = await all('settings');

  const reencrypted: Array<{ provider: string; record: EncryptedKeyRecord }> = [];
  const unreadable: string[] = [];

  for (const row of rows) {
    const provider = providerFromKeySetting(row.key);
    if (!provider || provider === excludeProvider) continue;

    const record = parseRecord(row.value);
    if (!record || !oldKey) {
      unreadable.push(provider);
      continue;
    }

    let plaintext: string | null = null;
    try {
      plaintext = await decryptRecord(oldKey, provider, record);
    } catch {
      plaintext = null;
    }

    if (!plaintext) {
      unreadable.push(provider);
      continue;
    }

    try {
      reencrypted.push({ provider, record: await encryptRecord(fresh, provider, plaintext) });
    } catch {
      unreadable.push(provider);
    }
  }

  // Replacing the same `crypto` id is the delete-and-put of the old row in one
  // IndexedDB record write. Write it before the ciphertexts: if it fails, the
  // old key and rows are still a consistent pair.
  await saveDeviceKey(fresh, epoch);

  for (const item of reencrypted) {
    await put('settings', {
      key: keySetting(item.provider),
      value: item.record,
      updatedAt: item.record.updatedAt,
    }).catch(async () => {
      // The fresh key cannot read the old ciphertext; drop it rather than
      // leaving a row that will always report `unreadable`.
      await del('settings', keySetting(item.provider)).catch(() => {
        /* Nothing else can be done for this provider. */
      });
    });
  }

  for (const provider of unreadable) {
    await del('settings', keySetting(provider)).catch(() => {
      /* A damaged row that cannot be deleted still fails closed on read. */
    });
  }

  // Announce only after every row is consistent under the fresh key, so a tab
  // that reacts immediately cannot read a half-rewrapped store.
  announceDeviceKeyRotation(epoch);
  return { key: fresh, epoch };
}

async function loadOrCreateDeviceKey(): Promise<CryptoKey> {
  const existing = await get('crypto', DEVICE_KEY_ID);
  if (existing && isAesGcmKey(existing.key)) {
    deviceKeyEpoch = readEpoch(existing);
    return existing.key;
  }

  // A planted extractable key is accepted by `instanceof CryptoKey` but not by
  // `isAesGcmKey`; rotate it out and re-wrap everything that is still readable.
  const rotated = await rotateDeviceKey();
  return publishDeviceKey(rotated.key, rotated.epoch);
}

/**
 * Drop the in-memory device key so the next call re-reads the `crypto` row.
 * Called by the cross-tab rotation listener, by tests, and by an explicit
 * account reset. A normal read/write also compares epochs, so a missed message
 * cannot leave this tab on a stale key.
 */
export function clearDeviceKeyCache(): void {
  deviceKeyPromise = null;
  deviceKeyEpoch = null;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function parseRecord(value: unknown): EncryptedKeyRecord | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Partial<EncryptedKeyRecord>;
  if (typeof record.iv !== 'string' || typeof record.ciphertext !== 'string') return null;
  return {
    version: 1,
    iv: record.iv,
    ciphertext: record.ciphertext,
    hint: typeof record.hint === 'string' ? record.hint : '',
    updatedAt: typeof record.updatedAt === 'number' ? record.updatedAt : 0,
  };
}

/** `••••…abcd` — last four only. A short key shows no characters at all. */
export function maskKey(raw: string): string {
  const key = raw.trim();
  if (!key) return '';
  if (key.length <= 10) return '••••';
  return `••••…${key.slice(-4)}`;
}

/**
 * Hints written by older builds revealed three leading characters. Re-mask any
 * stored hint on read so a display surface can never show them again.
 */
function displayHint(hint: string | undefined): string {
  if (!hint) return '••••';
  const marker = hint.lastIndexOf('…');
  const tail = (marker === -1 ? hint : hint.slice(marker + 1))
    .replace(/^[•.]+/, '')
    .slice(-4);
  return tail ? `••••…${tail}` : '••••';
}

/**
 * Encrypt and save one provider key.
 *
 * Saving over an existing key is a replacement, and it follows the delete
 * path: the device key is rotated first, so a ciphertext captured before the
 * replacement can never be decrypted again. The model cache and the endpoint
 * confirmation for that provider are cleared because the new secret may see a
 * different catalogue and must not inherit trust granted to the old one.
 */
export async function storeProviderKey(
  providerId: string,
  rawKey: string,
): Promise<StoredKeyStatus> {
  const provider = requireProvider(providerId);
  const key = rawKey.trim();

  if (!key) throw configError(`Paste the ${provider.label} API key first.`);
  if (/\s/.test(key)) {
    throw configError(
      'That key contains a space or line break. Copy it again from the provider dashboard.',
    );
  }
  if (key.length > 4096) {
    throw configError('That does not look like an API key. Check what was pasted.');
  }

  const existing = await get('settings', keySetting(provider.id)).catch(() => undefined);

  let deviceKey: CryptoKey;
  if (existing) {
    const rotation = withDeviceKeyLock(() =>
      rotateDeviceKey(provider.id).then((rotated) =>
        publishDeviceKey(rotated.key, rotated.epoch),
      ),
    );
    // Publish before awaiting so a concurrent send waits for the fresh key.
    deviceKeyPromise = rotation.catch((error: unknown) => {
      deviceKeyPromise = null;
      deviceKeyEpoch = null;
      throw error;
    });
    try {
      deviceKey = await deviceKeyPromise;
    } catch (error) {
      if (isByokError(error)) throw error;
      throw configError('Could not rotate the device key. Try again before replacing the key.');
    }
  } else {
    deviceKey = await ensureDeviceKeyCurrent();
  }

  let record: EncryptedKeyRecord;
  try {
    record = await encryptRecord(deviceKey, provider.id, key);
  } catch {
    throw configError('Could not encrypt the key in this browser. Reload and try again.');
  }

  await put('settings', {
    key: keySetting(provider.id),
    value: record,
    updatedAt: record.updatedAt,
  }).catch(() => {
    throw configError(
      'Could not save the encrypted key on this device. Storage may be full or blocked.',
    );
  });

  // A stale catalogue is worse than a refetch: a new key can unlock models.
  await del('settings', modelsSetting(provider.id)).catch(() => {
    /* The cache is advisory; failing to clear it must not fail the save. */
  });

  if (existing) {
    // A replacement is a new secret. A host confirmed for the old key must get
    // a fresh prompt before this one can be sent there.
    await clearEndpointConfirmation(provider.id);
  }

  return { provider: provider.id, hint: record.hint, updatedAt: record.updatedAt };
}

/** Decrypt on demand. Never caches the plaintext beyond the returned string. */
export async function readProviderKey(providerId: string): Promise<KeyRead> {
  const initial = await get('settings', keySetting(providerId)).catch(() => undefined);
  if (!initial) return { state: 'missing' };

  try {
    // The epoch check reloads the key if another tab rotated it (a missed
    // broadcast). `getDeviceKey()` may also rotate a planted/corrupt key and
    // re-wrap this row; re-read after it so the first read after a migration
    // is not a false `unreadable`.
    const deviceKey = await ensureDeviceKeyCurrent();
    const current =
      (await get('settings', keySetting(providerId)).catch(() => undefined)) ?? initial;
    const record = parseRecord(current.value);
    if (!record) return { state: 'unreadable' };

    const plaintext = await subtle().decrypt(
      {
        name: 'AES-GCM',
        iv: base64ToBytes(record.iv),
        additionalData: textEncoder.encode(providerId),
      },
      deviceKey,
      base64ToBytes(record.ciphertext),
    );
    const key = new TextDecoder().decode(plaintext);
    return key ? { state: 'ok', key } : { state: 'unreadable' };
  } catch {
    // Wrong device key (profile reset), corrupted row, or a row copied from
    // another provider. The caller shows "replace the key", not a stack trace.
    return { state: 'unreadable' };
  }
}

/**
 * The key a request should use, or a sentence explaining why it cannot start.
 * A missing key is legal only for local servers; an undecryptable key is never
 * silently ignored, because that would look like a CORS failure.
 */
export async function requireProviderKey(provider: ProviderDef): Promise<string | null> {
  const result = await readProviderKey(provider.id);

  if (result.state === 'ok') return result.key;

  if (result.state === 'unreadable') {
    throw configError(
      `The saved ${provider.label} key cannot be decrypted on this device. Open Chat settings and replace it.`,
    );
  }

  if (provider.keyOptional) return null;

  throw configError(
    `Add a ${provider.label} API key in Chat settings before sending a message.`,
  );
}

/** Stored key hints, without decrypting anything. Used by the settings sheet. */
export async function listStoredKeys(): Promise<StoredKeyStatus[]> {
  let rows: SettingRecord[];
  try {
    rows = await all('settings');
  } catch {
    return [];
  }

  const out: StoredKeyStatus[] = [];
  for (const row of rows) {
    const provider = providerFromKeySetting(row.key);
    if (!provider) continue;
    const record = parseRecord(row.value);
    out.push({
      provider,
      hint: displayHint(record?.hint),
      updatedAt: record?.updatedAt ?? row.updatedAt ?? 0,
    });
  }
  return out;
}

export async function getStoredKeyStatus(providerId: string): Promise<StoredKeyStatus | null> {
  const row = await get('settings', keySetting(providerId)).catch(() => undefined);
  if (!row) return null;
  const record = parseRecord(row.value);
  return {
    provider: providerId,
    hint: displayHint(record?.hint),
    updatedAt: record?.updatedAt ?? row.updatedAt ?? 0,
  };
}

/**
 * Delete is a crypto-shred, not a row delete.
 *
 * The device key is rotated first and every remaining provider key is
 * re-encrypted under it. The previous `crypto` row is replaced by that write,
 * so a captured copy of the deleted ciphertext (or a full IndexedDB backup)
 * no longer has a key anywhere on the device that can decrypt it.
 *
 * Rotation cannot revoke a copy that already contains both the old `crypto`
 * row and the old ciphertext; that is inherent to local encryption. It does
 * mean the live database, and any ciphertext captured without the old row,
 * can never be decrypted again. The trade-off is deliberate: losing a key on a
 * corrupt rotation is better than leaving a deleted secret decryptable.
 */
export async function deleteProviderKey(providerId: string): Promise<void> {
  // Publish the rotation promise before awaiting it: a concurrent chat send
  // must wait for the fresh key, not keep encrypting under the one being
  // replaced.
  const rotation = withDeviceKeyLock(() =>
    rotateDeviceKey(providerId).then((rotated) =>
      publishDeviceKey(rotated.key, rotated.epoch),
    ),
  );
  deviceKeyPromise = rotation.catch((error: unknown) => {
    deviceKeyPromise = null;
    deviceKeyEpoch = null;
    throw error;
  });

  try {
    await deviceKeyPromise;
  } catch (error) {
    if (isByokError(error)) throw error;
    throw configError('Could not rotate the device key. Try again before removing the key.');
  }

  await del('settings', keySetting(providerId)).catch(() => {
    throw configError('Could not remove the saved key from this device. Try again.');
  });
  await del('settings', modelsSetting(providerId)).catch(() => {
    /* Advisory cache; see storeProviderKey. */
  });

  // The key that may have been sent to a confirmed host is gone; the next key
  // needs a fresh confirmation before it can go there.
  await clearEndpointConfirmation(providerId);
}
