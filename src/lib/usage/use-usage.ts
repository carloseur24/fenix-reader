/**
 * `useUsage(kind)` — the remaining daily count for one quota bucket.
 *
 * Reads `get_usage_today` when the signed-in user is known, on window focus /
 * tab visibility, and whenever the transport reports a new snapshot or a
 * finished request. The count is therefore refreshed after each call and on
 * focus without any component-level wiring.
 *
 * Nothing here can raise a quota: the payload is validated, a failed read
 * hides the meter, and the gateway still enforces the server-side limit.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../auth/use-auth';
import type { PlanId } from '../plans/catalog';
import { fetchUsageToday } from './client';
import { onUsageChanged, onUsageRefresh } from './events';
import type {
  QuotaKind,
  UsageCounts,
  UsageLimits,
  UsageToday,
} from './types';

export interface UsageView {
  /** False when auth is not configured or nobody is signed in. */
  readonly visible: boolean;
  readonly loading: boolean;
  /** True once an authoritative snapshot has been read for this user. */
  readonly ready: boolean;
  readonly plan: PlanId | null;
  readonly limit: number | null;
  readonly used: number | null;
  readonly remaining: number | null;
  readonly resetsAt: string | null;
  /** True when the plan's limit is `0`: the feature is not included. */
  readonly unavailable: boolean;
  readonly refresh: () => void;
}

function limitsWith(
  current: UsageLimits,
  kind: QuotaKind,
  limit: number | null,
): UsageLimits {
  switch (kind) {
    case 'chat':
      return { ...current, chat: limit };
    case 'quick':
      return { ...current, quick: limit };
    case 'translate':
      return { ...current, translate: limit };
  }
}

function usageWith(
  current: UsageCounts,
  kind: QuotaKind,
  used: number,
): UsageCounts {
  switch (kind) {
    case 'chat':
      return { ...current, chat: used };
    case 'quick':
      return { ...current, quick: used };
    case 'translate':
      return { ...current, translate: used };
  }
}

export function useUsage(kind: QuotaKind): UsageView {
  const auth = useAuth();
  const userId = auth.user?.id ?? null;
  const visible = auth.configured && Boolean(userId);

  const [today, setToday] = useState<UsageToday | null>(null);
  // The user the settled snapshot belongs to. Without this guard a sign-in
  // could flash the previous account's count for one paint.
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const request = ++requestRef.current;

    if (!userId) {
      setToday(null);
      setLoadedFor(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    const next = await fetchUsageToday();
    if (request !== requestRef.current) return;

    // A failed read keeps the previous snapshot if there is one; the first
    // failure leaves `today` null and the meter hides.
    if (next) setToday(next);
    setLoadedFor(userId);
    setLoading(false);
  }, [userId]);

  // Account switch / sign-out is a clean slate. The previous user's count must
  // never flash for the next one.
  useEffect(() => {
    setToday(null);
    setLoadedFor(null);
    void load();
    return () => {
      requestRef.current += 1;
    };
  }, [load]);

  // A response header snapshot is authoritative for its bucket: update in
  // place instead of waiting for a round trip.
  useEffect(() => {
    if (!visible) return undefined;

    const offChanged = onUsageChanged((snapshot) => {
      if (snapshot.kind !== kind) return;

      setToday((current) => {
        if (!current) return current;
        const used = snapshot.used ?? current.usage[kind];
        return {
          ...current,
          plan: snapshot.plan,
          resetsAt: snapshot.resetsAt,
          limits: limitsWith(current.limits, kind, snapshot.limit),
          usage: usageWith(current.usage, kind, used),
        };
      });
    });

    // A finished stream may have been refunded by the gateway; re-read so the
    // meter does not stay one unit low until the next focus.
    const offRefresh = onUsageRefresh(() => {
      void load();
    });

    return () => {
      offChanged();
      offRefresh();
    };
  }, [visible, kind, load]);

  // Returning to the tab is the cheap correction for a count changed on
  // another device.
  useEffect(() => {
    if (!visible || typeof window === 'undefined') return undefined;

    const onFocus = () => {
      void load();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void load();
    };

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [visible, load]);

  const limit = today?.limits[kind] ?? null;
  const used = today?.usage[kind] ?? null;
  const remaining =
    today && limit !== null ? Math.max(limit - (used ?? 0), 0) : null;

  const refresh = useCallback(() => {
    void load();
  }, [load]);

  return {
    visible,
    loading: auth.loading || loading,
    ready: today !== null && visible && loadedFor === userId,
    plan: today?.plan ?? null,
    limit,
    used,
    remaining,
    resetsAt: today?.resetsAt ?? null,
    unavailable: today !== null && limit === 0,
    refresh,
  };
}
