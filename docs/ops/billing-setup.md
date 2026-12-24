# Billing setup: manual/P2P web checkout + Play Billing flag

This is the operator checklist for the accounts/billing phase. It covers the
default **manual/P2P** channel and the **Google Play Billing client** that lives
behind a flag for the TWA. It does not contain credentials and does not replace
the legal/tax review in
[`docs/ops/payments-venezuela.md`](./payments-venezuela.md).

The short version:

- **Web:** a reader pays by Tropipay pay link, Binance Pay, Zinli, PayPal or
  Zelle/US account, submits the reference in the upgrade sheet, and support
  approves it in Supabase. No card data, no merchant of record, no automatic
  charge.
- **Android TWA:** reader-only by default. Manual links are hidden. Play
  Billing appears only when `PUBLIC_PLAY_BILLING_ENABLED=true`, the TWA has
  product ids, and the server verification/RTDN path is actually implemented.
- **Production URL:** `https://fenix-reader.sonderbox.cloud/`
- **Support email:** `carloseur24.fenixreader@gmail.com`

## 1. Decide and record before touching the console

| Item | Decision |
| --- | --- |
| Web channel | Manual/P2P, operator-approved, no MoR |
| Plans | Brasa free; Llama US$15/month; Fénix US$150/year |
| Web renewal | One-time payment; support approves a new period |
| Android | Reader-only unless the Play flag and server verification are ready |
| Who approves a payment | Named operator with access to Supabase dashboard and payment apps |
| Support hours / first response | Write it down and put it in the support macro |
| Refund/tax policy | Written policy and support macro before the first sale |

Record the approved answers in the ops log. Do not mark this setup complete on a
verbal assumption.

## 2. Public environment matrix

These values are inlined into the browser bundle. A payment link or support
handle is public; a service-account JSON, a token or a provider secret is not.

| Variable | Example / format | Where to find it |
| --- | --- | --- |
| `PUBLIC_SITE_URL` | `https://fenix-reader.sonderbox.cloud` | Production origin |
| `PUBLIC_SUPPORT_EMAIL` | `carloseur24.fenixreader@gmail.com` | Support inbox |
| `PUBLIC_SUPPORT_TELEGRAM_URL` | `https://t.me/<handle>` | Telegram support channel/username |
| `PUBLIC_SUPPORT_WHATSAPP_URL` | `https://wa.me/<country-code><number>` | WhatsApp Business link |
| `PUBLIC_PAYMENT_TROPIPAY_MONTHLY_URL` | `https://...` | Tropipay pay link for US$15 |
| `PUBLIC_PAYMENT_TROPIPAY_ANNUAL_URL` | `https://...` | Tropipay pay link for US$150 |
| `PUBLIC_PAYMENT_BINANCE_PAY_URL` | `https://...` | Binance Pay request/merchant link |
| `PUBLIC_PAYMENT_ZINLI_HANDLE` | email or phone | Zinli account handle for transfers |
| `PUBLIC_PAYMENT_PAYPAL_URL` | `https://paypal.me/...` | PayPal.Me or PayPal checkout link |
| `PUBLIC_PAYMENT_ZELLE_HANDLE` | email or US phone | Zelle recipient on the US account |
| `PUBLIC_PLAY_BILLING_ENABLED` | `false` until ready | Operator switch; keep false for launch |
| `PUBLIC_PLAY_PACKAGE_NAME` | `io.github.carloseur24.fenixreader` | Android application id |
| `PUBLIC_PLAY_PRODUCT_LLAMA_MONTHLY` | `fenix_llama_monthly` | Play Console product id |
| `PUBLIC_PLAY_PRODUCT_FENIX_ANNUAL` | `fenix_fenix_annual` | Play Console product id |

Rules:

- Every link is an absolute `https://` URL. The config parser rejects
  `javascript:`, plain HTTP, protocol-relative URLs and URLs with userinfo.
- Zinli/Zelle are handles, not links. They are shown as copyable text.
- **Missing method = support-only.** The sheet still lists the method and tells
  the reader to contact support; it never renders a dead or guessed URL.
- Never put a Play service account, a Supabase service-role key or a payment
  password in a `PUBLIC_*` variable.

## 3. Payment links and handles to collect

Do each item in a private/incognito browser and on a phone before pasting the
value into Netlify.

### Tropipay (monthly and annual)

- [ ] Use the **personal** Tropipay account; no merchant-of-record setup.
- [ ] Create one pay link for **Llama: US$15 / month**.
- [ ] Create one pay link for **Fénix: US$150 / year**.
- [ ] Set the concept/description to `fenixReader Llama` or `fenixReader Fénix`.
- [ ] Disable any automatic recurrence; this is a one-time payment.
- [ ] Open both links signed out; confirm the amount and currency are exact.
- [ ] Paste into `PUBLIC_PAYMENT_TROPIPAY_MONTHLY_URL` and
      `PUBLIC_PAYMENT_TROPIPAY_ANNUAL_URL`.
- [ ] Test one small real payment, record the reference format, then refund it
      through the Tropipay process.

### Binance Pay

- [ ] Create a Binance Pay request/merchant link for the paid plans, or a
      reusable pay link if Binance exposes one.
- [ ] Confirm the recipient name and asset (USDT/USD) the reader will see.
- [ ] Check the link opens without requiring the reader to log in first.
- [ ] Paste into `PUBLIC_PAYMENT_BINANCE_PAY_URL`.

### Zinli

- [ ] Confirm the Zinli account can receive USD transfers from a third party.
- [ ] Record the exact handle/email/phone the reader must use.
- [ ] Send a small test transfer from another account; note the receipt format.
- [ ] Paste into `PUBLIC_PAYMENT_ZINLI_HANDLE`.

### PayPal

- [ ] Create a PayPal.Me link or a hosted PayPal checkout link in USD.
- [ ] Confirm goods/services vs friends-and-family treatment with the operator
      and accountant; choose deliberately.
- [ ] Open the link signed out and check the recipient and amount.
- [ ] Paste into `PUBLIC_PAYMENT_PAYPAL_URL`.

### Zelle / US account

- [ ] Confirm the US account can receive Zelle from the intended senders.
- [ ] Record the exact recipient email/phone and the account holder name.
- [ ] Ask the sender to put their **account email** in the Zelle memo; this is
      how support matches the payment.
- [ ] Paste into `PUBLIC_PAYMENT_ZELLE_HANDLE`.
- [ ] Document that some international readers cannot use Zelle; that is why
      the other methods stay visible.

### Telegram / WhatsApp / email

- [ ] Create or confirm the support Telegram username and invite link
      (`https://t.me/...`).
- [ ] Create or confirm the WhatsApp Business link with country code
      (`https://wa.me/...`).
- [ ] Confirm `carloseur24.fenixreader@gmail.com` receives mail and has a
      response template.
- [ ] Write macros for: "payment not showing", "wrong amount", "refund",
      "invoice/receipt", "tax question", "cancel", "double payment".
- [ ] Never ask for card numbers, passwords or one-time codes. Ask for the
      payment reference and the account email only.

## 4. Supabase setup

Use a **development** project first. Production is a separate project and is
handled in the production checklist phase.

- [ ] Create the Supabase project and save the project URL and anon key.
- [ ] Set `PUBLIC_SUPABASE_URL` and `PUBLIC_SUPABASE_ANON_KEY`.
- [ ] Run every migration safely with the runner
      ([`migrations.md`](./migrations.md)): export `SUPABASE_DB_URL` (direct or
      session pooler connection string, server-side only), run
      `npm run db:status` to confirm the plan, then `npm run db:migrate`.
      It backs up first, applies all four files in filename order in one
      transaction, and records them in
      `supabase_migrations.schema_migrations`.
- [ ] Confirm `payment_requests` has RLS enabled and these grants only:
      `SELECT` + column-level `INSERT (plan_id, method, reference, note)` for
      `authenticated`.
- [ ] Confirm a signed-in user cannot insert `user_id`, `status`, `created_at`,
      `reviewed_at` or `updated_at`.
- [ ] Confirm a second account cannot read the first account's rows.
- [ ] Enable the Google provider in Auth → Providers. Add redirect URLs for
      localhost and `https://fenix-reader.sonderbox.cloud/library` (and the
      `/read/*` return path).
- [ ] Configure the magic-link email template and rate limits.
- [ ] Keep the service-role key server-side only. The browser uses the anon key.

### Approval runbook

1. Open Table Editor → `payment_requests`, filter `status = pending`, sort by
   `created_at` ascending.
2. Match the `reference` against the Tropipay/Binance/Zinli/PayPal/Zelle
   receipt and the account email in `auth.users`/`profiles`.
3. If it matches, set `status = approved`. The trigger:
   - writes/extends `subscriptions` with `provider = 'manual'`,
   - sets `status = 'active'`,
   - sets a one-month period for Llama or one-year period for Fénix,
   - sets `cancel_at_period_end = false`.
4. If it does not match, set `status = rejected`. **Access is unchanged.**
5. Do not edit `subscriptions` by hand except to recover from an incident; note
   the reason in the ops log.
6. Reply to the reader with the support address. Invoices/receipts are manual;
   Google handles Play receipts.

Useful read-only queries:

```sql
-- Oldest pending claims.
select id, user_id, plan_id, method, reference, created_at
from public.payment_requests
where status = 'pending'
order by created_at asc;

-- The operator's view of one account.
select p.plan_id, p.status, p.provider, p.current_period_end,
       p.cancel_at_period_end, p.updated_at
from public.subscriptions p
where p.user_id = '<uuid>';
```

## 5. Google Play Billing (flagged, TWA only)

Do not enable this until the Play Console products **and** the server-side
verification/RTDN handler exist. The current `netlify/functions/play-billing.ts`
is deliberately a typed stub: it returns `not_configured` when the service
account is missing and `not_implemented` when the flag/package/service account
exist but no verification code has been written. It never grants Pro.

### Play Console

- [ ] Create/confirm the Play developer account and payments profile.
- [ ] Create the app with package `io.github.carloseur24.fenixreader`.
- [ ] Create subscription products:
      - `fenix_llama_monthly`, base plan `monthly`, US$15/month
      - `fenix_fenix_annual`, base plan `annual`, US$150/year
- [ ] Set localized prices deliberately. The app displays the catalog USD price
      only until Play returns the localized price.
- [ ] Add license testers and use the internal testing track.
- [ ] Set `PUBLIC_PLAY_PACKAGE_NAME` and both product ids.
- [ ] Keep `PUBLIC_PLAY_BILLING_ENABLED=false` until the server path is ready.

### Service account and server

- [ ] Create a Google Cloud service account with Android Publisher API access.
- [ ] Grant it access in Play Console → Users and permissions.
- [ ] Store the JSON only in the Netlify server environment as
      `PLAY_SERVICE_ACCOUNT_JSON`; never in the repo and never `PUBLIC_*`.
- [ ] Set `PLAY_BILLING_ENABLED=true` only when verification/acknowledgement is
      implemented. Implement `purchases.subscriptionsv2.get`, bind the purchase
      to the authenticated Supabase user, acknowledge server-side, and upsert
      `subscriptions` with `provider = 'play'`.
- [ ] Create a Pub/Sub topic for RTDN, grant the Play service account publish
      access, and set `PLAY_RTDN_TOPIC` / the push subscription.
- [ ] Implement RTDN for renewal, cancellation, refund, chargeback/revocation,
      account hold and grace. A refund or revocation must remove access; a
      renewal must extend it. Use `provider_subscription_id` for idempotency.
- [ ] Never acknowledge or grant from the browser. The client sends
      `purchaseToken` to `/api/play-billing` and shows "verification pending".
- [ ] Only after the server test purchase, acknowledgement and RTDN refund test
      pass, set `PUBLIC_PLAY_BILLING_ENABLED=true` and rebuild the TWA.

### TWA policy check

- [ ] With the flag off, the TWA shows no purchase UI, no pricing CTA and no
      external payment link. The `[data-upgrade]`,
      `[data-usage-cta]` and `[data-manage-subscription]` rules hide the
      triggers.
- [ ] With the flag on and a product present, only the Play purchase sheet is
      shown; the manual provider is not mounted in a TWA.
- [ ] Do not add steering copy or an external checkout link to the Android app
      without a written Play policy review.
- [ ] Confirm the `Permissions-Policy` on the deployed origin allows the
      Payment Request API (`payment=(self)`), or Play checkout cannot open.

## 6. Domain, legal and support copy

- [ ] Production origin is `https://fenix-reader.sonderbox.cloud/`; set
      `PUBLIC_SITE_URL` to it.
- [ ] Publish privacy and terms pages and link them from the landing page and
      the sign-in/upgrade surfaces.
- [ ] State clearly:
      - every manual payment is reviewed by a person;
      - there is no automatic renewal or automatic charge;
      - refunds and taxes are handled through support;
      - no card data is collected by fenixReader;
      - prices are in US dollars and any applicable tax is confirmed before
        access opens.
- [ ] Publish the support hours and first-response target.
- [ ] Keep a receipt/refund/tax log. Manual invoices and receipts are issued by
      the operator; Play receipts come from Google.
- [ ] Decide the record retention period with the accountant.
- [ ] Review sanctions/AML and USD banking with counsel and the bank. This doc
      is not legal or tax advice.

## 7. Smoke checks before announcing

- [ ] A signed-out reader can open `/library?upgrade=llama`, is asked to sign in
      first, and returns to the same URL after sign-in.
- [ ] A signed-in reader sees Brasa, Llama and Fénix, picks a method, and sees
      either the exact link/handle or the support-only message.
- [ ] A missing payment link never renders a dead anchor.
- [ ] "I've paid" creates a `pending` row with `user_id = auth.uid()` and no
      client-chosen status.
- [ ] A second account cannot read the first account's request.
- [ ] A rejection does not change `subscriptions`.
- [ ] An approval writes `provider = 'manual'`, an active period, and no
      auto-renew.
- [ ] The account menu shows "Access through …" and "no automatic renewal" for
      a manual plan, not "Renews …".
- [ ] A plan bought through Play shows the Play portal and no manual renewal
      link.
- [ ] The TWA hides every manual trigger and performs no external navigation
      for payment.
- [ ] No service key, Play JSON or payment password appears in the client
      bundle, the repo or a `PUBLIC_*` variable.

## 8. Rollback

- Manual channel: set the affected payment links empty (methods become
  support-only), stop approving requests, and reply to pending readers through
  support. Existing subscriptions keep their period until it ends.
- Play channel: set `PUBLIC_PLAY_BILLING_ENABLED=false` and rebuild. Keep the
  server flag off until verification is fixed. Existing Play subscriptions
  remain managed by Google Play; do not delete their `subscriptions` row while
  the period is open.
- Database incident: do not drop `payment_requests` or `subscriptions` in
  production. Disable the approval trigger only with a written incident note and
  a backup.
