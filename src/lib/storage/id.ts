/**
 * Book ids.
 *
 * `crypto.randomUUID()` is the fast path, but it is only exposed in a secure
 * context; on a plain-HTTP LAN address (the phone in development) it is
 * missing while `crypto.getRandomValues` still exists. Both paths produce a
 * UUID-shaped id, which keeps ids readable in IndexedDB devtools.
 *
 * These ids are not secrets — they only need to be unique inside one browser.
 */
export function newId(prefix = 'bk'): string {
  const api = typeof crypto !== 'undefined' ? crypto : undefined;

  if (api && typeof api.randomUUID === 'function') {
    try {
      return `${prefix}_${api.randomUUID()}`;
    } catch {
      // Secure-context-gated in some browsers; the bytes path below is fine.
    }
  }

  const bytes = new Uint8Array(16);
  if (api && typeof api.getRandomValues === 'function') {
    api.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }

  // RFC 4122 version 4 shape, so ids stay uniform regardless of the path.
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(
    16,
    20,
  )}-${hex.slice(20)}`;
}
