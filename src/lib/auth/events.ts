/**
 * Cross-island sign-in intent.
 *
 * Ask lives in the study rail and cannot import the shell's sheet state. It
 * emits this event at the moment the reader tries to ask; the shell's
 * `AuthProvider` opens the same sheet used by the header button. Nothing opens
 * on page load.
 */

export const AUTH_REQUIRED_EVENT = 'fenix:auth-required';

export type SignInReason = 'default' | 'ask' | 'account';

export interface SignInRequest {
  reason?: SignInReason;
  /** Same-origin path + query to return to after the redirect. */
  returnTo?: string;
}

export function requestSignIn(request: SignInRequest = {}): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<SignInRequest>(AUTH_REQUIRED_EVENT, { detail: request }),
  );
}

export function onSignInRequest(
  handler: (request: SignInRequest) => void,
): () => void {
  if (typeof window === 'undefined') return () => undefined;

  const listener = (event: Event) => {
    const detail = (event as CustomEvent<SignInRequest>).detail;
    handler(detail ?? {});
  };

  window.addEventListener(AUTH_REQUIRED_EVENT, listener);
  return () => window.removeEventListener(AUTH_REQUIRED_EVENT, listener);
}
