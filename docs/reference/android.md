# Android app (Trusted Web Activity)

The Android app is a **Trusted Web Activity (TWA)**: a thin native shell that
opens the deployed PWA at `/library` in the user's TWA-capable browser. The
reader, service worker, IndexedDB library, speech engines and sign-in stay on
the web origin. The shell contains only the launcher, icon, splash, intent
filters and asset-link configuration.

**Status:** implementation through store readiness is in the tree. No Gradle
build, device install or store upload has been recorded, and no Android unit
suite is checked in. The build, device and store gates are deferred to
[`plans/plan-final-e2e-adversarial.md`](../../plans/plan-final-e2e-adversarial.md);
do not read this page as evidence that a device pass happened.

The long-form working documents remain:

- [`docs/android/decision.md`](../android/decision.md) — decision record,
  capability matrix, device spike protocol.
- [`docs/android/build.md`](../android/build.md) — toolchain, versioning, CI,
  asset links, release steps, rollback.
- [`docs/android/store.md`](../android/store.md) — listing copy, Data safety,
  content rating, legal URLs, assets, policy boundary.

## Decision: TWA, not Capacitor

TWA is the v1 shell because it keeps the runtime the app was built for:

- **Speech works without native plugins.** `speechSynthesis` and
  `SpeechRecognition` are Chrome APIs. Android WebView does not implement Web
  Speech synthesis and is not a reliable recognition host, so a stock Capacitor
  shell would need native TTS, word-boundary and speech-recognition bridges.
- **Google OAuth is allowed.** Google blocks embedded WebViews with
  `disallowed_useragent`. A TWA is a normal Chrome flow; a Capacitor WebView
  would need native Google Sign-In plus Supabase ID-token exchange, or a system
  browser + App Link round-trip.
- **Offline and storage are the existing ones.** TWA runs the deployed service
  worker and shares the browser profile's Cache Storage and IndexedDB for the
  origin. Capacitor uses an isolated WebView store, so the library and session
  would not carry over between web and app.
- **Updates are web deploys.** A web fix ships without a store review; only
  shell/config changes need a new artifact. A Capacitor build bundles `dist/`
  and needs a store release for every web change unless live update is added.
- **No-Chrome devices are the known fallback.** If no TWA-capable browser is
  installed, the launcher opens a Custom Tab with browser UI; that is a
  documented fallback, not a silent success.

Capacitor is justified only for a hard v1 requirement that TWA cannot meet —
background audio/TTS with the screen off, push, native in-app billing, no-Chrome
coverage or arbitrary SAF access — or if the device spike proves both share and
open are unfixable. A switch would also need native speech and OAuth plugins,
not a stock Capacitor shell. Full triggers and the decision-update rule are in
[`docs/android/decision.md`](../android/decision.md) §2.3 and §6.6.

TWA is not a Play policy loophole. Payments, minimum functionality, Data safety
and privacy rules apply to the web content inside the app exactly as they do to
a native app.

## Shell identity and URL contract

| Field | Value | Source of truth |
|---|---|---|
| Package / `applicationId` | `io.github.carloseur24.fenixreader` | `android/twa-manifest.json` |
| App / launcher name | `fenixReader` | `android/twa-manifest.json` |
| Host | `fenix-reader.netlify.app` (**placeholder**) | `android/twa-manifest.json` |
| Start URL | `/library` | `android/twa-manifest.json`, `public/manifest.webmanifest` |
| Scope / display | `/` / `standalone` | both manifests |
| Orientation | `any` | both manifests |
| Theme / splash | `#071836` brand navy, gold accents | both manifests, brand assets |
| `minSdk` | 29 (Android 10) | `android/app/build.gradle` |
| `compileSdk` / `targetSdk` | 36 / 36 | `android/app/build.gradle` |
| Minimum Chrome | 86 for Web Share Target; current stable for `file_handlers` | platform requirement |

`android/app/build.gradle` reads `android/twa-manifest.json` at configuration
time, so the package, host, start path, colours and orientation are not copied
into Gradle. The host binding in
`android/app/src/main/res/values/strings.xml` (`assetStatements`) is the one
duplicate, and `scripts/build-android.mjs` checks that it matches the manifest
host. The web manifest must keep `start_url: /library`, `scope: /`,
`display: standalone` and `orientation: any`; the build script fails if the two
manifests disagree.

The shell appends `?app=android` to its launch URL and file-handler action URL:

```text
launchUrl              = https://<host>/library?app=android
fileHandlingActionUrl0 = https://<host>/library?app=android
```

That marker is not a route. It drives the Play policy guard (below) and is
read before paint by `src/layouts/AppShell.astro`; the shared helper is
`src/lib/android/twa.ts`. Keep the marker on both URLs: a cold start and an
"Open with" launch must enter app mode without a referrer.

The project is Bubblewrap-compatible but maintained by hand. Do **not** run
`bubblewrap update` or `bubblewrap build` over it without reviewing the diff:
Bubblewrap can regenerate Gradle files, icons and the action URLs from
`startUrl` without the `?app=android` marker. If it is ever run, re-check
`launchUrl` and `fileHandlingActionUrl0` in
`android/app/build.gradle`.

## Digital Asset Links

`public/.well-known/assetlinks.json` proves that the installed app may open the
web origin fullscreen. It contains one `android_app` statement for
`io.github.carloseur24.fenixreader` and the current placeholder:

```json
"sha256_cert_fingerprints": [
  "REPLACE_WITH_PLAY_APP_SIGNING_SHA256_FINGERPRINT"
]
```

Rules:

- The **Play App Signing certificate** fingerprint is required in production.
  Play re-signs the uploaded AAB with Google's key, so the deployed file must
  contain that certificate, not the local upload key. The Play Console value is
  authoritative after the first upload.
- The **upload-key certificate** is optional; add it only when a locally signed
  internal build must verify. The **debug certificate** belongs on a
  non-production preview only, never in the production file.
- Add a second fingerprint by appending to the array; order does not matter.
  Remove the old value only after supported installs have moved.
- `scripts/build-android.mjs` rejects a release build while any fingerprint is
  missing, is a placeholder (`REPLACE`, `PLACEHOLDER`, `CHANGEME`, `TODO`) or is
  not 32 uppercase hex bytes separated by colons. A debug build only warns,
  because a debug signature will not match production.
- The deployed path must return `200` with `content-type: application/json`,
  not an HTML SPA fallback. Verify with `curl` against the final origin, then
  with Google's Digital Asset Links API. The preview server and
  `public/.htaccess` both exempt `/.well-known/`.

Host, package and fingerprint must agree in three places:
`android/twa-manifest.json`, `android/app/src/main/res/values/strings.xml` and
the deployed `public/.well-known/assetlinks.json`. A mismatch opens a Custom Tab
with browser UI instead of the fullscreen TWA, and Chrome 86+ can record the
launch-time asset-link failure as a crash in Android vitals.

## Build, version and CI

The build entry point is `scripts/build-android.mjs`; it uses Node built-ins
only and shells out to Gradle. The committed project needs JDK 17, Gradle 8.11.1,
Android SDK platform 36 and build-tools 35/36. No Gradle wrapper is committed.

```bash
node scripts/build-android.mjs --debug
node scripts/build-android.mjs --release --version-code 1042
```

Outputs land in the gitignored artifacts folder under `android/`: a debug APK,
or an unsigned release AAB + APK plus a build metadata file. Locally signing a
release requires all four
`FENIX_ANDROID_*` environment variables; the script never prints or stores them.
CI builds unsigned artifacts and a human signs the AAB.

Version rules:

- `versionName = <package.json version>+<versionCode>`, for example `0.1.0+1042`.
- `versionCode` is a positive integer that only increases; never reuse one
  across tracks. Resolution order: `--version-code`, `ANDROID_VERSION_CODE`, the
  numeric suffix of an `android-v*` tag, the CI run formula
  (`GITHUB_RUN_NUMBER * 1000 + GITHUB_RUN_ATTEMPT`), then `1` for a local debug
  build. A local release without an explicit code is refused.
- Release tag shape is `android-v<versionName with + replaced by ->`, for
  example `android-v0.1.0-1042`. The tag, artifact name and build metadata
  file must agree. The web release version remains `package.json`'s version.

`.github/workflows/android.yml` is deliberately independent of the web deploy:
it never runs `npm run build`, never deploys Netlify and cannot block a web
release. A manual run defaults to a debug APK; a manual `release` run or an
`android-v*` tag builds the unsigned release with the asset-links gate. CI holds
no keystore and no signing password. A red tag build before the Play fingerprint
exists is the designed gate, not a CI bug.

Re-check the Play target API requirement before each release; the checked-in
value (36) matches the requirement at the time of writing.

## Share and open

Both paths land on `/library` with an **import prompt**. Nothing imports
automatically; the ordinary ingest validates type, size, duplicates and
malformed files with the existing error copy. The web half lives in
`src/lib/android/share.ts`, `src/lib/android/launch-queue.ts` and
`src/components/library/Library.tsx`.

### Share (Web Share Target)

1. The Android manifest declares `ACTION_SEND` / `ACTION_SEND_MULTIPLE` filters
   and the browser-helper share-target metadata;
   `android/app/src/main/res/values/strings.xml` carries the absolute
   `shareTarget` action. `android/twa-manifest.json` mirrors the
   declaration for Bubblewrap compatibility.
2. `public/manifest.webmanifest` declares `share_target` with
   `method: POST`, `enctype: multipart/form-data` and a `file` field accepting
   EPUB, PDF and Markdown (plus `text/x-markdown` and the matching extensions).
3. Chrome posts the body to `/share-target`. The handler in
   `src/lib/android/share-target-sw.js` is serialized into the generated
   Workbox service worker by the `runtimeCaching` entry in `astro.config.mjs`.
   It validates the MIME/extension allowlist and the size caps, clears the
   previous pending share, stores the files in Cache Storage
   (`fenix-share-target-v1`, keys under `/share-target/file/<id>`) and answers
   `303 /library?shared=<ids>&app=android` (plus `share_error` or
   `share_skipped` when files were rejected).
4. The shelf parses the redirect, reads the cached bytes, deletes each entry as
   it is read and shows the prompt. A stale or missing entry degrades to a
   "share again" message; it never replays an old share.

Caps: 8 files per share, 64 MiB per file, 128 MiB total. Accepted MIME types:
`application/epub+zip`, `application/pdf`, `text/markdown`, `text/x-markdown`;
accepted extensions: epub, pdf, md and markdown.

The handler must stay self-contained: no imports and no module-level values,
because those bindings do not exist in the generated worker. Keep its constants
in sync with `src/lib/android/share.ts`, the web manifest and the Android
manifest.

### Open ("Open with" / `ACTION_VIEW`)

`public/manifest.webmanifest` declares `file_handlers` with action `/library`.
The Android manifest adds a `FileHandlingActivity0` activity alias with a
`VIEW` filter for `content://` URIs and the same MIME types.
`android-browser-helper` 2.8.0 (with `androidx.browser` 1.9+) passes the handle
to Chrome, and `src/lib/android/launch-queue.ts` registers a
`window.launchQueue` consumer from the shelf. Chrome queues the files until the
consumer is installed, so a cold start still receives them. Read failures show
the existing "could not read" copy instead of crashing.

### Caveats

- **The service worker must exist before a share can be handled.** The POST
  handler lives in the worker. A share before the app has been opened once (no
  installed worker) fails before the page can render the in-app prompt. The
  product must show a clear "open the app once" message rather than a silent
  drop; this is a device-smoke case, not a solved path.
- **An installed user can keep an older active worker** until they accept the
  "Update now" banner. Deploy the web share handler before promoting an Android
  build that advertises share, and test the update order. Otherwise the old
  fetch handler may not answer `/share-target`.
- **`file_handlers` / `launchQueue` is newer plumbing** than share and has had
  Chrome regressions. Pin the check to current stable Chrome and record the
  version. If share works but open does not, shipping share and deferring
  open-with is the cheaper product decision; do not replace the shell for one
  path.
- A malformed, oversized or unsupported file is rejected with the existing
  error and never crashes the shelf or imports arbitrary bytes.

## Play policy guard (no purchase UI)

The Android listing is **reader-only**: free download, no in-app purchase, no
subscription purchase, no ads, no external-payment link. Google Play requires
Play Billing for digital goods sold inside a Play-distributed app; a web
checkout link is not compliant. The chosen path is manual/P2P web checkout
outside the app, with all purchase surfaces hidden in app mode.

The guard is a UI suppression, not an authorization boundary:

- **Marker:** `?app=android` on the launch/file-handler URLs and the share
  redirect, or Chrome's `android-app://` referrer. The inline script in
  `src/layouts/AppShell.astro` sets `html[data-twa="true"]` before paint and
  stores `rr:twa` in `sessionStorage`, so full-page navigations inside the app
  stay in app mode without permanently marking the browser install. The helper
  is `src/lib/android/twa.ts`.
- **CSS:** `src/styles/twa.css` hides `[data-upgrade]` (landing paid-plan CTAs),
  `[data-usage-cta]` (the usage meter's Pro link),
  `[data-manage-subscription]` (future customer-portal entry) and the disabled
  `.auth-menu__item--pending` "Manage subscription" placeholder. Hiding makes
  them unfocusable, unclickable and invisible to assistive technology. The
  Accounts components and `src/lib/plans/` are untouched.
- **`/library?upgrade=*`:** in app mode the shelf shows a bilingual, link-free
  notice that plans and payment stay on the web, then strips the inert
  `upgrade` parameter with `clearUpgradeParam` while preserving other query
  parameters. See `src/components/library/Library.tsx` and
  `src/i18n/en/shelf.ts` / `src/i18n/es/shelf.ts`.

A normal browser that follows an explicit `?app=android` link is treated as app
mode. That is the safe direction for policy: it hides more, not less. The guard
does not make a purchase compliant and does not replace the policy review.

The landing page is still reachable in the app and shows informational prices;
those prices are a review item. If a reviewer treats them as purchase UI,
remove them from the app path. Do not submit while an upgrade CTA, checkout
surface or external-payment link is reachable in app mode. If digital
subscriptions are ever sold inside the app, use Play Billing (Digital Goods API
+ Payment Request, server verification/RTDN) and update the listing, Data
safety, privacy policy and terms first. Google Pay Web is not a substitute.

## Store and legal readiness

Store operations are in [`docs/android/store.md`](../android/store.md) and the
asset inventory in [`android/store/README.md`](../../android/store/README.md).

- **Listing:** `fenixReader: EPUB & PDF`, Books & Reference, free, no ads, no
  in-app purchases, minimum Android 10 (API 29). The full description and short
  description are drafts in `docs/android/store.md`; they deliberately avoid
  "share", "sync", "push", "background audio" and "Play Billing" until those
  paths pass the device smoke.
- **Data safety:** books, notes, highlights and translations stay in browser
  storage; account email and entitlement use Supabase; AI text is sent to the
  provider when the user invokes it; no location, contacts or camera. The form
  must match the exact production build (auth, hosted AI and web import can be
  disabled at build time). Play vitals is the only diagnostics source; no
  Crashlytics, Sentry or third-party analytics.
- **Content rating:** intended Everyone / 3+; IARC makes the final decision.
  Imported books can contain adult content chosen by the user, but the app
  ships no editorial content.
- **Legal:** `docs/legal/privacy.md` and `docs/legal/terms.md` are drafts that
  still need the operator legal name, address, jurisdiction and monitored
  support email. The Play listing needs public HTML at `/privacy`, `/terms` and
  `/support` on the production origin. Those routes do not exist in
  `src/pages`; publishing them is a web change outside this shell.
- **Tracks:** internal → closed → production. Play's closed-test requirement
  for new personal accounts has been reported as 12 testers for 14 continuous
  days; confirm the current rule in Play Console before scheduling. Production
  uses a 10% → 50% → 100% staged rollout with a 24–48 h soak per step.
- **Rollback:** Play does not support a version downgrade. Fix web defects with
  a web deploy (TWA users receive it through the update banner); fix shell
  defects with a higher `versionCode`; fix asset links by redeploying
  `public/.well-known/assetlinks.json` with the correct fingerprint.

## Blockers before a real release

| Blocker | Impact | Next action |
|---|---|---|
| Production origin is a placeholder (`fenix-reader.netlify.app`) | Asset links, OAuth redirects, listing and legal URLs are not final | Release owner picks the HTTPS host; update `android/twa-manifest.json`, `android/app/src/main/res/values/strings.xml` and the deployed asset links |
| The deployed asset links file still contains the placeholder fingerprint | Release build is refused; a debug install opens a Custom Tab | Add the Play App Signing SHA-256 from Play Console after the first upload |
| No build or device evidence | Fullscreen, share, open, offline, speech, OAuth, back and safe areas are unverified | Run `scripts/build-android.mjs --debug` and the 15-row device checklist in `docs/android/decision.md` §6 |
| Share requires an installed service worker | A share before first launch, or an old active worker, can drop the hand-off | Show a clear first-launch message; deploy the web handler before the app build; cover in FINAL |
| No `/privacy`, `/terms` or `/support` route; legal placeholders | Play listing cannot be submitted | Publish public HTML or use an owner-controlled policy host; complete the legal drafts |
| Feature graphic and real screenshots missing | Listing cannot be completed | Capture from the real app per `android/store/README.md`; no mockups |
| Android unit suite is not checked in | Intent parsing, MIME allowlist and no-checkout invariants have no local evidence | Add/execute the deferred gates in the final plan |
| Closed-test requirement unverified | Schedule risk | Confirm the current Play Console rule before recruiting |
| Target SDK / Play policy can change | Store rejection risk | Re-check the target API and Payments/Data safety policy before each release |

## Deferred verification map

No Android-specific test file is checked in this tree. The surviving gates are:

| Gate | Status | Owner |
|---|---|---|
| Unit: intent/URI parsing, MIME allowlist, deep-link id resolution, malformed-file rejection, no checkout URL in the Android artifact | Not run; no unit spec in the tree | Deferred verification in `plans/plan-final-e2e-adversarial.md` |
| Web-side Android readiness E2E (manifest, start URL, asset links, installability) | Not run; no spec in the tree | `plans/plan-final-e2e-adversarial.md` Phase 5 |
| Physical device: install, fullscreen/TWA mode, offline resume, TTS captions, dictation, Google sign-in, import, share, open, back, safe areas, rotation, update flow, no purchase UI | Not run; every row in `docs/android/decision.md` §6.4 starts "Not run" | `plans/plan-final-e2e-adversarial.md` Phase 5; record the matrix in a device-smoke document |
| Property: generated Android deep links resolve to the same book id on web and in the TWA | Not run | `plans/plan-final-e2e-adversarial.md` Phase 7 |
| Fuzz: 200 malformed intents/URIs/MIME types survive with a typed error, no crash, no arbitrary import | Not run | `plans/plan-final-e2e-adversarial.md` Phase 7 |
| Property: release artifact and manifest contain no checkout/payment URL and no keystore/secret | Not run | `plans/plan-final-e2e-adversarial.md` Phase 7 |
| Local debug build produces an APK | Not run | Manual `node scripts/build-android.mjs --debug` |
| Store pre-submission checklist | Open | `docs/android/store.md` §11 |

Until those run, describe the Android app as **implemented and documented, not
device-verified**. Do not mark a device row passed from desk evidence.

## Rules and gotchas

- Keep the host, package and start URL identical in
  `android/twa-manifest.json`, `android/app/src/main/res/values/strings.xml`,
  `public/manifest.webmanifest` and the deployed
  `public/.well-known/assetlinks.json`. The build script checks the first three;
  it cannot check what is deployed.
- Keep the Play App Signing fingerprint in production asset links. A debug
  fingerprint belongs on a preview only.
- Keep `?app=android` on `launchUrl` and `fileHandlingActionUrl0`; re-check them
  after any Bubblewrap regeneration.
- Keep `src/lib/android/share-target-sw.js` self-contained and its caps/MIME
  list in sync with `src/lib/android/share.ts` and the manifests.
- Do not auto-import a shared or opened file. The prompt, then the existing
  ingest, is the contract.
- Do not add a purchase UI, price CTA or external checkout link in app mode.
  Hiding is the current neutralisation; a policy review is still required.
- Do not use `astro preview` to judge the deployed asset links or TWA mode; the
  verification needs the real HTTPS origin and a Play-signed build.
- Never commit a keystore, `keystore.properties`, a signing password or a Play
  credential. CI builds unsigned artifacts.
