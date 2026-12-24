/**
 * Session reads and the auth-state stream.
 *
 * `getSession()` is the only read path that may refresh an access token. A
 * failed refresh, a missing refresh token or an already-expired session all
 * resolve to `null` — the UI fails closed to signed-out instead of keeping a
 * stale user.
 */
import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import { getSupabaseClient } from './client';

export function isSessionExpired(session: Session): boolean {
  return (
    typeof session.expires_at === 'number' &&
    session.expires_at * 1000 <= Date.now()
  );
}

/**
 * The current session, or `null` when signed out or the token cannot be
 * refreshed. `getSession` refreshes an expired access token on demand; when
 * that refresh is rejected the stored session is dead, so this also clears the
 * local copy before returning `null`.
 */
export async function getSession(): Promise<Session | null> {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    const { data, error } = await client.auth.getSession();
    const session = data.session;

    if (error) return null;

    if (session && isSessionExpired(session)) {
      await client.auth
        .signOut({ scope: 'local' })
        .catch(() => undefined);
      return null;
    }

    return session;
  } catch {
    return null;
  }
}

/**
 * Subscribe to sign-in, sign-out and token-refresh events. Expired sessions
 * are delivered as `null`, so no caller can accidentally treat one as valid.
 * The callback must stay synchronous: Supabase serializes these callbacks and
 * awaiting another auth method inside one can deadlock the client.
 */
export function onAuthStateChange(
  listener: (session: Session | null, event: AuthChangeEvent) => void,
): () => void {
  const client = getSupabaseClient();
  if (!client) return () => undefined;

  try {
    const { data } = client.auth.onAuthStateChange((event, session) => {
      const valid = session && !isSessionExpired(session) ? session : null;
      listener(valid, event);
    });

    return () => data.subscription.unsubscribe();
  } catch {
    return () => undefined;
  }
}

/**
 * Bearer token for a same-origin gateway. Phase 3/Plan 9 attach this to
 * `/api/ai`; until then it is exported for callers that need the current JWT.
 */
export async function accessToken(): Promise<string | null> {
  const session = await getSession();
  return session?.access_token ?? null;
}
