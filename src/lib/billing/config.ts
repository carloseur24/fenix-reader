/**
 * Public billing configuration.
 *
 * Only `PUBLIC_*` values are read here: Vite inlines them into the browser
 * bundle, so they are public by design. A payment link is public; a Play
 * service-account JSON, an access token or a webhook secret is not and must
 * never be named `PUBLIC_*`.
 *
 * Missing configuration fails closed to support rather than to a dead link:
 * the manual provider still lists the method, marks it `supportOnly`, and the
 * UI shows the support channels instead of a guessed URL.
 */
import type {
  ManualPaymentMethodId,
  SupportLinks,
} from './types';

/** Public business inbox. Env overrides it; it is not a secret. */
export const DEFAULT_SUPPORT_EMAIL = 'carloseur24.fenixreader@gmail.com';

export interface TropipayLinks {
  readonly monthly: string | null;
  readonly annual: string | null;
}

export interface ManualPaymentConfig {
  readonly tropipay: TropipayLinks;
  readonly binance: string | null;
  readonly zinli: string | null;
  readonly paypal: string | null;
  readonly zelle: string | null;
}

export interface PlayProductConfig {
  readonly llama: string | null;
  readonly fenix: string | null;
}

export interface PlayBillingConfig {
  readonly enabled: boolean;
  readonly packageName: string | null;
  readonly products: PlayProductConfig;
}

export interface BillingConfig {
  readonly siteUrl: string;
  readonly support: SupportLinks;
  readonly payments: ManualPaymentConfig;
  readonly play: PlayBillingConfig;
  /** Phone order of the manual methods, used by the sheet. */
  readonly manualMethods: readonly ManualPaymentMethodId[];
}

export interface BillingEnv {
  readonly [key: string]: string | undefined;
}

export const MANUAL_METHODS: readonly ManualPaymentMethodId[] = [
  'tropipay',
  'binance',
  'zinli',
  'paypal',
  'zelle',
];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_HANDLE_LENGTH = 160;

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Only an absolute HTTPS URL can become a payment link. This rejects
 * `javascript:`, protocol-relative values, plain HTTP and stray copy/paste
 * text before any anchor is rendered.
 */
export function httpsUrl(value: unknown): string | null {
  const raw = clean(value);
  if (!raw) return null;

  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:') return null;
    if (!url.hostname || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

/** A transfer handle/address: a short, printable string, not a URL. */
export function paymentHandle(value: unknown): string | null {
  const raw = clean(value);
  if (!raw || raw.length > MAX_HANDLE_LENGTH) return null;
  if (/[\u0000-\u001F\u007F]/.test(raw)) return null;
  return raw;
}

export function supportEmail(value: unknown): string {
  const raw = clean(value);
  return EMAIL_PATTERN.test(raw) ? raw : DEFAULT_SUPPORT_EMAIL;
}

function readEnv(): BillingEnv {
  const env = (import.meta as ImportMeta & { env?: BillingEnv }).env;
  return env ?? {};
}

function parseFlag(value: unknown): boolean {
  return clean(value).toLowerCase() === 'true';
}

/**
 * Pure parser, exported so unit tests can pin every missing/valid branch
 * without touching `import.meta.env`.
 */
export function parseBillingConfig(env: BillingEnv): BillingConfig {
  return {
    siteUrl: httpsUrl(env.PUBLIC_SITE_URL) ?? 'https://fenix-reader.sonderbox.cloud/',
    support: {
      telegram: httpsUrl(env.PUBLIC_SUPPORT_TELEGRAM_URL),
      whatsapp: httpsUrl(env.PUBLIC_SUPPORT_WHATSAPP_URL),
      email: supportEmail(env.PUBLIC_SUPPORT_EMAIL),
    },
    payments: {
      tropipay: {
        monthly: httpsUrl(env.PUBLIC_PAYMENT_TROPIPAY_MONTHLY_URL),
        annual: httpsUrl(env.PUBLIC_PAYMENT_TROPIPAY_ANNUAL_URL),
      },
      binance: httpsUrl(env.PUBLIC_PAYMENT_BINANCE_PAY_URL),
      zinli: paymentHandle(env.PUBLIC_PAYMENT_ZINLI_HANDLE),
      paypal: httpsUrl(env.PUBLIC_PAYMENT_PAYPAL_URL),
      zelle: paymentHandle(env.PUBLIC_PAYMENT_ZELLE_HANDLE),
    },
    play: {
      enabled: parseFlag(env.PUBLIC_PLAY_BILLING_ENABLED),
      packageName: paymentHandle(env.PUBLIC_PLAY_PACKAGE_NAME),
      products: {
        llama: paymentHandle(env.PUBLIC_PLAY_PRODUCT_LLAMA_MONTHLY),
        fenix: paymentHandle(env.PUBLIC_PLAY_PRODUCT_FENIX_ANNUAL),
      },
    },
    manualMethods: MANUAL_METHODS,
  };
}

let cached: BillingConfig | undefined;

/** One parsed answer per page, shared by every billing island. */
export function getBillingConfig(): BillingConfig {
  if (cached === undefined) cached = parseBillingConfig(readEnv());
  return cached;
}

export function getSupportLinks(): SupportLinks {
  return getBillingConfig().support;
}

export function isPlayBillingEnabled(): boolean {
  return getBillingConfig().play.enabled;
}
