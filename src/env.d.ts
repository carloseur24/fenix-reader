/// <reference types="astro/client" />

/**
 * Public runtime contract, read by `src/lib/ai/config.ts` and
 * `src/lib/auth/config.ts`.
 *
 * Everything named `PUBLIC_` is inlined into the client bundle. Never add an
 * API key or a server-only value here; the hosted gateway reads its own
 * `AI_*` variables on the server.
 */
interface ImportMetaEnv {
  /** `byok` (default) or `hosted`. Missing/unknown values fall back to `byok`. */
  readonly PUBLIC_AI_MODE?: string;
  /** Hosted only: human label shown next to the model. */
  readonly PUBLIC_AI_PROVIDER_LABEL?: string;
  /** Hosted only: model id shown in Settings. Empty means "chosen by server". */
  readonly PUBLIC_AI_MODEL?: string;
  /** BYOK prefill, used only until the reader saves their own prefs. */
  readonly PUBLIC_BYOK_PROVIDER?: string;
  readonly PUBLIC_BYOK_MODEL?: string;
  readonly PUBLIC_BYOK_BASE_URL?: string;

  /*
   * Supabase Auth is optional. Both values must be set for the header account
   * control to exist; either one missing keeps the build fully local and
   * signed out. The anon key is public by design — never the service-role key.
   */
  readonly PUBLIC_SUPABASE_URL?: string;
  readonly PUBLIC_SUPABASE_ANON_KEY?: string;

  /*
   * Manual/P2P billing. Every value is public: a payment link or support
   * handle, never a card number, a service key or a Play service account.
   * Missing links are support-only methods, not broken URLs.
   */
  readonly PUBLIC_SITE_URL?: string;
  readonly PUBLIC_SUPPORT_EMAIL?: string;
  readonly PUBLIC_SUPPORT_TELEGRAM_URL?: string;
  readonly PUBLIC_SUPPORT_WHATSAPP_URL?: string;
  readonly PUBLIC_PAYMENT_TROPIPAY_MONTHLY_URL?: string;
  readonly PUBLIC_PAYMENT_TROPIPAY_ANNUAL_URL?: string;
  readonly PUBLIC_PAYMENT_BINANCE_PAY_URL?: string;
  readonly PUBLIC_PAYMENT_ZINLI_HANDLE?: string;
  readonly PUBLIC_PAYMENT_PAYPAL_URL?: string;
  readonly PUBLIC_PAYMENT_ZELLE_HANDLE?: string;

  /*
   * Public business identity for the legal pages (/privacy, /terms). These are
   * public facts, never secrets. A missing value keeps the bracketed
   * `[OPERATOR: ...]` placeholder visible; the build never invents an identity.
   */
  readonly PUBLIC_LEGAL_OPERATOR_NAME?: string;
  readonly PUBLIC_LEGAL_OPERATOR_ID?: string;
  readonly PUBLIC_LEGAL_OPERATOR_ADDRESS?: string;
  readonly PUBLIC_LEGAL_OPERATOR_CITY?: string;

  /*
   * Play Billing client. The public flag is off by default and only affects a
   * TWA document. Product ids are public; the service account is server-only.
   */
  readonly PUBLIC_PLAY_BILLING_ENABLED?: string;
  readonly PUBLIC_PLAY_PACKAGE_NAME?: string;
  readonly PUBLIC_PLAY_PRODUCT_LLAMA_MONTHLY?: string;
  readonly PUBLIC_PLAY_PRODUCT_FENIX_ANNUAL?: string;
}

/**
 * The PWA integration provides this virtual module at build and dev time. Its
 * types live in the transitive @unplugin-pwa/core package, which is not a
 * public export, so declare the sliver this app uses.
 */
declare module 'virtual:pwa-register' {
  export interface RegisterSWOptions {
    immediate?: boolean;
    onNeedRefresh?: () => void;
    onOfflineReady?: () => void;
    onRegisteredSW?: (swScriptUrl: string, registration?: ServiceWorkerRegistration) => void;
    onRegisterError?: (error: Error) => void;
  }

  export function registerSW(options?: RegisterSWOptions): () => Promise<void>;
}
