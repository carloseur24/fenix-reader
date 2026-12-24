/**
 * Billing contracts shared by the manual/P2P checkout, the account menu and
 * the Play Billing client.
 *
 * These types are deliberately provider-neutral and free of React, DOM and
 * network reads. A provider describes *how* to pay; it never grants a plan.
 * The only entitlement authority remains the server RPC / `subscriptions` row.
 */
import type { PlanId } from '../plans/catalog';
import type { EntitlementSource } from '../plans/entitlement';

/** Payment rails the web checkout can actually settle by hand. */
export type ManualPaymentMethodId =
  | 'tropipay'
  | 'binance'
  | 'zinli'
  | 'paypal'
  | 'zelle';

/** The manual rails plus Google Play (TWA only). */
export type BillingMethodId = ManualPaymentMethodId | 'play';

export type BillingProviderId = 'manual' | 'play';

/** Where a method sends the reader, if it is configured. */
export type BillingTarget =
  | { readonly kind: 'link'; readonly href: string }
  | { readonly kind: 'handle'; readonly value: string }
  | { readonly kind: 'play'; readonly productId: string }
  | null;

/**
 * One selectable method. `supportOnly` is true when the operator has not
 * configured a link or handle: the UI then offers support instructions and
 * never renders an empty or guessed URL.
 */
export interface BillingMethod {
  readonly id: BillingMethodId;
  readonly supportOnly: boolean;
  readonly target: BillingTarget;
}

/** Stable step ids so the provider stays locale-free. */
export type BillingInstructionStep =
  | 'open-link'
  | 'send-handle'
  | 'send-amount'
  | 'keep-reference'
  | 'submit-form'
  | 'wait-review'
  | 'contact-support'
  | 'send-receipt'
  | 'play-checkout'
  | 'play-verify';

export interface BillingInstructions {
  readonly planId: PlanId;
  readonly method: BillingMethodId;
  /** Whole US dollars from the catalog; the server never trusts a client price. */
  readonly amountUsd: number;
  readonly referenceRequired: boolean;
  readonly steps: readonly BillingInstructionStep[];
  /** `null` on a support-only method, or for Play before a product is set. */
  readonly target: BillingTarget;
  readonly supportOnly: boolean;
}

export interface SupportLinks {
  readonly telegram: string | null;
  readonly whatsapp: string | null;
  readonly email: string | null;
}

export interface BillingPortalContext {
  readonly signedIn: boolean;
  /** The authoritative entitlement source, not a client guess. */
  readonly source?: EntitlementSource;
  readonly planId?: PlanId;
}

export type BillingPortal =
  | {
      readonly kind: 'play';
      readonly url: string;
      readonly support: SupportLinks;
    }
  | {
      readonly kind: 'support';
      readonly support: SupportLinks;
    };

/**
 * The three operations every payment channel implements. A provider may add
 * channel-specific helpers; the UI depends on this surface only.
 */
export interface BillingProvider {
  readonly id: BillingProviderId;
  /** Paid-plan methods, ordered for display. Never returns a dead link. */
  methods(planId: PlanId): readonly BillingMethod[];
  /** Concrete instructions for one method. */
  instructions(planId: PlanId, method: BillingMethodId): BillingInstructions;
  /** Where an existing subscriber manages or renews this channel. */
  portal(context: BillingPortalContext): BillingPortal;
}

/** Payment requests only accept manual rails; Play is verified server-side. */
export type PaymentRequestStatus = 'pending' | 'approved' | 'rejected';

export interface PaymentRequestRecord {
  readonly id: string;
  readonly planId: PlanId;
  readonly method: ManualPaymentMethodId;
  readonly reference: string;
  readonly note: string | null;
  readonly status: PaymentRequestStatus;
  readonly createdAt: string;
  readonly reviewedAt: string | null;
}

export interface CreatePaymentRequestInput {
  readonly planId: PlanId;
  readonly method: ManualPaymentMethodId;
  readonly reference: string;
  readonly note?: string;
}

export type PaymentRequestErrorCode =
  | 'not_configured'
  | 'not_authenticated'
  | 'invalid_plan'
  | 'invalid_method'
  | 'invalid_reference'
  | 'invalid_note'
  | 'request_failed';

export type CreatePaymentRequestResult =
  | { readonly ok: true; readonly request: PaymentRequestRecord }
  | { readonly ok: false; readonly code: PaymentRequestErrorCode };

/** Google Play purchase outcomes. A purchase is never a local Pro grant. */
export type PlayPurchaseResult =
  | {
      readonly status: 'purchased';
      /** `verified` only when the server confirmed the token. */
      readonly verification: 'verified' | 'pending' | 'not-configured';
      readonly orderId: string | null;
    }
  | { readonly status: 'cancelled' }
  | {
      readonly status: 'unavailable';
      readonly reason: 'flag' | 'twa' | 'product' | 'api';
    }
  | { readonly status: 'failed'; readonly code: string | null };
