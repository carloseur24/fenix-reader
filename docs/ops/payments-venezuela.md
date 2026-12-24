# Payments for fenixReader: Venezuela operator, web checkout and Play Billing

**Status:** decision recorded 2026-12-10; earlier MoR/Play research retained as background.
**Last updated:** 2026-12-10
**Scope:** charging for Brasa (free), Llama (~$15/month) and Fénix (~$150/year)
when the operator is in Venezuela and the Android app is a Trusted Web Activity
(TWA).

> **Not legal or tax advice.** Entity choice, sanctions exposure, Venezuelan
> invoicing, IVA/IGTF, USD banking and MoR onboarding must be reviewed by a
> Venezuelan accountant/lawyer and, if a foreign entity is used, by counsel in
> that jurisdiction. Google Play and the merchant-of-record (MoR) provider make
> the final eligibility decision, not this document.

**Related decisions:** [`docs/android/decision.md`](../android/decision.md) (TWA
packaging and the reader-only boundary) and
[`docs/reference/accounts-billing.md`](../reference/accounts-billing.md) (the
shipped auth, entitlement and manual/P2P billing flow).

## Decision (2026-12-10)

**Selected: manual/P2P worldwide. No merchant-of-record dependency.**

- Web payment is manual: Tropipay pay links (monthly and annual), Binance Pay,
  Zinli, PayPal and Zelle/US account, with support through Telegram, WhatsApp and
  email.
- The reader pays, submits the reference in the app, and the operator approves a
  `payment_requests` row in Supabase. Approval writes the `subscriptions`
  entitlement. There is no card form, no automatic charge, no auto-renew and no
  MoR tax engine.
- Play Billing is a **flagged client only** until Play Console products, a
  service account, RTDN and server verification exist. It stays off for launch
  (`PUBLIC_PLAY_BILLING_ENABLED=false`); the TWA is reader-only.
- The operator handles receipts, refunds and taxes, with an accountant for the
  Venezuelan obligations. No refund window or tax rate is promised by the app.

The MoR and Play research below is **background for a later channel decision**.
It is not a launch gate for the manual/P2P path, and its "recommended sequence"
and "blocked" language describe the pre-decision analysis.

## How to read this document

Facts are tagged so that platform behaviour is not confused with assumptions:

| Tag | Meaning |
| --- | --- |
| **Verified** | An official source was reviewed on 2026-12-09; the link is in §11. |
| **Verify** | Must be confirmed in Play Console, MoR onboarding, the bank, or with counsel/accountant before launch. |
| **Proposal** | A fenixReader product/pricing choice, not a platform fact. |

If a statement has no tag, treat it as analysis or a recommendation.

---

## 1. Executive summary and decision matrix (pre-decision research)

> Superseded for launch by the **Decision (2026-12-10)** above. This section
> records why a merchant of record was considered and why the manual/P2P path
> was selected instead. Read it as background, not as the current plan.

fenixReader sells **digital subscriptions**. On Android, that is the decisive
fact: Google Play's Payments policy requires Google Play Billing for in-app
purchases of digital goods and subscription services distributed through Play.
A web checkout is a separate channel; it does not make an in-app purchase
policy-compliant.

**Historical recommendation (superseded 2026-12-10):** start with Path A if a
MoR approves the entity; otherwise start with Path B (Play-only); add the other
channel only after the first is operating. Do not use Google Pay for
Llama/Fénix.

**Historical sequence (superseded by the manual/P2P decision):**

1. **Path A first — web checkout with a MoR, Android app reader-only — only if a
   MoR approves the entity.** This is the lowest policy risk and the fastest way
   to validate willingness to pay. If no MoR will onboard the entity, start
   Play-only (Path B) and defer web checkout.
2. **Path B second — Play Billing inside the TWA.** Add it only if Android
   conversion and retention justify the Play service fee and the extra backend
   work.
3. **Hybrid is the target state**, not the starting point: one account, one
   entitlement model, two payment sources.
4. **Do not use Google Pay** for digital subscriptions. It is a card
   wallet/checkout API, not a digital-goods billing system, and it cannot replace
   Play Billing inside a Play-distributed app.

**The first blocker in the MoR analysis was not code. It was the entity and the
MoR.** That blocker does not apply to the selected manual/P2P path, which needs
no MoR. Venezuela is a supported country for Google Play developer and merchant
registration, but the mainstream web MoRs are a different story:

- **Paddle** publishes Venezuela in its list of unsupported countries for
  suppliers. **Verified.**
- **Lemon Squeezy** is no longer accepting new sign-ups and will shut down on
  **31 March 2027**. **Verified.**
- **Stripe Managed Payments** (Stripe's merchant-of-record product) publishes a
  supported business-location list of the US, Canada, selected Europe and
  selected Asia-Pacific countries. Venezuela is not on it. **Verified.** Stripe's
  standard global availability page also did not list Venezuela when checked.

That means a Venezuela-registered entity may be able to collect through Play but
not through the usual web MoR. The practical choices are: find a MoR that
explicitly onboards a Venezuelan entity, form a foreign entity (commonly a US
LLC) with legal/tax advice, or start with Play-only and defer web checkout. The
decision is recorded in §9.

If a foreign entity is acceptable, the practical Path A setup to evaluate is a
US LLC (or another MoR-supported jurisdiction) with a local bank account and a
MoR that has approved the entity in writing. That is a legal/tax decision, not a
default.

### Decision matrix

| Path | Fits digital subscriptions? | Play policy | Venezuela merchant friction | Fees | Complexity | Recommendation |
| --- | --- | --- | --- | --- | --- | --- |
| **Web-only checkout + reader-only TWA** | Yes on web; no in-app purchase. | Compliant if the Android app has no purchase UI, pricing CTA, or external-payment link. Reader-only is allowed; do not assume a reader-app exemption for links. | **High** for web: Paddle excludes Venezuela; Lemon Squeezy is closing; Stripe Managed Payments excludes a Venezuela-based business. Play merchant registration itself is supported. | MoR fee + card/processing fees + entity/accounting costs. **Verify** the MoR quote. | Medium | Historical: first path **only if a MoR onboards the entity**. Manual/P2P replaced this for launch. |
| **Play Billing inside TWA** | Yes. | Required for in-app digital subscriptions. Compliant if implemented with Play Billing and no steering. | **Medium.** Venezuela supports developer + merchant registration and USD wire payouts; identity, tax and bank verification still apply. | Play service fee: effectively **15%** for subscriptions under the current structures. **Verify** your markets. | Medium-high | **Add second**, if Android revenue justifies the fee and backend work. |
| **Hybrid web + Play Billing** | Yes, best coverage. | Compliant if each channel follows its own rules and the app does not steer users to web payment. | **High**: needs both a web entity/MoR and a Play merchant account. | Blended: MoR fees on web, ~15% on Play. | High | **Target state** after both paths are proven. |
| **Google Pay (physical goods only)** | **No** for in-app digital subscriptions. | Not a substitute for Play Billing. Play Billing is required for digital goods; Google Pay does not satisfy that policy. | Not applicable to fenixReader's digital plans. | Card/PSP fees, no MoR tax handling. | Low, but wrong tool. | **Reject** for Llama/Fénix. |

### Decision-critical facts

| Fact | Status | Where verified |
| --- | --- | --- |
| Apps on Play that sell digital goods or subscriptions must use Play Billing. | **Verified** | Play Payments policy; TWA billing guide |
| Venezuela supports Google Play developer registration. | **Verified** | Supported locations |
| Venezuela supports Google Play merchant registration; default currency USD. | **Verified** | Supported locations |
| Venezuelan merchants are paid by wire from the United States in USD. | **Verified** | Merchant bank account help, Venezuela section |
| Play subscription service fee is effectively 15% under the current structures. | **Verified** | Service fees |
| Paddle does not support suppliers operating from Venezuela. | **Verified** | Paddle supported countries |
| Lemon Squeezy is closed to new sign-ups and shuts down 31 March 2027. | **Verified** | Lemon Squeezy docs banner |
| Stripe Managed Payments supports a Venezuela-based business. | **No — supported business locations exclude Venezuela. Verified.** | Stripe Managed Payments eligibility |
| A MoR will onboard the chosen entity. | **Verify** | MoR onboarding |
| Play merchant identity, tax and USD bank verification will pass. | **Verify** | Play Console / payments profile |
| Reader-app or external-offer program eligibility. | **Verify** — do not assume | Play Console |
| Venezuelan users' cards and Play balance work for checkout. | **Verify** — test with real BINs | Play checkout / test purchases |

---

## 2. Product classification

Google Play's Payments policy distinguishes what must use Play Billing from what
must not.

| What fenixReader sells | Classification | Correct rail |
| --- | --- | --- |
| Brasa free access | Free content; no payment | None |
| Llama monthly access to AI/translation features | Digital subscription / app functionality | **Play Billing** if sold inside the Android app; web MoR on the web |
| Fénix annual access to the same features | Digital subscription | **Play Billing** if sold inside the Android app; web MoR on the web |
| Paper books, merch, printed editions | Physical goods | Google Pay or another card processor; **not** Play Billing |
| In-person tutoring, editing, or other real-world service | Physical service | Google Pay or another processor; **not** Play Billing |
| A digital service delivered entirely online (for example, a live remote workshop) | Depends on the product and market | **Verify** with Play policy; do not assume it is a "physical service" |

The policy text is explicit that Play Billing is required for digital items,
subscription services, app functionality/content, and cloud software/services.
It lists physical goods, physical services, and bill payments as purchases that
Play Billing does not support. **Verified.**

### Why Google Pay Web API is not the digital-subscription path

Google Pay is a **payment-method wallet**: it returns a tokenized card to a
website or app, and the merchant still needs a payment service provider (PSP),
an acquirer, subscription logic, tax handling, invoices and refunds. It is not a
merchant of record and it does not provide Play-style entitlement management.
**Verified** at the API-overview level.

Inside a Play-distributed Android app, the policy question is not "which wallet
do I use?" but "am I selling a digital good?" If yes, Play Billing is required.
Google Pay cannot be substituted for Play Billing in that flow. On the web,
Google Pay could front a card payment, but it still needs a PSP/MoR, and it does
not solve the Venezuela entity/MoR blocker. For fenixReader's Llama/Fénix
subscriptions, Google Pay is the wrong rail.

---

## 3. Path A — web checkout with a merchant of record (background)

### Shape

```
Browser (fenixreader.com)
  -> MoR hosted checkout (cards, local methods, tax, invoice)
  -> MoR webhook -> Netlify Function -> Supabase entitlement
  -> web app gates Llama/Fénix features
Android TWA
  -> sign-in + entitlement check only
  -> no purchase UI, no pricing CTA, no external-payment link
```

The MoR is the **seller of record** for web transactions. It calculates and
remits VAT/GST/sales tax, issues invoices/receipts, handles card processing and
refunds, and pays the operator net of fees. fenixReader never stores card data.

### The MoR onboarding blocker

The plan of record assumed Lemon Squeezy or Paddle. As of this review, neither
is a viable new path for a Venezuela-registered entity:

| Provider | Model | Venezuela-registered seller? | Current status | Implication |
| --- | --- | --- | --- | --- |
| **Paddle** | MoR | **No.** Venezuela is on Paddle's unsupported-supplier list. **Verified.** | Active | Requires a non-Venezuelan entity. Do not build the launch plan on a VE Paddle account. |
| **Lemon Squeezy** | MoR | **Not a new option.** | **No new sign-ups; shutdown 31 March 2027. Verified.** | Do not start a new integration. Existing integrations need a migration plan. |
| **Stripe Managed Payments** | MoR option (Stripe also sells PSP/payments separately) | **No** for a Venezuela-based business: supported locations are US, Canada, selected Europe and selected APAC. **Verified.** A US, Canadian, eligible-European or eligible-APAC entity can apply. | Active | Strong option if a foreign entity is chosen; confirm product eligibility and tax codes. Stripe Payments alone still needs separate tax/invoice tooling. |
| **FastSpring** | MoR | **Verify**; do not assume. | Active | Candidate to evaluate if a foreign entity is available. |
| **Gumroad** | MoR/creator platform | **Verify** payout country. | Active | Simpler, less control; evaluate only if it fits the product. |
| **Local Venezuelan PSP** | PSP | **Verify**; local processors exist but eligibility and card coverage vary. | Varies | Useful for local cards/bolívars; not a global MoR and not a substitute for Play Billing on Android. |

**Conclusion:** the first task is not "pick a checkout SDK". It is "which legal
entity will contract with the MoR, and which MoR will onboard that entity?"
Collect written onboarding approval before writing a merchant-of-record billing
path.

### Entity options

| Option | Play merchant account | Web MoR | Trade-offs |
| --- | --- | --- | --- |
| **Venezuelan entity only** | Supported; merchant account in Venezuela; USD wire from the US to a Venezuelan bank. **Verified** that the country is supported; bank/identity/tax approval still **Verify**. | Paddle: no. Lemon Squeezy: closing. Other MoRs: **Verify**. | Lowest entity cost, highest processor risk. Confirm the bank can receive USD wires from a US originator before registering. Sanctions/banking review required. |
| **US LLC (or other supported foreign entity)** | Supported if the entity and US bank are real and verified; merchant account country is the entity's country. **Verify** the specific setup. | Stripe Managed Payments explicitly supports US businesses; Paddle/FastSpring may onboard a US entity. **Verify** each. | US tax filings (including foreign-owned LLC reporting), EIN, registered agent, bookkeeping, legal/tax advice. Not a workaround for Venezuelan tax obligations. |
| **Partner/reseller entity** | Depends on the contracting party. | Depends. | Revenue share and control issues; useful only if a trusted partner already has onboarding. |

Do not treat a US LLC as a loophole. It creates US federal/state filing
obligations and does not erase Venezuelan residence/tax questions. Get advice
before forming it.

### Reader-only Android app: the policy boundary

If fenixReader does not sell digital content inside the Android app, the app can
be a reader:

- Sign-in and entitlement check are allowed.
- The app can show that a title/feature requires an active plan.
- The app must **not** contain a purchase button, a price, a "subscribe on web"
  link, or any external-payment link/CTA.
- A neutral "manage account" link may still be treated as steering. **Verify**
  with Play policy review before shipping any link.

The Payments policy text reviewed requires Play Billing for in-app digital
subscriptions and does **not** describe a general reader-app exemption. Unlike
Apple's Reader App exception, there is no blanket Google Play rule that lets a
reader app link out to its own checkout. Do not plan on one.

Regional programs exist, but they are not a general solution:

- **External offers program (EEA):** apps can lead users in the EEA to external
  offers, but the developer must be registered as a business, enroll and be
  approved, limit offers to EEA users, integrate the external-offers APIs, and
  pay the applicable fees. **Verified.**
- **US alternative billing / external links:** separate program with reporting
  and fee rules; eligibility and current status must be checked in Play Console.
  **Verify.**
- **Billing choice:** separate enrollment; not a blanket permission to link out
  worldwide. **Verify.**

If the app adds a link without enrollment/eligibility, expect policy rejection
or removal. The conservative path is no purchase UI and no link until a written
policy review says otherwise.

### Operational requirements for Path A

- Server-created checkout: the client sends a plan ID, never a price. The server
  maps plan ID to the MoR variant/product ID.
- Webhook signature verification over the raw body; reject stale timestamps;
  store the provider event ID for idempotency.
- Customer portal for cancellation, payment-method updates and invoices.
- Refund/chargeback webhooks revoke or downgrade entitlement.
- Email receipts come from the MoR; support macros must say so.
- Keep the MoR's tax registration and invoice sample in the decision record.
- Keep the app behind a provider-neutral `BillingProvider` interface
  (`createCheckout`, `customerPortalUrl`, `parseWebhook`). The UI must not import
  a specific MoR SDK. A hard-coded Lemon Squeezy provider is a dead end because
  the service is closing.

---

## 4. Path B — Google Play Billing in the TWA

### Prerequisites

From the official TWA billing guide, all of these are required. **Verified.**

- A Google Play Developer account and a Google Payments merchant account,
  linked to each other.
- A Play Store listing with a release on the public, closed-testing or
  internal-testing track.
- Products and subscriptions configured in Play Console.
- A TWA project with a working Digital Asset Links configuration.
- No charge for downloading the app. The PWA is still available on the web, so
  a paid download does not restrict access; sell features/content instead.

Digital Asset Links is the trust anchor: publish
`https://<origin>/.well-known/assetlinks.json` with the Android package name and
the signing certificate's SHA-256 fingerprint, and keep it valid across signing
key changes. **Verified** at the TWA-overview level.

### Enable billing in the Android project

Bubblewrap, `twa-manifest.json`:

```json
"features": {
  "playBilling": {
    "enabled": true
  }
}
```

Then `bubblewrap update` and `bubblewrap build`, and upload the new Android
package. **Verified.**

If the project is maintained manually in Android Studio, add the Android Browser
Helper (ABH) Play Billing library and the required `DelegationService` /
`AndroidManifest.xml` changes. The official demo is `twa-play-billing`.
**Verified.**

**Version status (important):** Play requires **Play Billing Library (PBL) 8**
for new apps and updates since **31 August 2026**; the extension window ended
**1 November 2026**. Android Browser Helper `billing:1.2.0` uses Play Billing
Library 8.3.0, and Bubblewrap `1.25.0` updates the default billing dependency to
`1.2.0`.
Bubblewrap `1.28.1` was the latest release when checked. **Verified** in the ABH
migration doc and Bubblewrap releases. The older ChromeOS v7 upgrade post
(Bubblewrap `1.23.0` / ABH `1.1.0`) is superseded; do not use it for a new build.
Verify the current Bubblewrap release before building.

### Web APIs

Google's TWA integration uses the **Digital Goods API (DGAPI)** for product
details and purchases, and the **Payment Request API** to start the purchase.
Both are available in Chrome 101+ on Android and ChromeOS. **Verified.**

| API | Use |
| --- | --- |
| `getDigitalGoodsService('https://play.google.com/billing')` | Get the Play billing service. Feature-detect; if missing or the call fails, do not show a Play purchase UI. |
| `service.getDetails([...])` | Title, description and localized price for product IDs. The DGAPI cannot list product IDs; use the Google Play Developer API on the backend for the catalog. |
| `PaymentRequest` with `supportedMethods: 'https://play.google.com/billing'` and `data: { sku }` | Start the purchase. The `total` is required by Payment Request but ignored; Play uses the Play Console price. |
| `response.details.purchaseToken` | Send to the backend for verification and acknowledgement. |
| `service.listPurchases()` | Restore/query active purchases, unconsumed items and redeemed promo codes. Verify each on the backend. |
| `service.consume(purchaseToken)` | Consumables only. Do not consume subscriptions. |

`https://play.google.com/billing` is a service identifier, not a browsable web
page. It is the value passed to `getDigitalGoodsService()` and
`supportedMethods`.

Minimal web flow (illustrative, not production code):

```js
const service = await window.getDigitalGoodsService(
  'https://play.google.com/billing'
);

const request = new PaymentRequest(
  [{
    supportedMethods: 'https://play.google.com/billing',
    data: { sku: 'fenix_llama_monthly' }
  }],
  { total: { label: 'Total', amount: { currency: 'USD', value: '0' } } }
);

const response = await request.show();
const verified = await fetch('/api/billing/play/verify', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    purchaseToken: response.details.purchaseToken,
    sku: 'fenix_llama_monthly'
  })
});

if (!verified.ok) {
  await response.complete('fail');
  throw new Error('Purchase verification failed');
}
await response.complete('success');
```

Do not call `complete('success')` until the backend has verified and
acknowledged the purchase. If the backend fails, complete with failure and do
not grant entitlement.

### Digital Goods API caveats in Billing Library 8

The ABH migration doc documents two behaviour changes that affect design.
**Verified.**

1. **`listPurchaseHistory()` is a no-op** in ABH `1.2.0` and returns `[]`.
   Track historical purchases on your own backend.
2. **`getDetails()` for subscriptions is a lossy, first-eligible conversion.**
   Play's model is subscription > base plan > offer, while DGAPI expects one
   flat item. DGAPI can expose only one eligible base plan/offer. If you need
   multiple base plans or offers per product, you cannot inspect all of them
   through DGAPI.

**Design consequence:** use **one base plan per Play subscription product** and
separate product IDs for Llama monthly and Fénix annual. If you need multiple
offers (trial, intro price, win-back), either accept that DGAPI may expose only
one, or keep those offers on the web.

### Backend verification and RTDN

Use the Google Play Developer API with a service account that has Play Console
permissions. Keep the key server-side only.

| Step | API / mechanism |
| --- | --- |
| Verify a subscription | `purchases.subscriptionsv2.get(packageName, token)` — state, line items, offer, acknowledgement state, obfuscated account ID if present. |
| Verify a one-time product | `purchases.products.get(packageName, productId, token)`. |
| Acknowledge | `purchases.subscriptions.acknowledge` or `purchases.products.acknowledge`. Acknowledge within **3 days**; otherwise Google refunds and revokes. **Verified.** |
| Renewals/refunds/chargebacks | Real-time developer notifications (RTDN) via Google Cloud Pub/Sub. Configure the topic in Play Console; expose an authenticated push endpoint. |
| Entitlement | Upsert into Supabase only after verification. Store provider, product ID, token reference, state, period end, auto-renew flag and last event time. |

RTDN event types to handle include purchase, renewed, recovered, canceled,
expired, revoked, on-hold, grace period, paused/restarted and price-change
confirmations. Treat the event as a **hint**: re-fetch the subscription with the
Developer API before changing entitlement. This avoids acting on a stale or
out-of-order notification. **Verify** the exact event set in the current docs.

Idempotency and ordering:

- Store the Pub/Sub message ID / event ID in a unique `billing_events` table.
- Re-fetch state from the Developer API, then apply a monotonic update.
- Ignore events older than the stored `last_verified_at`.
- Return 2xx quickly; do the work asynchronously if needed.
- Alert on unknown product IDs, unknown tokens, and verification failures.

### Product IDs, base plans and offers

| Tier | Play subscription product ID | Base plan | Notes |
| --- | --- | --- | --- |
| Brasa | none | none | Free; no billing. |
| Llama | `fenix_llama_monthly` | `monthly` | One base plan; USD 15/month proposal. |
| Fénix | `fenix_fenix_annual` | `annual` | One base plan; USD 150/year proposal. |

Product IDs are immutable after creation; choose them once. Base plan IDs are
also part of the contract. Prices can be changed, but existing subscribers may
be grandfathered depending on the change; **verify** Play's price-change rules
before editing a live base plan.

If you add a trial or intro offer, configure it as a Play offer on the base plan
and verify what DGAPI actually returns. Because of the first-eligible
conversion, a second offer may be invisible to the TWA. A separate product ID
for a distinctly priced offer is safer than assuming DGAPI will expose it.

### Restore purchases and account linking

- **Restore on Android:** call `listPurchases()`, send each token to the
  backend, verify, and grant. Do not grant from the client response alone.
- **Restore on web:** "restore by email" flow; look up the Supabase user and
  active entitlements. Do not expose another user's purchase status.
- **Account linking:** the DGAPI/PaymentRequest flow reviewed exposes `sku` and
  returns `purchaseToken`; it does **not** document an account-ID field. Do not
  assume `obfuscatedAccountId` is available through DGAPI. **Verify** current
  ABH behaviour before relying on it.
- **Binding rule:** at purchase initiation, require a signed-in Supabase user
  and create a pending purchase record (user ID, product ID, timestamp). When
  the token arrives, verify it and bind it to that user. If the token is already
  bound to another user, do not silently reassign; open a support case.
- **RTDN with an unknown token:** create an orphan record and surface it in
  support. It may be a purchase made outside the app flow or a restored
  purchase.

---

## 5. Venezuela merchant reality

### Registration and payouts

| Item | Finding | Status |
| --- | --- | --- |
| Play developer registration | Venezuela is supported. | **Verified** |
| Play merchant registration | Venezuela is supported; default currency USD. | **Verified** |
| Payout method | Wire transfer from the United States; payouts arrive in USD. | **Verified** |
| Payout timing | Google starts Play developer payouts on the **15th** of each month for the previous month's sales. | **Verified** |
| Wire arrival | Funds can take **5–7 business days** after the payout date. | **Verified** |
| Bank account location | Must be in the same country/region as the merchant account. | **Verified** |
| Bank account currency | Local currency for EFT, or USD for wire transfer. | **Verified** |
| Minimum payout threshold | Set in the payments profile; amount not verified here. | **Verify** |
| Identity verification | Merchant identity verification is required; typically 2–3 business days once documents are complete. | **Verified** at the process level; **Verify** the exact Venezuela documents. |
| Tax information | Required in the payments profile; Google may withhold or report depending on profile and treaty. | **Verify** with accountant and Play Console. |

### What this means in practice

- The merchant account country is the entity's country. A Venezuelan entity
  needs a Venezuelan bank account that can receive USD wires from a US
  originator. A US LLC needs a US bank account. You cannot mix them.
- Before registering, ask the bank: "Can you receive an international USD wire
  from a US originator, and what is the beneficiary/intermediary format?" If the
  answer is no, the payout will fail even if Play approves the merchant.
- Play requires the bank account to be in the merchant's country. Do not assume a
  multi-currency fintech account (Payoneer, Wise, etc.) satisfies that rule;
  verify the account's legal jurisdiction and how it appears on the payments
  profile. **Verify.**
- Correspondent-banking de-risking and sanctions screening can interrupt or
  delay wires. Keep a second banking option and a reconciliation process.
- The payments profile is effectively permanent: a Play Console account can be
  linked to a payments profile once. Changing the entity later means a new
  developer account, another registration fee, and transferring apps.
  **Verified.** Decide the entity before creating the profile.

### Fees

The current service-fee page has two structures. **Verified.**

| Market group | Subscription fee | Other transactions |
| --- | --- | --- |
| Australia, EEA, Japan, UK, US (2026 structure) | **10% + 5% billing fee = 15%** for auto-renewing subscriptions, new and existing installs. | 10–25% + 5% depending on new/existing install and program. |
| Remaining markets (until the updated fees roll out globally) | **15%** for auto-renewing subscriptions, regardless of annual revenue. | 15% for the first $1M/year; 30% above $1M, subject to programs. |

For fenixReader's subscriptions, the planning number is **~15%**. Confirm the
market mix and any program eligibility in Play Console; do not hard-code a fee
in product copy.

### User payment methods

Google Play checkout shows the methods available for the user's country and
account. Do not assume a specific Venezuelan card works.

- International/prepaid cards issued in Venezuela (for example, cards from
  Zinli, Wally, BDV or Bancaribe) may work only if the card is enabled for
  international e-commerce and accepted by the issuer/network. **Verify** with
  real test purchases; BIN acceptance changes.
- Play Billing is not a card-present/NFC flow. There is no Tap to Pay
  requirement; the user pays through the Play purchase sheet.
- Google Play balance and gift cards are country/account dependent. Availability
  in Venezuela must be checked in Play Help/Play Console. **Verify.**
- Carrier billing and local methods vary by market. **Verify** before writing
  copy such as "pay with your phone bill".
- A failed card does not necessarily mean the user is ineligible; it may be the
  issuer's international block. Support macros should explain this without
  promising a workaround.

### Receipts, refunds and chargebacks

For Play Billing, Google (or its local affiliate) is the merchant of record for
the transaction and handles the payment receipt and refund flow. The developer
handles entitlement: when a refund, chargeback or revocation arrives, remove
access. Do not promise refunds outside Google's process in a way that conflicts
with Play policy. **Verified** at the platform level; **Verify** the exact refund
window and support flow in Play Console.

---

## 6. Pricing and plan mapping

Prices below are **proposals** from the existing plan catalog, not platform
facts. The annual price is exactly 10× monthly (two months free).

| Tier | Web MoR product | Play product ID | Play base plan | Price | Entitlement |
| --- | --- | --- | --- | --- | --- |
| Brasa | `brasa_free` (no checkout) | none | none | $0 | `free` |
| Llama | `llama_monthly` | `fenix_llama_monthly` | `monthly` | $15/month | `llama` |
| Fénix | `fenix_annual` | `fenix_fenix_annual` | `annual` | $150/year | `fenix` |

### Pricing rules

- **Server-side catalog:** the client sends a plan ID; the server maps it to the
  MoR variant or Play product ID. Never accept a price from the client.
- **Play price:** set a base price in USD and localized prices per market in
  Play Console. Users pay in their local currency where Play supports it; the
  developer payout is in USD for a Venezuelan merchant. **Verify** the payout
  currency for the chosen entity.
- **Web price:** the MoR can localize pricing and calculate tax at checkout.
  Keep the USD list price aligned with Play so the same plan does not look
  arbitrary across channels.
- **Tax display:** do not hard-code "tax included" or "tax excluded" in the UI;
  the MoR/Play checkout shows the applicable tax. The app should say "taxes
  calculated at checkout" only if that is true for the channel.
- **Localized / purchasing-power-parity (PPP) pricing:** optional. If you discount
  Venezuela/LatAm, make it a deliberate market decision and check that Play/MoR
  support the price point.
  Do not create a cheap region that is trivially arbitraged into an expensive
  one without a policy.
- **Grandfathering:** decide whether early subscribers keep their price. Play and
  MoR handle price changes differently; **verify** before changing a live price.

### Trials and offers

Possible proposals, to be tested:

- 7-day free trial on Llama monthly, with a payment method required by Play.
- No trial on Fénix annual, or a shorter 7-day trial; annual trials are a bigger
  refund/chargeback risk.
- Win-back offer for churned users, web-only if DGAPI cannot expose multiple
  offers.

Rules:

- Do not advertise a trial in the Android app unless the Play offer is
  configured and DGAPI actually returns it.
- Do not promise "cancel anytime" unless the cancellation path is clear in both
  Play and the MoR portal.
- Check Play's trial/offer eligibility rules; a user who has already used a
  trial may not be eligible again. **Verify.**
- Keep trial terms, renewal price and cancellation instructions in the checkout
  and in the app's legal pages.

### Avoiding double subscriptions

The same Supabase account can buy on web and on Android. That must not create
two active paid subscriptions.

| Situation | Rule |
| --- | --- |
| Web checkout while Play entitlement is active | Block checkout; show "already subscribed via Google Play" with a manage link. |
| Play purchase while web entitlement is active | Block the Play purchase UI; show "already subscribed on web". If the user insists, support-assisted refund of the newer purchase. |
| Both active due to a race/webhook delay | Grant the higher tier, flag the account, refund the newer charge, and record the incident. |
| Upgrade/downgrade | Web: MoR proration. Play: Play plan change with `ReplacementMode` (Billing Library 8). Do not mix a web upgrade with a Play downgrade. |
| Cancellation | Cancel at the source of truth; the other source must not silently resurrect entitlement. |
| Refund/chargeback | Revoke the source; if another active source exists, keep the higher valid entitlement. |

### Cross-platform entitlement rules

Use one entitlement model, not a `profiles.plan` string written by each channel.

```
billing_accounts(user_id, provider, provider_customer_id, ...)
subscriptions(id, user_id, provider, provider_subscription_id,
              tier, status, current_period_end, auto_renew,
              in_grace_period, last_verified_at, ...)
billing_events(id, provider, provider_event_id, received_at, payload_hash, ...)
```

- `effective_tier(user) = max(tier)` across rows with an active/trialing/grace
  status. Never sum or stack tiers.
- Map both `llama_monthly` and `fenix_annual` to the same feature gates; Fénix is
  the higher tier.
- Check entitlement server-side for AI/translation actions. A short-lived cache
  is acceptable; a client-only flag is not.
- Offline reading can remain available; paid AI/translation features should fail
  closed or show a clear "reconnect to verify" state.
- Grace period: keep access during Play grace/account hold policy if that is the
  product decision; document it. Do not silently extend indefinitely.
- Expiry/revocation: downgrade to Brasa at `current_period_end`, not at the
  cancel click. Cancellation usually means "no renewal", not "immediate loss".

---

## 7. Taxes, invoices and receipts

| Channel | Seller / merchant of record | Tax handling | Invoice/receipt | Refunds |
| --- | --- | --- | --- | --- |
| Web MoR | The MoR | MoR calculates and remits VAT/GST/sales tax; the operator receives a net payout. | MoR-issued invoice/receipt; the app links to the customer portal. | MoR process; webhook revokes entitlement. |
| Play Billing | Google / local affiliate | Google handles Play taxes in supported jurisdictions; the service fee is not a tax. | Google receipt/order history; developer sees transaction reports. | Google process; RTDN revokes entitlement. |
| Local Venezuelan sale (if ever) | The Venezuelan entity | IVA and any foreign-currency transaction tax per accountant. | Venezuelan fiscal invoice per local rules. | Operator policy. |

### What to confirm with a Venezuelan accountant

- **IVA:** whether digital subscriptions sold to Venezuelan consumers are
  taxable, at what rate, and who is the taxable person when a foreign MoR is the
  seller.
- **IGTF / foreign-currency transaction tax:** whether it applies to the
  operator's USD receipts, card settlements or bank transfers, and how it is
  withheld. Rules and rates change; do not assume.
- **Invoicing:** whether the Venezuelan entity must issue a local invoice even
  when the MoR issues the customer invoice; how RIF, sequential numbering and
  credit notes apply.
- **Foreign entity flows:** if a US LLC contracts with the MoR, how the
  Venezuelan operator/owner is compensated (salary, dividend, service fee,
  royalty), and the withholding/tax implications.
- **USD banking:** how to document the origin of funds, convert to bolívars, and
  satisfy bank compliance requests.
- **Retention:** how long to keep billing records, invoices, payout reports and
  tax filings. A 7-year baseline is common; confirm the Venezuelan requirement.

### Reconciliation

- Monthly: Play payout report + MoR payout report + Supabase active
  subscriptions + bank statement. Explain every difference (fees, refunds,
  chargebacks, FX, timing).
- Store gross, fee, tax, refund and net amounts separately; do not record only
  the net payout.
- Keep the provider transaction/order ID on every entitlement row so support can
  trace a charge.
- Reconcile `billing_events` against provider dashboards; alert on missing RTDN
  or webhook gaps.

---

## 8. Risks and compliance

| Risk | Impact | Mitigation | Review |
| --- | --- | --- | --- |
| **Play Payments policy violation** (purchase UI, pricing, or external-payment link in the Android app) | Rejection, removal, account risk. | Reader-only TWA; no purchase UI/link; written policy review before any change. | **Legal/policy review required.** |
| **Reader-app/external-offer eligibility assumed but not granted** | Wasted build; enforcement risk. | Do not claim eligibility. Check Play Console programs; keep the default reader-only. | **Verify in Play Console.** |
| **TWA quality / Digital Asset Links failure** | Play rejection; broken app. | Valid `assetlinks.json`, HTTPS, offline behaviour, navigation, internal testing, Lighthouse. | **Verify before submission.** |
| **Venezuela sanctions / banking / processor onboarding** | Payout freeze, account closure, inability to collect. | Legal review; OFAC/EU/UK sanctions screening; bank pre-clearance; diversify banking/MoR; keep origin-of-funds documents. | **Legal review required.** |
| **Currency controls / FX / repatriation** | Can't convert or move USD; accounting losses. | Accountant-reviewed flow; document conversions; avoid informal FX. | **Accountant review required.** |
| **Chargebacks and fraud** | Revenue loss, processor penalties. | Play/MoR dispute handling; monitor refund/chargeback rate; entitlement revocation; fraud rules on web. | Operational. |
| **Double billing** | Refunds, complaints, chargebacks. | Pre-checkout entitlement check; block second purchase; support runbook; reconcile. | Operational. |
| **Account linking errors** | Wrong user gets access; privacy issue. | Bind at authenticated session; verify token; orphan queue; support process. | Operational. |
| **Data privacy** | Regulatory exposure; user trust. | Play Data safety form; privacy policy; data processing agreements (DPAs) with Supabase/MoR/Google; minimize purchase data; deletion flow. | **Legal review required.** |
| **Tax non-compliance** | Penalties, interest. | MoR for web; accountant for Venezuelan obligations; retain records. | **Accountant review required.** |
| **Fee erosion** | Unit economics fail. | Price with ~15% Play fee and MoR fees in the model; review annually. | Operational. |
| **Provider shutdown** (Lemon Squeezy) | Billing outage. | Do not start new LS integration; keep the `BillingProvider` abstraction provider-neutral; migration plan. | **Immediate.** |
| **Billing Library/dependency drift** | Can't publish updates. | Track PBL 8+; Bubblewrap 1.25+; rebuild and test on every Play deadline. | **Verify each release.** |

**Legal/tax review is required before launch, not after.** The document can
choose a path, but it cannot certify eligibility, sanctions status, tax
treatment or bank acceptance.

---

## 9. Decision checklist and open questions

Record the answer and the evidence in the billing decision record. Do not mark
a row "done" on an assumption.

| ID | Decision / question | Evidence needed | Owner | Status |
| --- | --- | --- | --- | --- |
| D1 | Entity jurisdiction: Venezuela only, US LLC, or other? | Counsel memo; incorporation docs; tax residency analysis. | Operator + counsel | Open |
| D2 | Sell inside Android, web-only, or hybrid? | Revenue model; Play fee sensitivity; support capacity. | Product | Open |
| D3 | Accept the ~15% Play subscription fee? | Unit economics with fees, refunds, support. | Product/finance | Open |
| D4 | Which MoR will onboard the chosen entity? | Written onboarding approval; fee schedule; contract; payout methods. | Operator | Not required for manual/P2P; open only if a MoR channel is revisited |
| D5 | Can the entity's bank receive USD wires from a US originator? | Bank confirmation; beneficiary/intermediary format; test transfer if possible. | Operator + bank | Open |
| D6 | What tax/invoice obligations apply in Venezuela? | Accountant memo on IVA, IGTF, RIF, invoices, retention. | Accountant | Open |
| D7 | Is the app eligible for any reader-app/external-offer program? | Play Console program status; written policy guidance. | Operator + Play support | **Verify**; do not assume |
| D8 | Which Bubblewrap/PBL version will ship? | Current release notes; ABH `1.2.0` / PBL 8.3.0; build test. | Android owner | **Verify** before build |
| D9 | What is the test purchase/refund procedure? | License testers; internal track; test card; RTDN; refund; restore; cancel. | Billing owner | Open |
| D10 | Sanctions/AML review cleared? | Counsel memo; bank/MoR questionnaires. | Counsel | Open |
| D11 | Pricing and localization by market? | Price table; Play/MoR preview; tax display. | Product | Open |
| D12 | Refund/cancellation/support policy? | Public policy; macros; portal links. | Support | Open |
| D13 | Data retention and DPAs? | Privacy policy; Supabase/MoR/Google DPAs; deletion flow. | Privacy owner | Open |
| D14 | What replaces Lemon Squeezy in the provider abstraction? | Provider-neutral `BillingProvider`; migration plan. | Engineering | Answered by manual/P2P; revisit only for a MoR channel |

### Historical questions from the MoR analysis

The manual/P2P decision answers the launch path. These questions still matter if
a MoR or Play channel is revisited later.

1. Is the seller the Venezuelan entity or a foreign entity? The answer changes
   the MoR, the bank, the tax filings and the Play merchant profile.
2. If the seller is Venezuelan, which MoR has *written* approval for Venezuela?
   Paddle says no; Lemon Squeezy is closing. Do not assume another provider will
   say yes.
3. If the seller is foreign, who owns it, where is it tax-resident, and who files
   its returns? A US LLC is not a paperwork-free wrapper.
4. Does the Android app need to sell at all in year one? A reader-only TWA plus
   web checkout is a valid launch.
5. If Play Billing is added, who owns the Play merchant account, and can that
   entity receive USD wires?
6. What happens to a user who bought on web and then signs in on Android? The
   entitlement must follow the account, not the device.
7. What happens when a Play subscription is refunded or charged back? Who
   revokes access, and how fast?
8. Is the team prepared to maintain two billing integrations, or should it fund
   one channel properly?

---

## 10. Implementation checklist (MoR/Play background)

This is the historical checklist for a MoR or Play channel. The launch path uses
the manual/P2P runbook in [`billing.md`](./billing.md); keep this list for a
later channel decision.

- [ ] **1. Choose the path.** Record Path A, Path B or hybrid in the billing
  decision record, with the reasons and the rejected options.
  *Exit:* signed decision; D1–D4 answered.
- [ ] **2. Entity, MoR and Play merchant.** Incorporate/confirm the entity; get
  written MoR onboarding; create the Play developer account and payments
  profile; link them; complete identity/tax/bank verification.
  *Exit:* approved MoR account, approved Play merchant profile, confirmed USD
  bank route.
- [ ] **3. Product IDs and prices.** Freeze Play product IDs/base plans and MoR
  variant IDs; set USD prices and localized prices; decide trial/offer rules.
  *Exit:* catalog table approved; no client-side prices.
- [ ] **4. Build the checkout or TWA billing.** Path A: server-created MoR
  checkout + customer portal. Path B: Bubblewrap `playBilling`, DGAPI feature
  detection, `getDetails`, `PaymentRequest`, `listPurchases`.
  *Exit:* happy path works in test mode/internal track.
- [ ] **5. Backend verification and webhooks/RTDN.** MoR webhook verification or
  Play Developer API service account; verify/acknowledge; Pub/Sub RTDN for Play;
  idempotency; orphan handling; alerts.
  *Exit:* a test purchase grants entitlement; a refund/revoke removes it.
- [ ] **6. Entitlement model.** `billing_accounts`, `subscriptions`,
  `billing_events`; effective-tier function; row-level security (RLS);
  server-side checks.
  *Exit:* web and Play purchases map to the same tier; no double billing.
- [ ] **7. UI and gating.** Upgrade sheet, manage subscription, restore,
  signed-out/sign-in states, grace/expired states, error copy.
  *Exit:* every gate has a tested free/paid/grace/expired path.
- [ ] **8. Policy review.** Reader-only check: no purchase UI, pricing CTA or
  external-payment link in Android. If any link is proposed, confirm program
  eligibility in writing.
  *Exit:* written policy review attached to the decision record.
- [ ] **9. Sandbox/test purchase.** License testers; internal testing; test
  card; purchase, acknowledge, restore, cancel, refund, chargeback simulation;
  RTDN delivery.
  *Exit:* all scenarios pass; evidence captured.
- [ ] **10. Invoices, refunds and support.** MoR invoice sample; Play receipt
  path; refund/cancellation policy; support macros; reconciliation template.
  *Exit:* support can answer "where is my invoice/receipt?" and "how do I
  cancel?" without engineering.
- [ ] **11. Launch.** Staged rollout; monitor conversion, activation, refunds,
  chargebacks, RTDN lag, entitlement errors; rollback plan.
  *Exit:* launch review; metrics dashboard live.
- [ ] **12. Reconcile and maintain.** Monthly payout reconciliation; PBL/Bubblewrap
  upgrade cadence; MoR contract/fee review; tax filing calendar.
  *Exit:* first monthly close completed; owner assigned.

---

## 11. Sources

### Google Play, TWA and billing

- [Use Google Play Billing in your Trusted Web Activity](https://developer.chrome.com/docs/android/trusted-web-activity/receive-payments-play-billing)
- [Trusted Web Activity overview](https://developer.chrome.com/docs/android/trusted-web-activity)
- [Digital Goods API explainer](https://github.com/WICG/digital-goods/blob/main/explainer.md)
- [Google Play Billing overview](https://developer.android.com/google/play/billing)
- [Play Billing subscriptions](https://developer.android.com/google/play/billing/subscriptions)
- [Test your Play Billing integration](https://developer.android.com/google/play/billing/test)
- [Fight fraud and abuse / verify purchases](https://developer.android.com/google/play/billing/security)
- [Configure real-time developer notifications](https://developer.android.com/google/play/billing/getting-ready#configure-rtdn)
- [Play Billing Library version deprecation](https://developer.android.com/google/play/billing/deprecation-faq)
- [Migrate Digital Goods API to Play Billing Library 8 (ABH)](https://github.com/GoogleChrome/android-browser-helper/blob/main/playbilling/docs/play-billing-library-8-migration.md)
- [Upgrade Digital Goods API to Play Billing Library 7 (ChromeOS, v7-era; superseded)](https://chromeos.dev/en/posts/upgrade-digital-goods-api-to-google-play-billing-library-7)
- [Bubblewrap releases](https://github.com/GoogleChromeLabs/bubblewrap/releases)
- [purchases.subscriptionsv2.get](https://developers.google.com/android-publisher/api-ref/rest/v3/purchases.subscriptionsv2/get)
- [purchases.subscriptions.acknowledge](https://developers.google.com/android-publisher/api-ref/rest/v3/purchases.subscriptions/acknowledge)

### Play policy, fees and merchant setup

- [Understanding Google Play's Payments policy](https://support.google.com/googleplay/android-developer/answer/10281818)
- [Service fees](https://support.google.com/googleplay/android-developer/answer/112622?hl=en)
- [Supported locations for developer and merchant registration](https://support.google.com/googleplay/android-developer/answer/9306917?hl=en)
- [Link a Play developer account to your payments profile](https://support.google.com/googleplay/android-developer/answer/3092739?hl=en)
- [Create a payments profile](https://support.google.com/paymentscenter/answer/7161426?hl=en)
- [Enter merchant bank account information](https://support.google.com/googleplay/android-developer/answer/7161440?hl=en)
- [Merchant payout schedule](https://support.google.com/paymentscenter/answer/7159355?hl=en)
- [Merchant identity verification for payments](https://support.google.com/paymentscenter/answer/7159033?hl=en)
- [Enroll your app in the external offers program](https://support.google.com/googleplay/android-developer/answer/14372887?hl=en)

### Merchant of record and processors

- [Paddle: which countries are supported](https://www.paddle.com/help/legal/sanctions/which-countries-are-supported-by-paddle)
- [Lemon Squeezy: supported countries](https://docs.lemonsqueezy.com/help/getting-started/supported-countries)
- [Stripe Managed Payments eligibility](https://docs.stripe.com/payments/managed-payments/eligibility)
- [Stripe global availability](https://stripe.com/global)
- [FastSpring: merchant of record](https://fastspring.com/merchant-of-record)
- [Google Pay API: web overview](https://developers.google.com/pay/api/web/overview)

### Venezuela-specific references

- [Play supported locations](https://support.google.com/googleplay/android-developer/answer/9306917?hl=en) (Venezuela row: developer ✔, merchant ✔, USD)
- [Merchant bank account information: Venezuela](https://support.google.com/googleplay/android-developer/answer/7161440?hl=en) (wire from the US, USD)

---

## Resumen en español

- Vender suscripciones digitales **dentro de la app de Android** exige Google
  Play Billing. Si la app es solo lectora (sin compra, sin precios y sin enlaces
  de pago), se puede evitar esa obligación; no encontramos una excepción general
  de "reader app" que permita enlazar al checkout web.
- Venezuela **sí** admite registro de desarrollador y de comerciante en Google
  Play; la moneda por defecto es USD y los pagos llegan por transferencia desde
  Estados Unidos en dólares. Aun así, hay que aprobar identidad, impuestos y
  banco.
- El primer bloqueo no es técnico: **Paddle no acepta vendedores en Venezuela**,
  **Lemon Squeezy cerró registros y cierra el 31-03-2027**, y **Stripe Managed
  Payments no admite una empresa con base en Venezuela**. La salida probable es
  una entidad fuera de Venezuela (por ejemplo, una LLC en EE. UU.) con asesoría
  legal y tributaria, o empezar solo con Play.
- Recomendación: lanzar primero **checkout web con un MoR y app Android solo
  lectora**, *si un MoR aprueba la entidad*; si no, empezar solo con Play.
  Agregar Play Billing después, solo si el ingreso de Android justifica la
  comisión de ~15%.
- No usar **Google Pay** para Llama/Fénix: es una billetera de tarjetas, no un
  sistema de suscripciones digitales, y no reemplaza Play Billing dentro de
  Android.
- Si se usa Play Billing: Bubblewrap 1.25+ (Android Browser Helper 1.2.0, Play
  Billing Library 8.3.0), verificación en servidor, acknowledgement, RTDN y un
  solo plan base por producto para evitar la limitación de Digital Goods API.
- Evitar doble suscripción: una sola cuenta de Supabase, un único derecho de
  acceso vigente, bloqueo de compra si ya hay un plan activo y reembolso del
  cobro más nuevo si ocurre una carrera.
- **Esto no es asesoría legal ni fiscal.** Un contador/abogado venezolano y el
  onboarding de Google/MoR deben confirmar elegibilidad, IVA/IGTF, banca en USD
  y retenciones antes de lanzar.
