/**
 * Public auth surface. Components import from `src/lib/auth`, not from the
 * client module, so the anon-key boundary stays in one place.
 */
export {
  authRedirectUrl,
  getSupabaseConfig,
  isAuthConfigured,
} from './config';
export type { SupabaseConfig } from './config';

export { getSupabaseClient } from './client';

export {
  accessToken,
  getSession,
  isSessionExpired,
  onAuthStateChange,
} from './session';

export {
  deleteAccount,
  isEmailAddress,
  signInWithGoogle,
  signInWithOtp,
  signOut,
} from './actions';
export type { AuthActionResult, SignInOptions } from './actions';

export {
  AUTH_REQUIRED_EVENT,
  onSignInRequest,
  requestSignIn,
} from './events';
export type { SignInReason, SignInRequest } from './events';

export {
  ensureAuthReady,
  getAuthState,
  markSignedOut,
  startAuth,
  subscribeAuth,
} from './store';
export type { AuthState } from './store';

export { useAuth } from './use-auth';
