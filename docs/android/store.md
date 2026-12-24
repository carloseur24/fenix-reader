# Android store readiness

**Status:** Implementation-only. No Play Console submission, build, screenshot
capture or legal review was performed for this document.
**Last updated:** 2026-12-10
**Package:** `io.github.carloseur24.fenixreader`
**Shell:** Trusted Web Activity (TWA), start URL `/library`, scope `/`.
**Production origin:** `https://fenix-reader.sonderbox.cloud/`

> This is a product and store-operations document, not legal advice. The privacy
> policy and terms are drafts for counsel review. Google Play makes the final
> content-rating, Data safety and policy decisions. This phase ran no tests or
> builds; the Phase 4 gate is deferred to Phase 5 and the final Play pre-launch
> checks.

## 1. Listing identity

| Field | Value | Limit / note |
|---|---|---|
| Play title | `fenixReader: EPUB & PDF` | 23 / 30 characters |
| Launcher name | `fenixReader` | Must match the installed app label |
| Package | `io.github.carloseur24.fenixreader` | Immutable after the first upload |
| Category | **Books & Reference** | One category; no second category |
| Default language | English (United States) | Spanish listing is a follow-up |
| App or game | App | — |
| Pricing | Free download | No paid download; the reader-only build has no in-app purchase |
| Contains ads | No | No ad SDK |
| In-app purchases | No (reader-only default) | Play Billing only if a build explicitly enables it and Play Console is configured |
| Content rating | Expected **Everyone / 3+** | Final rating from IARC |
| Minimum Android | 10 (API 29) | `minSdk` 29 in the shell |
| Requires | A TWA-capable browser (Chrome recommended) | Do not promise all browsers |
| Website | `https://fenix-reader.sonderbox.cloud/` | Final host |
| Privacy policy | `https://fenix-reader.sonderbox.cloud/privacy` | Target URL; draft not published |
| Terms | `https://fenix-reader.sonderbox.cloud/terms` | Target URL; draft not published |
| Support | `https://fenix-reader.sonderbox.cloud/support` and carloseur24.fenixreader@gmail.com | Support page not published; confirm the mailbox is monitored |

The production origin is `https://fenix-reader.sonderbox.cloud/`. The privacy,
terms and support routes are **not live yet**. Do not submit the listing until
the final HTTPS host serves those pages and the operator placeholders in
`docs/legal/` are replaced.

## 2. Short description

> Offline EPUB & PDF reader with translation, notes, and captioned listening.

75 / 80 characters. It names only features that exist in the current app. Do
not add “share”, “sync”, “push”, “background audio” or “Play Billing” until the
feature is in the submitted build and the FINAL device smoke passes.

## 3. Full description

Paste this text into the Play Console. It is **2,047 / 4,000 characters** and
contains no price, plan name, purchase CTA or external-payment link.

```text
fenixReader is an offline-first reader for the books you already own. Import EPUB, PDF and Markdown files, keep your library on your device, and read without creating an account.

READ YOUR WAY
• EPUB, PDF and Markdown in one shelf.
• Resume where you left off, in portrait or landscape.
• Adjust type, margins, line height and theme.
• Import an article from a URL as a readable document.
• Works offline after the app has loaded.

STAY WITH THE SENTENCE
• Select a sentence to translate it in place, look up a word, or save a note.
• Notes, highlights and vocabulary stay attached to the book and the passage.
• Group notes by theme, character or argument.
• Compare two or three books side by side, with linked or independent movement.

LISTEN AND ASK
• Listen to the current sentence with word-level captions where your device's speech engine supports them.
• Ask a question about the open book and get an answer with chapter citations.
• Optional AI: use the hosted option or bring your own provider key. AI features send only the text needed for the request; output can be wrong, so check it.

PRIVATE BY DEFAULT
• Books, notes, highlights and progress are stored in your browser's local storage, not uploaded to a fenixReader library.
• No ads. No in-app analytics or ad SDKs. No location, contacts or camera access.
• An account is optional and is used for online features such as hosted AI. Signing in does not upload your library.
• API keys are encrypted on your device.

FREE TO READ
Reading, notes, highlights and the shelf are free. AI features are optional; hosted AI may have fair-use limits, or you can connect your own provider key.

REQUIREMENTS
Android 10 or later with a current Chrome-based browser (Chrome recommended). A network connection is needed for sign-in, AI features and web import; imported books and notes remain available offline.

NOT IN THIS VERSION
No in-app purchases or subscriptions in this reader-only build. No cloud sync of books or notes. No push notifications. No background audio with the screen off.
```

Character count is checked before upload. The description deliberately omits
the word “share” because the share/open path is implemented in Phase 3 but has
not passed a device smoke; add it only after FINAL. It also omits “tablet
optimised” and “all formats” claims that the current QA has not established.

### What the listing must not say

- No price, “subscribe”, “upgrade”, “buy”, “free trial”, “cancel anytime” or
  “manage your plan” language in the Android listing.
- No “works with every EPUB/PDF” or “all books render perfectly”.
- No “cloud sync”, “backup”, “multi-device library”, “push notifications”,
  “background playback” or “share to fenixReader”.
- No “Google Pay” or “Play Billing” mention while the app is reader-only.
- No invented user counts, ratings, testimonials or awards.
- No implication that imported books are supplied by fenixReader.

## 4. Category, tags and contact details

- **Category:** Books & Reference.
- **Tags (optional, choose from Play's list):** reading, ebooks, study, notes,
  translation, PDF. Do not invent tags that are not offered.
- **Contact email:** carloseur24.fenixreader@gmail.com. It must accept mail and
  be monitored; do not use a noreply address.
- **Website:** the production origin.
- **Privacy policy:** `/privacy` on the production origin.
- **Support URL:** `/support` on the production origin; the page must explain
  how to report a bug, request account deletion and ask a billing question.
- **Response expectation:** during closed testing, triage feedback daily. Do not
  publish an SLA unless the operator can meet it.

The support email and privacy contact in the Play listing must match
`docs/legal/privacy.md` and `docs/legal/terms.md`.

### App access and declarations

| Play Console declaration | Answer |
|---|---|
| App access | Core reading, import, notes and Listen work without an account. Hosted AI may require sign-in; if the reviewer needs it, supply a dedicated test account in Play Console — never a real personal account or API key. |
| Ads | No. |
| Target audience | General audience; not directed to children under 13. |
| News app | No. |
| Government app | No. |
| Financial features | No. |
| Health features | No. |
| Data safety | Section 6 below; answer for the submitted build. |

## 5. Content rating questionnaire

Complete the IARC questionnaire in Play Console for the **submitted build**, not
the roadmap. The answers below are the intended answers; IARC makes the final
rating.

| Questionnaire area | Intended answer | Why |
|---|---|---|
| App category | Reference / educational / books | A reader and study tool; no game |
| Violence | No | The app ships no editorial content or violent imagery |
| Blood / gore | No | Same |
| Sexuality / nudity | No | Same |
| Profanity | No | Same |
| Controlled substances | No | Same |
| Gambling | No | No gambling, simulated gambling or loot boxes |
| Horror / fear | No | Same |
| User-generated content shared with others | No | Notes and prompts are private; there is no public feed, profile or sharing |
| Users can create content | Yes — private notes, highlights and prompts | Notes and highlights stay on the device; AI prompts go only to the provider for the request. Nothing is published to other users. |
| Users can interact online | Yes, with an AI service; no user-to-user interaction | Ask/translation use an AI provider when invoked |
| Users can share location | No | No location permission or feature |
| Users can share personal information | No public sharing | Account email is sent to the operator; it is not published |
| Digital purchases | No in the reader-only default | The submitted build has no Play Billing; enable it only after the flag, Play Console products and policy review |
| Ads | No | No ad SDK |
| Unrestricted web access | No | The TWA is scoped to the app origin; web import fetches a user-supplied URL server-side, it does not provide a browser |
| User-supplied files | Disclose if asked | Users import their own EPUB/PDF/Markdown; the app does not supply or moderate those files |

**Expected rating:** Everyone / 3+. Do not pre-select a lower rating to avoid
the questionnaire. If IARC treats open-ended AI prompts or user-imported books
as a content risk, answer truthfully and accept the rating it returns. Imported
books can contain adult content chosen by the user; the app itself ships no such
content.

## 6. Data safety

The Play Data safety form must describe the **production configuration that is
submitted**. The current tree can be built with auth and hosted AI disabled; in
that configuration the account and hosted-AI rows do not apply. The table below
describes the intended production configuration (Supabase auth + hosted AI +
web import + manual/P2P payments). Do not copy it blindly into a different
build.

| Play category | Data | Collected? | Shared? | Optional? | Purpose | Reality / notes |
|---|---|---|---|---|---|---|
| Personal info | Email address | Yes | No (processor) | Yes | Account management, sign-in | Only if the user signs in. Stored in Supabase Auth and the profile row. |
| Personal info | Name | Yes | No (processor) | Yes | Account profile | Only if Google returns a name or the user sets a display name; stored in `profiles`. |
| Personal info | User IDs | Yes | No (processor) | Yes | Account management, entitlement | Supabase user ID and profile row. |
| App activity | Other user-generated content (AI prompts, selected text, chapter batches, web-import text when AI cleanup is used) | Yes | Yes — to the AI provider | Yes | App functionality | Only when the user invokes an AI action. fenixReader's application log does not store prompt text; the provider's retention/training terms apply. |
| App activity | Other actions (AI usage counts, plan/quota status, subscription status) | Yes | No (processor) | Yes | App functionality, abuse prevention, budget | Counts, tokens, cost, status, model, latency, UTC day, user ID if signed in, and a daily hashed IP key. No prompt text or raw IP in the application-level log. |
| App info and performance | Crash logs / ANR diagnostics | No, by the developer | No | N/A | Diagnostics | Google Play vitals is the only source. No Crashlytics, Sentry or third-party analytics SDK. |
| Files and docs | Books, notes, highlights, translations | No | No | N/A | Local reading | Stored in browser storage; not uploaded to a fenixReader library. |
| Audio | Microphone audio | No, by fenixReader | No | N/A | Dictation | The browser's speech service may process audio after the user grants Chrome's microphone permission. The Android shell requests no microphone permission. |
| Web browsing | General browsing history | No | No | N/A | — | A URL the user pastes for web import is processed for that request; it is not a browsing-history collection. |
| Location | Approximate/precise location | No | No | N/A | — | No location permission or feature. |
| Contacts | Contacts | No | No | N/A | — | No contacts permission or feature. |
| Calendar | Calendar | No | No | N/A | — | No calendar access. |
| Health and fitness | Health data | No | No | N/A | — | No health access. |
| Financial info | Card or bank account data | No | No | N/A | — | No card number, CVV, bank password or wallet key is requested or stored. A manual payment provider processes the transfer under its own terms. |
| Financial info | Manual payment method, reference and note | Yes | No (user-submitted; the provider processes the transfer) | Yes | Entitlement review | Only when the user submits a manual payment request. The operator stores the plan, method, reference, optional note and status. No card or bank credential is collected in the app. |
| Messages | Emails/SMS/in-app messages | No | No | N/A | — | The magic-link email is sent by Supabase; its content is an authentication link, not user messages. |
| Photos and videos | Photos/videos | No | No | N/A | — | No photo/camera access. |
| Device or other IDs | Advertising ID / device ID | No | No | N/A | — | No advertising ID; no device ID collection in app code. |

**Definitions and caveats**

- Play distinguishes “collected” (transmitted off the device) from “shared”
  (transferred to a third party). Supabase and Netlify act as service providers
  on the operator's behalf. If the Play Console form treats a processor as
  “sharing”, mark that row as shared and keep the privacy policy's provider list
  consistent. Do not guess; follow the form's current definitions.
- “Optional” means the user can use the app without providing the data. Reading
  works signed out; AI is user-initiated.
- **Encryption in transit:** yes, HTTPS for all network calls.
- **Encryption at rest:** Supabase and Netlify provide storage encryption under
  their terms; BYOK keys are AES-GCM encrypted on the device. Do not claim
  end-to-end encryption.
- **Deletion:** the account menu records a deletion request; the operator
  completes it. Local data is deleted by clearing the browser's fenixReader site
  data. Uninstalling the Android app does not delete the local library. A manual
  plan does not renew automatically; deleting the account may end the remaining
  paid period, so contact support first. A Play purchase, if enabled, is managed
  in Google Play.
- **Data retention:** account data until deletion; manual payment requests and
  receipts only as long as needed for entitlement, accounting, tax, fraud and
  disputes; AI usage records only as long as needed for quota, abuse, budget and
  legal obligations; hosting logs per the provider.
- **No sale, no ads, no targeted advertising.**
- If the submitted build adds an analytics, crash-reporting or ad SDK, update
  this table and the privacy policy **before** the build ships. The current
  policy promises no third-party analytics beyond Play vitals.

**Play form flags**

| Form question | Answer |
|---|---|
| Does the app collect or share user data? | Yes, for the production configuration above. A build with auth, hosted AI and web import disabled has less to declare, but BYOK still sends user-selected text to the user's provider; do not answer “No” without reviewing that flow. |
| Is all user data encrypted in transit? | Yes (HTTPS). |
| Can users request data deletion? | Yes: in-app account deletion request plus the support address. Local library data must be cleared on the device. |
| Is the app child-directed / in the Families program? | No. General-purpose reader; not directed to children. |
| Does the app contain ads? | No. |
| Does the app use third-party analytics? | No app-embedded analytics; Google Play vitals is platform diagnostics. |

## 7. Privacy, terms and support URLs

The Play listing needs a publicly reachable privacy policy, and the app needs a
support path. The URL contract is:

| Purpose | URL | Source | Status |
|---|---|---|---|
| Privacy policy | `https://fenix-reader.sonderbox.cloud/privacy` | `docs/legal/privacy.md` | **Draft v0.1, not published** |
| Terms | `https://fenix-reader.sonderbox.cloud/terms` | `docs/legal/terms.md` | **Draft v0.1, not published** |
| Support | `https://fenix-reader.sonderbox.cloud/support` | Not created | **Not published** |
| Support email | carloseur24.fenixreader@gmail.com | Operator | **Known; confirm monitoring** |

**Blocker:** the legal documents are Markdown files in this repository. There is
no `/privacy`, `/terms` or `/support` route in `src/pages`, and this phase must
not touch `src`. Publishing them requires one of:

1. a small web change that renders the Markdown as public HTML routes on the
   production origin (preferred; keeps the URL stable and matches the app), or
2. an external, owner-controlled policy host with the same stable URLs.

Do not use a GitHub blob/raw URL as the Play privacy policy: it is not a stable
product page, may expose repository history and does not provide the support
path. Do not publish the drafts with `[OPERATOR: …]` placeholders.

The published policy must:

- be public HTML, reachable without login, and not a PDF download;
- name the operator, address, contact and jurisdiction;
- match the Data safety answers, the production build and the manual/P2P payment
  flow;
- explain that uninstalling the Android app does not delete the browser-stored
  library;
- explain how to request account deletion and how to clear local data;
- explain that payment requests are reviewed manually, there is no automatic
  renewal and no card data is collected;
- link to the terms and support page.

## 8. Store assets

The full asset inventory and capture procedure live in
[`android/store/README.md`](../../android/store/README.md) and
[`android/store/listing.json`](../../android/store/listing.json). Current status:

| Asset | Spec | Source | Status |
|---|---|---|---|
| App icon | 512 × 512 PNG, 32-bit, ≤ 1 MB | `android/store_icon.png` (from `public/icons/icon-512.png`) | **Exists**; verify no transparent corners and no pre-rounded mask |
| Feature graphic | 1024 × 500 JPEG or 24-bit PNG, no alpha | Brand navy/gold; `public/brand/` and `public/og.png` are art sources | **Missing** |
| Phone screenshots | 2–8, 16:9 or 9:16, 320–3840 px, JPEG/24-bit PNG, no alpha | Real app at `/library` and `/read/<id>` | **Missing**; capture plan ready |
| 7-inch tablet screenshots | Same format, optional but recommended | Real app | **Missing**; optional |
| 10-inch tablet screenshots | Same format, optional but recommended | Real app | **Missing**; optional |
| Promo video | Optional YouTube URL | None | **Not planned** |
| Listing copy | This document | — | Draft |

**Rules for screenshots**

- Capture the **real app**, not a Figma mockup and not the scripted landing
  animation. The landing demo is explicitly labelled “Scripted · public-domain
  sample”; it is art direction, not evidence of a shipped screen. This tree has
  no `public/landing/` directory; the landing source is
  `src/components/landing/`.
- Use public-domain books and synthetic notes. Do not capture a copyrighted
  cover, a real personal email, a real account avatar or a provider API key.
- Show only features that are in the submitted build and passed the FINAL device
  smoke. If share/open, push, background audio or Play Billing are not verified,
  do not show them.
- Do not show a price, a plan CTA, an upgrade sheet, a manual-payment
  instruction or link, a checkout page or an external-payment link. The Android
  listing must remain reader-only.
- No browser URL bar, no debug banner, no “localhost”, no build timestamp.
- Prefer 1080 × 1920 or 1080 × 2400 portrait captures; keep the same size across
  a set. Use 24-bit PNG/JPEG without alpha.
- Add localized Spanish screenshots only when the Spanish listing is ready.

**Feature graphic brief**

- 1024 × 500, JPEG or 24-bit PNG, no transparency.
- Use the brand navy `#071836` and gold accents; reuse the wordmark, do not
  invent a second palette.
- Keep the wordmark and any text inside a safe margin; Play may crop or overlay
  UI.
- A simple brand composition is better than a collage of screenshots that
  implies features the app does not have.
- `public/og.png` is 1200 × 630; do not simply crop it to 1024 × 500 or the
  wordmark/tagline may be cut. Re-lay it out at the target size.

## 9. Purchases, manual payments and the Play policy boundary

**Selected path for this listing: reader-only TWA.** The app is free and has no
in-app purchase, subscription purchase, price, “upgrade” CTA, manual-payment
instruction or external-payment link in app mode. Google Pay is not used.

The product sells plans **outside the app** through a manual/P2P flow on the web:
a Tropipay payment link, Binance Pay, Zinli, PayPal, Zelle or a US account
transfer. The reader signs in, pays through the published method, submits a
method/reference/note, and support approves access manually. There is no merchant
of record for the manual web flow, no automatic renewal and no card data in the
app. If Play Billing is enabled later, Google acts as the merchant of record for
that transaction. The legal boundary is in
[`docs/legal/terms.md`](../legal/terms.md) §2, §4 and §8 and
[`docs/legal/privacy.md`](../legal/privacy.md) §6.

Why:

- Google Play requires **Google Play Billing** for digital goods and
  subscription services sold inside a Play-distributed app. A web manual payment
  is a separate channel; it does not make an in-app purchase compliant.
- There is no general Google Play “reader app” exemption that allows a link to
  an external checkout. Regional external-offer programs are separate,
  enrollment-gated and not a default.
- Google Pay is a card wallet/checkout API, not a digital-goods billing system.
  It cannot replace Play Billing inside the Android app.

**App-mode guard (implemented in Phase 3; no device test).** The TWA is marked
before paint and the purchase surfaces are hidden in app mode:

- **Marker:** the Android shell appends `?app=android` to its start URL and the
  file-handler action, and the Web Share Target handler adds it to the
  `/library` redirect. Chrome's `android-app://` referrer is the fallback. The
  inline script in `src/layouts/AppShell.astro` also stores `rr:twa` in
  `sessionStorage`, so full-page navigations inside the app stay in app mode
  without permanently treating the browser install as the Android app. The
  marker sets `html[data-twa="true"]`; the shared helper is
  `src/lib/android/twa.ts`.
- **CSS guard:** `src/styles/twa.css` hides `[data-upgrade]` (the landing's paid
  plan CTAs and the upgrade sheet entry), `[data-usage-cta]` (the usage meter's
  Pro link), `[data-manage-subscription]` (future customer-portal entry) and the
  disabled `.auth-menu__item--pending` **Manage subscription** placeholder.
  Hiding is the neutralisation: a hidden anchor cannot be focused, clicked or
  discovered by assistive technology. The Accounts components and
  `src/lib/plans/` are untouched.
- **Manual payment UI:** the manual payment methods, links and instructions live
  inside the upgrade sheet, behind the guarded entry points. No manual-payment
  link or handle may be reachable from a route, banner, account menu or notice
  that is visible in app mode. When the billing UI is implemented, every entry
  point must use the same guard hooks or an app-mode check; verify there is no
  direct URL to the sheet.
- **`/library?upgrade=*`:** in app mode the shelf shows a bilingual, link-free
  notice that plans and payment stay on the web and nothing is purchased in the
  app. The inert `upgrade` parameter is stripped from the address bar.

This guard does not replace the policy decision. If digital subscriptions are
ever sold **inside** the app, Google Play Billing is required (Digital Goods API
+ Payment Request + server verification/RTDN); a web payment link is not
compliant. Keep the Manage subscription entry disabled/hidden until a written
Play policy review, because a customer-portal link can be treated as steering.
No purchase CTA, checkout page, manual-payment link, external-payment link or
pricing action may ship in the TWA before that review. The web landing can still
be reached inside the app and shows plan copy and prices; its paid CTAs are
hidden by the guard. Treat the remaining informational prices as a review item
before submission and remove them if the reviewer considers them purchase UI.

Verify the absence of a purchase UI in Phase 5/FINAL and in the Play pre-launch
report. If an upgrade CTA, price checkout surface, manual-payment instruction or
external-payment link remains reachable in app mode, do not submit.

### Play Billing only when flagged and configured

A Play Billing client is planned behind `PUBLIC_PLAY_BILLING_ENABLED` (default
`false`) and only in the TWA. It must stay off until Play Console products, a
service account, server verification/acknowledgement and RTDN exist. While it is
off, the listing must say there is no in-app purchase and the app must show no
Play price or purchase CTA.

Only after a written Play policy review and a product decision:

- set `PUBLIC_PLAY_BILLING_ENABLED=true` for the TWA build and enable Play
  Billing in the shell (`playBilling` in Bubblewrap, or the Android Browser
  Helper `DelegationService`);
- use the Digital Goods API + Payment Request API and feature-detect the
  service; do not show a purchase UI if it is unavailable;
- verify and acknowledge the purchase on the server with the Google Play
  Developer API; configure RTDN for renewals, refunds and revocations;
- use Play Billing Library 8 or the current requirement at build time;
- keep one base plan per subscription product and separate product IDs for
  Llama monthly and Fénix annual;
- do not call `complete('success')` before server verification;
- update the listing (in-app purchases: yes), Data safety, privacy policy and
  terms before shipping.

Web manual payment remains a separate channel outside the app; it must not be
linked from the Android app. Do not use Google Pay for Llama/Fénix. The current
manual/P2P channel is documented in
[`docs/reference/accounts-billing.md`](../reference/accounts-billing.md); the
earlier web-MoR analysis in
[`docs/ops/payments-venezuela.md`](../ops/payments-venezuela.md) is not the
current legal or store copy.

## 10. Closed testing, feedback, vitals and rollback

### Track ladder

| Track | Who | Entry | Exit |
|---|---|---|---|
| Internal testing | Release manager + 1–2 trusted testers | CI artifact / signed AAB uploaded; internal testers added | Install, asset links, offline start, sign-in, import and the no-purchase-UI check pass |
| Closed testing | External testers recruited for feedback | Internal pass; listing draft; privacy/terms/support URLs live | Feedback triaged; Play's current closed-test requirement met; no P0/P1 open |
| Production | Public | Closed pass; listing, Data safety, content rating and screenshots final | Staged rollout 10% → 50% → 100%, 24–48 h soak per step |

Play's closed-testing requirement for new personal developer accounts has been
12 testers for 14 continuous days; organisation accounts differ. **Verify the
current requirement in Play Console** before scheduling; do not promise a date
based on this document.

### Feedback channel

- A monitored support email and a private issue tracker/form. Do not send testers
  to a public issue tracker for account or purchase data.
- Triage labels: **P0** data loss, security, purchase UI/policy violation,
  broken asset links; **P1** crash/ANR, sign-in failure, unreadable book;
  **P2** visual or copy issue.
- Ask testers for device model, Android version, Chrome version, build
  `versionName`/`versionCode` and steps. Never ask for API keys, passwords or
  full book files.
- Keep a short feedback log with date, build, severity, owner and resolution.

### Crash and ANR monitoring

- **Play vitals only.** No Crashlytics, Sentry, Firebase Analytics or other
  third-party SDK is added by this phase.
- Check Android vitals after every rollout step. Compare crash and ANR rates
  with the previous track; halt if they rise materially.
- A launch-time asset-link failure or an offline navigation that is not a
  successful response can be recorded as a crash in Android vitals; treat those
  as release blockers, not cosmetic issues.
- If a third-party monitoring SDK is added later, update the privacy policy and
  Data safety form **before** the build ships.

### Rollback

Play does not support a version downgrade.

- **Web-side defect:** halt the staged rollout, fix and deploy the web app. TWA
  users receive the fix through the existing service-worker update path.
- **Shell/config defect:** halt the rollout and ship a higher `versionCode`.
- **Broken asset links:** fix and redeploy `assetlinks.json`; no Android release
  is required. Verify with the Digital Asset Links API and a cold launch.
- **Bad fingerprint rollout:** add the correct fingerprint, keep the old one
  until installs settle, then remove it.
- Always keep the previous AAB, build metadata and the matching web release tag.

The full release process and rollback detail are in
[`docs/android/build.md`](./build.md) and
[`docs/android/decision.md`](./decision.md).

## 11. Pre-submission checklist

Every item is open until the release owner records the evidence.

- [ ] Final production HTTPS origin is confirmed; `twa-manifest.json`,
      `strings.xml`, `assetlinks.json` and the Play listing use
      `https://fenix-reader.sonderbox.cloud/`.
- [ ] Play App Signing SHA-256 fingerprint replaces the placeholder in
      `public/.well-known/assetlinks.json`.
- [ ] `docs/legal/privacy.md` and `docs/legal/terms.md` have the operator legal
      name, RIF/tax ID, address, venue and privacy contact; the support email is
      carloseur24.fenixreader@gmail.com.
- [ ] Counsel has reviewed privacy and terms; no legal-review claim is made
      before that happens.
- [ ] `/privacy`, `/terms` and `/support` are live public HTML pages on the
      production origin.
- [ ] The support email is monitored and accepts mail.
- [ ] The production build's account, hosted AI, web-import and manual/P2P
      payment configuration is known; Data safety answers match that exact build.
- [ ] Content rating questionnaire is completed truthfully; IARC rating is
      recorded.
- [ ] App access declaration is complete; a reviewer test account is supplied if
      any review-relevant feature requires sign-in.
- [ ] App icon is verified at 512 × 512 (no broken transparency).
- [ ] Feature graphic is exported at 1024 × 500 with no alpha.
- [ ] Phone screenshots are captured from the real app at a consistent size;
      no mockups, prices, manual-payment UI, checkout UI, personal data or
      copyrighted covers/translations.
- [ ] Spanish listing and screenshots are either complete or explicitly
      deferred.
- [ ] No purchase UI, price, plan CTA, manual-payment instruction or link, or
      external-payment link is reachable in app mode (including the `/` and
      `/es/` landing, the upgrade sheet entry, the usage-meter CTA and the
      account-menu Manage subscription entry). A Play Billing UI is absent unless
      `PUBLIC_PLAY_BILLING_ENABLED` is deliberately enabled and the next item is
      satisfied.
- [ ] If `PUBLIC_PLAY_BILLING_ENABLED` is false, the listing says no in-app
      purchase and no Play Billing UI ships. If it is true, Play Console
      products, server verification, RTDN and the updated listing/Data
      safety/privacy/terms are all in place.
- [ ] Listing copy contains no price, plan name, “subscribe” or “upgrade” CTA.
- [ ] Internal test passes: install, asset links/TWA mode, offline cold start,
      import, notes, Listen, sign-in (if enabled), no purchase UI.
- [ ] Closed test is complete and feedback is triaged.
- [ ] Play pre-launch report is reviewed, including any landing/plans crawl.
- [ ] Android vitals baseline is recorded; rollback owner and previous AAB are
      identified.
- [ ] Privacy policy and Data safety are updated if any analytics, crash or ad
      SDK is added.
- [ ] The AGPL-3.0-or-later source link is reachable from the website or listing.
- [ ] Device smoke and the final web-side readiness spec are executed in the
      final plan; no device pass is claimed by this phase.

## 12. Known blockers and missing assets

| Blocker | Impact | Owner / next action |
|---|---|---|
| Operator legal name, RIF/tax ID, address and venue are placeholders | Privacy/terms cannot be published; Play listing legal fields incomplete | Release owner + counsel |
| No `/privacy`, `/terms` or `/support` routes | Play privacy URL and support URL are not live | Web change outside this phase, or an owner-controlled policy host |
| Feature graphic missing | Listing cannot be completed | Design/release owner: export 1024 × 500 |
| Phone/tablet screenshots missing | Listing cannot be completed | Capture from the real app per `android/store/` |
| Landing plans/paid CTAs are in TWA scope | Potential Play Payments policy violation if reachable | Implement app-mode suppression or block navigation before submission |
| In-app upgrade CTA (usage meter) and disabled Manage subscription entry | A plan/purchase surface or steering link in the Android app | Suppress the upgrade CTA and keep Manage subscription disabled until written policy review |
| Manual payment methods are not configured/verified in production | The legal payment copy and support flow cannot match the live build | Configure Tropipay/Binance/Zinli/PayPal/Zelle and support handles; record evidence |
| `PUBLIC_PLAY_BILLING_ENABLED` state is undecided/not configured | Listing and Data safety can contradict the build | Keep false for launch; if true, configure Play Console products, verification/RTDN and update the legal pages/listing |
| Data safety depends on production env | Wrong answers risk rejection | Confirm auth/hosted AI/web import and manual payment are enabled or disabled; fill the form for that build |
| Closed-test requirement unverified | Schedule risk | Check Play Console before recruiting |
| No device/build evidence | Store readiness is documentation only | Phase 5 build check + FINAL device smoke |

## 13. Sources

- [Google Play Payments policy](https://support.google.com/googleplay/android-developer/answer/10281818)
- [Play Data safety](https://support.google.com/googleplay/android-developer/answer/10787469)
- [Play content ratings](https://support.google.com/googleplay/android-developer/answer/9898842)
- [Play store listing best practices](https://support.google.com/googleplay/android-developer/answer/9866151)
- [Use Google Play Billing in a Trusted Web Activity](https://developer.chrome.com/docs/android/trusted-web-activity/receive-payments-play-billing)
- [Google Play Billing overview](https://developer.android.com/google/play/billing)
- [Google Pay Web API overview](https://developers.google.com/pay/api/web/overview)
- [`docs/reference/accounts-billing.md`](../reference/accounts-billing.md) — the manual/P2P channel, approval flow and Play Billing flag
- [`docs/ops/payments-venezuela.md`](../ops/payments-venezuela.md) — earlier payment decision log; its web-MoR analysis is not the current legal copy
- [`docs/android/decision.md`](./decision.md)
- [`docs/android/build.md`](./build.md)
- [`docs/legal/README.md`](../legal/README.md)
- [`docs/legal/privacy.md`](../legal/privacy.md)
- [`docs/legal/terms.md`](../legal/terms.md)

---

**Phase 4 gate:** deferred. This document is implementation-only; it does not
claim a Play Console pass, a content rating, a legal review, a screenshot set or
a device test. Play pre-launch verification belongs to the final plan.
