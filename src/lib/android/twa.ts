/**
 * TWA / Android app-mode marker for the Play policy guard.
 *
 * The Android shell appends `?app=android` to its start URL and to the
 * file-handler action; the Web Share Target handler adds the same marker to
 * its redirect. Chrome also exposes the launching package as an
 * `android-app://` referrer. Either signal sets `html[data-twa="true"]` and a
 * per-session storage flag, so a full-page navigation inside the TWA stays in
 * app mode even when the query and referrer are gone.
 *
 * The marker is deliberately *not* a user-agent test and is not an
 * authorization boundary: it only decides whether purchase surfaces and the
 * billing notice are shown. A normal browser that follows an explicit
 * `?app=android` link is treated as app mode; that is the safe direction for
 * the Play policy guard.
 */

export const TWA_MARKER_PARAM = 'app';
export const TWA_MARKER_VALUE = 'android';
export const TWA_STORAGE_KEY = 'rr:twa';
export const TWA_UPGRADE_PARAM = 'upgrade';

/**
 * Pure launch check. `search` is `window.location.search`; `referrer` is
 * `document.referrer`.
 */
export function isTwaLaunch(search: string, referrer: string): boolean {
  try {
    if (new URLSearchParams(search).get(TWA_MARKER_PARAM) === TWA_MARKER_VALUE) {
      return true;
    }
  } catch {
    // A malformed query cannot be a marker; fall through to the referrer.
  }
  return referrer.startsWith('android-app://');
}

function hasStoredFlag(): boolean {
  try {
    return window.sessionStorage.getItem(TWA_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function storeFlag(): void {
  try {
    window.sessionStorage.setItem(TWA_STORAGE_KEY, '1');
  } catch {
    // Storage can be disabled; the marker on this document still works.
  }
}

/**
 * Set the app-mode marker if this document is running in the TWA.
 *
 * The inline script in `AppShell.astro` runs before first paint; this helper is
 * the idempotent late path used by islands that mount after it. Returns whether
 * the document is in app mode.
 */
export function markTwaDocument(): boolean {
  if (typeof document === 'undefined' || typeof window === 'undefined') return false;

  const root = document.documentElement;
  if (root.dataset.twa === 'true') return true;

  const launched = isTwaLaunch(window.location.search, document.referrer);
  if (launched) storeFlag();
  if (launched || hasStoredFlag()) {
    root.dataset.twa = 'true';
    return true;
  }
  return false;
}

/** Read the marker without changing it. */
export function isTwaDocument(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement.dataset.twa === 'true';
}

/**
 * Strip the inert `upgrade` intent after the policy notice is shown.
 *
 * The paid landing CTAs still link to `/library?upgrade=<plan>` in the web
 * build; in the TWA the notice explains that checkout is web-only. Removing the
 * parameter avoids re-showing it on a reload. Other parameters (including the
 * share hand-off) are preserved.
 */
export function clearUpgradeParam(href: string): string {
  const absolute = /^[a-z][a-z0-9+.-]*:\/\//i.test(href);
  try {
    const url = new URL(href, 'https://fenix-reader.invalid');
    url.searchParams.delete(TWA_UPGRADE_PARAM);
    return absolute ? url.href : `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return href;
  }
}
