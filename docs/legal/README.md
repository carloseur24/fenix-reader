# Legal documents

**Version:** 0.1 · **Last updated:** 2026-12-10
**Status:** Published as Version 0.1. **Counsel review pending. Not legal advice.**

This directory holds the public legal documents for fenixReader. They cover the
hosted web app at `https://fenix-reader.sonderbox.cloud/`, the installable PWA
and the Android Trusted Web Activity (TWA) published as
`io.github.carloseur24.fenixreader`.

| Document | What it covers | Public route | Status |
|---|---|---|---|
| [`privacy.md`](./privacy.md) | Local-first storage, optional Supabase account, AI processing, manual payments, web import, translations, retention, rights and contact | `/privacy` | Version 0.1 · counsel review pending |
| [`terms.md`](./terms.md) | Nature of the service, anti-piracy boundary, accounts, plans and manual payments, AI, web import, licence, termination, liability and Venezuela jurisdiction | `/terms` | Version 0.1 · counsel review pending |

The pages are rendered at build time from these two Markdown files by
`src/components/legal/markdown.ts`; the `.astro` routes do not contain a copy of
the text. Do not edit the rendered HTML by hand.

**Language:** the public legal pages are English-only. The Spanish landing
footer labels the links in Spanish but the documents themselves are not
translated; a full Spanish version still needs preparation and review.

The Android store copy and its purchase boundary are in
[`docs/android/store.md`](../android/store.md) and
[`android/store/README.md`](../../android/store/README.md). The root
[`README.md`](../../README.md#legal) links back to this index and to the public
pages.

## Public routes

| Route | Source | Content |
|---|---|---|
| `/privacy` | `src/pages/privacy.astro` | Renders `docs/legal/privacy.md` |
| `/terms` | `src/pages/terms.astro` | Renders `docs/legal/terms.md` |
| `/support` | `src/pages/support.astro` | Contact channels, account deletion, manual payment help, refunds/taxes, rights-holder reports |

The support page reads the same `PUBLIC_SUPPORT_*` values as the billing
sheets, so there is one channel list. The legal pages and the support page are
ordinary anchors: they stay reachable in the Android TWA. Only purchase
surfaces are hidden there.

## Operator placeholders

The drafts use explicit placeholders. They are replaced at render time from
public build environment values:

| Placeholder | Environment variable |
|---|---|
| `[OPERATOR: legal name]` | `PUBLIC_LEGAL_OPERATOR_NAME` |
| `[OPERATOR: RIF or tax ID]` | `PUBLIC_LEGAL_OPERATOR_ID` |
| `[OPERATOR: registered address, Venezuela]` | `PUBLIC_LEGAL_OPERATOR_ADDRESS` |
| `[OPERATOR: city, Venezuela]` (venue) | `PUBLIC_LEGAL_OPERATOR_CITY` |

These values are **public business identity, never secrets**. If a variable is
missing or empty, the page keeps the bracketed placeholder visible; the build
never invents a legal name, tax id, address or venue. A published page with a
visible placeholder is an unfinished page, not an acceptable final state.

The support and privacy contact is **carloseur24.fenixreader@gmail.com**. The
published policy must use the same contact details as the website and the Google
Play listing. A separate privacy address may be added, but it must be monitored.

## The product boundary in one page

fenixReader is a **reader and study tool**, not a publisher, bookstore, library
or translation service.

- **No books are supplied or promoted.** The app ships no books and does not
  host, catalogue, recommend, promote or link to unauthorised copies.
- **No copyrighted translations are supplied or promoted.** The translation
  studio is a private tool for a book the reader already owns or is licensed to
  translate.
- **Users must own or have the right to every file they import.** The operator
  does not verify ownership.
- **No DRM circumvention.** Paywalls, login walls, watermarks, geo-restrictions
  and other access controls must not be bypassed.
- **Translations are private personal use only.** No redistribution, sharing,
  publication, sale, sublicensing or public catalogue of translated text or
  derived EPUBs.
- **No claim of authorship or endorsement.** A user may not present a translation
  as authorised, sponsored, certified or endorsed by the author, publisher or
  fenixReader.
- **Indemnity.** The terms require the user to defend and indemnify the operator
  for claims arising from the user's files, translations or breach, to the extent
  the law allows.
- **Rights-holder route.** A rights holder can contact support. The operator can
  suspend an account or feature, but cannot delete a file that exists only on a
  user's device.

## Payment model

Plans are **Brasa** (free), **Llama** ($15/month) and **Fénix** ($150/year), in
US dollars. Payment is **manual or peer-to-peer**: a Tropipay payment link,
Binance Pay, Zinli, PayPal, Zelle or a US account transfer, with support through
Telegram, WhatsApp or email.

- A payment request is **pending** until support reviews it. Access starts only
  after approval.
- There is **no merchant of record for the manual web flow**, no automatic
  renewal and no stored payment method. If Play Billing is enabled later, Google
  acts as the merchant of record for that transaction.
- The operator is responsible for the sale, applicable taxes and receipts.
- Refunds and payment questions go to support and are reviewed individually; no
  refund window is promised.
- The app never asks for card numbers, CVV/CVC, bank passwords, one-time codes or
  wallet keys.

The Android app is **reader-only**. Manual payment links, prices, plan CTAs and
external checkout are hidden in app mode. Google Play Billing may be used only if
a build explicitly enables it and Play Console products, server verification and
notifications are configured; the listing, Data safety, privacy policy and terms
must be updated before that build ships. Google Pay is not used for these digital
plans.

## Open before counsel signs off

Every item is open until the release owner records the evidence in
[`docs/ops/production-checklist.md`](../ops/production-checklist.md):

- [ ] Operator legal name, RIF/tax ID, registered address and venue are set in
      the production environment and no placeholder is visible.
- [ ] Counsel has reviewed both documents for Venezuela and for every country
      where the app is offered, including consumer, data-protection and
      anti-piracy exposure.
- [ ] The support page and a monitored support email are live, with the Telegram
      and WhatsApp links used in the app.
- [ ] The published text matches the actual app build, payment methods and Play
      Data safety answers.
- [ ] The TWA guard is verified: no manual payment link, price, plan CTA,
      external checkout or Play Billing UI is reachable in app mode unless the
      Play Billing flag and Play Console configuration are deliberately enabled.
- [ ] The manual payment approval, receipt, refund and tax procedure is written
      down and support can follow it
      ([`docs/ops/billing.md`](../ops/billing.md)).
- [ ] A full Spanish version has been prepared and reviewed. The Spanish summary
      in each draft is informational; it is not the final Spanish legal text.
- [ ] The documents are linked from the app, the landing page, the support page
      and the Play listing.

## Important

These are product and operations documents. They are **not legal advice**, and no
counsel review has been recorded. Do not treat them as a substitute for advice
from a qualified lawyer in the operator's jurisdiction and in the markets where
the app is offered.

Related context:

- [`docs/reference/accounts-billing.md`](../reference/accounts-billing.md) —
  accounts, plan catalog, quotas, the manual/P2P checkout and approval flow, and
  the Play Billing flag boundary.
- [`docs/ops/billing.md`](../ops/billing.md) — operator runbook for manual
  payments.
- [`docs/ops/billing-setup.md`](../ops/billing-setup.md) — credential and
  environment checklist.
- [`docs/ops/payments-venezuela.md`](../ops/payments-venezuela.md) — payment
  decision log; its earlier MoR research is background, not the current legal
  copy.
- [`docs/android/decision.md`](../android/decision.md) — TWA decision and the
  reader-only boundary.
