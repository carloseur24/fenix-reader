/**
 * The plan catalog: one pure source for plan ids, names, prices, intervals,
 * limits, feature matrix and CTA targets.
 *
 * The landing page renders this module directly; the accounts/billing phase
 * consumes the same rows server-side. Keep it free of DOM, network, locale and
 * clock reads so both a React island and a Node test can import it unchanged.
 *
 * Names are proper nouns and do not translate. Taglines and feature labels are
 * user-facing prose and live in `src/components/landing/copy.ts`, keyed by the
 * ids below.
 */

export type PlanId = 'brasa' | 'llama' | 'fenix';

/** Billing period. Free has no period, so it gets its own value. */
export type PlanInterval = 'forever' | 'month' | 'year';

/**
 * Feature matrix ids. A plan's list is ordered for display; presence means the
 * capability is included (limits still decide how much of it is usable).
 */
export type PlanFeatureId =
  | 'library'
  | 'notes'
  | 'listen'
  | 'compare'
  | 'ask'
  | 'translateSample'
  | 'translateStudio'
  | 'byok';

/** Daily allowances enforced by the hosted AI gateway. */
export interface PlanLimits {
  /** Hosted Ask questions per day. `0` means unavailable. */
  chatPerDay: number;
  /** Hosted Quick actions (define, translate one selection) per day. */
  quickPerDay: number;
  /** Translation-studio chapters per day. */
  translationChapterSample: number;
}

/** Where a plan's button points. Paid CTAs carry the app's upgrade intent. */
export type PlanCta =
  | { kind: 'free'; href: '/library' }
  | { kind: 'paid'; href: `/library?upgrade=${PlanId}`; upgrade: PlanId };

/** Tagline ids resolved by the landing copy module. */
export type PlanTaglineKey = 'free' | 'monthly' | 'annual';

export interface Plan {
  id: PlanId;
  /** Proper noun, identical in every language. */
  name: string;
  /** Whole US dollars. `0` for the free plan. */
  priceUsd: number;
  interval: PlanInterval;
  tagline: PlanTaglineKey;
  limits: PlanLimits;
  features: readonly PlanFeatureId[];
  cta: PlanCta;
  /** Exactly one plan carries the landing-page badge. */
  popular: boolean;
}

/** Monthly price of the paid plan, in whole US dollars. */
export const MONTHLY_PRICE_USD = 15;

/**
 * Fénix bills ten months for a year: the two free months are the annual
 * discount. Keeping the annual price derived makes the 10x contract structural
 * instead of a comment a future edit can break.
 */
export const ANNUAL_PAID_MONTHS = 10;
export const ANNUAL_PRICE_USD = MONTHLY_PRICE_USD * ANNUAL_PAID_MONTHS;
export const MONTHS_PER_YEAR = 12;

/** Configurable free allowance: the values Phase 4 asserts and Plan 9 bills. */
export const FREE_LIMITS: PlanLimits = {
  chatPerDay: 20,
  quickPerDay: 30,
  translationChapterSample: 1,
};

/** Pro fair-use allowance, shared by Llama and Fénix. */
export const PRO_LIMITS: PlanLimits = {
  chatPerDay: 1_000,
  quickPerDay: 2_000,
  translationChapterSample: 300,
};

const CORE_FEATURES = ['library', 'notes', 'listen', 'compare', 'ask'] as const;
const BRASA_FEATURES = [...CORE_FEATURES, 'translateSample', 'byok'] as const;
const PRO_FEATURES = [...CORE_FEATURES, 'translateStudio', 'byok'] as const;

export const PLANS: readonly Plan[] = [
  {
    id: 'brasa',
    name: 'Brasa',
    priceUsd: 0,
    interval: 'forever',
    tagline: 'free',
    limits: { ...FREE_LIMITS },
    features: BRASA_FEATURES,
    cta: { kind: 'free', href: '/library' },
    popular: false,
  },
  {
    id: 'llama',
    name: 'Llama',
    priceUsd: MONTHLY_PRICE_USD,
    interval: 'month',
    tagline: 'monthly',
    limits: { ...PRO_LIMITS },
    features: PRO_FEATURES,
    cta: { kind: 'paid', href: '/library?upgrade=llama', upgrade: 'llama' },
    popular: true,
  },
  {
    id: 'fenix',
    name: 'Fénix',
    priceUsd: ANNUAL_PRICE_USD,
    interval: 'year',
    tagline: 'annual',
    limits: { ...PRO_LIMITS },
    features: PRO_FEATURES,
    cta: { kind: 'paid', href: '/library?upgrade=fenix', upgrade: 'fenix' },
    popular: false,
  },
];

export const PLAN_IDS: readonly PlanId[] = PLANS.map((plan) => plan.id);

export const PLAN_BY_ID: Readonly<Record<PlanId, Plan>> = Object.fromEntries(
  PLANS.map((plan) => [plan.id, plan] as const),
) as Record<PlanId, Plan>;

/** Monthly equivalent of an annual price, or `null` for non-annual plans. */
export function monthlyEquivalentUsd(plan: Plan): number | null {
  if (plan.interval !== 'year') return null;
  return plan.priceUsd / MONTHS_PER_YEAR;
}

/** Dollars saved by paying yearly instead of twelve monthly payments. */
export function annualSavingsUsd(): number {
  return MONTHLY_PRICE_USD * MONTHS_PER_YEAR - ANNUAL_PRICE_USD;
}
