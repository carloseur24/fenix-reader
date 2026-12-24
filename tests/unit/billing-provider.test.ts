/**
 * Billing provider mapping for Phase 7.
 *
 * Manual/P2P links come only from public env; a missing link becomes a
 * support-only method with no invented URL. A TWA never falls back to manual
 * links, and Play exists only when `PUBLIC_PLAY_BILLING_ENABLED=true`, the
 * document is a TWA and a product id is configured.
 *
 * `billing/config.ts` reads `import.meta.env` through a cast, which Vitest's
 * `vi.stubEnv` cannot patch. The providers always call `getBillingConfig()`,
 * so the test swaps that one function for a parsed config instead.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SUPPORT_EMAIL,
  MANUAL_METHODS,
  httpsUrl,
  parseBillingConfig,
  paymentHandle,
  supportEmail,
  type BillingConfig,
} from '../../src/lib/billing/config';
import { PLAN_BY_ID } from '../../src/lib/plans/catalog';

const state = vi.hoisted(() => ({
  config: null as unknown as BillingConfig,
}));

vi.mock('../../src/lib/billing/config', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../src/lib/billing/config')>();
  return {
    ...actual,
    getBillingConfig: () => state.config,
    getSupportLinks: () => state.config.support,
    isPlayBillingEnabled: () => state.config.play.enabled,
  };
});

import {
  getBillingProvider,
} from '../../src/lib/billing/index';
import { manualPaymentProvider } from '../../src/lib/billing/manual';
import {
  isPlayBillingAvailable,
  playBillingProvider,
  purchaseWithPlay,
} from '../../src/lib/billing/play';

const MANUAL_ENV: Record<string, string> = {
  PUBLIC_SITE_URL: 'https://fenix-reader.example/',
  PUBLIC_SUPPORT_EMAIL: 'support@fenix-reader.example',
  PUBLIC_SUPPORT_TELEGRAM_URL: 'https://t.me/fenixreader',
  PUBLIC_SUPPORT_WHATSAPP_URL: 'https://wa.me/584120000000',
  PUBLIC_PAYMENT_TROPIPAY_MONTHLY_URL: 'https://tropipay.example/pay/llama',
  PUBLIC_PAYMENT_TROPIPAY_ANNUAL_URL: 'https://tropipay.example/pay/fenix',
  PUBLIC_PAYMENT_BINANCE_PAY_URL: 'https://binance.example/pay',
  PUBLIC_PAYMENT_ZINLI_HANDLE: ' fenix-zinli ',
  PUBLIC_PAYMENT_PAYPAL_URL: 'https://paypal.example/pay',
  PUBLIC_PAYMENT_ZELLE_HANDLE: 'fenix@example.com',
};

const PLAY_ENV: Record<string, string> = {
  PUBLIC_PLAY_BILLING_ENABLED: 'true',
  PUBLIC_PLAY_PACKAGE_NAME: 'cloud.sonderbox.fenixreader',
  PUBLIC_PLAY_PRODUCT_LLAMA_MONTHLY: 'llama_monthly',
  PUBLIC_PLAY_PRODUCT_FENIX_ANNUAL: 'fenix_annual',
};

function useConfig(env: Record<string, string> = {}): BillingConfig {
  state.config = parseBillingConfig(env);
  return state.config;
}

function setTwa(value: boolean): void {
  if (value) {
    document.documentElement.dataset.twa = 'true';
  } else {
    delete document.documentElement.dataset.twa;
  }
}

beforeEach(() => {
  useConfig();
});

afterEach(() => {
  setTwa(false);
});

describe('parseBillingConfig', () => {
  it('fails closed to support with no links configured', () => {
    const config = parseBillingConfig({});

    expect(config).toEqual({
      siteUrl: 'https://fenix-reader.sonderbox.cloud/',
      support: {
        telegram: null,
        whatsapp: null,
        email: DEFAULT_SUPPORT_EMAIL,
      },
      payments: {
        tropipay: { monthly: null, annual: null },
        binance: null,
        zinli: null,
        paypal: null,
        zelle: null,
      },
      play: {
        enabled: false,
        packageName: null,
        products: { llama: null, fenix: null },
      },
      manualMethods: MANUAL_METHODS,
    });
  });

  it('maps configured links and transfer handles', () => {
    const config = parseBillingConfig(MANUAL_ENV);

    expect(config.siteUrl).toBe('https://fenix-reader.example/');
    expect(config.support).toEqual({
      telegram: 'https://t.me/fenixreader',
      whatsapp: 'https://wa.me/584120000000',
      email: 'support@fenix-reader.example',
    });
    expect(config.payments).toEqual({
      tropipay: {
        monthly: 'https://tropipay.example/pay/llama',
        annual: 'https://tropipay.example/pay/fenix',
      },
      binance: 'https://binance.example/pay',
      zinli: 'fenix-zinli',
      paypal: 'https://paypal.example/pay',
      zelle: 'fenix@example.com',
    });
  });

  it('falls back to the public support inbox for an invalid email', () => {
    expect(
      parseBillingConfig({ PUBLIC_SUPPORT_EMAIL: 'not-an-email' }).support.email,
    ).toBe(DEFAULT_SUPPORT_EMAIL);
    expect(
      parseBillingConfig({ PUBLIC_SUPPORT_EMAIL: 'ops@example.com' }).support
        .email,
    ).toBe('ops@example.com');
  });

  it('enables Play only for the literal flag value true', () => {
    for (const value of ['true', 'TRUE', ' true ']) {
      expect(
        parseBillingConfig({ PUBLIC_PLAY_BILLING_ENABLED: value }).play.enabled,
      ).toBe(true);
    }
    for (const value of ['1', 'yes', 'false', '']) {
      expect(
        parseBillingConfig({ PUBLIC_PLAY_BILLING_ENABLED: value }).play.enabled,
      ).toBe(false);
    }
  });
});

describe('httpsUrl', () => {
  it('accepts and normalizes an absolute HTTPS URL', () => {
    expect(httpsUrl(' https://pay.example/path ')).toBe(
      'https://pay.example/path',
    );
  });

  it('rejects plain HTTP, script URLs, protocol-relative values and credentials', () => {
    for (const value of [
      'http://pay.example/path',
      'javascript:alert(1)',
      '//pay.example/path',
      'https://user:pass@pay.example/path',
      'pay.example/path',
      '',
      null,
      undefined,
    ]) {
      expect(httpsUrl(value), String(value)).toBeNull();
    }
  });
});

describe('paymentHandle', () => {
  it('keeps a short printable handle', () => {
    expect(paymentHandle('  fenix-zinli  ')).toBe('fenix-zinli');
    expect(paymentHandle('reader@example.com')).toBe('reader@example.com');
  });

  it('rejects empty, over-long, non-string and control-character handles', () => {
    expect(paymentHandle('')).toBeNull();
    expect(paymentHandle('x'.repeat(161))).toBeNull();
    expect(paymentHandle('ok\u0000bad')).toBeNull();
    expect(paymentHandle(42)).toBeNull();
  });
});

describe('supportEmail', () => {
  it('uses the default for anything that is not an email', () => {
    expect(supportEmail('')).toBe(DEFAULT_SUPPORT_EMAIL);
    expect(supportEmail('ops@example.com')).toBe('ops@example.com');
  });
});

describe('manual provider', () => {
  it('lists the five manual rails in order for a paid plan', () => {
    useConfig(MANUAL_ENV);
    const methods = manualPaymentProvider.methods('llama');

    expect(methods.map((method) => method.id)).toEqual([...MANUAL_METHODS]);
    expect(methods.every((method) => method.supportOnly === false)).toBe(true);
  });

  it('maps each rail to its configured target', () => {
    useConfig(MANUAL_ENV);
    const targets = new Map(
      manualPaymentProvider
        .methods('llama')
        .map((method) => [method.id, method.target]),
    );

    expect(targets.get('tropipay')).toEqual({
      kind: 'link',
      href: 'https://tropipay.example/pay/llama',
    });
    expect(targets.get('binance')).toEqual({
      kind: 'link',
      href: 'https://binance.example/pay',
    });
    expect(targets.get('zinli')).toEqual({
      kind: 'handle',
      value: 'fenix-zinli',
    });
    expect(targets.get('paypal')).toEqual({
      kind: 'link',
      href: 'https://paypal.example/pay',
    });
    expect(targets.get('zelle')).toEqual({
      kind: 'handle',
      value: 'fenix@example.com',
    });
  });

  it('uses the annual Tropipay link for Fénix and lists none for Brasa', () => {
    useConfig(MANUAL_ENV);

    expect(
      manualPaymentProvider.methods('fenix').find(
        (method) => method.id === 'tropipay',
      )?.target,
    ).toEqual({
      kind: 'link',
      href: 'https://tropipay.example/pay/fenix',
    });
    expect(manualPaymentProvider.methods('brasa')).toEqual([]);
  });

  it('builds instructions with the catalog amount and a reference', () => {
    useConfig(MANUAL_ENV);

    expect(manualPaymentProvider.instructions('llama', 'tropipay')).toEqual({
      planId: 'llama',
      method: 'tropipay',
      amountUsd: PLAN_BY_ID.llama.priceUsd,
      referenceRequired: true,
      steps: [
        'open-link',
        'send-amount',
        'keep-reference',
        'submit-form',
        'wait-review',
      ],
      target: { kind: 'link', href: 'https://tropipay.example/pay/llama' },
      supportOnly: false,
    });

    expect(
      manualPaymentProvider.instructions('fenix', 'zinli'),
    ).toMatchObject({
      amountUsd: PLAN_BY_ID.fenix.priceUsd,
      target: { kind: 'handle', value: 'fenix-zinli' },
      supportOnly: false,
    });
  });

  it('turns a missing method into support-only, never a dead URL', () => {
    const config = useConfig();
    const methods = manualPaymentProvider.methods('llama');

    expect(config.payments).toEqual({
      tropipay: { monthly: null, annual: null },
      binance: null,
      zinli: null,
      paypal: null,
      zelle: null,
    });

    for (const method of methods) {
      expect(method.supportOnly).toBe(true);
      expect(method.target).toBeNull();
    }

    const instructions = manualPaymentProvider.instructions('llama', 'tropipay');
    expect(instructions.supportOnly).toBe(true);
    expect(instructions.target).toBeNull();
    expect(instructions.steps).toEqual([
      'contact-support',
      'send-receipt',
      'submit-form',
      'wait-review',
    ]);
  });

  it('only marks the configured rail as payable', () => {
    useConfig({ PUBLIC_PAYMENT_BINANCE_PAY_URL: 'https://binance.example/pay' });
    const methods = manualPaymentProvider.methods('llama');

    expect(
      methods
        .filter((method) => method.supportOnly === false)
        .map((method) => method.id),
    ).toEqual(['binance']);
  });

  it('has no customer portal and points to support instead', () => {
    useConfig(MANUAL_ENV);

    expect(
      manualPaymentProvider.portal({ signedIn: true, planId: 'llama' }),
    ).toEqual({
      kind: 'support',
      support: {
        telegram: 'https://t.me/fenixreader',
        whatsapp: 'https://wa.me/584120000000',
        email: 'support@fenix-reader.example',
      },
    });
  });
});

describe('provider selection', () => {
  it('uses manual in a browser and Play in a TWA', () => {
    useConfig();

    expect(getBillingProvider({ twa: false }).id).toBe('manual');
    expect(getBillingProvider({ twa: true }).id).toBe('play');
  });

  it('never leaks a manual link into a TWA when Play is off', () => {
    useConfig({ ...MANUAL_ENV, PUBLIC_PLAY_BILLING_ENABLED: 'false' });
    const provider = getBillingProvider({ twa: true });

    expect(provider.id).toBe('play');
    expect(provider.methods('llama')).toEqual([]);

    const instructions = provider.instructions('llama', 'tropipay');
    expect(instructions.supportOnly).toBe(true);
    expect(instructions.target).toBeNull();
    expect(instructions.steps).toEqual(['contact-support', 'send-receipt']);

    expect(
      provider.portal({ signedIn: true, source: 'play', planId: 'llama' }),
    ).toMatchObject({ kind: 'support' });
  });
});

describe('play provider', () => {
  it('is unavailable outside a TWA even with the flag on', () => {
    useConfig(PLAY_ENV);

    setTwa(false);
    expect(isPlayBillingAvailable()).toBe(false);
  });

  it('is unavailable in a TWA while the flag is off', () => {
    useConfig({
      PUBLIC_PLAY_PACKAGE_NAME: 'cloud.sonderbox.fenixreader',
      PUBLIC_PLAY_PRODUCT_LLAMA_MONTHLY: 'llama_monthly',
    });

    setTwa(true);
    expect(isPlayBillingAvailable()).toBe(false);
    expect(playBillingProvider.methods('llama')).toEqual([]);
    expect(playBillingProvider.instructions('llama', 'play')).toMatchObject({
      supportOnly: true,
      target: null,
      steps: ['contact-support', 'send-receipt'],
    });
  });

  it('needs a configured product before it offers Play', () => {
    useConfig({
      PUBLIC_PLAY_BILLING_ENABLED: 'true',
      PUBLIC_PLAY_PACKAGE_NAME: 'cloud.sonderbox.fenixreader',
    });

    setTwa(true);
    expect(isPlayBillingAvailable()).toBe(false);
    expect(playBillingProvider.methods('llama')).toEqual([]);
  });

  it('maps a paid plan to its configured Play product', () => {
    useConfig(PLAY_ENV);

    setTwa(true);
    expect(isPlayBillingAvailable()).toBe(true);
    expect(playBillingProvider.methods('llama')).toEqual([
      {
        id: 'play',
        supportOnly: false,
        target: { kind: 'play', productId: 'llama_monthly' },
      },
    ]);
    expect(playBillingProvider.methods('fenix')).toEqual([
      {
        id: 'play',
        supportOnly: false,
        target: { kind: 'play', productId: 'fenix_annual' },
      },
    ]);
    expect(playBillingProvider.methods('brasa')).toEqual([]);
  });

  it('builds Play instructions without a client reference', () => {
    useConfig(PLAY_ENV);

    setTwa(true);
    expect(playBillingProvider.instructions('llama', 'play')).toEqual({
      planId: 'llama',
      method: 'play',
      amountUsd: PLAN_BY_ID.llama.priceUsd,
      referenceRequired: false,
      steps: ['play-checkout', 'play-verify', 'wait-review'],
      target: { kind: 'play', productId: 'llama_monthly' },
      supportOnly: false,
    });
  });

  it('links the Play subscription portal only when a package is set', () => {
    useConfig(PLAY_ENV);

    const portal = playBillingProvider.portal({
      signedIn: true,
      source: 'play',
      planId: 'llama',
    });
    expect(portal.kind).toBe('play');
    if (portal.kind === 'play') {
      expect(portal.url).toContain(
        'https://play.google.com/store/account/subscriptions',
      );
      expect(portal.url).toContain('package=cloud.sonderbox.fenixreader');
      expect(portal.url).toContain('sku=llama_monthly');
    }

    expect(
      playBillingProvider.portal({ signedIn: true, source: 'manual' }).kind,
    ).toBe('support');
  });

  it('refuses to open the purchase sheet outside the flag, TWA or product', async () => {
    useConfig({});
    await expect(purchaseWithPlay('llama')).resolves.toEqual({
      status: 'unavailable',
      reason: 'flag',
    });

    useConfig(PLAY_ENV);
    setTwa(false);
    await expect(purchaseWithPlay('llama')).resolves.toEqual({
      status: 'unavailable',
      reason: 'twa',
    });

    useConfig({
      PUBLIC_PLAY_BILLING_ENABLED: 'true',
      PUBLIC_PLAY_PACKAGE_NAME: 'cloud.sonderbox.fenixreader',
    });
    setTwa(true);
    await expect(purchaseWithPlay('llama')).resolves.toEqual({
      status: 'unavailable',
      reason: 'product',
    });
  });
});
