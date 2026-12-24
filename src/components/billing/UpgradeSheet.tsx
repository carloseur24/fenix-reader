/**
 * The upgrade sheet: manual/P2P checkout on the web, Play Billing in a TWA.
 *
 * Flow: signed-out readers sign in first; a signed-in reader picks Llama or
 * Fénix, picks a configured method, follows the link/handle or support-only
 * instructions, and submits the payment reference. The insert creates a
 * `pending` payment request; a human approves it in Supabase.
 *
 * There is no card field and no client-side Pro grant. In a TWA the manual
 * provider is never rendered; Play Billing appears only when its public flag is
 * on, and a purchase is sent to `/api/play-billing` for server verification.
 */
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useT, type MessageKey } from '../../i18n';
import { useAuth } from '../../lib/auth/use-auth';
import { useEntitlement } from '../../lib/auth/entitlement';
import { requestSignIn } from '../../lib/auth/events';
import {
  PLANS,
  PLAN_BY_ID,
  type Plan,
  type PlanId,
} from '../../lib/plans/catalog';
import { markTwaDocument } from '../../lib/android/twa';
import {
  createPaymentRequest,
  getBillingProvider,
  getSupportLinks,
  isPlayBillingEnabled,
  purchaseWithPlay,
} from '../../lib/billing';
import type {
  BillingInstructionStep,
  BillingMethod,
  BillingMethodId,
  BillingProvider,
  ManualPaymentMethodId,
  PaymentRequestRecord,
  PlayPurchaseResult,
  SupportLinks,
} from '../../lib/billing';
import './billing.css';

type Step = 'plans' | 'methods' | 'instructions' | 'request' | 'sent';

type SentKind = 'manual' | 'play';

type PlayVerification = 'verified' | 'pending' | 'not-configured';

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

const METHOD_KEY: Record<BillingMethod['id'], MessageKey> = {
  tropipay: 'billing.method.tropipay',
  binance: 'billing.method.binance',
  zinli: 'billing.method.zinli',
  paypal: 'billing.method.paypal',
  zelle: 'billing.method.zelle',
  play: 'billing.method.play',
};

const STEP_KEY: Record<BillingInstructionStep, MessageKey> = {
  'open-link': 'billing.step.openLink',
  'send-handle': 'billing.step.sendHandle',
  'send-amount': 'billing.step.sendAmount',
  'keep-reference': 'billing.step.keepReference',
  'submit-form': 'billing.step.submitForm',
  'wait-review': 'billing.step.waitReview',
  'contact-support': 'billing.step.contactSupport',
  'send-receipt': 'billing.step.sendReceipt',
  'play-checkout': 'billing.step.playCheckout',
  'play-verify': 'billing.step.playVerify',
};

const ERROR_KEY: Record<string, MessageKey> = {
  not_configured: 'billing.accountsUnavailable',
  not_authenticated: 'billing.notSignedIn',
  invalid_plan: 'billing.requestFailed',
  invalid_method: 'billing.requestFailed',
  invalid_reference: 'billing.referenceRequired',
  invalid_note: 'billing.noteTooLong',
  request_failed: 'billing.requestFailed',
};

function paidPlan(value: PlanId | undefined): 'llama' | 'fenix' {
  return value === 'fenix' ? 'fenix' : 'llama';
}

function priceLabel(plan: Plan): string {
  return `$${plan.priceUsd}`;
}

function intervalKey(plan: Plan): MessageKey {
  return plan.interval === 'year'
    ? 'billing.perYear'
    : 'billing.perMonth';
}

function formatDate(iso: string | null, locale: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(date);
  } catch {
    return null;
  }
}

function SupportLinksBlock({
  links,
  titleKey = 'billing.supportTitle',
}: {
  links: SupportLinks;
  titleKey?: MessageKey;
}) {
  const { t } = useT();
  const hasAny = Boolean(links.telegram || links.whatsapp || links.email);

  return (
    <section className="billing-support" aria-label={t(titleKey)}>
      <h3 className="billing-support__title">{t(titleKey)}</h3>
      <p className="billing-support__body">{t('billing.supportBody')}</p>
      {hasAny ? (
        <div className="billing-support__links">
          {links.telegram ? (
            <a
              className="billing-support__link"
              href={links.telegram}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('billing.supportTelegram')}
            </a>
          ) : null}
          {links.whatsapp ? (
            <a
              className="billing-support__link"
              href={links.whatsapp}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('billing.supportWhatsApp')}
            </a>
          ) : null}
          {links.email ? (
            <a
              className="billing-support__link"
              href={`mailto:${links.email}`}
            >
              {t('billing.supportEmail')}
            </a>
          ) : null}
        </div>
      ) : (
        <p className="billing-note">{t('billing.supportUnavailable')}</p>
      )}
    </section>
  );
}

function LegalNote() {
  const { t } = useT();
  return (
    <section className="billing-legal" aria-label={t('billing.legalTitle')}>
      <h3 className="billing-legal__title">{t('billing.legalTitle')}</h3>
      <ul>
        <li>{t('billing.legalReview')}</li>
        <li>{t('billing.legalNoAutoRenew')}</li>
        <li>{t('billing.legalRefund')}</li>
        <li>{t('billing.legalNoCard')}</li>
        <li>{t('billing.legalPrice')}</li>
      </ul>
      <p className="billing-legal__links">
        <a href="/privacy">{t('billing.legalPrivacy')}</a>
        <a href="/terms">{t('billing.legalTerms')}</a>
      </p>
    </section>
  );
}

function PlanCard({
  plan,
  current,
  onChoose,
  busy,
}: {
  plan: Plan;
  current: boolean;
  onChoose: (planId: 'llama' | 'fenix') => void;
  busy: boolean;
}) {
  const { t } = useT();
  const paid = plan.id !== 'brasa';
  const bodyKey: MessageKey =
    plan.id === 'llama'
      ? 'billing.planLlamaBody'
      : plan.id === 'fenix'
        ? 'billing.planFenixBody'
        : 'billing.freeBody';

  return (
    <article
      className={`billing-plan${current ? ' is-current' : ''}`}
      data-billing-plan={plan.id}
      data-current={current ? 'true' : 'false'}
    >
      <header className="billing-plan__head">
        <div>
          <h3 className="billing-plan__name">{plan.name}</h3>
          <p className="billing-plan__body">{t(bodyKey)}</p>
        </div>
        {current ? (
          <span className="billing-chip">{t('billing.currentPlan')}</span>
        ) : null}
      </header>

      <p className="billing-plan__price">
        <span className="billing-plan__amount">{priceLabel(plan)}</span>
        {plan.interval === 'forever' ? (
          <span className="billing-plan__interval">
            {t('billing.freeForever')}
          </span>
        ) : (
          <span className="billing-plan__interval">
            {t(intervalKey(plan))}
          </span>
        )}
      </p>

      {plan.interval === 'year' ? (
        <p className="billing-plan__note">{t('billing.twoMonthsFree')}</p>
      ) : null}

      {paid ? (
        <button
          type="button"
          className="billing-btn billing-btn--primary"
          onClick={() => onChoose(plan.id as 'llama' | 'fenix')}
          disabled={busy}
          data-billing-plan-cta={plan.id}
        >
          {current
            ? t('billing.renewPlan', { plan: plan.name })
            : t('billing.choosePlan', { plan: plan.name })}
        </button>
      ) : (
        <p className="billing-plan__free">
          {current ? t('billing.currentPlan') : t('billing.freeForever')}
        </p>
      )}
    </article>
  );
}

function MethodButton({
  method,
  onChoose,
}: {
  method: BillingMethod;
  onChoose: (method: ManualPaymentMethodId) => void;
}) {
  const { t } = useT();
  return (
    <button
      type="button"
      className="billing-method"
      onClick={() => onChoose(method.id as ManualPaymentMethodId)}
      data-billing-method={method.id}
      data-support-only={method.supportOnly ? 'true' : 'false'}
    >
      <span className="billing-method__name">{t(METHOD_KEY[method.id])}</span>
      {method.supportOnly ? (
        <span className="billing-method__flag">
          {t('billing.methodSupportOnly')}
        </span>
      ) : (
        <span className="billing-method__arrow" aria-hidden="true">
          →
        </span>
      )}
    </button>
  );
}

export default function UpgradeSheet({ initialPlan, onClose }: Props) {
  const { t, locale } = useT();
  const [twa] = useState<boolean>(() =>
    typeof document === 'undefined' ? false : markTwaDocument(),
  );
  const provider = useMemo<BillingProvider>(
    () => getBillingProvider({ twa }),
    [twa],
  );
  const auth = useAuth();
  const { entitlement, isPro, loading: entitlementLoading, refresh } =
    useEntitlement();

  const [step, setStep] = useState<Step>('plans');
  const [planId, setPlanId] = useState<'llama' | 'fenix'>(() =>
    paidPlan(initialPlan),
  );
  const [methodId, setMethodId] = useState<BillingMethodId | null>(null);
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [sentKind, setSentKind] = useState<SentKind>('manual');
  const [playVerification, setPlayVerification] =
    useState<PlayVerification>('pending');
  const [submitted, setSubmitted] = useState<PaymentRequestRecord | null>(null);
  const [copied, setCopied] = useState(false);

  const titleId = useId();
  const ledeId = useId();
  const referenceId = useId();
  const noteId = useId();

  const panelRef = useRef<HTMLElement>(null);
  const referenceRef = useRef<HTMLInputElement>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const links = useMemo(() => getSupportLinks(), []);
  const plan = PLAN_BY_ID[planId];
  const instructions = methodId
    ? provider.instructions(planId, methodId)
    : null;
  const hidden =
    twa && (provider.id !== 'play' || !isPlayBillingEnabled());

  useEffect(() => {
    if (hidden) return undefined;

    const previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panelRef.current?.focus();

    return () => {
      document.body.style.overflow = previousOverflow;
      if (previous && document.contains(previous)) previous.focus();
    };
  }, [hidden]);

  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (hidden) return undefined;

    const onKeyDown = (event: KeyboardEvent) => {
      // The sign-in sheet is above this one. While it is open it owns Escape
      // and Tab, so a keypress cannot close both dialogs at once.
      if (document.querySelector('.auth-layer')) return;

      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }

      if (event.key !== 'Tab') return;
      event.stopPropagation();

      const panel = panelRef.current;
      if (!panel) return;

      const focusable = Array.from(
        panel.querySelectorAll<HTMLElement>(FOCUSABLE),
      ).filter((node) => node.getClientRects().length > 0);

      if (focusable.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (event.shiftKey && (active === first || active === panel)) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first?.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [hidden, onClose]);

  const resetFlow = () => {
    setStep('plans');
    setMethodId(null);
    setError(null);
    setReference('');
    setNote('');
    setSubmitted(null);
    setPlayVerification('pending');
  };

  const choosePlan = (next: 'llama' | 'fenix') => {
    setPlanId(next);
    setMethodId(null);
    setError(null);
    setStep('methods');
  };

  const chooseMethod = (next: ManualPaymentMethodId) => {
    setMethodId(next);
    setError(null);
    setCopied(false);
    setStep('instructions');
  };

  const startSignIn = () => {
    if (typeof window === 'undefined') return;
    requestSignIn({
      reason: 'account',
      returnTo: `${window.location.pathname}${window.location.search}`,
    });
  };

  const copyHandle = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 2_000);
    } catch {
      setCopied(false);
    }
  };

  const submitManualRequest = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !methodId || methodId === 'play') return;

    const trimmed = reference.trim();
    if (trimmed.length < 2) {
      setError('billing.referenceRequired');
      referenceRef.current?.focus();
      return;
    }
    if (trimmed.length > 200) {
      setError('billing.referenceTooLong');
      referenceRef.current?.focus();
      return;
    }
    if (note.trim().length > 1_000) {
      setError('billing.noteTooLong');
      return;
    }

    setBusy(true);
    setError(null);

    const result = await createPaymentRequest({
      planId,
      method: methodId,
      reference: trimmed,
      note: note.trim() || undefined,
    });

    setBusy(false);

    if (!result.ok) {
      setError(ERROR_KEY[result.code] ?? 'billing.requestFailed');
      return;
    }

    setSubmitted(result.request);
    setSentKind('manual');
    setStep('sent');
  };

  const startPlayPurchase = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);

    const result: PlayPurchaseResult = await purchaseWithPlay(planId);
    setBusy(false);

    if (result.status === 'cancelled') {
      setError('billing.playCancelled');
      return;
    }
    if (result.status === 'unavailable') {
      setError(
        result.reason === 'product'
          ? 'billing.playNoProduct'
          : 'billing.playUnavailable',
      );
      return;
    }
    if (result.status === 'failed') {
      setError('billing.playVerifyFailed');
      return;
    }

    setSentKind('play');
    setPlayVerification(result.verification);
    setStep('sent');
    // Re-read the server snapshot; never flip Pro from the client result.
    refresh();
  };

  // A TWA with Play disabled has no purchase surface at all. The library
  // shows its policy notice instead; the account menu hides the trigger.
  if (hidden) return null;

  const title =
    step === 'sent'
      ? sentKind === 'play'
        ? playVerification === 'verified'
          ? t('billing.playVerifiedTitle')
          : t('billing.playPendingTitle')
        : t('billing.requestSentTitle')
      : step === 'request'
        ? t('billing.requestTitle')
        : step === 'instructions' || step === 'methods'
          ? t('billing.title')
          : t('billing.title');

  const lede =
    step === 'sent'
      ? sentKind === 'play'
        ? playVerification === 'verified'
          ? t('billing.playVerifiedBody')
          : t('billing.playPendingBody')
        : t('billing.requestSentBody')
      : step === 'request'
        ? t('billing.requestBody')
        : t('billing.lede');

  const content = (
    <div
      className="billing-layer"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={panelRef}
        className="billing-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={ledeId}
        tabIndex={-1}
        data-billing-sheet={twa ? 'play' : 'manual'}
      >
        <header className="billing-sheet__head">
          <p className="billing-sheet__kicker">{t('billing.kicker')}</p>
          <button
            type="button"
            className="billing-sheet__close"
            onClick={onClose}
            aria-label={t('billing.close')}
          >
            <span aria-hidden="true">×</span>
          </button>
        </header>

        <h2 className="billing-sheet__title" id={titleId}>
          {title}
        </h2>
        <p className="billing-sheet__lede" id={ledeId}>
          {lede}
        </p>

        {auth.loading ? (
          <p className="billing-status" role="status">
            {t('billing.signInLoading')}
          </p>
        ) : !auth.user ? (
          <section className="billing-signin" data-billing-signin="true">
            <p className="billing-signin__plan">
              {t('billing.amount', { price: priceLabel(plan) })}
            </p>
            <h3 className="billing-signin__title">{t('billing.signInTitle')}</h3>
            <p className="billing-signin__body">{t('billing.signInBody')}</p>
            {auth.configured ? (
              <button
                type="button"
                className="billing-btn billing-btn--primary"
                onClick={startSignIn}
              >
                {t('billing.signIn')}
              </button>
            ) : (
              <p className="billing-note" role="status">
                {t('billing.accountsUnavailable')}
              </p>
            )}
          </section>
        ) : step === 'sent' ? (
          <section
            className="billing-sent"
            data-billing-sent={sentKind}
            role="status"
          >
            <p className="billing-sent__title">
              {sentKind === 'play'
                ? playVerification === 'verified'
                  ? t('billing.playVerifiedTitle')
                  : t('billing.playPendingTitle')
                : t('billing.requestSentTitle')}
            </p>
            <p className="billing-sent__body">
              {sentKind === 'play'
                ? playVerification === 'verified'
                  ? t('billing.playVerifiedBody')
                  : playVerification === 'not-configured'
                    ? t('billing.playNotConfigured')
                    : t('billing.playPendingBody')
                : submitted?.status === 'pending'
                  ? t('billing.requestSentBody')
                  : t('billing.requestSentBody')}
            </p>
            {sentKind === 'manual' && submitted ? (
              <p className="billing-sent__meta">
                {t('billing.requestPlan', {
                  plan: PLAN_BY_ID[submitted.planId].name,
                  method: t(METHOD_KEY[submitted.method]),
                })}
                {' · '}
                {t('billing.requestStatus.pending')}
              </p>
            ) : null}
            <button
              type="button"
              className="billing-btn billing-btn--primary"
              onClick={onClose}
            >
              {t('billing.close')}
            </button>
          </section>
        ) : step === 'plans' ? (
          <section className="billing-plans" aria-label={t('billing.title')}>
            <div className="billing-plans__grid">
              {PLANS.map((entry) => (
                <PlanCard
                  key={entry.id}
                  plan={entry}
                  current={
                    !entitlementLoading && entitlement.plan === entry.id
                  }
                  onChoose={choosePlan}
                  busy={busy}
                />
              ))}
            </div>
            <LegalNote />
            <SupportLinksBlock links={links} />
          </section>
        ) : step === 'methods' ? (
          <section className="billing-methods" data-billing-step="methods">
            <div className="billing-selected">
              <span className="billing-chip">{plan.name}</span>
              <span>{t('billing.amount', { price: priceLabel(plan) })}</span>
            </div>
            <h3 className="billing-section__title">
              {t('billing.methodsTitle')}
            </h3>
            <p className="billing-section__body">{t('billing.methodHelp')}</p>

            <div className="billing-methods__list">
              {provider.id === 'play' ? (
                provider.methods(planId).length > 0 ? (
                  <MethodButton
                    method={provider.methods(planId)[0]!}
                    onChoose={() => {
                      setMethodId('play');
                      setStep('instructions');
                    }}
                  />
                ) : (
                  <p className="billing-note" role="status">
                    {t('billing.playNoProduct')}
                  </p>
                )
              ) : (
                provider
                  .methods(planId)
                  .map((method) => (
                    <MethodButton
                      key={method.id}
                      method={method}
                      onChoose={chooseMethod}
                    />
                  ))
              )}
            </div>

            <button
              type="button"
              className="billing-linkbtn"
              onClick={() => setStep('plans')}
            >
              ← {t('billing.back')}
            </button>
            <SupportLinksBlock links={links} />
          </section>
        ) : step === 'instructions' && instructions ? (
          <section className="billing-instructions" data-billing-step="pay">
            <div className="billing-selected">
              <span className="billing-chip">{plan.name}</span>
              <span>
                {t('billing.amount', { price: priceLabel(plan) })}
              </span>
            </div>

            <h3 className="billing-section__title">
              {t('billing.instructionsTitle', {
                method: t(METHOD_KEY[instructions.method]),
              })}
            </h3>
            <p className="billing-section__body">
              {t('billing.instructionsBody', {
                price: priceLabel(plan),
              })}
            </p>

            {instructions.target?.kind === 'link' ? (
              <a
                className="billing-btn billing-btn--primary"
                href={instructions.target.href}
                target="_blank"
                rel="noopener noreferrer"
                data-billing-payment-link="true"
              >
                {t('billing.openPaymentLink', {
                  method: t(METHOD_KEY[instructions.method]),
                })}
              </a>
            ) : instructions.target?.kind === 'handle' ? (
              <div className="billing-handle">
                <p className="billing-handle__label">{t('billing.sendTo')}</p>
                <code className="billing-handle__value">
                  {instructions.target.value}
                </code>
                <button
                  type="button"
                  className="billing-linkbtn"
                  onClick={() => {
                    if (instructions.target?.kind === 'handle') {
                      void copyHandle(instructions.target.value);
                    }
                  }}
                >
                  {copied ? t('billing.copied') : t('billing.copyValue')}
                </button>
              </div>
            ) : instructions.target?.kind === 'play' ? null : (
              <p className="billing-note" data-billing-support-only="true">
                {t('billing.supportOnlyBody')}
              </p>
            )}

            {instructions.steps.length > 0 ? (
              <ol className="billing-steps">
                {instructions.steps.map((stepId) => (
                  <li key={stepId}>{t(STEP_KEY[stepId])}</li>
                ))}
              </ol>
            ) : null}

            {error ? (
              <p className="billing-error" role="alert">
                {t(error)}
              </p>
            ) : null}

            {provider.id === 'play' ? (
              <button
                type="button"
                className="billing-btn billing-btn--primary"
                onClick={() => void startPlayPurchase()}
                disabled={busy}
                data-billing-play-purchase="true"
              >
                {busy ? t('billing.playBusy') : t('billing.playContinue')}
              </button>
            ) : (
              <button
                type="button"
                className="billing-btn billing-btn--primary"
                onClick={() => setStep('request')}
                disabled={busy}
                data-billing-paid="true"
              >
                {t('billing.ivePaid')}
              </button>
            )}

            <button
              type="button"
              className="billing-linkbtn"
              onClick={() => setStep('methods')}
            >
              ← {t('billing.back')}
            </button>
            <LegalNote />
            <SupportLinksBlock links={links} />
          </section>
        ) : step === 'request' ? (
          <form
            className="billing-request"
            onSubmit={(event) => void submitManualRequest(event)}
            noValidate
            data-billing-step="request"
          >
            <div className="billing-selected">
              <span className="billing-chip">{plan.name}</span>
              <span>
                {t('billing.amount', { price: priceLabel(plan) })}
              </span>
              {methodId ? (
                <span>{t(METHOD_KEY[methodId])}</span>
              ) : null}
            </div>

            <label className="billing-field" htmlFor={referenceId}>
              <span className="billing-field__label">
                {t('billing.reference')}
              </span>
              <input
                ref={referenceRef}
                id={referenceId}
                className="billing-field__input"
                type="text"
                value={reference}
                maxLength={200}
                autoComplete="off"
                spellCheck={false}
                placeholder={t('billing.referencePlaceholder')}
                onChange={(event) => {
                  setReference(event.target.value);
                  if (error === 'billing.referenceRequired') setError(null);
                }}
                aria-invalid={
                  error === 'billing.referenceRequired' ? true : undefined
                }
                aria-describedby={`${referenceId}-hint`}
                disabled={busy}
              />
            </label>
            <p className="billing-field__hint" id={`${referenceId}-hint`}>
              {t('billing.referenceHint')}
            </p>

            <label className="billing-field" htmlFor={noteId}>
              <span className="billing-field__label">{t('billing.note')}</span>
              <textarea
                id={noteId}
                className="billing-field__input billing-field__input--area"
                value={note}
                maxLength={1_000}
                rows={3}
                placeholder={t('billing.notePlaceholder')}
                onChange={(event) => setNote(event.target.value)}
                disabled={busy}
              />
            </label>

            {error ? (
              <p className="billing-error" role="alert">
                {t(error)}
              </p>
            ) : null}

            <button
              type="submit"
              className="billing-btn billing-btn--primary"
              disabled={busy || reference.trim().length < 2}
              data-billing-submit="true"
            >
              {busy ? t('billing.submitting') : t('billing.submit')}
            </button>

            <button
              type="button"
              className="billing-linkbtn"
              onClick={() => setStep('instructions')}
              disabled={busy}
            >
              ← {t('billing.back')}
            </button>

            <SupportLinksBlock links={links} />
          </form>
        ) : (
          <button type="button" className="billing-linkbtn" onClick={resetFlow}>
            {t('billing.back')}
          </button>
        )}

        {step === 'plans' ? null : (
          <p className="billing-aside">
            {formatDate(entitlement.currentPeriodEnd, locale) &&
            isPro &&
            entitlement.source !== 'play'
              ? t('billing.manageAccessUntil', {
                  date: formatDate(entitlement.currentPeriodEnd, locale) ?? '',
                })
              : null}
          </p>
        )}
      </section>
    </div>
  );

  if (typeof document === 'undefined') return null;
  return createPortal(content, document.body);
}

interface Props {
  /** Plan preselected by `/library?upgrade=` or the account menu. */
  readonly initialPlan?: PlanId;
  readonly onClose: () => void;
}
