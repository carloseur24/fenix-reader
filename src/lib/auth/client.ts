/**
 * One Supabase browser client for the whole app.
 *
 * `createClient` is called lazily: a build without `PUBLIC_SUPABASE_URL` and
 * `PUBLIC_SUPABASE_ANON_KEY` never constructs it, so the default static reader
 * carries no auth session, no storage key and no network client.
 *
 * The anon key is the only key that belongs here. A service-role key bypasses
 * every RLS policy and must stay on the server; the client must never receive
 * one, not even under a misleading name.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseConfig } from './config';

let singleton: SupabaseClient | null | undefined;

/**
 * Astro can evaluate a client module once per hydrated island. Keying the
 * client on `globalThis` makes the session and its refresh timer genuinely one
 * instance even then, which is what a cross-island auth gate needs.
 */
const CLIENT_KEY = '__fenixReaderSupabase';
type ClientGlobal = typeof globalThis & {
  __fenixReaderSupabase?: SupabaseClient | null;
};

export function getSupabaseClient(): SupabaseClient | null {
  const holder = globalThis as ClientGlobal;
  if (holder[CLIENT_KEY] !== undefined) return holder[CLIENT_KEY] ?? null;

  if (singleton !== undefined) return singleton;

  const config = getSupabaseConfig();
  if (!config) {
    singleton = null;
    holder[CLIENT_KEY] = null;
    return singleton;
  }

  let created: SupabaseClient | null = null;
  try {
    created = createClient(config.url, config.anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        // OAuth and magic links both return through the page URL. `implicit`
        // keeps a link opened on the reader's phone usable even when the email
        // was requested on a desktop; the fragment is never sent to a server.
        detectSessionInUrl: true,
        flowType: 'implicit',
        // A dedicated key avoids colliding with another app on localhost.
        storageKey: 'fenix-reader-auth',
      },
    });
  } catch {
    // A malformed project URL or key must not take the reader down. Auth is
    // optional: hide the controls and let the local app keep working.
    created = null;
  }

  singleton = created;
  holder[CLIENT_KEY] = created;
  return created;
}
