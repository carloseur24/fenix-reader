/**
 * Manual/P2P payment provider.
 *
 * The operator receives money by pay link or transfer handle and approves each
 * payment in the Supabase dashboard. There is no merchant of record, no card
 * data and no automatic recurring charge. A missing link/handle is a
 * support-only method: the sheet explains how to reach the operator, and never
 * renders a placeholder or a guessed URL.
 */
import { PLAN_BY_ID, type PlanId } from '../plans/catalog';
import { getBillingConfig } from './config';
import type {
  BillingInstructionStep,
  BillingInstructions,
  BillingMethod,
  BillingMethodId,
  BillingPortal,
  BillingPortalContext,
  BillingProvider,
  BillingTarget,
  ManualPaymentMethodId,
} from './types';

function paidPlanId(planId: PlanId): 'llama' | 'fenix' | null {
  return planId === 'llama' || planId === 'fenix' ? planId : null;
}

function tropipayTarget(planId: PlanId): BillingTarget {
  const config = getBillingConfig();
  const plan = PLAN_BY_ID[planId];
  if (plan.interval === 'month') {
    return config.payments.tropipay.monthly
      ? { kind: 'link', href: config.payments.tropipay.monthly }
      : null;
  }
  if (plan.interval === 'year') {
    return config.payments.tropipay.annual
      ? { kind: 'link', href: config.payments.tropipay.annual }
      : null;
  }
  return null;
}

function targetFor(
  planId: PlanId,
  method: ManualPaymentMethodId,
): BillingTarget {
  const config = getBillingConfig();

  switch (method) {
    case 'tropipay':
      return tropipayTarget(planId);
    case 'binance':
      return config.payments.binance
        ? { kind: 'link', href: config.payments.binance }
        : null;
    case 'paypal':
      return config.payments.paypal
        ? { kind: 'link', href: config.payments.paypal }
        : null;
    case 'zinli':
      return config.payments.zinli
        ? { kind: 'handle', value: config.payments.zinli }
        : null;
    case 'zelle':
      return config.payments.zelle
        ? { kind: 'handle', value: config.payments.zelle }
        : null;
    default:
      return null;
  }
}

function methodFor(
  planId: PlanId,
  method: ManualPaymentMethodId,
): BillingMethod {
  const target = targetFor(planId, method);
  return { id: method, supportOnly: target === null, target };
}

function stepsFor(target: BillingTarget): readonly BillingInstructionStep[] {
  if (!target) {
    return ['contact-support', 'send-receipt', 'submit-form', 'wait-review'];
  }

  return [
    target.kind === 'link' ? 'open-link' : 'send-handle',
    'send-amount',
    'keep-reference',
    'submit-form',
    'wait-review',
  ];
}

export const manualPaymentProvider: BillingProvider = {
  id: 'manual',

  methods(planId: PlanId): readonly BillingMethod[] {
    if (!paidPlanId(planId)) return [];
    return getBillingConfig().manualMethods.map((method) =>
      methodFor(planId, method),
    );
  },

  instructions(
    planId: PlanId,
    method: BillingMethodId,
  ): BillingInstructions {
    const plan = PLAN_BY_ID[planId];
    const manual = paidPlanId(planId) && method !== 'play'
      ? methodFor(planId, method as ManualPaymentMethodId)
      : { id: method, supportOnly: true, target: null };
    const target = manual.target;

    return {
      planId,
      method,
      amountUsd: plan.priceUsd,
      referenceRequired: true,
      steps: stepsFor(target),
      target,
      supportOnly: target === null,
    };
  },

  portal(_context: BillingPortalContext): BillingPortal {
    // The manual channel has no customer portal. Renewal and cancellation are
    // a conversation with support; the account menu shows that path instead of
    // inventing a checkout URL.
    return {
      kind: 'support',
      support: getBillingConfig().support,
    };
  },
};
