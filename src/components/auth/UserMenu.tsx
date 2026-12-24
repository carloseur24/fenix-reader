/**
 * Signed-in header control.
 *
 * The trigger is an initials avatar plus the account email; the popover holds
 * the email, the authoritative plan badge, Manage subscription, the deletion
 * request and Sign out. Plan, renewal and cancel state come only from
 * `PlanBadge`, which reads the server entitlement — no price or plan is
 * inferred here. Manage and upgrade are separate sheets so the popover stays a
 * small account menu.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { useT } from '../../i18n';
import { deleteAccount, signOut } from '../../lib/auth/actions';
import type { PlanId } from '../../lib/plans/catalog';
import ManageSubscription from '../billing/ManageSubscription';
import UpgradeSheet from '../billing/UpgradeSheet';
import PlanBadge from './PlanBadge';

interface Props {
  user: User;
}

function displayNameFor(user: User): string {
  const metadata = user.user_metadata ?? {};
  const full = typeof metadata.full_name === 'string' ? metadata.full_name.trim() : '';
  const name = typeof metadata.name === 'string' ? metadata.name.trim() : '';
  return full || name;
}

function initialsFor(user: User): string {
  const source = displayNameFor(user) || user.email?.trim() || '?';
  const parts = source.split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? '?';
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '';
  return `${first}${last}`.toUpperCase();
}

function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg
      className={`auth-menu__chevron${open ? ' is-open' : ''}`}
      viewBox="0 0 16 16"
      width="14"
      height="14"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="m4 6 4 4 4-4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="square"
      />
    </svg>
  );
}

export default function UserMenu({ user }: Props) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<'signOut' | 'delete' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [upgradePlan, setUpgradePlan] = useState<PlanId | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const close = useCallback((restoreFocus = true) => {
    setOpen(false);
    setConfirmDelete(false);
    if (restoreFocus) {
      requestAnimationFrame(() => triggerRef.current?.focus());
    }
  }, []);

  const focusItem = (selector: string) => {
    requestAnimationFrame(() => {
      panelRef.current?.querySelector<HTMLButtonElement>(selector)?.focus();
    });
  };

  // Pointer outside and Escape close the popover. Capture-phase Escape keeps
  // the mobile rail or reader sheet from handling the same press.
  useEffect(() => {
    if (!open) return undefined;

    requestAnimationFrame(() => panelRef.current?.focus());

    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      if (!rootRef.current?.contains(event.target)) close(false);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, close]);

  const handleSignOut = async () => {
    if (busy) return;
    setBusy('signOut');
    setNotice(null);

    const result = await signOut();
    if (!result.ok) {
      setBusy(null);
      setNotice(t('auth.signOutFailed'));
    }
  };

  const handleDelete = async () => {
    if (busy) return;

    if (!confirmDelete) {
      setConfirmDelete(true);
      setNotice(null);
      focusItem('[data-auth-delete-confirm]');
      return;
    }

    setBusy('delete');
    setNotice(null);
    const result = await deleteAccount();
    setBusy(null);
    setConfirmDelete(false);
    setNotice(result.ok ? t('auth.deleteRequested') : t('auth.deleteFailed'));
    focusItem('[data-auth-delete-request]');
  };

  const email = user.email?.trim() || t('auth.noEmail');
  const name = displayNameFor(user);
  const initials = initialsFor(user);

  return (
    <div className="auth-menu" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="auth-menu__trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? 'auth-account-panel' : undefined}
        aria-label={t('auth.avatarLabel', { email })}
        onClick={() => {
          if (open) {
            close();
            return;
          }
          setOpen(true);
        }}
      >
        <span className="auth-menu__avatar" aria-hidden="true">
          {initials}
        </span>
        <span className="auth-menu__email">{email}</span>
        <ChevronIcon open={open} />
      </button>

      {open ? (
        <div
          ref={panelRef}
          className="auth-menu__panel"
          id="auth-account-panel"
          role="dialog"
          aria-label={t('auth.account')}
          tabIndex={-1}
        >
          <div className="auth-menu__head">
            <span className="auth-menu__avatar auth-menu__avatar--lg" aria-hidden="true">
              {initials}
            </span>
            <div className="auth-menu__identity">
              <p className="auth-menu__name">{name || email}</p>
              <p className="auth-menu__email-full">{email}</p>
            </div>
          </div>

          <PlanBadge
            onManage={() => {
              setNotice(null);
              setManageOpen(true);
            }}
          />

          {notice ? (
            <p className="auth-menu__notice" role="status">
              {notice}
            </p>
          ) : null}

          {confirmDelete ? (
            <div className="auth-menu__confirm">
              <p>{t('auth.deleteConfirm')}</p>
              <button
                type="button"
                className="auth-menu__item auth-menu__item--danger"
                data-auth-delete-confirm="true"
                onClick={() => void handleDelete()}
                disabled={busy !== null}
              >
                {busy === 'delete' ? t('auth.deleteBusy') : t('auth.deleteAccount')}
              </button>
              <button
                type="button"
                className="auth-menu__item"
                onClick={() => {
                  setConfirmDelete(false);
                  focusItem('[data-auth-delete-request]');
                }}
                disabled={busy !== null}
              >
                {t('auth.deleteCancel')}
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="auth-menu__item auth-menu__item--danger"
              data-auth-delete-request="true"
              onClick={() => void handleDelete()}
              disabled={busy !== null}
            >
              {t('auth.deleteAccount')}
            </button>
          )}

          <button
            type="button"
            className="auth-menu__item"
            onClick={() => void handleSignOut()}
            disabled={busy !== null}
          >
            {busy === 'signOut' ? t('auth.signingOut') : t('auth.signOut')}
          </button>
        </div>
      ) : null}

      {manageOpen ? (
        <ManageSubscription
          onClose={() => setManageOpen(false)}
          onUpgrade={(planId) => {
            setManageOpen(false);
            setUpgradePlan(planId);
          }}
        />
      ) : null}

      {upgradePlan ? (
        <UpgradeSheet
          initialPlan={upgradePlan}
          onClose={() => setUpgradePlan(null)}
        />
      ) : null}
    </div>
  );
}
