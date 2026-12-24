/**
 * Cross-island usage notifications.
 *
 * The hosted transport has no React context: it lives under the agent, quick
 * and translation runners. It emits a snapshot when the gateway sends the
 * `X-Usage-*` headers (or a 429), and a refresh request when a stream settles
 * so a refund is reflected. The meter hooks subscribe to both.
 *
 * Every function is a no-op without `window`, so Node tests can import the
 * transport unchanged.
 */
import type { QuotaSnapshot } from './types';

export const USAGE_CHANGED_EVENT = 'fenix:usage-changed';
export const USAGE_REFRESH_EVENT = 'fenix:usage-refresh';

export function emitUsage(snapshot: QuotaSnapshot): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<QuotaSnapshot>(USAGE_CHANGED_EVENT, { detail: snapshot }),
  );
}

export function onUsageChanged(
  handler: (snapshot: QuotaSnapshot) => void,
): () => void {
  if (typeof window === 'undefined') return () => undefined;

  const listener = (event: Event) => {
    const detail = (event as CustomEvent<QuotaSnapshot>).detail;
    if (detail) handler(detail);
  };

  window.addEventListener(USAGE_CHANGED_EVENT, listener);
  return () => window.removeEventListener(USAGE_CHANGED_EVENT, listener);
}

/**
 * Ask the meter to re-read `get_usage_today`. The transport calls this when a
 * request finishes so a failed call's refund becomes visible without waiting
 * for the next window focus.
 */
export function requestUsageRefresh(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(USAGE_REFRESH_EVENT));
}

export function onUsageRefresh(handler: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;

  const listener = () => handler();
  window.addEventListener(USAGE_REFRESH_EVENT, listener);
  return () => window.removeEventListener(USAGE_REFRESH_EVENT, listener);
}
