/**
 * Plan gates: the pure matrix that decides which UI state a surface shows.
 *
 * | Surface                          | Signed out     | Brasa (free)          | Llama / Fénix (Pro) |
 * | -------------------------------- | -------------- | --------------------- | ------------------- |
 * | Library, reading, import/export  | yes            | yes                   | yes                 |
 * | Notes, bookmarks, highlights     | yes            | yes                   | yes                 |
 * | Listen, compare                  | yes            | yes                   | yes                 |
 * | Ask                              | sign in        | 20 questions/day      | 1,000/day           |
 * | Selection Translate / Define     | BYOK only      | 30 quick actions/day  | 2,000/day           |
 * | Translation studio               | first chapter  | 1 sample chapter/day  | 300 chapters/day    |
 * | Full translated book             | sample only    | sample only           | yes                 |
 *
 * The numbers are owned by `catalog.ts`; this module only names the decisions.
 * Every AI number is enforced by `consume_quota` at the gateway, never here.
 * These gates decide the visible state: a sign-in prompt, the free allowance,
 * or an unrestricted Pro action. Reading, notes, bookmarks, highlights,
 * import and export never call a gate at all.
 *
 * A signed-out selection action in a BYOK build needs no account. In the hosted
 * build the gateway requires an account before it can consume the quick
 * allowance, so that request fails closed with a normal error; it never
 * unlocks a free quota on its own.
 *
 * Billing is connected as manual/P2P: the upgrade entries open the billing
 * sheet, which offers the configured payment links/handles or a support-only
 * path. No component invents a checkout URL; the provider abstraction owns the
 * channel. The Android TWA hides every manual purchase surface and uses Play
 * Billing only when `PUBLIC_PLAY_BILLING_ENABLED=true`.
 */
import type { PlanId } from './catalog';
import type { EntitlementStatus } from './entitlement';

/* ------------------------------------------------------------------ */
/* Surfaces that are never gated                                       */
/* ------------------------------------------------------------------ */

/**
 * These surfaces stay local and usable signed out, free, past due or expired.
 * They are listed (and not computed) so a future gate cannot quietly attach to
 * them without changing this contract and the plan matrix.
 */
export const ALWAYS_LOCAL_SURFACES = [
  'library',
  'reading',
  'notes',
  'bookmarks',
  'highlights',
  'import',
  'export',
  'listen',
  'compare',
] as const;

export type LocalSurface = (typeof ALWAYS_LOCAL_SURFACES)[number];

/* ------------------------------------------------------------------ */
/* Ask                                                                 */
/* ------------------------------------------------------------------ */

export interface ChatGateContext {
  /** False when this build has no Supabase config: there is no account gate. */
  readonly configured: boolean;
  readonly signedIn: boolean;
  /** The authoritative `useEntitlement().isPro`, never a client flag. */
  readonly pro: boolean;
}

export type ChatGateDecision =
  | { readonly action: 'sign-in'; readonly reason: 'signed-out' }
  | {
      readonly action: 'allow';
      readonly reason: 'pro' | 'free-quota' | 'unconfigured';
    };

/**
 * Decide what happens when the reader tries to ask.
 *
 * - Signed out in a configured build: one sign-in prompt; the caller keeps the
 *   goal so it survives the redirect.
 * - Signed in on Brasa: allow the send. The gateway consumes the daily free
 *   allowance and returns 429 with the remaining count when it is spent.
 * - Pro: allow the send under the Pro fair-use allowance.
 * - No Supabase config (a BYOK or local build): allow; there is no account.
 */
export function chatGate(context: ChatGateContext): ChatGateDecision {
  if (!context.configured) {
    return { action: 'allow', reason: 'unconfigured' };
  }

  if (!context.signedIn) {
    return { action: 'sign-in', reason: 'signed-out' };
  }

  return context.pro
    ? { action: 'allow', reason: 'pro' }
    : { action: 'allow', reason: 'free-quota' };
}

/* ------------------------------------------------------------------ */
/* Expired / past-due fallback                                         */
/* ------------------------------------------------------------------ */

export type PlanFallbackNotice = 'past-due' | 'ended';

/**
 * The one sentence the chat surface adds when a paid subscription stops
 * granting Pro. Reading, notes and every local surface ignore this result:
 * only the AI allowance falls back to Brasa.
 *
 * `loading` suppresses the notice until the authoritative snapshot settles, so
 * a paying reader never sees "ended" during a refresh.
 */
export function planFallbackNotice(
  status: EntitlementStatus,
  loading = false,
): PlanFallbackNotice | null {
  if (loading) return null;
  if (status === 'past_due') return 'past-due';
  if (status === 'expired') return 'ended';
  return null;
}

/* ------------------------------------------------------------------ */
/* Billing                                                             */
/* ------------------------------------------------------------------ */

/**
 * Manual/P2P billing is live. The provider decides the concrete method (web
 * links/handles, or Play in a flagged TWA); this pure gate only says there is a
 * checkout to open. A build with no payment config still opens the sheet in
 * support-only mode, which is better than a dead button.
 */
export const BILLING_PROVIDER_READY = true;

export interface BillingGate {
  readonly ready: boolean;
  readonly state: 'ready' | 'soon';
}

export function billingGate(): BillingGate {
  return {
    ready: BILLING_PROVIDER_READY,
    state: BILLING_PROVIDER_READY ? 'ready' : 'soon',
  };
}

/* ------------------------------------------------------------------ */
/* Web import                                                          */
/* ------------------------------------------------------------------ */

export interface WebImportAllowance {
  /** `null` when the client cannot know; Plan 9 fills it from `consume_quota`. */
  remaining: number | null;
  limit: number | null;
  planId: PlanId | null;
}

export interface WebImportGate {
  allowed: boolean;
  /** `'placeholder'` until Plan 9 wires the entitlement and quota RPC. */
  source: 'placeholder' | 'plan';
  allowance: WebImportAllowance;
  /** `null` when allowed; a stable code otherwise. */
  refusal: 'quota-exhausted' | 'plan-required' | null;
}

export interface WebImportGateContext {
  planId?: PlanId | null;
  /** A count from a future `consume_quota` response. */
  remaining?: number | null;
  /** The matching limit, when known. */
  limit?: number | null;
}

function countOrNull(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.max(0, Math.floor(value));
}

/**
 * The seam Plan 9 replaces. Keeping it pure means the dialog can call it during
 * render and a future account store can feed it without changing the UI.
 */
export function canImportFromWeb(context: WebImportGateContext = {}): WebImportGate {
  const remaining = countOrNull(context.remaining);
  const limit = countOrNull(context.limit);
  const exhausted = remaining !== null && remaining <= 0;

  return {
    allowed: !exhausted,
    source: 'placeholder',
    allowance: {
      remaining,
      limit,
      planId: context.planId ?? null,
    },
    refusal: exhausted ? 'quota-exhausted' : null,
  };
}

/* ------------------------------------------------------------------ */
/* Translation studio                                                  */
/* ------------------------------------------------------------------ */

export type TranslationGateSource = 'plan' | 'dev' | 'sample' | 'loading';

export interface TranslationGate {
  /** True when the whole book may run. */
  allowed: boolean;
  /** Chapters a free reader may translate; always at least one. */
  sampleChapters: number;
  /** Which branch produced the decision. */
  source: TranslationGateSource;
  /** `'upgrade'` when only the sample is allowed; `'wait'` while the RPC runs. */
  refusal: 'upgrade' | 'wait' | null;
}

export interface TranslationGateContext {
  /**
   * `useEntitlement().isPro` in production. The server RPC is the only source:
   * this module cannot promote a free reader and never reads a client flag.
   */
  entitled?: boolean;
  /** True while the authoritative entitlement read is still in flight. */
  loading?: boolean;
}

function isDevBuild(): boolean {
  const env = (
    import.meta as unknown as { env?: { DEV?: boolean } } | undefined
  )?.env;
  return Boolean(env?.DEV);
}

/**
 * Translate the whole studio only for a server-confirmed Pro plan.
 *
 * - `entitled: true` → the whole job (the production path).
 * - A dev build → the whole job, clearly labelled as a Pro preview. This is the
 *   only override; it is a build-time flag, not a caller or URL flag, and it
 *   does not exist in a production build.
 * - An entitlement read in flight → wait; do not flash "sample" at a paying
 *   reader or let a free reader start a full job.
 * - Everywhere else → the first chapter as a labelled sample. The studio caps
 *   the job and the gateway counts the daily sample; this module does not spend
 *   or refund quota.
 */
export function canUseTranslation(
  context: TranslationGateContext = {},
): TranslationGate {
  if (context.entitled === true) {
    return {
      allowed: true,
      sampleChapters: 1,
      source: 'plan',
      refusal: null,
    };
  }

  if (isDevBuild()) {
    return {
      allowed: true,
      sampleChapters: 1,
      source: 'dev',
      refusal: null,
    };
  }

  if (context.loading === true) {
    return {
      allowed: false,
      sampleChapters: 1,
      source: 'loading',
      refusal: 'wait',
    };
  }

  return {
    allowed: false,
    sampleChapters: 1,
    source: 'sample',
    refusal: 'upgrade',
  };
}

/** True when this chapter may run under the current gate. */
export function translationChapterAllowed(
  gate: TranslationGate,
  chapterIndex: number,
): boolean {
  if (gate.source === 'loading') return false;
  return gate.allowed || chapterIndex < gate.sampleChapters;
}
