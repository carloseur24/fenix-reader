/**
 * React binding for the auth store.
 *
 * `useSyncExternalStore` keeps the shell menu and the Ask gate in sync without
 * a context provider: the two are separate islands and a context would never
 * cross the boundary. The store itself starts the first restore; the effect
 * below only covers a component that mounts before the shell does.
 */
import { useEffect, useSyncExternalStore } from 'react';
import {
  getAuthState,
  startAuth,
  subscribeAuth,
  type AuthState,
} from './store';

export function useAuth(): AuthState {
  const state = useSyncExternalStore(subscribeAuth, getAuthState, getAuthState);

  useEffect(() => {
    void startAuth();
  }, []);

  return state;
}

export type { AuthState };
