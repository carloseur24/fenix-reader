/**
 * The single client source for "is this Pro?".
 *
 * `EntitlementProvider` subscribes to the auth store and calls the
 * `get_entitlement` security-definer RPC whenever the signed-in user changes.
 * The RPC derives the caller from the JWT, so no user id, plan or price is
 * ever sent from the browser.
 *
 * Failure policy: a missing config, a network/auth error, an RPC error, a
 * malformed payload or a timed-out read all settle on Brasa. The UI may show
 * Pro only from a successful server read. A provider that is missing entirely
 * also reports the free snapshot, so an island mounted outside the header
 * fails closed instead of throwing.
 *
 * This module lives beside the auth store (not in a landing or billing
 * component) because Phase 3's quota UI and Phase 5's gates need the same
 * answer as the account menu.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  FREE_ENTITLEMENT,
  isProEntitlement,
  parseEntitlement,
  type Entitlement,
} from '../plans/entitlement';
import { getSupabaseClient } from './client';
import { useAuth } from './use-auth';

/** A hung entitlement read must not strand the account menu in `loading`. */
const RPC_TIMEOUT_MS = 8000;

export interface EntitlementSnapshot {
  /** True while the session restores or the server read is in flight. */
  readonly loading: boolean;
  readonly entitlement: Entitlement;
  /** Derived only from the authoritative snapshot, never from a client flag. */
  readonly isPro: boolean;
  /** Re-read the RPC (used after checkout returns and on focus in later phases). */
  readonly refresh: () => void;
}

interface ProviderState {
  /** The user the settled snapshot belongs to. */
  readonly userId: string | null;
  readonly loading: boolean;
  readonly entitlement: Entitlement;
}

const EntitlementContext = createContext<EntitlementSnapshot | null>(null);

const NO_PROVIDER: EntitlementSnapshot = Object.freeze<EntitlementSnapshot>({
  loading: false,
  entitlement: FREE_ENTITLEMENT,
  isPro: false,
  refresh: () => undefined,
});

export function EntitlementProvider({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const userId = auth.user?.id ?? null;

  const [state, setState] = useState<ProviderState>(() => ({
    userId: null,
    loading: auth.configured && auth.loading,
    entitlement: FREE_ENTITLEMENT,
  }));
  const [nonce, setNonce] = useState(0);

  const refresh = useCallback(() => {
    setNonce((value) => value + 1);
  }, []);

  useEffect(() => {
    if (!auth.configured) {
      setState({
        userId: null,
        loading: false,
        entitlement: FREE_ENTITLEMENT,
      });
      return;
    }

    // Wait for the session restore. Showing Brasa while the token is still
    // being read would flash "free" at a paying reader on every page load.
    if (auth.loading) {
      setState((previous) => ({ ...previous, loading: true }));
      return;
    }

    if (!userId) {
      setState({
        userId: null,
        loading: false,
        entitlement: FREE_ENTITLEMENT,
      });
      return;
    }

    const client = getSupabaseClient();
    if (!client) {
      setState({
        userId,
        loading: false,
        entitlement: FREE_ENTITLEMENT,
      });
      return;
    }

    let cancelled = false;
    let settled = false;

    const finish = (entitlement: Entitlement) => {
      if (cancelled || settled) return;
      settled = true;
      setState({ userId, loading: false, entitlement });
    };

    setState((previous) =>
      previous.userId === userId
        ? { ...previous, loading: true }
        : { userId, loading: true, entitlement: FREE_ENTITLEMENT },
    );

    const timer = setTimeout(() => finish(FREE_ENTITLEMENT), RPC_TIMEOUT_MS);

    void (async () => {
      try {
        const { data, error } = await client.rpc('get_entitlement');
        finish(error ? FREE_ENTITLEMENT : parseEntitlement(data));
      } catch {
        finish(FREE_ENTITLEMENT);
      }
    })();

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [auth.configured, auth.loading, userId, nonce]);

  // A stale snapshot from another account is never shown: until the new read
  // settles, the snapshot is loading + free for that user.
  const current = state.userId === userId;
  const entitlement = current ? state.entitlement : FREE_ENTITLEMENT;
  const loading =
    auth.configured &&
    (auth.loading || (userId !== null && (!current || state.loading)));

  const value = useMemo<EntitlementSnapshot>(
    () => ({
      loading,
      entitlement,
      isPro: isProEntitlement(entitlement),
      refresh,
    }),
    [loading, entitlement, refresh],
  );

  return (
    <EntitlementContext.Provider value={value}>
      {children}
    </EntitlementContext.Provider>
  );
}

/**
 * Read the entitlement snapshot. The provider boundary is the header island;
 * a caller outside it gets the free snapshot rather than an exception.
 */
export function useEntitlement(): EntitlementSnapshot {
  return useContext(EntitlementContext) ?? NO_PROVIDER;
}

export type { Entitlement };
