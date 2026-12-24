# Android packaging decision

- **Status:** decision record and physical-device spike protocol.
- **Date:** 2026-12-09.
- **Decision:** ship v1 as a **Trusted Web Activity (TWA)**. Capacitor is a
  fallback only if a v1 requirement cannot be met by TWA; see
  [§2.3](#23-when-capacitor-would-be-justified).

> **Evidence status.** No Android build has been produced for this record and no
> physical-device test has been run. This record changes documentation only; it
> adds no source, tests or build configuration. The matrix below is a desk review
> of platform behaviour and this repository. Every checklist row is **Not run**.
> The spike in [§6](#6-physical-device-spike) must be completed against a
> candidate that contains the deployed `/library` route (now present in this
> tree) and Google sign-in (Plan 9, still pending) before the shell is treated
> as store-ready. The Phase 1 gate remains deferred; FINAL owns the final device
> smoke.

## 1. Context

fenixReader is an offline-first PWA. The Android app must not fork the reader:
the same service worker, IndexedDB library, EPUB/PDF pipeline, Listen captions,
dictation and Google sign-in must work in the app as on the mobile web.

The relevant existing behaviour:

- **Offline:** Workbox precaches the app shell, pages, styles and fonts;
  `navigateFallback` is `/read/offline`, and `/read/<id>` is restored from
  IndexedDB. The app is already installable and works offline in Chrome.
- **Listen:** `src/lib/tts/speech.ts` uses `window.speechSynthesis`; word
  captions use `onboundary` when the engine emits it and fall back to a
  sentence-sized boundary when it does not.
- **Dictation:** `src/lib/voice/recognition.ts` uses the Web Speech
  `SpeechRecognition` / `webkitSpeechRecognition` constructor.
- **Library:** IndexedDB v2, stored locally. Books, notes and progress are not
  uploaded.
- **Import:** `<input type="file">` in the library accepts EPUB, PDF and
  Markdown and runs the existing ingest rules.
- **`/library`:** the route and the manifest `start_url` now exist. The spike
  still has to verify the deployed start URL and its offline precache.
- **Still planned at the time of this record:** Supabase Google OAuth/magic link
  (Plan 9) and web-only checkout (Plan 9). The sign-in and checkout-policy rows
  are blocked until those land; re-check the tree before the spike in case the
  plans have moved ahead.
- **Scope boundary:** the Android app is a reader. No in-app purchase, no
  embedded checkout, no external-payment link inside the app until Play policy
  review. Checkout stays on the web.

Assumptions inherited from the plan:

- Production is a stable HTTPS origin and the PWA serves a valid manifest and
  service worker.
- The TWA opens `/library` (the current manifest `start_url`), with scope `/`
  and display `standalone`.
- Signing keys and Play credentials are never committed. CI produces a
  debug/unsigned artifact; a human signs releases.

## 2. Decision

### 2.1 TWA for v1

TWA is the default and the recommendation because it keeps the browser runtime
the app was built for:

1. **Speech works without a native rewrite.** `speechSynthesis` and
   `SpeechRecognition` are Chrome APIs. Android WebView does not implement the
   Web Speech synthesis API and is not a reliable Web Speech recognition host,
   so a stock Capacitor shell would require native TTS/speech plugins and a
   bridge for word-boundary events. That would replace the Listen/dictation
   layer rather than package it.
2. **Google OAuth is allowed.** Google blocks OAuth in embedded WebViews with
   `disallowed_useragent`. TWA renders in Chrome, so the Supabase → Google →
   `/library` flow is a normal browser flow. A Capacitor WebView would need a
   native Google Sign-In plugin plus `signInWithIdToken`, or a system browser
   and App Link round-trip.
3. **Offline is the existing offline.** TWA runs the deployed service worker
   and shares Chrome's Cache Storage and IndexedDB for the origin. Capacitor's
   WebView can run a service worker on Android, but Capacitor recommends
   disabling it because it can intercept the native bridge, and the app's
   `/read/<id>` navigation fallback would have to be re-created against bundled
   assets.
4. **Library continuity.** TWA shares Chrome's profile storage for the origin:
   a book imported in mobile Chrome is already in the app, and a session signed
   in on the web is already signed in in the app. Capacitor's WebView has an
   isolated store, so the library and session do not carry over.
5. **Small shell, fast web updates.** The APK is a launcher, icons, splash and
   configuration; the reader is the web deploy. A web fix ships without a store
   review. A Capacitor build bundles the `dist/` output (currently ~6.5 MB
   uncompressed, including the 2.1 MB PDF worker) plus the runtime and plugins,
   and every web change needs a store release unless a live-update mechanism is
   added (itself a policy question).
6. **Share/open is supported, not a reason to switch.** Chrome 86+ supports
   **Web Share Target** for TWAs: `share_target` in the manifest, a native
   intent filter/metadata entry, and a service-worker POST handler. Opening a
   file is a separate, newer path: `file_handlers` in the manifest, Bubblewrap
   1.22.6+ (current 1.28.0), and `window.launchQueue`. Both are conditional until
   the device spike proves them; see [§6](#6-physical-device-spike).

**Desk-review verdict:** no hard requirement has failed. Speech, offline,
Google OAuth, storage continuity, file picking and app size favour TWA. The only
conditional hard requirements are share and open-with; both have a documented
TWA path and are the first rows to prove in the spike. They are not a reason to
choose Capacitor unless the TWA path is proven unfixable.

### 2.2 What TWA does not give us

- No direct DOM/cookie access from the Android shell. Share and open data must
  enter through the web platform (`share_target`, `file_handlers`) or a URL.
- No arbitrary native API. Notifications, geolocation and Play Billing require
  delegated native integration. None of those is a v1 requirement.
- Chrome (72+, with Web Share Target at 86+) or another TWA-capable browser must
  be installed. If no TWA-capable browser is available, the launcher falls back
  to a Custom Tab with browser UI; this is not a silent failure.
- Asset Links and offline responses are quality-critical: a failed verification
  falls back to a Custom Tab, and Chrome 86+ records a launch-time asset-link
  failure or an offline navigation that is not HTTP 200 (or a 404/5xx) as a
  crash in Android vitals.
- Uninstalling the app does not delete the library; the data lives in the TWA
  provider's browser profile for the origin. Clearing that browser's data
  deletes it. This must be explained in the privacy/FAQ copy for the app, not
  hidden.

### 2.3 When Capacitor would be justified

Switch to Capacitor, or a TWA + Capacitor hybrid, only if one of these becomes a
**v1 requirement** and cannot be met by TWA, or if the conditional share/open
escalation at the end of this section is approved:

| Trigger | Why it is not the v1 TWA path | What the fallback must include |
|---|---|---|
| Background execution (TTS with the screen off, background audio) | TWA is a browser tab; Chrome controls background audio/lifecycle | Native foreground service + TTS engine, or a native audio plugin |
| Push notifications | TWA needs notification delegation and a web push service; this is out of scope for v1 | Native push (FCM) and a permission/data-flow update |
| Play Billing / in-app purchase | TWA can reach Play Billing through the Digital Goods API and delegated billing, but the product deliberately sells on the web and a native billing UI is a different flow | Play Billing + Digital Goods API in the TWA, or native billing in Capacitor; or keep the app purchase-free |
| No-Chrome device coverage (GMS-free or Chrome-disabled devices) | TWA needs a TWA-capable browser; otherwise it falls back to a Custom Tab | Capacitor shell or a native app; test the WebView version floor |
| Arbitrary native file/SAF access beyond share/open (folder sync, SAF tree, background import) | TWA file access is limited to the declared `share_target`/`file_handlers` paths | Native file/SAF bridge and a storage migration |

**Conditional escalation — share/open.** Share/open failure alone is not a
trigger: TWA supports Web Share Target and `file_handlers`; fix the integration
first. Only if the device spike proves an unfixable platform gap in **both**
paths, and share/open is non-negotiable for v1, record the exact failed check and
escalate. The fallback in that case is **Capacitor with native plugins for TTS,
speech recognition, Google Sign-In and file intents** — not a stock Capacitor
shell, which would still fail speech and OAuth. If share works but open does
not, shipping share and deferring open-with is the cheaper product decision; do
not replace the whole shell for one path.

Play billing policy applies to digital goods regardless of the wrapper. TWA is
not a policy loophole, and Capacitor is not one either. The v1 boundary is:
web-only checkout, no purchase/upgrade link inside the app, and no external
payment call-to-action.

## 3. Capability matrix

Legend: **Documented** = supported by platform documentation/repo evidence, not
measured on a device; **Conditional** = depends on configuration/version and
must be proven in the spike; **Gap** = stock wrapper does not provide it;
**Unknown** = no reliable evidence until the device run.

| Dimension | TWA (Chrome) | Capacitor (Android WebView) | Impact |
|---|---|---|---|
| Runtime | Chrome, updated independently of the app | Android System WebView, updated via Play/OEM; Capacitor supports API 26+ | TWA gives the engine the PWA was tested on; WebView version is a support variable |
| `speechSynthesis` + word captions | **Documented.** Chrome implements Web Speech; voices come from the Android TTS engine. `onboundary` is engine-dependent; the app already falls back to a sentence boundary. | **Gap.** Android WebView does not implement `speechSynthesis`; `getVoices()` is empty. A native TTS plugin and a boundary bridge would be required. | TWA preserves Listen; Capacitor would replace it |
| `SpeechRecognition` dictation | **Documented.** Android Chrome implements `SpeechRecognition`/`webkitSpeechRecognition`; mic permission is a Chrome prompt. | **Gap.** Not a reliable stock WebView capability; a native speech plugin and permission bridge are required. | TWA preserves dictation; Capacitor adds native work |
| Service worker / offline `/read/<id>` | **Documented.** Chrome service worker, Cache Storage and IndexedDB; `/read/*` fallback is served by the existing SW. | **Conditional.** Android WebView has service workers, but Capacitor recommends disabling them to avoid bridge interception; bundled assets need a local `/read/<id>` fallback. | TWA reuses the tested offline path |
| Local data continuity | **Documented.** Shares Chrome cookies, localStorage, IndexedDB and Cache Storage for the origin. | **Gap.** App-private WebView storage: no library/session continuity with the web. | TWA avoids a migration; Capacitor needs export/import |
| File picker import | **Documented.** Chrome's native file chooser and SAF; `<input type=file>` works. | **Conditional.** Requires the native file-chooser bridge and URI/permission handling; test each picker path. | Both can work; TWA has less glue |
| Google sign-in (Supabase OAuth) | **Documented with a UX caveat.** Chrome is a secure browser and is allowed. The Supabase/Google hop crosses origins and may briefly show Custom Tab chrome; it must return to `/library` with the session. | **Gap.** Google blocks embedded WebViews (`disallowed_useragent`). Needs native Google Sign-In + `signInWithIdToken`, or system browser + App Link. | TWA avoids the WebView OAuth block; Capacitor needs native or system-browser auth |
| Share (ACTION_SEND) EPUB/PDF/MD | **Conditional.** Web Share Target (Chrome 86+) with `share_target`, native metadata/intent filter and a service-worker POST handler. | **Documented.** Native intent filters/plugins can receive files; this is Capacitor's strongest area. | TWA path must be proven; Capacitor is not automatically better overall |
| Open (ACTION_VIEW) EPUB/PDF/MD | **Conditional.** `file_handlers` + Bubblewrap 1.22.6+ (current 1.28.0) + `launchQueue`; newer plumbing with a reported Chrome 150 regression. | **Documented.** Native intent handling; more control over `content://` URIs. | High-risk TWA check; test current stable Chrome |
| App size | **Documented.** Shell only; no web bundle. Expect a few MB; measure. | **Conditional.** Bundles `dist/` (~6.5 MB uncompressed today) + runtime/plugins. | TWA is smaller; both are acceptable |
| Update model | **Documented.** Web deploy updates the reader without a store release; the PWA's update banner controls activation. APK changes only for shell/config. | **Conditional.** Web assets are frozen per release; every change is a store release unless live update is added. | TWA is much cheaper to operate |
| Play Store policy | **Documented path for PWAs.** Still subject to minimum functionality, spam, payments, data safety and privacy rules. | **Allowed, but scrutinised as a WebView wrapper.** Same policy applies. | TWA starts from the documented PWA path; neither wrapper is a loophole |
| Web-only checkout | **Conditional.** The app is the whole site; purchase surfaces must be suppressed in app mode and never linked. | **Conditional.** Navigation can be gated, but the policy still applies to the web content. | Policy work is the same; do not switch shells for this |
| Permissions/privacy | Chrome owns web permissions (mic, etc.); the APK needs no extra runtime permission for speech. | Native plugins add `RECORD_AUDIO` and other permissions that must be declared and explained. | TWA has a smaller permission surface |
| No-Chrome devices | **Conditional.** Falls back to a Custom Tab, or fails if no TWA-capable browser exists. | **Documented.** Uses the system WebView, which is present on Play devices. | Only a trigger if no-Chrome coverage becomes a requirement |

## 4. Product consequences

### 4.1 Storage and account model

TWA uses the reader's Chrome profile when Chrome is the TWA provider. That is the
desired behaviour for a reader that already works on the mobile web. If another
TWA-capable browser is the default, the runtime, speech engines and storage are
that browser's, not Chrome's; the device matrix must record which provider was
used.

- A book imported in Chrome is in the app, and vice versa.
- A Supabase session created in Chrome is present in the app.
- A user who clears Chrome data loses the library; a user who uninstalls the app
  does not. The privacy policy and store listing must say this plainly.
- A dedicated Android origin would isolate storage and simplify purchase
  suppression, but it would break continuity and add a second deploy. Do not do
  it unless Play review requires stronger isolation.

### 4.2 Checkout boundary

The Android build must not show checkout, upgrade, or an external payment link.
The default plan is one web deploy with an app-mode capability flag:

- Detect app mode from the TWA launch (`android-app://` referrer) and persist
  the marker for the session; do not rely on a user-agent string.
- Suppress checkout/upgrade/manage-subscription links and purchase copy in app
  mode. A plan badge and entitlement status may remain.
- Test the flag and the absence of a checkout URL in the Android artifact in
  Phase 5. The TWA APK itself contains no web bundle, so this is a web test; a
  Capacitor fallback would additionally test the bundled `dist/`.
- If detection proves unreliable, the fallback is a dedicated Android origin or
  a server-side capability response, not a Capacitor switch.

### 4.3 Share and open contract

The target MIME set is:

- `application/epub+zip` — EPUB
- `application/pdf` — PDF
- `text/markdown` — Markdown (also accept `.md` in the manifest)
- Optional: `text/plain` only if the existing Markdown ingest can distinguish a
  Markdown file from arbitrary text; otherwise leave it out.

A shared/opened file lands on `/library` with an **import prompt**, never an
automatic import. The existing ingest validates type, size and duplicates; a
malformed file shows the existing error and does not crash.

The TWA implementation has two independent paths:

1. **Share** — `share_target` with `method: POST`,
   `enctype: multipart/form-data` and a `files` entry. The POST must be
   intercepted in the service worker, stored in Cache Storage/IndexedDB, and
   answered with a `303` redirect to `/library?shared=1` (or equivalent). This
   keeps files local and works offline. The current generated Workbox service
   worker may need `injectManifest` or a custom POST route; that is a Phase 3
   implementation risk, not a reason to choose Capacitor.
2. **Open** — `file_handlers` in the manifest, an Android `VIEW` intent filter
   for the MIME types, and `window.launchQueue` in the page. Bubblewrap 1.22.6+
   (current 1.28.0) generates the native side; `androidx.browser` 1.9.0+ passes
   `content://` URIs. This path is newer and has had Chrome regressions; pin the
   check to the current stable Chrome and record the version.

**Cold-start caveat:** the share POST handler only exists after the service
worker is installed. Test a share immediately after install, before the app has
been opened once; if the file cannot be handled, show a clear "open the app
once" message instead of crashing or silently dropping it. Add this case to the
device checklist.

If the share POST path works but open does not, ship share and treat open as a
follow-up only if the product can accept that gap. If both fail and share/open
is non-negotiable, use the fallback decision in
[§2.3](#23-when-capacitor-would-be-justified) with the exact failed check.

## 5. Android identity, versioning, signing and release

### 5.1 Package and name

| Field | Decision | Notes |
|---|---|---|
| `applicationId` / package | `io.github.carloseur24.fenixreader` | Reverse-DNS under the GitHub namespace the repository owner controls. Must match `assetlinks.json`; immutable after the first Play upload. Do not use a domain the project does not control. |
| App name / launcher label | `fenixReader` | Matches the manifest, wordmark and repository. The Play listing title can add a short descriptor later; the package cannot change. |
| Start URL | `/library` | The manifest now uses `/library`; confirm the deployed manifest and service-worker precache use the same value before the store build. |
| Scope / display | `/` / `standalone` | Reader routes `/read/*` must stay in scope. |
| Orientation | `any` | The reader, library and PDF viewer all support rotation. |
| Theme | brand tokens (`#071836` background, existing manifest colours) | Reuse the PWA manifest values; do not invent a second palette. |
| Minimum Chrome | 86 for Web Share Target; current stable for `file_handlers` | Chrome 72 is the TWA floor, but share needs 86. A device below the chosen floor is unsupported for share/open; document the floor in the release notes and support matrix. |

### 5.2 Version scheme

- **`versionName`** = `<package.json version>+<buildNumber>`, for example
  `0.1.0+42`. It is semver plus build metadata and is what the Play listing
  shows.
- **`versionCode`** = `<buildNumber>`, an integer that only increases. Never
  reuse a code across tracks; Play rejects a duplicate.
- **Build number source:** CI only. Use
  `GITHUB_RUN_NUMBER * 1000 + GITHUB_RUN_ATTEMPT` so a workflow re-run also gets
  a unique code. If the workflow is ever recreated, seed an offset above the
  highest code already uploaded; do not restart at 1.
- **Local builds** use a debug `versionCode` and are never uploaded. Only the CI
  artifact is promoted.
- **Release tag:** `android-v<versionName with + replaced by ->`, for example
  `android-v0.1.0-42`. The web release version remains `package.json`'s version.
- **Target SDK:** use the current Play requirement at build time (API 36 /
  Android 16 at the time of writing; re-check before each release). Do not pin a
  target that Play no longer accepts.
- **Minimum SDK:** Phase 2 decides, with a recommendation of API 29 (Android 10)
  for a modern Chrome/WebView and a two-device test matrix. Do not go below API
  26 without a device-coverage reason.

### 5.3 Signing ownership

| Item | Owner | Rule |
|---|---|---|
| Play Console account | Repository owner (release manager) | Human-owned; no agent credentials |
| Upload key / keystore | Release manager | Generated once, stored encrypted offline with a backup; never committed, never pasted into an issue, never in CI logs |
| App signing key | Google Play App Signing | Google holds it; the release manager controls the upload key and Play Console |
| CI signing | None for releases | CI builds a debug/unsigned artifact and uploads it; a human signs the release |
| `assetlinks.json` fingerprints | Release manager + Phase 2 | Include the Play App Signing certificate and the upload certificate; add the debug fingerprint only to a non-production preview, never production |

If the upload key is lost, use Play App Signing's key reset/upload-key reset
process; do not generate a new `applicationId`. Losing the app signing key
without Play App Signing would require a new listing, which is why Play App
Signing is mandatory here.

### 5.4 Release channels

Ladder: **internal → closed → production**. The same `applicationId` and the same
monotonic `versionCode` are used on every track.

| Track | Purpose | Entry criteria | Exit criteria |
|---|---|---|---|
| Internal testing | Device smoke, asset-link/OAuth/share checks, fast iteration | CI artifact uploaded; internal testers added | Checklist in §6 passes on the device matrix |
| Closed testing | External feedback, policy/data-safety rehearsal | Internal pass; store listing draft; privacy policy URL live | Feedback triaged; Play's current closed-test requirement met (new personal accounts currently need 12 testers for 14 continuous days; organisation accounts differ — confirm in Play Console) |
| Production | Public release | Closed pass; store listing, data safety, content rating and screenshots final | Staged rollout completes; crash/ANR and feedback within baseline |

Production rollout: **10% → 50% → 100%**, with a soak of at least 24–48 hours per
step. Halt and fix if any of these occurs:

- crash or ANR rate rises above the previous track's baseline;
- a data-loss report (library, notes, progress) or a broken offline launch;
- asset-link verification falls back to a Custom Tab for a meaningful share of
  installs;
- the app shows a purchase/checkout surface that should be hidden.

Rollback: Play does not support a version downgrade. Halt the rollout, fix the
web deploy if the defect is web-side (users receive it through the existing
update banner), otherwise ship a higher `versionCode`. Keep the previous AAB and
the web release tag.

## 6. Physical-device spike

### 6.1 Status and prerequisites

**Not run.** No device, build or store track has been exercised for this record.
Run the checklist against an internal-track build signed with a key whose
fingerprint is in the deployed `assetlinks.json`.

Prerequisites before the run:

- A deployed HTTPS origin with a production-like manifest, service worker and
  `/.well-known/assetlinks.json`.
- `/library` exists in this tree and the deployed manifest uses it as
  `start_url`; the reader routes are reachable.
- Google sign-in exists (Plan 9); if it does not, mark that row blocked, not
  passed. As of this record it is still pending.
- The candidate includes the current Listen/dictation code (Plan 4) and the
  import/duplicate rules.
- A physical device with current Chrome; a second, older/low-end device if
  available. Do not use an emulator as the only device: the system WebView and
  Chrome versions differ from a real phone.

### 6.2 Device matrix

| Device | Why | Minimum |
|---|---|---|
| Modern reference phone | Current Chrome, gesture navigation, cutout | Pixel-class, Android 15/16, current Chrome |
| Older/low-end phone | Performance, memory, older Chrome/WebView, rotation | Android 10/11, 3 GB RAM, current Chrome if updateable |
| Optional: no-Chrome/disabled Chrome | Tests the Custom Tab fallback and the no-Chrome trigger | Only if no-Chrome coverage is in scope |

Record the exact Chrome version, because Web Share Target (86+) and
`file_handlers` (newer) are version-gated.

### 6.3 Run sheet

| Field | Value |
|---|---|
| Date | |
| Tester | |
| Device / model | |
| Android version / API | |
| Chrome version | |
| Build `versionName` / `versionCode` | |
| Signing certificate (Play app signing / upload) | |
| Network conditions | |
| Evidence location (screenshots/video/logs) | |
| Overall result | Not run |

### 6.4 Checklist

Every row starts **Not run**. A row passes only with the observable result and
the evidence recorded; "it opened" is not enough for offline, share or OAuth.

| # | Check | How | Pass criteria | Result |
|---|---|---|---|---|
| 1 | Install and identity | Install from the internal track; check launcher, splash, label, icon, version | Correct package, label, icon and version; no browser URL bar in TWA mode; app opens `/library` | Not run |
| 2 | Asset Links / fullscreen | Launch from a cold start with network; check the TWA does not fall back to a Custom Tab | Fullscreen TWA; no Chrome toolbar; `assetlinks.json` matches the installed signing certificate; no verification error in logcat/vitals | Not run |
| 3 | Offline cold start and resume | Open an EPUB and a PDF, read a few pages, kill the app, enable airplane mode, cold start, reopen the book | Library and reader load offline; the book resumes at the same CFI/page; no 404/5xx or offline non-200; no crash | Not run |
| 4 | TTS with word captions | Open an EPUB, start Listen, change voice/rate, pause/resume/stop | Audio plays; caption band advances; word highlight when the engine emits `onboundary`, sentence fallback otherwise; state survives a chapter change; no stuck queue | Not run |
| 5 | Dictation | Use dictation in Ask/notes; allow the mic prompt; deny it once; revoke it in Chrome settings | Text arrives; partial results do not duplicate; stop-on-hidden works; denial shows the existing error; no crash | Not run |
| 6 | Google sign-in | Signed out, open the sign-in sheet, complete Google OAuth, cold start, sign out; test magic link | OAuth completes and the app shows the signed-in state; if the Supabase/Google hop opens a Custom Tab, returning to the app preserves the session; no `disallowed_useragent`; sign-out clears it; magic link completes in a browser and the session is present when the app is reopened; signed-out reading still works | Not run |
| 7 | File picker import | Import EPUB, PDF and MD from Downloads/Drive; cancel; import a wrong type; import a duplicate title | Picker returns the file; valid files import; duplicate dialog appears; wrong type is rejected with the existing message; cancel is harmless | Not run |
| 8 | Share EPUB/PDF/MD | From Files/Chrome/Drive, share each type to fenixReader; test cold and warm start, a share before the first launch, and an unsupported type | App opens `/library` with an import prompt (never auto-import); MIME allowlist respected; unsupported type is ignored with a message; no crash; file stays local; first-launch-before-SW shows a clear message rather than a silent drop | Not run |
| 9 | Open EPUB/PDF/MD | From Files/Downloads, "Open with" fenixReader; test cold and warm start | Same import prompt; `launchQueue` receives the file; content URI is readable; no crash; wrong type is rejected | Not run |
| 10 | Back navigation | Reader → library → exit; open a modal/sheet; use gesture and 3-button back | Back closes the top layer, then reader → library, then exits; a cold start on `/read/<id>` restores or shows the shelf error; predictive back does not skip a layer | Not run |
| 11 | Safe areas, rotation, font scale | Test status/nav bars, cutout, gesture nav, portrait/landscape, keyboard in notes/editor, font scale 1.3–2.0 | No content under the bars/cutout; caption bar and sheets respect insets; rotation keeps progress; keyboard does not cover the field; no clipped text | Not run |
| 12 | Size, cold start, memory | Record download/install size, first meaningful paint, cold start, memory after opening a large PDF | No regression target yet; record actual values; the app remains usable on the low-end device | Not run |
| 13 | Update flow | Deploy a test web build; open the app with the update banner; accept; repeat offline | "Update now" appears; update does not swap the shell under an open book; offline start still works after the update | Not run |
| 14 | Policy surfaces and permissions | Inspect the UI and the APK manifest; check checkout/upgrade/manage links; check requested permissions | No checkout, upgrade, external-payment link or purchase CTA; no unexpected runtime permissions (mic is Chrome's); plan/entitlement status only | Not run |
| 15 | Failure paths | First launch offline; slow/captive network; revoke mic; oversized/corrupt file; kill during import | Clear existing error copy; no crash; no partial/corrupt library entry; retry is safe | Not run |

### 6.5 Capacitor comparison (conditional)

Do not build a Capacitor shell for the default path. Build it only if a fallback
trigger in [§2.3](#23-when-capacitor-would-be-justified) is approved, or if TWA
fails a hard check and the failure is not fixable in the TWA integration. Run
the same checklist and record the expected deltas:

- TTS/dictation: stock WebView lacks the Web Speech APIs; native plugins must
  provide both, and the TTS plugin must emit word-boundary events for the
  existing caption band.
- OAuth: native Google Sign-In + Supabase ID token, or system browser + App
  Link; each signing key needs its own Android OAuth client/SHA-1.
- Offline: disable the generated service worker to avoid intercepting the
  Capacitor bridge; bundle the assets; add a `/read/<id>` local-server fallback;
  test cold start and update.
- Storage: isolated from Chrome; provide an export/import or accept a separate
  library; test uninstall/clear-data semantics.
- Share/open: native intents are the strong point; test `content://` permission
  grants and MIME validation.
- Size: measure the AAB with `dist/` plus the runtime; current web output alone
  is ~6.5 MB uncompressed.
- Policy: the same Play billing, minimum-functionality, data-safety and privacy
  rules apply. Capacitor does not avoid them.

### 6.6 Decision update rule

The TWA decision stands unless a checklist row fails a hard requirement **and**
the failure is not fixable in the TWA configuration. In that case, update this
document with:

1. the exact failing check and device/Chrome version;
2. the evidence (log/screenshot) and the attempted TWA fix;
3. the chosen fallback (Capacitor or hybrid) and the native plugins/bridges it
   needs;
4. the cost delta (speech, OAuth, storage, size, release process).

Do not mark a row passed from desk evidence, and do not switch the recommendation
because of a single unverified report.

## 7. Risks and open items

| Risk / open item | Impact | Owner / next action |
|---|---|---|
| No device run yet | The decision is documented, not measured | Run §6 against the first candidate with Plans 4, 6 and 9 |
| Production origin not chosen | `assetlinks.json` host, OAuth redirect URLs and store links are undefined | Pick the production domain before Phase 2 signing; update this doc |
| Deployed `/library` not yet validated | Start URL and offline library check cannot be trusted | Confirm the deployed manifest and SW precache; repeat §6 on the release candidate |
| Google sign-in absent (Plan 9) | OAuth and checkout-boundary checks cannot run | Land Plan 9 auth; then repeat §6 |
| TWA share requires a service-worker POST route | The current generated Workbox SW may not express a POST handler without `injectManifest` or a custom route | Phase 3 spike; if it fails, fix the SW, not the shell |
| `file_handlers` / `launchQueue` is newer plumbing | Open-with may fail on some Chrome versions; a Chrome 150 regression was reported | Test current stable; record the version; keep share and open as separate gates |
| Asset-link verification failure | Custom Tab with browser UI, and a crash in Android vitals on Chrome 86+ | Include Play app signing + upload fingerprints; verify on the internal track before rollout |
| Offline navigation non-200/404/5xx | Counted as a crash in Android vitals | Keep `/library` and `/read/*` in the precache; test airplane mode cold start |
| OAuth cross-origin hop shows Custom Tab chrome | Cosmetic/UX regression; may look like leaving the app | Test; if it does not return to `/library`, add a native Custom Tabs/auth handoff before switching shells |
| No-Chrome devices fall back to Custom Tab | Browser UI and a different experience | Only a fallback trigger if no-Chrome coverage becomes a requirement |
| Closed-test requirement for new personal accounts | Delays production access | Confirm the current Play Console requirement before scheduling the closed track |
| Upload key loss | Cannot update the listing without a key reset | Back up the keystore offline; use Play App Signing |
| Play policy changes (payments, minimum functionality) | Store review risk | Re-check the policy and data-safety answers in Phase 4; no purchase UI in the app |

## 8. Sources

Platform evidence used for this decision (desk review, not device results):

- Chrome for Developers — [Trusted Web Activity overview](https://developer.chrome.com/docs/android/trusted-web-activity)
- Chrome for Developers — [TWA quick start](https://developer.chrome.com/docs/android/trusted-web-activity/quick-start)
- Chrome for Developers — [Web Share Target in a TWA](https://developer.chrome.com/docs/android/trusted-web-activity/web-share-target)
- Chrome for Developers — [Custom Tabs overview](https://developer.chrome.com/docs/android/custom-tabs)
- Bubblewrap CLI — [configuration reference, including `fileHandlers`](https://github.com/GoogleChromeLabs/bubblewrap/blob/main/packages/cli/README.md)
- Chromium issue — [TWA file-handling regression reported in Chrome 150](https://issues.chromium.org/issues/540028201)
- Android Developers — [Overview of Trusted Web Activities](https://developer.android.com/develop/ui/views/layout/webapps/trusted-web-activities)
- web.dev — [Using a PWA in your Android app](https://web.dev/articles/using-a-pwa-in-your-android-app) (quality criteria and crash semantics)
- Google Identity — [OAuth 2.0 policies: secure browsers](https://developers.google.com/identity/protocols/oauth2/policies)
- Google Developers Blog — [Embedded webviews and OAuth](https://developers.googleblog.com/2021/06/upcoming-security-changes-to-googles-oauth-2.0-authorization-endpoint.html)
- Can I WebView — [Speech synthesis](https://caniwebview.com/features/web-feature-speech-synthesis/) and [Speech recognition](https://caniwebview.com/features/mdn-speechrecognition)
- Capacitor — [Android documentation](https://capacitorjs.com/docs/android) and [service-worker discussion](https://github.com/ionic-team/capacitor/discussions/3205)
- Chromium — [Android Web App Architectures (TWA storage/cookies)](https://chromium.googlesource.com/chromium/src/+/HEAD/components/webapps/docs/android_architecture.md)
- MDN — [`share_target`](https://developer.mozilla.org/en-US/docs/Web/Manifest/share_target) and [`file_handlers`](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest/Reference/file_handlers)
- Google Play — [Spam policy](https://support.google.com/googleplay/android-developer/answer/9899034), [Functionality policy](https://support.google.com/googleplay/android-developer/answer/14983486) and [Payments policy](https://support.google.com/googleplay/android-developer/answer/9858738)
