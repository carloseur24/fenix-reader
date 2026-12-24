# Accounts, plans and billing

Optional accounts, the Brasa/Llama/Fénix plan catalog, server-side entitlement,
daily AI quotas, the gating matrix and the **manual/P2P checkout**. Reading,
notes, bookmarks, highlights, Listen, compare and import/export never require an
account and never consume quota.

> **Status 2026-12-10.** Accounts/billing is **implementation-complete** and the
> plan is closed. Auth, entitlement, quotas, gating, the manual/P2P upgrade flow,
> the Play Billing client flag and the public legal/support pages are in the
> build. Production console work remains external in
> [`docs/ops/production-checklist.md`](../ops/production-checklist.md); the live
> payment/approval/RLS checks and the Android device smoke are **FINAL** gates.

## Auth model

### Configuration and default-off behaviour

Accounts use Supabase Auth. Auth is **off by default**: with either
`PUBLIC_SUPABASE_URL` or `PUBLIC_SUPABASE_ANON_KEY` missing, empty or invalid,
the build stays exactly what it was before accounts existed — no header account
control, no session storage, no auth network request. `getSupabaseConfig()`
caches that decision for the life of the page
(`src/lib/auth/config.ts`).

- The project URL must be HTTPS, or plain HTTP only for a local Supabase stack
  (`localhost`, `127.0.0.1`, `::1`, `[::1]`).
- The anon key is public by design; every table it reaches is protected by RLS.
  A `service_role` key must never be named `PUBLIC_*` or reach the browser.
- `getSupabaseClient()` is lazy and singleton per page, keyed on `globalThis` so
  separately hydrated Astro islands share one session and refresh timer
  (`src/lib/auth/client.ts`). A malformed URL/key hides auth instead of taking
  the reader down.

### Sign-in paths and return URL

The sign-in sheet offers **Google OAuth** and an **email magic-link** fallback
(`src/lib/auth/actions.ts`, `src/components/auth/SignInSheet.tsx`):

- Google uses `signInWithOAuth({ provider: 'google', queryParams: {
  prompt: 'select_account' } })`.
- Email uses `signInWithOtp` with `shouldCreateUser: true`; the default
  Supabase template must carry `{{ .ConfirmationURL }}`.
- Both return to the current path **and query**, so `/read/<id>?page=2` comes
  back to the same book and page. `authRedirectUrl()` accepts only an http(s)
  URL on this origin, strips any fragment and falls back to `/library`.
- The Supabase client uses `flowType: 'implicit'`, `detectSessionInUrl: true`,
  `persistSession: true`, `autoRefreshToken: true` and the dedicated storage key
  `fenix-reader-auth`.
- There is intentionally **no** `/auth/callback` route: the redirect returns to
  the current app path and the client consumes the session from the URL.

Supabase configuration (Site URL, allowed redirect origins and the Google
callback `https://<project-ref>.supabase.co/auth/v1/callback`) is in the root
[`README.md`](../../README.md#accounts-optional).

### Session lifecycle

`src/lib/auth/session.ts` fails closed:

- `getSession()` lets Supabase refresh an expired access token. A missing
  session, rejected refresh or already-expired session resolves to `null`; an
  expired session is also cleared with a local sign-out.
- `onAuthStateChange` delivers an expired session as `null`, so no caller can
  treat one as valid.
- The store (`src/lib/auth/store.ts`) owns identity only. `startAuth()` is
  idempotent and uses `INITIAL_SESSION`; a 2.5 s fallback read runs only if that
  event never arrives.
- `useAuth()` binds the store with `useSyncExternalStore`
  (`src/lib/auth/use-auth.ts`). It starts `loading` for the header only; books,
  notes and import render independently.

**There is no route guard.** `/library` and `/read/*` load signed out. Chat asks
for sign-in only when the reader tries to send a question. Identity never gates
local data.

### Account surfaces and deletion

`UserMenu` shows the email/avatar, the authoritative `PlanBadge`, **Manage
subscription** (the manual renewal sheet, or the Play portal for a Play
subscription), the deletion request and Sign out. Sign out tries a global
revoke, then a local sign-out; the UI never pretends an offline sign-out
failed.

A browser holding only the anon key cannot delete an `auth.users` row.
`deleteAccount()` calls the security-definer `request_account_deletion()` RPC,
which records one row for `auth.uid()`. The operator completes the deletion out
of band; there is no self-service erasure and no service key in the client.

## Plan catalog

`src/lib/plans/catalog.ts` is the single pure source for ids, names, prices,
intervals, limits, feature matrix and CTA targets. It has no DOM, network,
locale or clock reads. Names are proper nouns and do not translate.

| Plan | id | Price | Interval | Ask/day | Quick actions/day | Translation studio/day |
|---|---|---|---|---|---|---|
| **Brasa** | `brasa` | $0 | `forever` | 20 | 30 | 1 sample chapter |
| **Llama** | `llama` | $15 | `month` | 1,000 | 2,000 | 300 chapters, fair use |
| **Fénix** | `fenix` | $150 | `year` | 1,000 | 2,000 | 300 chapters, fair use |

The annual price is structural: `ANNUAL_PAID_MONTHS = 10`, so
`ANNUAL_PRICE_USD = MONTHLY_PRICE_USD * 10` ($150), a $12.50 monthly equivalent
and $30 saved. `FREE_LIMITS` and `PRO_LIMITS` own the numbers above.

All three plans include `library`, `notes`, `listen`, `compare`, `ask` and
`byok`. Brasa has `translateSample`; Llama and Fénix have `translateStudio`
(the full translated book). Llama alone is `popular: true`. Free CTA targets
`/library`; paid CTAs target `/library?upgrade=llama|fenix` as **intent**, not a
purchase URL.

Landing copy, the plan table and the manual-payment note are rendered from
this module; see [`landing.md`](./landing.md#plan-catalog).

## Entitlement

### `subscriptions` and RLS

`supabase/migrations/20261209000100_subscriptions_entitlement.sql` creates one
row per user:

| Column | Notes |
|---|---|
| `user_id` | PK, references `auth.users`, cascade delete. |
| `plan_id` | `brasa` \| `llama` \| `fenix`. |
| `status` | `active`, `trialing`, `past_due`, `canceled`, `expired`, `incomplete`, `paused`, `unpaid`. |
| `provider` | `web` \| `play` \| `manual`; becomes the RPC's `source`. |
| `provider_customer_id`, `provider_subscription_id` | Provider identifiers; a provider subscription id is unique per provider. |
| `current_period_end` | `timestamptz`; `NULL` means no fixed period (for example a manual grant). |
| `cancel_at_period_end`, `updated_at` | `updated_at` is server-owned by trigger. |

RLS is enabled. `authenticated` gets **select only**, restricted to
`auth.uid() = user_id`. There is no client INSERT, UPDATE or DELETE grant:
manual approval and Play server verification are expected to write with the
service role, never with the anon key. A partial unique index on
`(provider, provider_subscription_id)` keeps one provider subscription mapped to
one row.

### `get_entitlement`

`public.get_entitlement()` is the authoritative read. It is `security definer`,
derives the caller from the JWT (`auth.uid()`), takes **no parameters** and is
granted only to `authenticated`. It returns camelCase JSON:

```json
{
  "plan": "brasa | llama | fenix",
  "pro": false,
  "status": "free | active | trialing | past_due | canceled | expired | ...",
  "currentPeriodEnd": "ISO-8601 or null",
  "cancelAtPeriodEnd": false,
  "source": "free | web | play | manual"
}
```

Effective rules:

- No session or no subscription row → Brasa, `pro: false`, status `free`,
  source `free`.
- `active` and `trialing` grant Pro **only** while `current_period_end` is
  `NULL` or in the future. An active row whose period has closed reports status
  `expired` and does **not** grant Pro.
- `past_due`, `canceled`, `expired`, `incomplete`, `paused` and `unpaid` keep
  their status for the account copy but never grant Pro.
- `plan` is `brasa` whenever `pro` is false. `cancel_at_period_end` is preserved;
  cancellation means "no renewal", not immediate loss.
- Any plan id outside the catalog is constrained by the table and re-checked by
  the client.

### `useEntitlement` fail-closed

`src/lib/auth/entitlement.tsx` is the **only** client source of "is this Pro?".
`EntitlementProvider` subscribes to the auth store and calls the RPC whenever the
signed-in user changes. Its snapshot is `{ loading, entitlement, isPro,
refresh }`; `PlanBadge` and the gates read it.

Failure policy — every one of these settles on **Brasa**, never Pro:

- auth not configured, or no provider mounted above the island;
- a network, auth or RPC error;
- an 8 s timeout (`RPC_TIMEOUT_MS`);
- a malformed payload: unknown plan/status/source, unparseable date, or
  `currentPeriodEnd` in the past.

`src/lib/plans/entitlement.ts` validates the JSON and can only preserve or
downgrade the server answer. `pro` requires all of: the server's `pro: true`,
status `active` or `trialing`, a non-Brasa plan, a non-`free` source and an open
period. `isProEntitlement()` additionally rejects `past_due`. Nothing reads an
email domain, URL, localStorage or a client boolean. A snapshot from a previous
account is never shown: until the new read settles, that user is loading + free.

## Daily quotas

### Tables

`supabase/migrations/20261209000200_usage_daily_quotas.sql` adds:

- **`plan_limits`** — the server-side mirror of the catalog
  (`brasa` 20/30/1, `llama` and `fenix` 1000/2000/300). RLS is on, but no client
  grant exists; only the security-definer functions read it as owner. A stale
  client bundle can never raise its own ceiling.
- **`usage_daily`** — `(user_id, day)` PK, where `day` is the UTC date.
  Counters: `chat_calls`, `quick_calls`, `translation_chapters`, `tokens_in`,
  `tokens_out`. The owner may select their row; there is no client write grant.
- **`quota_reservations`** — one row per accepted reservation, with `kind`,
  `day` and `refunded`. No client grants at all.

A limit of `0` means the feature is unavailable; `NULL` means no daily cap but
counters and tokens are still recorded. Quota kinds map to gateway modes:
`chat`, `quick`, `translate`.

### `consume_quota`

`public.consume_quota(p_kind)` atomically reserves one unit for the JWT caller:

- The only accepted argument is a quota kind. A client can never pass a user id,
  plan or limit.
- The plan comes from `get_entitlement()` via `usage_plan_for_caller()`; an
  unknown plan fails closed to 0/0/0.
- The increment is one `INSERT ... ON CONFLICT ... DO UPDATE ... WHERE` so two
  concurrent requests cannot both take the last unit.
- It returns `{ allowed, remaining, limit, plan, resetsAt, used, kind,
  reservationId }`. `resetsAt` is the next 00:00 UTC. `reservationId` is the
  refund capability and **must not reach the browser**.
- On a denial (`limit` reached, or `limit = 0`) it returns `allowed: false` with
  the observed count; a zero limit does not create a row.

`get_usage_today()` is the read-only meter RPC and returns the effective plan,
the server-side limits, today's counters and `resetsAt`. Direct owner reads of
`usage_daily` remain possible through RLS, but the meter uses the RPC so the
limits are never a client copy.

### Refunds and token accounting

- `refund_quota(p_reservation)` releases a reservation **once**, only for its
  owner, and never inserts a row. Because only the gateway receives the
  reservation id, a browser cannot call the RPC to lift its own limit
  repeatedly.
- `record_usage_tokens(p_reservation, p_tokens_in, p_tokens_out)` adds settled
  tokens to the reservation's day, even when the call was refunded. Tokens never
  decide the daily call allowance.
- Decrement is floored at zero; replaying a refund is a no-op.

### Reading the meter

`useUsage(kind)` (`src/lib/usage/use-usage.ts`) reads `get_usage_today` when a
signed-in user is known, on window focus/visibility, after a transport snapshot
and after a stream settles (a possible refund). It shows the remaining count,
the UTC reset countdown and a Pro CTA. A failed read hides the meter or keeps
the previous snapshot; it can never raise a quota. The gateway remains the
enforcer.

## Hosted AI gateway

`netlify/functions/ai.ts` (`POST /api/ai`) is the only path that holds the
provider secret. The browser sends only `mode` (`chat` | `quick` | `translate`),
`messages`, `temperature` and `maxTokens`; it cannot choose a provider, model,
base URL, key, token count or price.

### Auth gate and JWT

- `AI_REQUIRE_AUTH=true` requires a Bearer token. When unset, a public Netlify
  context (`production`, `deploy-preview`, `branch-deploy`) defaults the gate
  **on**; `AI_REQUIRE_AUTH=false` is the explicit local escape hatch. Setting
  `AI_DEV_TOKEN` also turns the gate on for browser requests.
- A token is a Supabase access token (JWT) and is verified server-side against
  `${SUPABASE_URL}/auth/v1/user` with the project anon key; the gateway does not
  decode it locally. An invalid/expired token is `401` with
  `WWW-Authenticate: Bearer`; an unreachable or unconfigured auth server is
  `503`.
- `SUPABASE_URL`/`SUPABASE_ANON_KEY` are the explicit server-only names; the
  gateway falls back to the `PUBLIC_*` pair. No service key is used: quota RPCs
  run with the reader's own JWT, so `auth.uid()` is the reader.
- `AI_DEV_TOKEN` is a local-only credential. It bypasses quota intentionally and
  must never be set on the site. A request with no token is allowed only when
  the gate is off (explicit `false`, or unset outside a public context); that
  path has no quota.

### Quota, 429 and refund rules

Order inside a request: POST only → same-origin/`AI_ALLOWED_ORIGINS` → JSON →
per-IP rate limit (30/min) → auth → 2 MiB body → parse → monthly/daily budget →
daily per-user quota → pinned HTTPS upstream.

- The quota kind is the request mode. A verified user reserves one unit through
  `consume_quota` **before** any upstream call.
- A denial is `429` with code `quota_exhausted`, `Retry-After` when the reset is
  in the future, and `X-Usage-*` headers/body fields: `kind`, `plan`, `limit`,
  `used`, `remaining`, `resetsAt`. The client renders the localized meter
  sentence ("Free plan · 0 left today…"), never the function's raw text.
- A quota RPC outage, malformed reply or an allowed reservation without a
  `reservationId` is `503 quota_unavailable` — fail closed, no upstream call.
- The budget guard (`402 budget_exhausted`) runs **before** quota, so a budget
  stop never burns a reader's daily unit. The per-IP rate limit is a separate
  `429 rate_limited`.
- Settlement is once per request: tokens are recorded when any were spent, and
  the unit is refunded when the call produced **no output tokens** (connect
  failure, upstream error before streaming, or a stop before the first text).
  A call that produced output keeps its unit even if the stream later fails.
  Input tokens are still recorded.
- Successful streams also carry the `X-Usage-*` snapshot. `Cache-Control` is
  `no-store`; errors redact the key; logs carry counts, never prompt text.

## Gating matrix

`src/lib/plans/gates.ts` is the pure decision table; `catalog.ts` owns the
numbers and the gateway enforces every AI number. Reading, notes, bookmarks,
highlights, import/export, Listen and compare never call a gate at all.

| Surface | Signed out | Brasa (free) | Llama / Fénix (Pro) |
|---|---|---|---|
| Library, reading, import/export | yes | yes | yes |
| Notes, bookmarks, highlights | yes | yes | yes |
| Listen, compare | yes | yes | yes |
| Ask | sign-in prompt | 20/day | 1,000/day |
| Selection Translate / Define | BYOK only | 30/day | 2,000/day |
| Translation studio | first chapter | 1 sample chapter/day | 300 chapters/day |
| Full translated book | sample only | sample only | yes |

### Ask

`chatGate({ configured, signedIn, pro })`:

- Auth not configured (BYOK or local build) → allow; there is no account.
- Configured + signed out → one sign-in prompt that preserves the goal; the
  request is not sent.
- Signed in free → allow the send; `consume_quota('chat')` enforces 20/day.
- Pro → allow under the fair-use allowance.

### Selection quick actions

- In a **BYOK** build a signed-out selection action needs no account; it uses
  the reader's key.
- In a **hosted** build the gateway requires an account before it can consume
  the quick allowance, so a signed-out request fails closed with a normal error.
  It never unlocks a free quota by itself.
- Free readers get 30/day, Pro 2,000/day. Define/Translate are the same bucket.

### Translation studio

`canUseTranslation({ entitled, loading })`:

- Server-confirmed Pro (`entitled: true`) → the whole book.
- A dev build → the whole book, clearly labelled; this is a build-time flag
  (`import.meta.env.DEV`), not a URL/caller flag, and does not exist in a
  production build.
- Entitlement read in flight → **wait**, do not flash "sample" at a paying
  reader and do not let a free reader start a full job.
- Everyone else → the first chapter as a labelled sample. The studio caps the
  job and the gateway counts the sample once per day (`translate`, free limit
  1).
- The full-book vs sample decision is a product gate in the studio; the server
  quota is the spend boundary, not an authorization boundary against a modified
  client.

### Expired / past-due fallback

`planFallbackNotice(status, loading)` returns `'past-due'` or `'ended'` for the
chat surface only. Reading, notes and every local surface ignore it. The AI
allowance falls back to Brasa, the account section offers **Manage
subscription**, and **no data is deleted and no book is locked**. `loading`
suppresses the notice so a paying reader never sees "ended" during a refresh.
The account section is where the plan/renewal/cancel copy lives.

## Upgrade entry points (manual/P2P)

`src/lib/plans/gates.ts` exports `BILLING_PROVIDER_READY = true` and
`billingGate()` returns `{ ready: true, state: 'ready' }`. Components still never
invent a checkout URL: the provider abstraction owns the channel and a missing
payment link falls back to support.

- Landing: paid CTAs go to `/library?upgrade=<id>` and carry `data-upgrade`; the
  plans section shows the manual-payment note (`#plans-payment-note`) that every
  paid CTA references through `aria-describedby`
  (`src/components/landing/PlansSection.tsx`, `copy.ts`).
- Usage meter: the Pro entry is an anchor to the Llama upgrade intent while
  `billing.ready` is true (`src/components/auth/UsageMeter.tsx`).
- Account menu: **Manage subscription** opens `ManageSubscription`; it shows the
  current plan, period, payment-request history and the support channels
  (`src/components/auth/UserMenu.tsx`).
- Translation studio: when a free reader hits the sample gate, the card links to
  `/library?upgrade=llama`; the link carries `data-upgrade` so the TWA hides it
  (`src/components/translation/TranslationStudio.tsx`).
- Shelf: `/library?upgrade=*` opens `UpgradeSheet` with that plan preselected
  (`src/components/library/Library.tsx`).

### Manual request → approval

1. A signed-in reader picks Llama or Fénix, picks a configured method, follows
   the pay link or handle, and submits `plan_id`, `method`, `reference` and an
   optional note.
2. `payment_requests` inserts one row: `user_id = auth.uid()`, `status =
   pending`. The client cannot choose the owner, status, timestamps or review
   fields, and there is no card field.
3. The operator matches the receipt and the account email. Setting `status =
   approved` fires `payment_requests_apply_approval`, which upserts
   `subscriptions` with `provider = manual`, `status = active`, a fixed one-month
   (Llama) or one-year (Fénix) `current_period_end` and
   `cancel_at_period_end = false`.
4. Rejection only changes the request status; access is unchanged.
5. There is no automatic renewal. A new period is a new manual payment and a new
   approval. `provider_subscription_id` is derived from the request id, so a
   repeated trigger on the same request is harmless.

The operator runbook is [`../ops/billing.md`](../ops/billing.md); the credential
checklist is [`../ops/billing-setup.md`](../ops/billing-setup.md).

## Android/TWA no-purchase guard

The Android app is a reader-only Trusted Web Activity. Google Play requires Play
Billing for digital goods sold inside a Play-distributed app, so the shipping
choice is **manual payment on the web, outside the app**, with every purchase
surface hidden in app mode. The guard is UI suppression, not authorization:

- Marker: `?app=android` on launch/file-handler URLs, or Chrome's
  `android-app://` referrer. The shell sets `html[data-twa="true"]` before paint
  and keeps `rr:twa` in `sessionStorage` (`src/lib/android/twa.ts`,
  `src/layouts/AppShell.astro`).
- CSS (`src/styles/twa.css`) hides `[data-upgrade]` (landing and studio paid
  CTAs), `[data-usage-cta]` (the meter's Pro link), `[data-manage-subscription]`
  (the account menu entry) and the old pending placeholder class. Hidden means
  unfocusable, unclickable and invisible to assistive technology.
- `getBillingProvider()` returns the Play provider in a TWA, never the manual
  provider. With `PUBLIC_PLAY_BILLING_ENABLED=false` (the launch default) it
  offers no methods, so a manual link cannot leak into Android even if a surface
  were opened by hand (`src/lib/billing/index.ts`).
- `/library?upgrade=*` in app mode shows a bilingual, link-free notice and strips
  the parameter while preserving other query parameters.
- `/privacy`, `/terms` and `/support` are ordinary anchors and stay visible in
  the TWA; only purchase surfaces are guarded.

The guard does not make a purchase compliant and does not replace Play policy
review. The landing still shows informational prices in app mode; that is a
review item. If digital subscriptions are ever sold inside the app, use Play
Billing (Digital Goods API + Payment Request + server verification/RTDN) and
update the listing, Data safety, privacy policy and terms first. Full detail:
[`android.md`](./android.md#play-policy-guard-no-purchase-ui).

## Manual checkout and production status

### Manual/P2P is the shipped channel

`src/lib/billing/` contains the provider abstraction, the manual provider, the
Play client and the payment-request helpers. `UpgradeSheet` and
`ManageSubscription` are mounted on `/library` and in the account menu. The
client never sends a price and never grants Pro:

- A normal browser gets the manual provider: Tropipay links, Binance Pay, Zinli,
  PayPal, Zelle handles, and a support-only fallback for a missing value.
- A TWA gets the Play provider. With the public flag off it exposes no method
  and no manual link.
- Approval happens in Supabase, as described in
  [Manual request → approval](#manual-request--approval).

There is no `/api/billing/webhook`, no customer portal for the web flow and no
automatic invoice. Those are not part of the manual channel.

### Play Billing flag

The client and `/api/play-billing` exist, but the launch default is
`PUBLIC_PLAY_BILLING_ENABLED=false` and the server-side `PLAY_*` values are
unset. Enabling it requires Play Console products/base plans, a service account,
RTDN, server purchase-token verification/acknowledgement and a policy review.
Until then, Google Play is not a payment channel for this app and the TWA is
reader-only.

### Production cutover

The production console work is external and tracked in
[`docs/ops/production-checklist.md`](../ops/production-checklist.md). It covers:

- A separate **production** Supabase project with all four migrations applied.
- Google provider enabled with production and localhost redirect URLs, email
  templates and auth rate limits.
- RLS confirmed on `profiles`, `account_deletion_requests`, `subscriptions`,
  `usage_daily`, `quota_reservations`, `plan_limits` and `payment_requests`; no
  client write grants; no service key in `PUBLIC_*`.
- The Netlify public/server environment matrix, including
  `PUBLIC_AI_MODE=hosted`, `AI_REQUIRE_AUTH=true`,
  `PUBLIC_PLAY_BILLING_ENABLED=false` and the legal operator identity.
- Live manual payment links/handles, support channels and the
  receipt/refund/tax runbook.
- Account-deletion lifecycle, local export, manual cancellation wording,
  support email and the `/privacy`, `/terms` and `/support` links.
- Smoke checks: sign-in, free quota, payment-request insert, operator approval,
  entitlement refresh, rejection unchanged and the TWA purchase guard.

The final end-to-end purchase, Play verification and adversarial probes belong
to `plans/plan-final-e2e-adversarial.md`.

## Configuration matrix

| Variable | Scope | Purpose |
|---|---|---|
| `PUBLIC_SUPABASE_URL` | Build/browser | Supabase project URL. Missing → auth off. |
| `PUBLIC_SUPABASE_ANON_KEY` | Build/browser | Public anon key; RLS protects every reachable table. Missing → auth off. |
| `PUBLIC_SITE_URL` | Build/browser | Canonical production origin. |
| `PUBLIC_SUPPORT_EMAIL`, `PUBLIC_SUPPORT_TELEGRAM_URL`, `PUBLIC_SUPPORT_WHATSAPP_URL` | Build/browser | Support channels on the sheets and `/support`. |
| `PUBLIC_PAYMENT_TROPIPAY_MONTHLY_URL`, `PUBLIC_PAYMENT_TROPIPAY_ANNUAL_URL`, `PUBLIC_PAYMENT_BINANCE_PAY_URL`, `PUBLIC_PAYMENT_ZINLI_HANDLE`, `PUBLIC_PAYMENT_PAYPAL_URL`, `PUBLIC_PAYMENT_ZELLE_HANDLE` | Build/browser | Manual payment links/handles. Missing → support-only method. |
| `PUBLIC_LEGAL_OPERATOR_NAME`, `PUBLIC_LEGAL_OPERATOR_ID`, `PUBLIC_LEGAL_OPERATOR_ADDRESS`, `PUBLIC_LEGAL_OPERATOR_CITY` | Build/browser | Public operator identity on `/privacy` and `/terms`. Missing → bracketed placeholder stays visible. |
| `PUBLIC_PLAY_BILLING_ENABLED`, `PUBLIC_PLAY_PACKAGE_NAME`, `PUBLIC_PLAY_PRODUCT_*` | Build/browser | Play client flag and public product ids. Keep the flag off for launch. |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Netlify Functions (optional) | Explicit server-side project for JWT verification and quota RPCs; falls back to the `PUBLIC_*` pair. |
| `AI_REQUIRE_AUTH` | Netlify Functions | `true` requires a Bearer token. Unset defaults on for public Netlify contexts; `false` is a local-only escape hatch. |
| `AI_DEV_TOKEN` | Local only | Test credential that bypasses quota. Never set on the site. |
| `PLAY_BILLING_ENABLED`, `PLAY_SERVICE_ACCOUNT_JSON`, `PLAY_RTDN_*` | Netlify Functions | Server-only Play verification. Unset until Play Billing is deliberately enabled. |

Never put a `service_role` key in a `PUBLIC_*` variable, `netlify.toml` build
env or the client bundle. The browser holds only the anon key.

## Tests and verification

Unit coverage for accounts/billing is checked in:

- `tests/unit/auth-session.test.ts`, `tests/unit/auth-config.test.ts` — auth
  configuration, the fail-closed session and the entitlement mapping.
- `tests/unit/plans-catalog.test.ts` — catalog prices/limits, the gates and the
  server-side `plan_limits` mirror.
- `tests/unit/usage-quota.test.ts` — quota payload validation and the
  no-over-limit contract (free → limit → Pro → expired).
- `tests/unit/billing-provider.test.ts` — the manual `BillingProvider` mapping,
  missing method = support-only, and Play only behind the flag + TWA.
- `tests/unit/billing-requests.test.ts` — `payment_requests` insert/approval
  rules: pending never grants, approval grants one month/year with
  `provider = manual` and no auto-renew, rejection leaves access unchanged.

The suite is **806/806**, and `npx tsc --noEmit` and `npm run build` are clean.
There is no hosted card checkout or payment webhook in this channel, so no
webhook signature test applies. E2E, adversarial and the live
payment/approval/RLS gates are deferred to `plans/plan-final-e2e-adversarial.md`.
Manual checks:

1. Build with both `PUBLIC_SUPABASE_*` values unset: no account control, no auth
   request, `/library` and `/read/*` load normally.
2. Sign in with Google and with a magic link; confirm the return path/query is
   preserved and a reload keeps the session.
3. In the Supabase SQL editor, confirm `get_entitlement()` returns Brasa/free
   for a new user and that a second user cannot select the first user's
   `profiles`, `subscriptions` or `usage_daily` row.
4. Call `/api/ai` signed out on a production-context build → `401`; signed in on
   Brasa → a successful stream with `X-Usage-*`, then `429 quota_exhausted`
   after 20 chat calls.
5. Force an upstream connect failure and confirm the unit is refunded
   (`usage_daily.chat_calls` returns to the previous value) while input tokens
   are still recorded when known.
6. Insert a test `payment_requests` row as a signed-in user: it must be
   `pending` and must not change the plan. Approve it with the dashboard/service
   role and confirm `get_entitlement()` returns the paid plan; reject a second
   test row and confirm access is unchanged.

## Gotchas

### 1. Never infer Pro from the client

There is no email domain, URL parameter, localStorage flag or `isPro` boolean
that can promote a reader. Only a successful `get_entitlement` read can. A
missing provider, timeout, RPC error or malformed payload is Brasa.

### 2. The entitlement hook must not flash free at a paying reader

While auth restores or the RPC is in flight, `loading` is true and the badge
says so. Do not render "Free" from the initial snapshot; wait for the settled
answer. A stale snapshot from a previous account is discarded.

### 3. Quota denial is not an error banner

A `429 quota_exhausted` is a normal product state. Show the localized meter
sentence with the reset time, not a raw provider/gateway error. A `503
quota_unavailable` is different: the action did not run, and retrying is safe.

### 4. A refund is not "the call failed"

The unit is refunded only when **no output tokens** were produced. A stream that
delivered text and then failed keeps its unit. Do not "helpfully" refund on
every error: that would make the daily limit bypassable by aborting requests.

### 5. The reservation id is server-only

`consume_quota` returns `reservationId` to the gateway, never to the browser. If
it appears in a response body or header, the refund capability has leaked.

### 6. `past_due` is not Pro

The account copy may show the status and a Manage-subscription entry, but the
gates and quota use Brasa. Local data stays readable. Only the AI allowance
falls back; nothing is deleted or locked.

### 7. `BILLING_PROVIDER_READY` and the Play flag are separate switches

`BILLING_PROVIDER_READY = true` means the manual/P2P sheet is the web channel.
Do not add a hard-coded checkout URL "just for one button": every paid CTA, the
meter CTA, the translation sample card and the account menu go through
`/library?upgrade=*` or `ManageSubscription`. `PUBLIC_PLAY_BILLING_ENABLED` is
the separate TWA switch, and it stays off until the server verification path
exists.

### 8. App-mode hiding is not authorization

The TWA CSS hides purchase surfaces, but it is a policy guard, not an auth
boundary. The server entitlement and quota checks are what protect spend; the
Android review still decides whether the listing is compliant.

## Source map

| Concern | Files |
|---|---|
| Config, client, session | `src/lib/auth/config.ts`, `src/lib/auth/client.ts`, `src/lib/auth/session.ts`, `src/lib/auth/store.ts`, `src/lib/auth/use-auth.ts` |
| Sign-in, sign-out, deletion | `src/lib/auth/actions.ts`, `src/components/auth/SignInSheet.tsx`, `src/components/auth/UserMenu.tsx` |
| Plan catalog and gates | `src/lib/plans/catalog.ts`, `src/lib/plans/gates.ts` |
| Entitlement | `src/lib/plans/entitlement.ts`, `src/lib/auth/entitlement.tsx`, `src/components/auth/PlanBadge.tsx` |
| Quotas and meter | `src/lib/usage/`, `src/components/auth/UsageMeter.tsx`, `supabase/migrations/20261209000200_usage_daily_quotas.sql` |
| Gateway | `netlify/functions/ai.ts`, `src/lib/ai/transport.ts` |
| Database | `supabase/migrations/20261209000000_accounts_foundation.sql`, `supabase/migrations/20261209000100_subscriptions_entitlement.sql`, `supabase/migrations/20261209000200_usage_daily_quotas.sql` |
| Android guard | `src/lib/android/twa.ts`, `src/styles/twa.css`, `src/layouts/AppShell.astro` |
| Manual billing | `src/lib/billing/`, `src/components/billing/UpgradeSheet.tsx`, `src/components/billing/ManageSubscription.tsx`, `supabase/migrations/20261209000300_payment_requests.sql` |
| Public legal/support | `src/pages/privacy.astro`, `src/pages/terms.astro`, `src/pages/support.astro`, `src/components/legal/`, `docs/legal/` |
| Payment decision and runbooks | [`../ops/payments-venezuela.md`](../ops/payments-venezuela.md), [`../ops/billing.md`](../ops/billing.md), [`../ops/production-checklist.md`](../ops/production-checklist.md) |
| Security posture | [`security.md`](./security.md#accounts-rls-and-entitlement) |
