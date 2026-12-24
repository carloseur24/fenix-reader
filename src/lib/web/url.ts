/**
 * Public URL validation for the web import.
 *
 * This is the first SSRF boundary: a URL that leaves here is an absolute
 * `http:`/`https:` URL with no credentials, the protocol's default port, a
 * plausible public hostname and no IP literal. The Netlify function repeats
 * this check and adds DNS resolution before every request.
 *
 * Keeping the parser pure (no `fetch`, no DNS, no Node APIs) lets the same code
 * run in the browser and in the function bundle.
 */
import { parseIpLiteral } from './ip';

export const MAX_URL_LENGTH = 2_048;

const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F]/;

/** Hostnames that never belong to the public web. */
const PRIVATE_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.intranet',
  '.home',
  '.lan',
  '.corp',
  '.private',
  '.test',
  '.example',
  '.invalid',
  '.onion',
  '.arpa',
];

export type WebUrlErrorCode =
  | 'empty'
  | 'too-long'
  | 'control-characters'
  | 'invalid'
  | 'scheme'
  | 'credentials'
  | 'port'
  | 'localhost'
  | 'ip-literal'
  | 'hostname';

const MESSAGES: Record<WebUrlErrorCode, string> = {
  empty: 'Enter a URL.',
  'too-long': 'That URL is too long.',
  'control-characters': 'That URL contains control characters.',
  invalid: 'That is not a valid URL.',
  scheme: 'Only public http and https pages can be imported.',
  credentials: 'URLs with a username or password cannot be imported.',
  port: 'Only the default http or https port can be imported.',
  localhost: 'Local addresses cannot be imported.',
  'ip-literal': 'IP addresses cannot be imported; use the site name.',
  hostname: 'That host name cannot be imported.',
};

export type PublicUrlResult =
  | { ok: true; url: URL }
  | { ok: false; code: WebUrlErrorCode; message: string };

export class WebUrlError extends Error {
  readonly code: WebUrlErrorCode;

  constructor(code: WebUrlErrorCode) {
    super(MESSAGES[code]);
    this.name = 'WebUrlError';
    this.code = code;
  }
}

function fail(code: WebUrlErrorCode): PublicUrlResult {
  return { ok: false, code, message: MESSAGES[code] };
}

function normalizeHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/\.$/, '');
}

function isPlausibleHostname(hostname: string): boolean {
  if (hostname.length === 0 || hostname.length > 253) return false;
  if (!hostname.includes('.')) return false;
  if (!/^[a-z0-9.-]+$/.test(hostname)) return false;

  const labels = hostname.split('.');
  for (const label of labels) {
    if (label.length === 0 || label.length > 63) return false;
    if (label.startsWith('-') || label.endsWith('-')) return false;
  }
  return true;
}

/**
 * Validate a user-supplied URL without throwing. The function maps `code` to a
 * typed JSON error; the dialog can show `message` as-is.
 */
export function tryValidatePublicUrl(input: string): PublicUrlResult {
  const raw = typeof input === 'string' ? input.trim() : '';
  if (!raw) return fail('empty');
  if (raw.length > MAX_URL_LENGTH) return fail('too-long');
  if (CONTROL_CHARACTERS.test(raw)) return fail('control-characters');

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return fail('invalid');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return fail('scheme');
  }
  if (parsed.username || parsed.password) return fail('credentials');

  // WHATWG already strips `:80` for http and `:443` for https. Any remaining
  // port would reach a non-web service, so it is refused.
  if (parsed.port !== '') return fail('port');

  const hostname = normalizeHostname(parsed.hostname);
  if (!hostname) return fail('hostname');

  if (parseIpLiteral(hostname)) return fail('ip-literal');

  if (hostname === 'localhost' || hostname.endsWith('.localhost')) {
    return fail('localhost');
  }
  if (PRIVATE_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) {
    return fail('hostname');
  }
  if (!isPlausibleHostname(hostname)) return fail('hostname');

  // Return a URL whose hostname is the normalized one (a trailing dot is not
  // sent to DNS or to the upstream Host header).
  if (hostname !== parsed.hostname) {
    try {
      parsed.hostname = hostname;
    } catch {
      return fail('hostname');
    }
  }

  return { ok: true, url: parsed };
}

/** Throwing form for callers that treat an invalid URL as a programming error. */
export function validatePublicUrl(input: string): URL {
  const result = tryValidatePublicUrl(input);
  if (!result.ok) throw new WebUrlError(result.code);
  return result.url;
}
