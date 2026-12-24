# Android store assets

Play Store asset staging for `io.github.carloseur24.fenixreader`. The listing
copy and all policy decisions live in
[`docs/android/store.md`](../../docs/android/store.md); this directory holds the
asset inventory and the screenshot capture source.

**Status:** draft, not submittable. The app icon exists. The feature graphic and
all screenshots are **not captured**. The privacy/terms/support pages are **not
published**. No image here may be uploaded until the blockers in
[`docs/android/store.md` §12](../../docs/android/store.md#12-known-blockers-and-missing-assets)
are closed.

The legal drafts are version 0.1 and still contain operator placeholders. The
support email is `carloseur24.fenixreader@gmail.com`; the production origin is
`https://fenix-reader.sonderbox.cloud/`. Neither the legal pages nor the support
page is live yet.

## Purchase boundary

The Android app is a **reader-only TWA**. The web manual/P2P flow (Tropipay pay
link, Binance Pay, Zinli, PayPal, Zelle or a US account transfer) is outside the
app. The app-mode guard hides the upgrade/usage/manage entry points, so no manual
payment link, price, plan CTA or external checkout is reachable in the app.

Play Billing stays off unless `PUBLIC_PLAY_BILLING_ENABLED` is enabled **and**
Play Console products, server verification and RTDN are configured. In that case
the listing, Data safety, privacy policy and terms must be updated first. No
external checkout link is ever allowed. See
[`docs/android/store.md` §9](../../docs/android/store.md#9-purchases-manual-payments-and-the-play-policy-boundary).

Screenshots and listing copy must not show a price, plan name, payment method,
manual-payment instruction or purchase surface.

## Inventory

| Asset | File | Spec | Status |
|---|---|---|---|
| App icon | `../store_icon.png` | 512 × 512 PNG, 32-bit, ≤ 1 MB | Exists; verify transparency and corners |
| Feature graphic | `feature-graphic.png` (to create) | 1024 × 500 JPEG or 24-bit PNG, no alpha | Missing |
| Phone screenshots | `screenshots/phone-*.png` | 2–8, 1080 × 1920 target, 9:16, no alpha | Missing |
| Tablet screenshots | `screenshots/tablet-*.png` | Optional; same format | Missing |
| Listing metadata | `listing.json` | Machine-readable summary | Draft |
| Screenshot plan | `screenshots/manifest.json` | Scene list and capture protocol | Ready |
| Privacy policy | `../../docs/legal/privacy.md` | Public HTML at `/privacy` | Draft v0.1, not published |
| Terms | `../../docs/legal/terms.md` | Public HTML at `/terms` | Draft v0.1, not published |
| Support email | — | Public support contact | `carloseur24.fenixreader@gmail.com`; monitoring unconfirmed |

## Screenshots

The scene list, per-shot requirements and prohibited content are in
[`screenshots/manifest.json`](./screenshots/manifest.json). The short version:

1. Confirm the app-mode build has no reachable purchase UI, price, plan CTA,
   external-payment link, manual-payment instruction (Tropipay, Binance Pay,
   Zinli, PayPal, Zelle) or Play Billing CTA. The only exception is a
   deliberately enabled Play Billing build whose listing, Data safety and legal
   pages were updated. If any purchase surface is reachable, stop; the build is
   not ready.
2. Use the real app, not a mockup. The landing hero is a scripted demo; it is
   art direction, not a screenshot source. This tree has no `public/landing/`
   directory; the landing source is `src/components/landing/`.
3. Capture at 1080 × 1920 or 1080 × 2400, portrait, with public-domain books and
   synthetic notes.
4. Cover shelf, reader, selection actions, translation, Listen, notes, compare
   and Ask — only the states that actually work in the submitted build.
5. Export 24-bit PNG/JPEG without alpha. Keep one size across the set.
6. Check for clipped text, spinners, placeholder covers, raw errors, personal
   data and any price/purchase surface.
7. Save as `screenshots/phone-<order>-<slug>.png`; record the file, build
   `versionName`/`versionCode`, Chrome version and device in the manifest.

Do not commit the imported books. Only the screenshots belong in the repository.

## Feature graphic

- **Size:** 1024 × 500.
- **Format:** JPEG or 24-bit PNG, no transparency.
- **Brand:** navy `#071836` and gold accents; reuse the existing wordmark.
- **Sources:** `public/brand/fenixReader-horizontal-dark.webp`,
  `public/brand/fenixReader-isotipo-dark.png`, `public/og.png`.
- **Do not** crop `public/og.png` (1200 × 630) to 1024 × 500 without re-laying
  out the wordmark and tagline.
- Keep text inside a safe margin; Play may overlay UI.
- Do not show a price, device collage of absent features, or a fake rating.

The feature graphic is a brand composition, not a promise of a feature. A plain
wordmark on the brand navy is acceptable; an invented dashboard is not.

## Icon

`../store_icon.png` is the generated 512 × 512 listing icon. Before upload:

- confirm it is exactly 512 × 512 and under 1 MB;
- confirm the artwork is not pre-rounded and has no transparent corner that
  makes the icon look broken on Play;
- do not add text that is unreadable at small sizes;
- regenerate from `public/icons/icon-512.png` only when the brand icon changes.

## Listing metadata

`listing.json` records the title, short description, category, pricing flags,
asset status and blockers. The authoritative full description and policy
answers are in [`docs/android/store.md`](../../docs/android/store.md). Do not
duplicate the full description here; a second copy will drift.

## Blockers before any upload

- Final production origin and live `/privacy`, `/terms`, `/support` URLs.
- Operator legal name, RIF/tax ID, address and venue; a monitored support email.
- Feature graphic exported at 1024 × 500.
- Real screenshots captured, checked and recorded in the manifest.
- App-mode purchase suppression verified, including manual payment links and the
  `PUBLIC_PLAY_BILLING_ENABLED` state (the landing plans are in TWA scope).
- Manual/P2P payment methods configured and support handles recorded.
- Data safety and content rating completed against the production build.
- Internal test and the FINAL device smoke; this phase claims neither.

## Source and license notes

- Use only public-domain or self-authored books, covers and translations for
  screenshots. Do not capture a copyrighted book, a copyrighted translation or a
  machine translation of a copyrighted book.
- Do not commit an imported book, a provider key, a real account email or a
  personal avatar.
- The app icon and brand assets are project assets; the app source is
  AGPL-3.0-or-later. The legal drafts are not legal advice and need counsel
  review.
