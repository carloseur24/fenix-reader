/**
 * Public billing surface.
 *
 * `getBillingProvider()` is the single switch: a normal browser gets manual
 * links/handles; a TWA gets the Play provider, which returns no methods until
 * `PUBLIC_PLAY_BILLING_ENABLED=true` and a product id exist. That ordering is
 * intentional: a TWA must never fall back to manual links if the flag is off.
 */
import { isTwaDocument } from '../android/twa';
import { manualPaymentProvider } from './manual';
import { playBillingProvider } from './play';
import type { BillingProvider } from './types';

export {
  DEFAULT_SUPPORT_EMAIL,
  getBillingConfig,
  getSupportLinks,
  httpsUrl,
  isPlayBillingEnabled,
  parseBillingConfig,
} from './config';
export type {
  BillingConfig,
  BillingEnv,
  ManualPaymentConfig,
  PlayBillingConfig,
  PlayProductConfig,
  TropipayLinks,
} from './config';
export { manualPaymentProvider } from './manual';
export {
  isPlayBillingAvailable,
  playBillingProvider,
  purchaseWithPlay,
} from './play';
export {
  createPaymentRequest,
  fetchMyPaymentRequests,
  hasPendingRequest,
  isManualPaymentMethod,
  parsePaymentRequest,
} from './requests';
export type {
  BillingInstructionStep,
  BillingInstructions,
  BillingMethod,
  BillingMethodId,
  BillingPortal,
  BillingPortalContext,
  BillingProvider,
  BillingProviderId,
  BillingTarget,
  CreatePaymentRequestInput,
  CreatePaymentRequestResult,
  ManualPaymentMethodId,
  PaymentRequestErrorCode,
  PaymentRequestRecord,
  PaymentRequestStatus,
  PlayPurchaseResult,
  SupportLinks,
} from './types';

export interface BillingProviderOptions {
  /** Test seam; production reads the document marker. */
  readonly twa?: boolean;
}

/**
 * The active provider for this document. In a TWA the Play provider is chosen
 * even when the flag is off, so a manual link can never leak into Android.
 */
export function getBillingProvider(
  options: BillingProviderOptions = {},
): BillingProvider {
  const twa = options.twa ?? isTwaDocument();
  return twa ? playBillingProvider : manualPaymentProvider;
}
