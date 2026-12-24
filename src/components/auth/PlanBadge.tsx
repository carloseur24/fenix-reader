/**
 * The account's plan line.
 *
 * Everything shown here comes from `useEntitlement()`: the plan name, the
 * period end and the cancel flag. There is no fallback to an email domain, a
 * URL parameter, localStorage or a client boolean. While the RPC is in flight
 * the badge says so; a failed read settles on Brasa and never on Pro.
 *
 * A manual plan is a one-time payment: it says "access through", never
 * "renews". The Manage button opens the billing sheet; it carries
 * `data-manage-subscription` so the TWA guard hides it with the paid CTAs.
 */
import { useT } from '../../i18n';
import { useEntitlement } from '../../lib/auth/entitlement';
import { PLAN_BY_ID } from '../../lib/plans/catalog';

interface Props {
  /** Open the account's manage-subscription sheet. */
  readonly onManage?: () => void;
}

function formatPeriodEnd(iso: string | null, locale: string): string | null {
  if (!iso) return null;

  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;

  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(
      date,
    );
  } catch {
    return null;
  }
}

export default function PlanBadge({ onManage }: Props) {
  const { t, locale } = useT();
  const { loading, entitlement, isPro } = useEntitlement();

  const plan = PLAN_BY_ID[entitlement.plan];
  const interval =
    plan.interval === 'month'
      ? t('plans.perMonth')
      : plan.interval === 'year'
        ? t('plans.perYear')
        : t('plans.free');
  const periodEnd = formatPeriodEnd(entitlement.currentPeriodEnd, locale);

  let detail: string | null = null;
  if (!loading) {
    if (entitlement.status === 'past_due') {
      detail = t('plans.pastDue');
    } else if (
      entitlement.status !== 'free' &&
      entitlement.status !== 'active' &&
      entitlement.status !== 'trialing'
    ) {
      detail = t('plans.ended');
    } else if (isPro && periodEnd) {
      if (entitlement.source === 'manual') {
        detail = t('billing.manageAccessUntil', { date: periodEnd });
      } else {
        detail = entitlement.cancelAtPeriodEnd
          ? t('plans.endsOn', { date: periodEnd })
          : t('plans.renewsOn', { date: periodEnd });
      }
    } else if (isPro && entitlement.source === 'manual') {
      detail = t('billing.manageNoRenewal');
    } else if (isPro && entitlement.cancelAtPeriodEnd) {
      detail = t('plans.cancelsAtPeriodEnd');
    }
  }

  return (
    <>
      <p
        className="auth-menu__plan"
        data-plan={loading ? 'loading' : entitlement.plan}
        aria-live="polite"
      >
        {loading
          ? t('plans.loading')
          : t('plans.badge', { plan: plan.name, interval })}
      </p>

      {detail ? (
        <p
          className="auth-menu__notice"
          role="status"
          data-entitlement-status={entitlement.status}
        >
          {detail}
        </p>
      ) : null}

      {onManage ? (
        <button
          type="button"
          className="auth-menu__item"
          data-manage-subscription="true"
          onClick={onManage}
        >
          <span>{t('plans.manage')}</span>
          <span aria-hidden="true">→</span>
        </button>
      ) : null}
    </>
  );
}
