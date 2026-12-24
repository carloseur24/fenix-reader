/**
 * Manage subscription sheet.
 *
 * Shows the authoritative plan, period end and channel. Manual payments renew
 * by a new transfer plus a new request; there is no automatic charge. A plan
 * bought through Google Play offers the Play subscription portal instead. The
 * sheet never invents a checkout URL and never changes a plan by itself.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT, type MessageKey } from '../../i18n';
import { useAuth } from '../../lib/auth/use-auth';
import { useEntitlement } from '../../lib/auth/entitlement';
import { markTwaDocument } from '../../lib/android/twa';
import {
  getBillingProvider,
  isPlayBillingEnabled,
} from '../../lib/billing';
import { usePaymentRequests } from '../../lib/billing/use-payment-requests';
import { PLAN_BY_ID } from '../../lib/plans/catalog';
import type {
  BillingPortal,
  PaymentRequestRecord,
  PaymentRequestStatus,
  SupportLinks,
} from '../../lib/billing';
import './billing.css';

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

const STATUS_KEY: Record<PaymentRequestStatus, MessageKey> = {
  pending: 'billing.requestStatus.pending',
  approved: 'billing.requestStatus.approved',
  rejected: 'billing.requestStatus.rejected',
};

function formatDate(iso: string | null, locale: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(date);
  } catch {
    return null;
  }
}

function statusKey(
  status: string,
  pro: boolean,
): MessageKey {
  if (status === 'past_due') return 'billing.manageStatusPastDue';
  if (pro) return 'billing.manageStatusActive';
  if (status === 'free') return 'billing.manageStatusFree';
  return 'billing.manageStatusEnded';
}

function SupportBlock({ links }: { links: SupportLinks }) {
  const { t } = useT();
  const hasAny = Boolean(links.telegram || links.whatsapp || links.email);

  return (
    <section className="billing-support">
      <h3 className="billing-support__title">{t('billing.supportTitle')}</h3>
      <p className="billing-support__body">{t('billing.supportBody')}</p>
      {hasAny ? (
        <div className="billing-support__links">
          {links.telegram ? (
            <a
              className="billing-support__link"
              href={links.telegram}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('billing.supportTelegram')}
            </a>
          ) : null}
          {links.whatsapp ? (
            <a
              className="billing-support__link"
              href={links.whatsapp}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('billing.supportWhatsApp')}
            </a>
          ) : null}
          {links.email ? (
            <a
              className="billing-support__link"
              href={`mailto:${links.email}`}
            >
              {t('billing.supportEmail')}
            </a>
          ) : null}
        </div>
      ) : (
        <p className="billing-note">{t('billing.supportUnavailable')}</p>
      )}
    </section>
  );
}

function RequestRow({ request }: { request: PaymentRequestRecord }) {
  const { t, locale } = useT();
  const date = formatDate(request.createdAt, locale);

  return (
    <li className="billing-request-row" data-request-status={request.status}>
      <span className="billing-request-row__main">
        {t('billing.requestPlan', {
          plan: PLAN_BY_ID[request.planId].name,
          method: t(
            `billing.method.${request.method}` as MessageKey,
          ),
        })}
      </span>
      <span className="billing-request-row__meta">
        {t(STATUS_KEY[request.status])}
        {date ? ` · ${t('billing.requestRequestedOn', { date })}` : ''}
      </span>
    </li>
  );
}

interface Props {
  readonly onClose: () => void;
  /** Open the upgrade sheet with the same plan preselected. */
  readonly onUpgrade?: (planId: 'llama' | 'fenix') => void;
}

export default function ManageSubscription({ onClose, onUpgrade }: Props) {
  const { t, locale } = useT();
  const auth = useAuth();
  const { entitlement, isPro, loading, refresh } = useEntitlement();
  const requests = usePaymentRequests(3);

  const titleId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const [twa] = useState<boolean>(() =>
    typeof document === 'undefined' ? false : markTwaDocument(),
  );

  const provider = getBillingProvider({ twa });
  const plan = PLAN_BY_ID[entitlement.plan];
  const renewPlan =
    entitlement.plan === 'brasa' ? null : entitlement.plan;
  const period = formatDate(entitlement.currentPeriodEnd, locale);
  const portal: BillingPortal = provider.portal({
    signedIn: Boolean(auth.user),
    source: entitlement.source,
    planId: entitlement.plan === 'brasa' ? undefined : entitlement.plan,
  });
  const hidden =
    twa &&
    !(
      provider.id === 'play' &&
      isPlayBillingEnabled() &&
      entitlement.source === 'play' &&
      portal.kind === 'play'
    );

  // Approval happens in the dashboard, so a fresh read on open is the only
  // reliable way to show a just-approved plan.
  useEffect(() => {
    if (hidden) return undefined;
    refresh();
  }, [hidden, refresh]);

  useEffect(() => {
    if (hidden) return undefined;

    const previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panelRef.current?.focus();

    return () => {
      document.body.style.overflow = previousOverflow;
      if (previous && document.contains(previous)) previous.focus();
    };
  }, [hidden]);

  useEffect(() => {
    if (hidden) return undefined;

    const onKeyDown = (event: KeyboardEvent) => {
      if (document.querySelector('.auth-layer')) return;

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
  }, [hidden, onClose]);

  // The account-menu trigger is already hidden in a TWA. A Play subscriber may
  // still manage in Google Play; every manual surface stays unrendered.
  if (hidden) return null;

  const content = (
    <div
      className="billing-layer"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={panelRef}
        className="billing-sheet billing-sheet--manage"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-manage-sheet={provider.id}
      >
        <header className="billing-sheet__head">
          <p className="billing-sheet__kicker">{t('billing.kicker')}</p>
          <button
            type="button"
            className="billing-sheet__close"
            onClick={onClose}
            aria-label={t('billing.close')}
          >
            <span aria-hidden="true">×</span>
          </button>
        </header>

        <h2 className="billing-sheet__title" id={titleId}>
          {t('billing.manageTitle')}
        </h2>
        <p className="billing-sheet__lede">{t('billing.manageLede')}</p>

        {loading ? (
          <p className="billing-status" role="status">
            {t('plans.loading')}
          </p>
        ) : (
          <>
            <dl className="billing-facts">
              <div className="billing-facts__row">
                <dt>{t('billing.managePlan')}</dt>
                <dd>{plan.name}</dd>
              </div>
              <div className="billing-facts__row">
                <dt>{t('billing.manageStatus')}</dt>
                <dd>{t(statusKey(entitlement.status, isPro))}</dd>
              </div>
              <div className="billing-facts__row">
                <dt>{t('billing.manageChannel')}</dt>
                <dd>
                  {entitlement.source === 'play'
                    ? t('billing.managePlay')
                    : entitlement.source === 'manual'
                      ? t('billing.manageManual')
                      : entitlement.source === 'free'
                        ? t('billing.manageFree')
                        : t('billing.manageManual')}
                </dd>
              </div>
            </dl>

            {entitlement.source === 'manual' ? (
              <p className="billing-renewal">
                {period
                  ? t('billing.manageAccessUntil', { date: period })
                  : null}
                {period ? ' · ' : null}
                {t('billing.manageNoRenewal')}
              </p>
            ) : entitlement.source === 'play' ? (
              <p className="billing-renewal">
                {entitlement.cancelAtPeriodEnd
                  ? period
                    ? t('billing.manageEnds', { date: period })
                    : t('billing.managePlay')
                  : period
                    ? t('billing.manageRenews', { date: period })
                    : t('billing.managePlay')}
              </p>
            ) : null}

            {entitlement.source === 'play' ? (
              <section className="billing-portal" data-play-portal="true">
                <h3 className="billing-section__title">
                  {t('billing.managePlayTitle')}
                </h3>
                <p className="billing-section__body">
                  {t('billing.managePlayBody')}
                </p>
                {portal.kind === 'play' ? (
                  <a
                    className="billing-btn billing-btn--primary"
                    href={portal.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {t('billing.managePlayOpen')}
                  </a>
                ) : (
                  <p className="billing-note">{t('billing.manageSupport')}</p>
                )}
              </section>
            ) : (
              <section className="billing-portal" data-manual-portal="true">
                <h3 className="billing-section__title">
                  {t('billing.manageRenewTitle')}
                </h3>
                <p className="billing-section__body">
                  {t('billing.manageRenewBody')}
                </p>
                {onUpgrade && renewPlan ? (
                  <button
                    type="button"
                    className="billing-btn billing-btn--primary"
                    onClick={() => onUpgrade(renewPlan)}
                  >
                    {t('billing.manageRenew', { plan: plan.name })}
                  </button>
                ) : onUpgrade ? (
                  <button
                    type="button"
                    className="billing-btn billing-btn--primary"
                    onClick={() => onUpgrade('llama')}
                  >
                    {t('billing.choosePlan', { plan: PLAN_BY_ID.llama.name })}
                  </button>
                ) : null}
              </section>
            )}

            <section className="billing-history">
              <h3 className="billing-section__title">
                {t('billing.manageRequestsTitle')}
              </h3>
              {requests.loading ? (
                <p className="billing-note" role="status">
                  {t('billing.loading')}
                </p>
              ) : requests.requests.length > 0 ? (
                <ul className="billing-request-list">
                  {requests.requests.map((request) => (
                    <RequestRow key={request.id} request={request} />
                  ))}
                </ul>
              ) : (
                <p className="billing-note">{t('billing.manageNoRequests')}</p>
              )}
            </section>

            <p className="billing-note">{t('billing.manageSupport')}</p>
          </>
        )}

        <SupportBlock links={portal.support} />

        <p className="billing-legal__links">
          <a href="/privacy">{t('billing.legalPrivacy')}</a>
          <a href="/terms">{t('billing.legalTerms')}</a>
        </p>
      </section>
    </div>
  );

  if (typeof document === 'undefined') return null;
  return createPortal(content, document.body);
}
