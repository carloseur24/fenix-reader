/**
 * Tiny auth store shared by every island on the page.
 *
 * The shell's account control and the Ask gate are separate React roots, so an
 * external store is the one place they can agree. The store never blocks the
 * reader: it starts in `loading` only for the header control, while books,
 * notes, import and every local action render independently.
 *
 * The store owns identity only. Plan and entitlement deliberately do not live
 * here: `useEntitlement()` in `entitlement.tsx` is the one client source of
 * "is this Pro?", backed by the server RPC. Nothing in this file infers a paid
 * plan.
 */
import type { Session, SupabaseClient, User } from '@supabase/supabase-js';
import { getSupabaseClient } from './client';
import { getSupabaseConfig } from './config';
import { getSession, isSessionExpired, onAuthStateChange } from './session';

export interface AuthState {
  /** False when the build has no Supabase URL/key: the header shows nothing. */
  readonly configured: boolean;
  /** True only while the first session read is in flight. */
  readonly loading: boolean;
  readonly user: User | null;
}

const configured = getSupabaseConfig() !== null;

let state: AuthState = {
  configured,
  loading: configured,
  user: null,
};

const listeners = new Set<() => void>();
let initPromise: Promise<AuthState> | null = null;
let ready = false;
let resolveReady: ((next: AuthState) => void) | null = null;
let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

function publish(next: AuthState): void {
  state = next;
  for (const listener of [...listeners]) listener();
}

function markReady(): void {
  if (ready) return;
  ready = true;
  if (fallbackTimer !== null) {
    clearTimeout(fallbackTimer);
    fallbackTimer = null;
  }
  const resolve = resolveReady;
  resolveReady = null;
  resolve?.(state);
}

function applySession(session: Session | null, loading = false): void {
  const valid = session && !isSessionExpired(session) ? session : null;

  publish({
    ...state,
    loading,
    user: valid?.user ?? null,
  });

  if (!loading) markReady();
}

export function getAuthState(): AuthState {
  return state;
}

export function subscribeAuth(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Clear the in-memory user after `signOut()` succeeds. */
export function markSignedOut(): void {
  applySession(null, false);
}

/**
 * Start the one session restore. Idempotent: the shell and the Ask gate may
 * both call it, and a second caller joins the same promise.
 *
 * `INITIAL_SESSION` from `onAuthStateChange` is the normal completion path.
 * The fallback read after 2.5s only runs if the event never arrives, so a
 * blocked callback cannot leave the header loading forever.
 */
export function startAuth(): Promise<AuthState> {
  if (initPromise) return initPromise;

  let client: SupabaseClient | null = null;
  try {
    client = getSupabaseClient();
  } catch {
    client = null;
  }

  if (!state.configured || !client) {
    publish({
      configured: Boolean(state.configured && client),
      loading: false,
      user: null,
    });
    ready = true;
    initPromise = Promise.resolve(state);
    return initPromise;
  }

  initPromise = new Promise<AuthState>((resolve) => {
    resolveReady = resolve;
  });

  // Arm the fallback before subscribing: if the callback fires synchronously
  // (or very quickly), `markReady` clears the timer instead of leaving a late
  // read that could overwrite a fresh session with a stale null.
  fallbackTimer = setTimeout(() => {
    fallbackTimer = null;
    if (ready) return;
    void getSession()
      .then((session) => {
        if (ready) return;
        applySession(session, false);
      })
      .catch(() => {
        if (!ready) applySession(null, false);
      });
  }, 2500);

  onAuthStateChange((session) => {
    applySession(session, false);
  });

  return initPromise;
}

/** Resolve once the first session read has settled, then report live state. */
export async function ensureAuthReady(): Promise<AuthState> {
  await startAuth();
  return state;
}
