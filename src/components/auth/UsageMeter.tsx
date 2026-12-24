/**
 * The daily AI allowance line.
 *
 * One small, quiet meter shared by Ask, the selection result card and the
 * translation studio. It renders "Free plan · X left today", the next UTC reset
 * and a Pro entry point; when the plan's limit is `0` it says the feature is
 * unavailable instead. Checkout is deliberately absent until Phase 4, so the
 * free plan's entry is a "Soon" label, never a link. A 429 renders the same
 * sentence through the i18n key the transport selects, never the gateway's raw
 * text.
 *
 * The meter never authorizes anything: `consume_quota` at the gateway is the
 * only place a request is allowed or denied. Reading, notes and bookmarks do
 * not mount this component and therefore never consume quota.
 */
import { useT } from '../../i18n';
import { PLAN_BY_ID } from '../../lib/plans/catalog';
import { billingGate } from '../../lib/plans/gates';
import {
  resetCountdown,
  useUsage,
  type QuotaKind,
} from '../../lib/usage';
import './usage.css';

interface Props {
  kind: QuotaKind;
  /** `ask` sits in the composer dock; `selection` is the compact result line. */
  variant?: 'ask' | 'selection';
}

function formatCount(value: number, locale: string): string {
  try {
    return new Intl.NumberFormat(locale === 'es' ? 'es' : 'en').format(value);
  } catch {
    return String(value);
  }
}

export default function UsageMeter({ kind, variant = 'ask' }: Props) {
  const { t, locale } = useT();
  const usage = useUsage(kind);
  const billing = billingGate();

  if (!usage.visible) return null;

  if (!usage.ready) {
    if (!usage.loading) return null;
    return (
      <p
        className="usage-meter usage-meter--loading"
        role="status"
        data-usage-kind={kind}
        data-usage-state="loading"
      >
        {t('usage.loading')}
      </p>
    );
  }

  const planName = usage.plan ? PLAN_BY_ID[usage.plan].name : '';
  const free = usage.plan === 'brasa';

  let line: string;
  let state: 'ready' | 'exhausted' | 'unavailable';
  if (usage.unavailable) {
    line = t('usage.unavailable');
    state = 'unavailable';
  } else if (usage.remaining === null) {
    line = t('usage.unlimited', { plan: planName });
    state = 'ready';
  } else if (free) {
    line = t('usage.freeMeter', {
      remaining: formatCount(usage.remaining, locale),
    });
    state = usage.remaining === 0 ? 'exhausted' : 'ready';
  } else {
    line = t('usage.proMeter', {
      plan: planName,
      remaining: formatCount(usage.remaining, locale),
    });
    state = usage.remaining === 0 ? 'exhausted' : 'ready';
  }

  const countdown =
    usage.remaining !== null && usage.resetsAt
      ? resetCountdown(usage.resetsAt)
      : null;
  const resetText = countdown
    ? countdown.soon
      ? t('usage.resetsSoon')
      : t('usage.resetsInHours', { hours: countdown.hours })
    : null;

  return (
    <p
      className={`usage-meter usage-meter--${variant} usage-meter--${state}`}
      role="status"
      aria-live="polite"
      data-usage-kind={kind}
      data-usage-plan={usage.plan ?? undefined}
      data-usage-state={state}
      data-usage-remaining={usage.remaining ?? undefined}
      data-usage-limit={usage.limit ?? undefined}
    >
      <span className="usage-meter__line">{line}</span>
      {resetText ? (
        <span className="usage-meter__reset">{resetText}</span>
      ) : null}
      {free ? (
        billing.ready ? (
          <a
            className="usage-meter__cta"
            href={PLAN_BY_ID.llama.cta.href}
            title={t('usage.proCtaHint')}
            data-usage-cta="true"
            data-upgrade={PLAN_BY_ID.llama.id}
          >
            {t('usage.proCta')}
          </a>
        ) : (
          <span
            className="usage-meter__cta usage-meter__cta--soon"
            title={t('plans.billingSoonHint')}
            data-usage-cta="soon"
          >
            {t('plans.upgradeSoon')}
          </span>
        )
      ) : null}
    </p>
  );
}
