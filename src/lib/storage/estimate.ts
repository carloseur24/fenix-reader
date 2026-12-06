/**
 * Browser storage budget.
 *
 * `navigator.storage.estimate()` is advisory: Chrome reports usage against the
 * whole origin, Safari rounds aggressively, and either may be unavailable in
 * private mode. The UI therefore treats every number as optional and says so
 * instead of printing "0 B".
 */

export interface StorageInfo {
  /** False when the browser exposes no `navigator.storage.estimate`. */
  supported: boolean;
  /** False when this browser has no `navigator.storage.persist`. */
  canPersist: boolean;
  usage?: number;
  quota?: number;
  /** `true` only when the origin is already exempt from eviction. */
  persisted?: boolean;
}

export async function readStorageInfo(): Promise<StorageInfo> {
  const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
  if (!storage || typeof storage.estimate !== 'function') {
    return { supported: false, canPersist: false };
  }

  const info: StorageInfo = {
    supported: true,
    canPersist: typeof storage.persist === 'function',
  };

  try {
    const estimate = await storage.estimate();
    if (typeof estimate.usage === 'number') info.usage = estimate.usage;
    if (typeof estimate.quota === 'number') info.quota = estimate.quota;
  } catch {
    // The API exists but refused (private mode, permission policy): keep the
    // panel honest with "unknown" rather than a fabricated zero.
  }

  if (typeof storage.persisted === 'function') {
    try {
      info.persisted = await storage.persisted();
    } catch {
      // Leave undefined: the button stays available.
    }
  }

  return info;
}

/**
 * Ask the browser to exempt this origin from automatic eviction.
 * Returns `null` when the browser has no such API, `false` when it declined.
 */
export async function requestPersistence(): Promise<boolean | null> {
  const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
  if (!storage || typeof storage.persist !== 'function') return null;

  try {
    return await storage.persist();
  } catch {
    return false;
  }
}

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

/** `240 MB`, `2.0 GB`, or `unknown` when the browser withheld the number. */
export function formatBytes(bytes?: number | null): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return 'unknown';
  if (bytes < 1024) return `${Math.round(bytes)} B`;

  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }

  const digits = value >= 10 ? 0 : 1;
  return `${value.toFixed(digits)} ${UNITS[unit]}`;
}
