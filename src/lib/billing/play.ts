/**
 * Google Play Billing client, enabled only when
 * `PUBLIC_PLAY_BILLING_ENABLED=true` and the document is a TWA.
 *
 * The client uses the Digital Goods API to read the Play product and the
 * Payment Request API to open the Play purchase sheet. It sends the resulting
 * `purchaseToken` to `/api/play-billing` for server verification; it never
 * acknowledges the purchase on its own and never marks the account Pro. The
 * only authority is the server that writes `subscriptions`.
 */
import { PLAN_BY_ID, type PlanId } from '../plans/catalog';
import { accessToken } from '../auth/session';
import { isTwaDocument } from '../android/twa';
import { getBillingConfig } from './config';
import type {
  BillingInstructions,
  BillingMethod,
  BillingMethodId,
  BillingPortal,
  BillingPortalContext,
  BillingProvider,
  BillingTarget,
  PlayPurchaseResult,
} from './types';

/** Google's Digital Goods service id and Payment Request method. */
const PLAY_BILLING_SERVICE = 'https://play.google.com/billing';
const VERIFY_TIMEOUT_MS = 15_000;

interface DigitalGoodsPrice {
  readonly currency?: string;
  readonly value?: string;
}

interface DigitalGoodsItem {
  readonly itemId: string;
  readonly title?: string;
  readonly description?: string;
  readonly price?: DigitalGoodsPrice;
}

interface DigitalGoodsService {
  getDetails(itemIds: readonly string[]): Promise<readonly DigitalGoodsItem[]>;
}

interface DigitalGoodsWindow extends Window {
  getDigitalGoodsService?: (
    serviceProvider: string,
  ) => Promise<DigitalGoodsService>;
}

interface PlayPaymentDetails {
  readonly purchaseToken?: string;
  readonly orderId?: string;
}

function productFor(planId: PlanId): string | null {
  const products = getBillingConfig().play.products;
  if (planId === 'llama') return products.llama;
  if (planId === 'fenix') return products.fenix;
  return null;
}

function productForMethod(
  planId: PlanId,
  method: BillingMethodId,
): string | null {
  return method === 'play' ? productFor(planId) : null;
}

function playTarget(planId: PlanId): BillingTarget {
  const productId = productFor(planId);
  return productId ? { kind: 'play', productId } : null;
}

/**
 * The TWA is the only place Play Billing exists. A normal browser build always
 * uses the manual provider even when the flag is set, so a web visitor never
 * sees an Android-only purchase surface.
 */
export function isPlayBillingAvailable(): boolean {
  return (
    getBillingConfig().play.enabled &&
    isTwaDocument() &&
    (productFor('llama') !== null || productFor('fenix') !== null)
  );
}

function playPortalUrl(planId?: PlanId): string | null {
  const config = getBillingConfig();
  if (!config.play.packageName) return null;

  const url = new URL('https://play.google.com/store/account/subscriptions');
  url.searchParams.set('package', config.play.packageName);
  const productId = planId ? productFor(planId) : null;
  if (productId) url.searchParams.set('sku', productId);
  return url.href;
}

async function verifyPurchase(
  purchaseToken: string,
  productId: string,
): Promise<'verified' | 'pending' | 'not-configured'> {
  const token = await accessToken();
  if (!token) return 'pending';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), VERIFY_TIMEOUT_MS);

  try {
    const response = await fetch('/api/play-billing', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'verify',
        purchaseToken,
        productId,
        packageName: getBillingConfig().play.packageName,
      }),
      signal: controller.signal,
    });

    if (
      response.status === 404 ||
      response.status === 501 ||
      response.status === 503
    ) {
      return 'not-configured';
    }

    if (!response.ok) return 'pending';

    const payload = (await response.json().catch(() => null)) as
      | { verified?: boolean; code?: string }
      | null;

    if (payload?.verified === true) return 'verified';
    if (
      payload?.code === 'not_configured' ||
      payload?.code === 'not_implemented' ||
      payload?.code === 'disabled'
    ) {
      return 'not-configured';
    }
    return 'pending';
  } catch {
    return 'pending';
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Open the Play purchase sheet for a paid plan.
 *
 * The caller shows the returned state; it must not call `useEntitlement` with a
 * local override. `verified` is only possible when `/api/play-billing` answered
 * `verified: true`, and even then the account menu re-reads the server snapshot.
 */
export async function purchaseWithPlay(
  planId: PlanId,
): Promise<PlayPurchaseResult> {
  const config = getBillingConfig();
  if (!config.play.enabled) {
    return { status: 'unavailable', reason: 'flag' };
  }
  if (!isTwaDocument()) {
    return { status: 'unavailable', reason: 'twa' };
  }

  const productId = productFor(planId);
  if (!productId) {
    return { status: 'unavailable', reason: 'product' };
  }
  if (typeof window === 'undefined') {
    return { status: 'unavailable', reason: 'api' };
  }

  const serviceFactory = (window as DigitalGoodsWindow)
    .getDigitalGoodsService;
  if (typeof serviceFactory !== 'function') {
    return { status: 'unavailable', reason: 'api' };
  }

  let service: DigitalGoodsService;
  let items: readonly DigitalGoodsItem[];
  try {
    service = await serviceFactory.call(window, PLAY_BILLING_SERVICE);
    items = await service.getDetails([productId]);
  } catch {
    return { status: 'unavailable', reason: 'api' };
  }

  const item = items.find((candidate) => candidate.itemId === productId);
  if (!item) return { status: 'unavailable', reason: 'product' };

  if (typeof PaymentRequest === 'undefined') {
    return { status: 'unavailable', reason: 'api' };
  }

  const plan = PLAN_BY_ID[planId];
  const currency = item.price?.currency?.trim() || 'USD';
  const value = item.price?.value?.trim() || plan.priceUsd.toFixed(2);

  let request: PaymentRequest;
  try {
    request = new PaymentRequest(
      [
        {
          supportedMethods: PLAY_BILLING_SERVICE,
          data: { sku: productId },
        },
      ],
      {
        total: {
          label: `fenixReader · ${plan.name}`,
          amount: { currency, value },
        },
      },
    );
  } catch {
    return { status: 'unavailable', reason: 'api' };
  }

  try {
    if (typeof request.canMakePayment === 'function') {
      const canPay = await request.canMakePayment();
      if (!canPay) return { status: 'unavailable', reason: 'api' };
    }
  } catch {
    return { status: 'unavailable', reason: 'api' };
  }

  let response: PaymentResponse;
  try {
    response = await request.show();
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return { status: 'cancelled' };
    }
    return {
      status: 'failed',
      code: error instanceof Error ? error.name : null,
    };
  }

  const details = (response.details ?? {}) as PlayPaymentDetails;
  const purchaseToken = details.purchaseToken?.trim() ?? '';

  if (!purchaseToken) {
    try {
      await response.complete('fail');
    } catch {
      // The Play sheet may already be closed; the missing token is the result.
    }
    return { status: 'failed', code: 'missing_purchase_token' };
  }

  const verification = await verifyPurchase(purchaseToken, productId);

  try {
    // The server owns acknowledgement. Completing the sheet only closes the
    // browser UI; it does not grant access.
    await response.complete('success');
  } catch {
    // The purchase already happened; verification is the important result.
  }

  return {
    status: 'purchased',
    verification,
    orderId: details.orderId?.trim() || null,
  };
}

export const playBillingProvider: BillingProvider = {
  id: 'play',

  methods(planId: PlanId): readonly BillingMethod[] {
    // `getBillingProvider()` already keeps Play out of a browser, but the flag
    // is the second half of the policy: a TWA with the flag off must show the
    // support path, never a purchase method with a product id.
    if (!getBillingConfig().play.enabled) return [];
    const target = playTarget(planId);
    if (!target) return [];
    return [{ id: 'play', supportOnly: false, target }];
  },

  instructions(
    planId: PlanId,
    method: BillingMethodId,
  ): BillingInstructions {
    const target = getBillingConfig().play.enabled
      ? productForMethod(planId, method)
      : null;
    return {
      planId,
      method,
      amountUsd: PLAN_BY_ID[planId].priceUsd,
      referenceRequired: false,
      steps: target
        ? ['play-checkout', 'play-verify', 'wait-review']
        : ['contact-support', 'send-receipt'],
      target: target ? playTarget(planId) : null,
      supportOnly: target === null,
    };
  },

  portal(context: BillingPortalContext): BillingPortal {
    const config = getBillingConfig();
    const url = playPortalUrl(context.planId);
    if (context.source === 'play' && url) {
      return { kind: 'play', url, support: config.support };
    }
    return { kind: 'support', support: config.support };
  },
};
