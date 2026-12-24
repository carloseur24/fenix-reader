/**
 * One sign-in dialog for every entry point.
 *
 * Google is the primary path; an email magic link is the fallback. The sheet
 * is portalled above the rail, traps Tab, closes on Escape or a backdrop press,
 * and restores focus to whatever opened it. It never opens on its own: the
 * header button and the Ask gate both mount it explicitly.
 */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useT, type MessageKey } from '../../i18n';
import { isEmailAddress, signInWithGoogle, signInWithOtp } from '../../lib/auth/actions';
import type { SignInReason } from '../../lib/auth/events';

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

interface Props {
  reason?: SignInReason;
  /** Same-origin path + query to return to after the redirect. */
  returnTo?: string;
  onClose: () => void;
}

function errorKey(code?: string): MessageKey {
  switch (code) {
    case 'email_address_invalid':
      return 'auth.invalidEmail';
    case 'over_email_send_rate_limit':
    case 'over_request_rate_limit':
      return 'auth.rateLimited';
    case 'otp_disabled':
    case 'email_provider_disabled':
    case 'email_address_not_authorized':
    case 'signup_disabled':
      return 'auth.emailUnavailable';
    case 'provider_disabled':
    case 'validation_failed':
      return 'auth.googleUnavailable';
    case 'not_configured':
      return 'auth.notConfigured';
    default:
      return 'auth.error';
  }
}

function GoogleMark() {
  return (
    <svg
      className="auth-btn__mark"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      aria-hidden="true"
      focusable="false"
    >
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.44a5.5 5.5 0 0 1-2.39 3.62v3h3.86c2.26-2.08 3.58-5.15 3.58-8.86Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.9l-3.86-3c-1.07.72-2.44 1.15-4.07 1.15-3.13 0-5.78-2.11-6.72-4.96H1.3v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.29a7.2 7.2 0 0 1 0-4.58V6.6H1.3a12 12 0 0 0 0 10.8l3.98-3.11Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.43-3.43A11.96 11.96 0 0 0 12 0 12 12 0 0 0 1.3 6.6l3.98 3.11C6.22 6.86 8.87 4.75 12 4.75Z"
      />
    </svg>
  );
}

export default function SignInSheet({ reason = 'default', returnTo, onClose }: Props) {
  const { t } = useT();
  const titleId = useId();
  const ledeId = useId();
  const emailId = useId();

  const panelRef = useRef<HTMLElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<'google' | 'email' | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [email, setEmail] = useState('');

  // Focus, body lock and focus restore. The opener may be the header button or
  // the composer inside the rail; hand focus back only if it still exists.
  useEffect(() => {
    const previous =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panelRef.current?.focus();

    return () => {
      document.body.style.overflow = previousOverflow;
      if (previous && document.contains(previous)) previous.focus();
    };
  }, []);

  // Escape and the focus trap. Capture phase keeps the rail's own trap from
  // pulling focus behind the dialog.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }

      if (event.key !== 'Tab') return;
      event.stopPropagation();

      const panel = panelRef.current;
      if (!panel) return;

      const focusable = Array.from(
        panel.querySelectorAll<HTMLElement>(FOCUSABLE),
      ).filter((node) => node.getClientRects().length > 0);

      if (focusable.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (event.shiftKey && (active === first || active === panel)) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first?.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  // The submit button disappears when the link is sent; keep keyboard focus
  // inside the dialog instead of dropping it to the page body.
  useEffect(() => {
    if (sentTo) panelRef.current?.focus();
  }, [sentTo]);

  const handleGoogle = async () => {
    if (busy) return;
    setBusy('google');
    setError(null);

    const result = await signInWithGoogle({ returnTo });
    if (!result.ok) {
      setError(errorKey(result.code));
      setBusy(null);
    }
    // Success navigates away; keep the button in its busy state.
  };

  const handleEmail = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;

    const value = email.trim();
    setError(null);
    if (!value || !isEmailAddress(value)) {
      setError('auth.invalidEmail');
      emailRef.current?.focus();
      return;
    }

    setBusy('email');
    const result = await signInWithOtp(value, { returnTo });
    setBusy(null);

    if (!result.ok) {
      setError(errorKey(result.code));
      return;
    }

    setSentTo(value);
  };

  const chooseDifferentEmail = () => {
    setSentTo(null);
    setError(null);
    setEmail('');
    requestAnimationFrame(() => emailRef.current?.focus());
  };

  const sheet = (
    <div
      className="auth-layer"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={panelRef}
        className="auth-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={ledeId}
        tabIndex={-1}
      >
        <header className="auth-sheet__head">
          <p className="auth-sheet__kicker">{t('auth.account')}</p>
          <button
            type="button"
            className="auth-sheet__close"
            onClick={onClose}
            aria-label={t('auth.close')}
          >
            <span aria-hidden="true">×</span>
          </button>
        </header>

        <h2 className="auth-sheet__title" id={titleId}>
          {reason === 'ask' ? t('auth.askTitle') : t('auth.title')}
        </h2>
        <p className="auth-sheet__lede" id={ledeId}>
          {reason === 'ask' ? t('auth.askLede') : t('auth.lede')}
        </p>

        {reason === 'ask' ? (
          <p className="auth-sheet__return" data-auth-goal-kept="true">
            {t('plans.signInKeepsGoal')}
          </p>
        ) : null}

        {sentTo ? (
          <div className="auth-sent" data-auth-sent="true">
            <p className="auth-sent__title">{t('auth.emailSentTitle')}</p>
            <p className="auth-sent__body" role="status">
              {t('auth.emailSent', { email: sentTo })}
            </p>
            <button
              type="button"
              className="auth-link"
              onClick={chooseDifferentEmail}
            >
              {t('auth.useDifferentEmail')}
            </button>
          </div>
        ) : (
          <>
            <button
              type="button"
              className="auth-btn auth-btn--google"
              onClick={() => void handleGoogle()}
              disabled={busy !== null}
              data-auth-provider="google"
            >
              <GoogleMark />
              <span>
                {busy === 'google' ? t('auth.googleBusy') : t('auth.google')}
              </span>
            </button>

            <p className="auth-sheet__or">
              <span>{t('auth.or')}</span>
            </p>

            <form className="auth-form" onSubmit={handleEmail} noValidate>
              <label className="auth-form__label" htmlFor={emailId}>
                {t('auth.emailLabel')}
              </label>
              <input
                ref={emailRef}
                id={emailId}
                className="auth-form__input"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                placeholder={t('auth.emailPlaceholder')}
                value={email}
                disabled={busy !== null}
                aria-invalid={error === 'auth.invalidEmail' ? true : undefined}
                onChange={(event) => {
                  setEmail(event.target.value);
                  if (error === 'auth.invalidEmail') setError(null);
                }}
              />
              <button
                type="submit"
                className="auth-btn auth-btn--primary"
                disabled={busy !== null || email.trim().length === 0}
                data-auth-provider="email"
              >
                {busy === 'email' ? t('auth.emailBusy') : t('auth.emailSubmit')}
              </button>
            </form>
          </>
        )}

        {error ? (
          <p className="auth-sheet__error" role="alert" data-auth-error={error}>
            {t(error)}
          </p>
        ) : null}

        <p className="auth-sheet__privacy">
          {t('auth.privacy')}{' '}
          <a href="/privacy" lang="en">
            {t('auth.privacyLink')}
          </a>
        </p>
        <p className="auth-sheet__return">{t('auth.returnNote')}</p>
      </section>
    </div>
  );

  if (typeof document === 'undefined') return null;
  return createPortal(sheet, document.body);
}
