/**
 * Public Supabase configuration.
 *
 * Only `PUBLIC_*` values are read here. Vite inlines them into the client
 * bundle, so the anon key is public by design; the service-role key must never
 * be named `PUBLIC_` and never reaches this module.
 *
 * Auth is optional. With either value missing the build stays exactly what it
 * was before accounts existed: a local, signed-out reader.
 */

export interface SupabaseConfig {
  url: string;
  anonKey: string;
}

let cachedConfig: SupabaseConfig | null | undefined;

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Allow HTTPS everywhere, plus plain HTTP only for a local Supabase stack. */
function isAllowedProjectUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:') return true;
    if (url.protocol !== 'http:') return false;
    return (
      url.hostname === 'localhost' ||
      url.hostname === '127.0.0.1' ||
      url.hostname === '::1' ||
      url.hostname === '[::1]'
    );
  } catch {
    return false;
  }
}

/**
 * The configured project, or `null` when auth is off. Cached on first read so
 * every island agrees on one answer for the life of the page.
 */
export function getSupabaseConfig(): SupabaseConfig | null {
  if (cachedConfig !== undefined) return cachedConfig;

  const env = import.meta.env as ImportMetaEnv | undefined;
  const url = clean(env?.PUBLIC_SUPABASE_URL).replace(/\/+$/, '');
  const anonKey = clean(env?.PUBLIC_SUPABASE_ANON_KEY);

  cachedConfig =
    url && anonKey && isAllowedProjectUrl(url) ? { url, anonKey } : null;

  return cachedConfig;
}

export function isAuthConfigured(): boolean {
  return getSupabaseConfig() !== null;
}

/**
 * Where Supabase returns after Google or a magic link.
 *
 * The reader keeps the path and query it was on, so `/read/<id>?page=2` comes
 * back to the same book and page. Anything that is not an http(s) URL on this
 * origin (including protocol-relative `//host`) falls back to `/library`.
 */
export function authRedirectUrl(returnTo?: string): string {
  if (typeof window === 'undefined') return '';

  const origin = window.location.origin;
  const fallback = `${origin}/library`;
  const candidate = clean(returnTo) || `${window.location.pathname}${window.location.search}`;

  try {
    const resolved = new URL(candidate, origin);
    if (resolved.origin !== origin) return fallback;
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return fallback;
    // Supabase appends its own hash/code. Dropping an existing fragment avoids
    // returning to a stale anchor after the token has been consumed.
    return `${resolved.origin}${resolved.pathname}${resolved.search}`;
  } catch {
    return fallback;
  }
}
