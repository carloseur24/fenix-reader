/**
 * Auth actions called from the sign-in sheet and the account menu.
 *
 * Every action returns a plain result instead of throwing: the sheet maps a
 * stable `code` to a localized sentence and never shows a raw provider error.
 * No action reads a price, a plan or an entitlement.
 */
import { getSupabaseClient } from './client';
import { authRedirectUrl } from './config';
import { markSignedOut } from './store';

export interface AuthActionResult {
  ok: boolean;
  /** Provider message for diagnostics; the UI shows a localized sentence. */
  error?: string;
  /** Stable Supabase code, e.g. `over_email_send_rate_limit`. */
  code?: string;
}

export interface SignInOptions {
  /** Same-origin path + query to return to after the redirect. */
  returnTo?: string;
}

function failure(
  error: { message?: string; code?: string } | null | undefined,
): AuthActionResult {
  return {
    ok: false,
    ...(error?.message ? { error: error.message } : {}),
    ...(error?.code ? { code: error.code } : {}),
  };
}

function thrown(error: unknown): AuthActionResult {
  return {
    ok: false,
    error: error instanceof Error ? error.message : String(error),
  };
}

export function isEmailAddress(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

/** Google OAuth. On success the browser navigates to the provider. */
export async function signInWithGoogle(
  options: SignInOptions = {},
): Promise<AuthActionResult> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, code: 'not_configured' };

  try {
    const { error } = await client.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: authRedirectUrl(options.returnTo),
        queryParams: { prompt: 'select_account' },
      },
    });

    return error ? failure(error) : { ok: true };
  } catch (error) {
    return thrown(error);
  }
}

/** Email magic link. The default template returns to the same reader URL. */
export async function signInWithOtp(
  email: string,
  options: SignInOptions = {},
): Promise<AuthActionResult> {
  const address = email.trim();
  if (!isEmailAddress(address)) {
    return { ok: false, code: 'email_address_invalid' };
  }

  const client = getSupabaseClient();
  if (!client) return { ok: false, code: 'not_configured' };

  try {
    const { error } = await client.auth.signInWithOtp({
      email: address,
      options: {
        emailRedirectTo: authRedirectUrl(options.returnTo),
        shouldCreateUser: true,
      },
    });

    return error ? failure(error) : { ok: true };
  } catch (error) {
    return thrown(error);
  }
}

/**
 * End this device's session. The global revoke is attempted first; when the
 * auth server is offline or slow, a local sign-out still removes the tokens
 * and the UI never pretends the reader is still signed in.
 */
export async function signOut(): Promise<AuthActionResult> {
  const client = getSupabaseClient();
  if (!client) {
    markSignedOut();
    return { ok: true };
  }

  try {
    const global = await client.auth.signOut();
    if (!global.error) {
      markSignedOut();
      return { ok: true };
    }

    const local = await client.auth.signOut({ scope: 'local' });
    if (local.error) return failure(local.error);

    markSignedOut();
    return { ok: true };
  } catch (error) {
    try {
      const local = await client.auth.signOut({ scope: 'local' });
      if (local.error) return failure(local.error);
    } catch {
      return thrown(error);
    }

    markSignedOut();
    return { ok: true };
  }
}

/**
 * Record an account-deletion request.
 *
 * A browser holding only the anon key cannot delete an `auth.users` row. The
 * security-definer RPC writes one row for `auth.uid()`; the operator completes
 * the deletion and the Phase 6 lifecycle owns the follow-up. No service key is
 * involved.
 */
export async function deleteAccount(): Promise<AuthActionResult> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, code: 'not_configured' };

  try {
    const { data } = await client.auth.getSession();
    if (!data.session) return { ok: false, code: 'not_authenticated' };

    const { error } = await client.rpc('request_account_deletion');
    return error ? failure(error) : { ok: true };
  } catch (error) {
    return thrown(error);
  }
}
