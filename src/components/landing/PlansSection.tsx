/**
 * The plans section.
 *
 * The catalog is the only source of ids, prices, intervals, limits and CTA
 * targets; this component only formats and lays them out. Hydration is lazy
 * (`client:visible` in the page) because the only interactive part is the
 * billing-period switch — every card and button is already in the server HTML.
 */
import { useState } from 'react';
import {
  PLANS,
  monthlyEquivalentUsd,
  type Plan,
} from '../../lib/plans/catalog';
import { fillCopy, type LandingLocale, type PlansCopy } from './copy';

interface Props {
  copy: PlansCopy;
  locale: LandingLocale;
}

type Billing = 'monthly' | 'annual';

const ACTIVE_PLAN: Record<Billing, Plan['id']> = {
  monthly: 'llama',
  annual: 'fenix',
};

function priceParts(plan: Plan, copy: PlansCopy): { amount: string; period: string } {
  if (plan.interval === 'forever') {
    return { amount: copy.freePrice, period: copy.forever };
  }
  return {
    amount: `$${plan.priceUsd}`,
    period: plan.interval === 'month' ? copy.perMonth : copy.perYear,
  };
}

function ctaLabel(plan: Plan, copy: PlansCopy): string {
  return plan.cta.kind === 'free'
    ? copy.ctaFree
    : fillCopy(copy.ctaPaid, { plan: plan.name });
}

export function PlansSection({ copy, locale }: Props) {
  const [billing, setBilling] = useState<Billing>('monthly');
  const activeId = ACTIVE_PLAN[billing];
  const format = new Intl.NumberFormat(locale === 'es' ? 'es' : 'en');

  return (
    <section className="plans" id="plans" aria-labelledby="plans-title">
      <header className="plans__head">
        <p className="plans__eyebrow">{copy.eyebrow}</p>
        <h2 className="plans__title" id="plans-title">
          {copy.title}
        </h2>
        <p className="plans__lede">{copy.lede}</p>
      </header>

      <div
        className="plans__toggle"
        role="group"
        aria-label={copy.toggleLabel}
      >
        <button
          type="button"
          className="plans__toggle-btn"
          aria-pressed={billing === 'monthly'}
          onClick={() => setBilling('monthly')}
        >
          {copy.monthly}
        </button>
        <button
          type="button"
          className="plans__toggle-btn"
          aria-pressed={billing === 'annual'}
          onClick={() => setBilling('annual')}
        >
          {copy.annual}
          <span className="plans__toggle-note">{copy.twoMonthsFree}</span>
        </button>
      </div>

      <p className="plans__billing-note" aria-live="polite">
        {billing === 'monthly' ? copy.billingNoteMonthly : copy.billingNoteAnnual}
      </p>

      <div className="plans__grid">
        {PLANS.map((plan) => {
          const price = priceParts(plan, copy);
          const annual = monthlyEquivalentUsd(plan);
          const active = plan.id === activeId;
          const chatLimit = fillCopy(copy.limitChat, {
            limit: format.format(plan.limits.chatPerDay),
          });
          const quickLimit = fillCopy(copy.limitQuick, {
            limit: format.format(plan.limits.quickPerDay),
          });
          const translationLimit = fillCopy(
            plan.limits.translationChapterSample === 1
              ? copy.limitTranslationOne
              : copy.limitTranslationMany,
            { limit: format.format(plan.limits.translationChapterSample) },
          );

          return (
            <article
              className="plan-card"
              key={plan.id}
              data-plan={plan.id}
              data-active={active ? 'true' : 'false'}
              aria-labelledby={`plan-${plan.id}-name`}
            >
              <header className="plan-card__head">
                <div className="plan-card__name-row">
                  <h3 className="plan-card__name" id={`plan-${plan.id}-name`}>
                    {plan.name}
                  </h3>
                  {plan.popular && (
                    <p className="plan-card__badge">{copy.popular}</p>
                  )}
                </div>
                <p className="plan-card__tagline">{copy.taglines[plan.tagline]}</p>
                <p className="plan-card__price">
                  <span className="plan-card__amount">{price.amount}</span>{' '}
                  <span className="plan-card__period">{price.period}</span>
                </p>
                {annual !== null && (
                  <p className="plan-card__annual">
                    {fillCopy(copy.annualEquivalent, {
                      price: `$${annual.toFixed(2)}`,
                    })}
                    <span className="plan-card__saving">{copy.twoMonthsFree}</span>
                  </p>
                )}
              </header>

              <ul className="plan-card__features">
                {plan.features.map((feature) => (
                  <li className="plan-card__feature" key={feature}>
                    <span className="plan-card__tick" aria-hidden="true">
                      ✓
                    </span>
                    {copy.featureLabels[feature]}
                  </li>
                ))}
              </ul>

              <div className="plan-card__allowance">
                <p>{chatLimit}</p>
                <p>{quickLimit}</p>
                <p>{translationLimit}</p>
              </div>

              <a
                className="plan-card__cta"
                href={plan.cta.href}
                data-upgrade={plan.cta.kind === 'paid' ? plan.cta.upgrade : undefined}
                aria-describedby={
                  plan.cta.kind === 'paid' ? 'plans-payment-note' : undefined
                }
              >
                {ctaLabel(plan, copy)}
              </a>
            </article>
          );
        })}
      </div>

      <div className="plans__fineprint">
        <p>{copy.taxesNote}</p>
        <p>{copy.cancelNote}</p>
      </div>

      <p className="plans__payment-note" id="plans-payment-note">
        <strong>{copy.paymentNoteTitle}.</strong> {copy.paymentNoteBody}
      </p>
    </section>
  );
}
