/**
 * IP literal parsing and public-address classification.
 *
 * The browser uses this to refuse IP-literal URLs before any request. The
 * Netlify function reuses the same matrix on every DNS answer and on every
 * redirect hop, so the two sides cannot drift. Anything that is not
 * confidently public is treated as private: the default is "blocked".
 *
 * This module is intentionally free of browser and Node APIs, so it can run in
 * both bundles.
 */

export type IpVersion = 4 | 6;

export interface ParsedIp {
  version: IpVersion;
  bytes: Uint8Array;
}

function parseIPv4(value: string): Uint8Array | null {
  const parts = value.split('.');
  if (parts.length !== 4) return null;

  const bytes = new Uint8Array(4);
  for (let index = 0; index < 4; index += 1) {
    const part = parts[index] ?? '';
    // Canonical dotted decimal only. A leading zero is ambiguous (octal in
    // some resolvers), so it is refused instead of guessed.
    if (!/^(?:0|[1-9]\d{0,2})$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    bytes[index] = octet;
  }
  return bytes;
}

/**
 * Parse an IPv6 literal, including `::` compression and an embedded IPv4 tail
 * (`::ffff:192.0.2.1`). Zone identifiers (`fe80::1%eth0`) are refused: they
 * are link-local by definition and not valid in a public URL.
 */
function parseIPv6(value: string): Uint8Array | null {
  if (!value.includes(':')) return null;
  if (value.includes('%')) return null;

  const halves = value.split('::');
  if (halves.length > 2) return null;
  const compressed = halves.length === 2;
  const head = halves[0] ?? '';
  const tail = compressed ? (halves[1] ?? '') : '';

  // An embedded IPv4 tail is only valid in the final half of the address. A
  // dotted quad before `::` (for example `1.2.3.4::`) is not IPv6.
  if (value.includes('.') && compressed && head.includes('.')) return null;

  const parseGroups = (part: string, isLast: boolean): number[] | null => {
    if (part === '') return [];
    const groups = part.split(':');
    const out: number[] = [];

    for (let index = 0; index < groups.length; index += 1) {
      const group = groups[index] ?? '';
      const last = index === groups.length - 1;

      if (last && group.includes('.')) {
        const v4 = parseIPv4(group);
        if (!v4) return null;
        out.push((v4[0]! << 8) | v4[1]!, (v4[2]! << 8) | v4[3]!);
      } else {
        if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return null;
        out.push(Number.parseInt(group, 16));
      }
    }

    // A dotted quad is 32 bits, so it must be the final group of the address.
    if (isLast) return out;
    return out.some((group) => group > 0xffff) ? null : out;
  };

  const headGroups = parseGroups(head, !compressed);
  const tailGroups = compressed ? parseGroups(tail, true) : [];
  if (!headGroups || !tailGroups) return null;

  const total = headGroups.length + tailGroups.length;
  let groups: number[];
  if (compressed) {
    if (total > 7) return null;
    groups = [...headGroups, ...new Array<number>(8 - total).fill(0), ...tailGroups];
  } else {
    if (total !== 8) return null;
    groups = headGroups;
  }
  if (groups.length !== 8) return null;

  const bytes = new Uint8Array(16);
  for (let index = 0; index < 8; index += 1) {
    const group = groups[index] ?? 0;
    bytes[index * 2] = group >> 8;
    bytes[index * 2 + 1] = group & 0xff;
  }
  return bytes;
}

/**
 * Parse a hostname as an IP literal. Brackets around IPv6 are accepted because
 * `URL#hostname` keeps them. Returns `null` when the value is a hostname, not
 * an address.
 */
export function parseIpLiteral(value: string): ParsedIp | null {
  const host = value.trim().replace(/^\[/, '').replace(/\]$/, '');
  if (!host) return null;

  const v4 = parseIPv4(host);
  if (v4) return { version: 4, bytes: v4 };

  const v6 = parseIPv6(host);
  if (v6) return { version: 6, bytes: v6 };

  return null;
}

function isPublicIPv4(bytes: Uint8Array): boolean {
  const [a = 0, b = 0, c = 0] = bytes;

  // "This network", private, loopback, carrier-grade NAT, link-local.
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;

  // IETF protocol assignments, TEST-NET-1/2/3, 6to4 relay anycast.
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
  if (a === 192 && b === 88 && c === 99) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  if (a === 198 && b === 51 && c === 100) return false;
  if (a === 203 && b === 0 && c === 113) return false;

  // Private, multicast (224/4) and reserved/broadcast (240/4).
  if (a === 192 && b === 168) return false;
  if (a >= 224) return false;

  return true;
}

function isZero(bytes: Uint8Array, from: number, to: number): boolean {
  for (let index = from; index < to; index += 1) {
    if (bytes[index] !== 0) return false;
  }
  return true;
}

function isPublicIPv6(bytes: Uint8Array): boolean {
  const group0 = ((bytes[0] ?? 0) << 8) | (bytes[1] ?? 0);
  const group1 = ((bytes[2] ?? 0) << 8) | (bytes[3] ?? 0);

  // Unspecified and loopback.
  if (isZero(bytes, 0, 16)) return false;
  if (isZero(bytes, 0, 15) && bytes[15] === 1) return false;

  // IPv4-mapped (`::ffff:a.b.c.d`) and deprecated IPv4-compatible (`::a.b.c.d`)
  // addresses are judged by the IPv4 address they carry.
  if (isZero(bytes, 0, 10) && bytes[10] === 0xff && bytes[11] === 0xff) {
    return isPublicIPv4(bytes.slice(12, 16));
  }
  if (isZero(bytes, 0, 12)) {
    return isPublicIPv4(bytes.slice(12, 16));
  }

  // NAT64 well-known prefix and local-use prefix.
  if (group0 === 0x0064 && group1 === 0xff9b) return false;
  // Discard-only prefix.
  if (group0 === 0x0100 && isZero(bytes, 2, 8)) return false;
  // IETF protocol assignments, Teredo, benchmarking, ORCHID, AMT.
  if (group0 === 0x2001 && group1 <= 0x01ff) return false;
  // Documentation (2001:db8::/32).
  if (group0 === 0x2001 && group1 === 0x0db8) return false;
  // 6to4.
  if (group0 === 0x2002) return false;
  // Documentation (3fff::/20).
  if (group0 === 0x3fff && (group1 & 0xf000) === 0) return false;
  // Segment Routing SIDs (5f00::/16).
  if (group0 === 0x5f00) return false;
  // Unique local (fc00::/7).
  if ((bytes[0]! & 0xfe) === 0xfc) return false;
  // Link-local (fe80::/10) and deprecated site-local (fec0::/10).
  if ((group0 & 0xffc0) === 0xfe80) return false;
  if ((group0 & 0xffc0) === 0xfec0) return false;
  // Multicast (ff00::/8).
  if ((bytes[0] ?? 0) === 0xff) return false;

  return true;
}

/**
 * `true` only for a globally routable unicast address. Unknown or unparsable
 * values are not public (the caller treats them as blocked).
 */
export function isPublicIp(ip: ParsedIp): boolean {
  return ip.version === 4 ? isPublicIPv4(ip.bytes) : isPublicIPv6(ip.bytes);
}

export function isPublicIpString(value: string): boolean {
  const parsed = parseIpLiteral(value);
  return parsed ? isPublicIp(parsed) : false;
}
