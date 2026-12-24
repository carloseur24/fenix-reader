/**
 * The shell's auth surface.
 *
 * Mounted once in `AppShell.astro`, it renders either a quiet checking box, the
 * signed-in menu, or a plain Sign in button — never a modal on load. The Ask
 * gate opens the same sheet through `fenix:auth-required`, so there is one
 * dialog and one session store for the whole page.
 */
import { useEffect, useState } from 'react';
import { useT } from '../../i18n';
import { EntitlementProvider } from '../../lib/auth/entitlement';
import { onSignInRequest, type SignInReason } from '../../lib/auth/events';
import { useAuth } from '../../lib/auth/use-auth';
import SignInSheet from './SignInSheet';
import UserMenu from './UserMenu';
import './auth.css';

export default function AuthProvider() {
  const { t } = useT();
  const auth = useAuth();

  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<SignInReason>('default');
  const [returnTo, setReturnTo] = useState<string | undefined>(undefined);

  useEffect(
    () =>
      onSignInRequest((request) => {
        setReason(request.reason ?? 'default');
        setReturnTo(request.returnTo);
        setOpen(true);
      }),
    [],
  );

  // A successful sign-in closes the sheet; the header swaps to the menu. A
  // stray request while already signed in closes immediately too.
  useEffect(() => {
    if (open && auth.user) setOpen(false);
  }, [open, auth.user]);

  if (!auth.configured) return null;

  return (
    <EntitlementProvider>
      <div className="auth" data-auth-loading={auth.loading ? 'true' : 'false'}>
        {auth.loading ? (
          <span
            className="auth__checking"
            role="status"
            aria-label={t('auth.loading')}
          />
        ) : auth.user ? (
          <UserMenu user={auth.user} />
        ) : (
          <button
            type="button"
            className="auth__signin"
            aria-haspopup="dialog"
            onClick={() => {
              setReason('default');
              setReturnTo(undefined);
              setOpen(true);
            }}
          >
            {t('auth.signIn')}
          </button>
        )}

        {open ? (
          <SignInSheet
            reason={reason}
            returnTo={returnTo}
            onClose={() => setOpen(false)}
          />
        ) : null}
      </div>
    </EntitlementProvider>
  );
}
