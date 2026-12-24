# Android build and release

The Android app is a **Trusted Web Activity (TWA)** shell. It contains the
launcher, icon, splash and Android configuration only; the reader, service
worker, IndexedDB library and speech engines stay on the deployed web origin.
The packaging decision is recorded in
[`docs/android/decision.md`](./decision.md).

> **Status.** Phase 2 implementation only. No Gradle build, device install or
> store upload was run for this document. Two values are intentionally
> placeholders until the release owner provides them:
>
> 1. the production origin (`https://fenix-reader.netlify.app` is a documented
>    placeholder), and
> 2. the signing certificate fingerprint in
>    `public/.well-known/assetlinks.json`.
>
> `scripts/build-android.mjs --release` refuses to build while the fingerprint
> placeholder remains. A debug build only warns, because a debug signature is
> never registered in production asset links.

## 1. Shell identity

| Field | Value | Source of truth |
|---|---|---|
| Package / `applicationId` | `io.github.carloseur24.fenixreader` | `android/twa-manifest.json` |
| App name / launcher label | `fenixReader` | `android/twa-manifest.json` |
| Start URL | `/library` | `android/twa-manifest.json`, `public/manifest.webmanifest` |
| Scope | `/` | `public/manifest.webmanifest`; all reader routes stay in scope |
| Display | `standalone` | both manifests |
| Orientation | `any` | both manifests |
| Theme / splash background | `#071836` (brand navy) | `android/twa-manifest.json`, web manifest |
| Accent used by icons | `#D9B15F` / `#C5953D` (brand gold) | existing brand assets |
| `minSdk` | 29 (Android 10) | `android/app/build.gradle` |
| `compileSdk` / `targetSdk` | 36 / 36 | `android/app/build.gradle` |

The reader supports portrait and landscape, so the launcher keeps the platform
orientation unspecified. No runtime permission is declared: microphone and
speech are Chrome's permissions inside the TWA, not the shell's. Share
(`ACTION_SEND`/`ACTION_SEND_MULTIPLE`) and open (`ACTION_VIEW` with
`content://`) are implemented with manifest intent filters, the
android-browser-helper delegation service and the web share/file handling APIs.
No storage, contacts, location, camera or background-audio permission is
declared.

The Android shell appends `?app=android` to the start URL and the file-handler
action, and the share handler adds it to its `/library` redirect. That marker is
read before paint by `src/layouts/AppShell.astro` and drives the Play-policy CSS
guard (`src/styles/twa.css`); the helper is `src/lib/android/twa.ts`. If
`bubblewrap update` is ever run, re-check `launchUrl` and
`fileHandlingActionUrl0` in `android/app/build.gradle`: Bubblewrap regenerates
them from `startUrl` without the marker, while the `twa-manifest.json` and web
manifest `start_url` must stay `/library` for the build-script contract.

The Web Share Target route lives in the generated service worker
(`/share-target` → Cache Storage → `303 /library?shared=…`). An installed user
with an older active worker keeps the old fetch handler until they accept the
update banner; a share before the app has been opened once has no worker to
receive the POST. In both cases Chrome fails before the page can render the
in-app prompt. Treat this as a release-order caveat and cover it in the FINAL
device smoke; no device result is claimed here.

Purchase policy: no purchase UI, pricing CTA or external checkout link may ship
in the TWA until a written Play policy review. If digital subscriptions are ever
sold inside the app, Google Play Billing is required (Digital Goods API +
Payment Request + server verification/RTDN); a web checkout link is not
compliant. The app-mode guard and the residual-surface checklist are in
[`docs/android/store.md`](./store.md) §9.

`android/app/build.gradle` reads `android/twa-manifest.json` at configuration
time, so package, host, start path and colours are not copied into Gradle. The
one exception is the `assetStatements` host binding in
`android/app/src/main/res/values/strings.xml`; the build script checks that it
matches the manifest host.

The project is **Bubblewrap-compatible** (`twa-manifest.json` uses Bubblewrap's
schema) but is maintained by hand. Do not run `bubblewrap update` or
`bubblewrap build` over it without reviewing the diff: those commands can
regenerate the Gradle files and icons, and this project intentionally reads the
manifest at build time instead of embedding generated constants.

### Brand assets

The committed raster assets were generated from the existing brand files:

| Android asset | Source | Notes |
|---|---|---|
| `mipmap-*/ic_launcher.png` | `public/icons/icon-512.png` | 48/72/96/144/192 px legacy icon |
| `mipmap-*/ic_launcher_foreground.png` | `public/brand/fenixReader-isotipo-dark.png` | transparent 108dp canvas, artwork inside the 66dp safe circle |
| `mipmap-anydpi-v26/ic_launcher.xml` | brand navy + foreground | adaptive icon for API 26+ |
| `drawable-*/splash.png` | `public/icons/icon-512.png` | 300/450/600/900/1200 px TWA splash |
| `android/store_icon.png` | `public/icons/icon-512.png` | 512 px Play listing icon |

Regenerate and commit these PNGs only when the brand assets change. Do not
invent a second palette; the Web and Android themes use the same tokens
(`#071836`, gold accents).

## 2. Prerequisites

Exact versions used by the checked-in project and CI:

| Tool | Version | Why |
|---|---|---|
| Node.js | 22.23.4+ | runs `scripts/build-android.mjs`; no npm install needed (Node built-ins only) |
| JDK | 17 | Android Gradle Plugin 8.9.1 requirement |
| Gradle | 8.11.1 | AGP 8.9.1 compatibility |
| Android SDK Platform | API 36 | `compileSdk` / `targetSdk` |
| Android Build-Tools | 35.0.0 and 36.0.0 | AGP 8.9.1 default plus the API 36 platform |
| Android command-line tools | current `sdkmanager` | installing the SDK packages |

A Gradle wrapper is intentionally not committed (it would add a binary jar with
no local build to verify it). Use a system Gradle 8.11.1, set `GRADLE_BIN`, or
open `android/` in Android Studio with its bundled Gradle. CI installs the
exact version with `gradle/actions/setup-gradle`.

### Install the SDK

Linux/macOS example; adjust paths for your machine:

```bash
export ANDROID_HOME="$HOME/Android/Sdk"
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH"

sdkmanager --install "platforms;android-36" "build-tools;35.0.0" "build-tools;36.0.0"
yes | sdkmanager --licenses
```

Gradle finds the SDK through `ANDROID_HOME`, `ANDROID_SDK_ROOT`, or
`android/local.properties`:

```properties
sdk.dir=/home/you/Android/Sdk
```

`android/local.properties`, `.gradle/`, `build/`, `artifacts/`, keystores and
`keystore.properties` are ignored by `android/.gitignore`. Never commit them.

### Install Gradle 8.11.1

Use SDKMAN (`sdk install gradle 8.11.1`), a manual distribution, or Android
Studio's Gradle. Verify:

```bash
java -version          # 17
gradle --version       # Gradle 8.11.1
echo "$ANDROID_HOME"   # non-empty
```

The build script fails early with an actionable message when Gradle or the SDK
is missing.

## 3. Versioning

`versionName` is the web version plus build metadata; `versionCode` is the
build number:

```text
versionName = <package.json version>+<versionCode>   e.g. 0.1.0+1042
versionCode = <buildNumber>                          e.g. 1042
```

Resolution order for a build:

1. `--version-code N`
2. `ANDROID_VERSION_CODE`
3. a tag build: the workflow passes the trailing numeric segment of
   `android-v*` as `--version-code`, so the artifact matches the tag (for
   example `android-v0.1.0-1042` → `1042`)
4. CI manual run: `GITHUB_RUN_NUMBER * 1000 + GITHUB_RUN_ATTEMPT`, so a
   workflow re-run also gets a unique code
5. local debug: `1`
6. local release: **refused** — pass an explicit code. A local release must not
   accidentally reuse a code already uploaded to Play.

Rules:

- `versionCode` is a positive integer up to `2,100,000,000`; it only increases.
  Never reuse a code across tracks.
- If the workflow is recreated, seed an offset above the highest code already in
  Play; do not restart at 1.
- Release tag shape: `android-v<versionName with + replaced by ->`, for example
  `android-v0.1.0-1042`. The workflow pins the trailing number as `versionCode`,
  so the tag, artifact filename and `build-info.json` agree; the build script
  also rejects a tag that does not match `package.json`'s version. A manual
  release run that is not a tag uses the CI formula instead; check
  `build-info.json` before uploading. The web release version remains
  `package.json`'s version.
- A local debug APK is for smoke testing only and must never be uploaded.
- Re-check the Play target API requirement before each release. The checked-in
  value (36) matches the current requirement at the time of writing.

## 4. Local builds

### Debug APK

```bash
node scripts/build-android.mjs --debug
```

Output: `android/artifacts/fenixReader-<version>-debug.apk`, plus
`build-info.json`.

The script warns when `assetlinks.json` is missing or still a placeholder. That
is expected: a debug certificate will not match the production fingerprint, so
a debug install runs in a Custom Tab with browser UI. Do not use debug mode to
judge TWA fullscreen behaviour.

### Release AAB + APK

```bash
node scripts/build-android.mjs --release --version-code 1042
```

Outputs:

```text
android/artifacts/fenixReader-0.1.0-1042-release.aab
android/artifacts/fenixReader-0.1.0-1042-release.apk
android/artifacts/build-info.json
```

Without signing environment variables both release files are **unsigned**.
That is the CI path: a human signs the AAB. To sign locally, export all four
variables and run the same command:

```bash
export FENIX_ANDROID_KEYSTORE="$HOME/keys/fenixreader-upload.jks"
export FENIX_ANDROID_KEYSTORE_PASSWORD='...'
export FENIX_ANDROID_KEY_ALIAS='fenixreader'
export FENIX_ANDROID_KEY_PASSWORD='...'

node scripts/build-android.mjs --release --version-code 1042
```

The script never prints these values and never writes them to a file. Gradle
fails if only some of the four are set. If you do not need a local signed build,
use the unsigned release and sign with `jarsigner` (see §8).

### What the script enforces

- `android/twa-manifest.json` and `public/manifest.webmanifest` agree on
  `/library`, scope `/`, `standalone` and `any`.
- All `twa-manifest.json` origin fields (`fullScopeUrl`, `iconUrl`,
  `maskableIconUrl`, `webManifestUrl`) use the declared host.
- The host in `twa-manifest.json` is present in the Android `assetStatements`.
- Generated icon, splash and adaptive-icon files exist.
- Release builds have an `android_app` statement matching the package id, with
  at least one 32-byte colon-separated SHA-256 fingerprint and **no**
  placeholder.
- No `.jks`, `.keystore` or `keystore.properties` file is tracked by git.
- The Android SDK is discoverable and Gradle exits 0 before any artifact is
  copied.

## 5. CI

`.github/workflows/android.yml` is independent of the web deploy. It never runs
`npm run build`, never deploys Netlify and cannot block a web release.

| Trigger | Mode | Result |
|---|---|---|
| Manual `workflow_dispatch`, default | `debug` | installable debug APK uploaded as an artifact |
| Manual, choose `release` | `release` | unsigned AAB + APK using the CI run-number formula; fails while the asset-links fingerprint is a placeholder |
| Push tag `android-v*` | `release` | unsigned AAB + APK with the tag's numeric suffix as `versionCode`; same asset-links gate; the tag is the release intent |

CI sets up Node 22.23.4, JDK 17, Gradle 8.11.1 and Android SDK 36, then runs:

```bash
node scripts/build-android.mjs --<mode>
```

It uploads `android/artifacts/` with a 14-day retention and writes SHA-256
checksums. CI holds **no keystore and no signing password**; the release AAB is
unsigned and must be signed by the release manager.

A red tag build before the fingerprint is filled is the designed gate, not a
CI bug. Use the manual debug run to verify the shell compiles. Do not weaken the
release check to make the tag green; fix `assetlinks.json` instead.

## 6. Digital Asset Links

### File and placeholder

`public/.well-known/assetlinks.json` is copied to the deployed origin at
`https://<host>/.well-known/assetlinks.json`. It contains one `android_app`
statement for `io.github.carloseur24.fenixreader` and the placeholder:

```json
"sha256_cert_fingerprints": [
  "REPLACE_WITH_PLAY_APP_SIGNING_SHA256_FINGERPRINT"
]
```

Replace the placeholder with the real fingerprint before a release build. The
build script rejects any value containing `REPLACE`, `PLACEHOLDER`, `CHANGEME`
or `TODO`, and rejects anything that is not 32 uppercase hex bytes separated by
colons.

### Which fingerprints go in the file

Android compares the installed app's signing certificate with the hosted list.
Play re-signs the uploaded AAB with the **Play App Signing** key, so the
production file must contain that certificate. The upload certificate is
optional and only matters when installing a locally signed build; add it during
internal testing if needed. A debug certificate belongs on a non-production
preview only, never in the production file.

| Fingerprint | Required in production? | Where to get it |
|---|---|---|
| Play App Signing certificate | **Yes** | Play Console → Test and release → Setup → App signing → SHA-256 certificate fingerprint |
| Upload key certificate | Optional; helps locally signed internal builds | `keytool -list -v -keystore <upload.jks> -alias <alias>` |
| Debug certificate | Never | `keytool -list -v -keystore ~/.android/debug.keystore -alias androiddebugkey -storepass android -keypass android` |

The Play Console value is authoritative after the first upload. Do not guess it
from a local keystore. If the app is not yet enrolled in Play App Signing, the
first internal build can use the upload certificate; enroll before production,
add the Play certificate as a second fingerprint, and remove the upload
certificate only after the Play-signed build is the one testers install.

### Add a second fingerprint

Order does not matter. Keep both values while a key rotation is in transition:

```json
"sha256_cert_fingerprints": [
  "AA:BB:...:32_BYTES",
  "11:22:...:32_BYTES"
]
```

Remove the old fingerprint only after every supported install has moved to the
new certificate.

### Verify the deployed file

```bash
curl -sS -D - -o /tmp/assetlinks.json \
  https://fenix-reader.netlify.app/.well-known/assetlinks.json
cat /tmp/assetlinks.json
```

Pass criteria:

- HTTP 200, not an HTML 404 page or a redirect to `/`;
- `content-type: application/json` (Netlify static JSON and the preview server
  both do this; Apache's `.htaccess` exempts `.well-known`);
- the JSON parses and the package id matches the APK;
- at least one non-placeholder fingerprint is present.

Google's checker can also be asked directly:

```bash
curl -sS "https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https://fenix-reader.netlify.app&relation=delegate_permission/common.handle_all_urls"
```

Replace the origin when the final domain is chosen. Verification on the real
deployed host is part of the device smoke in FINAL; this phase only checks the
file and the serving path.

## 7. Signing ownership

| Item | Owner | Rule |
|---|---|---|
| Play Console account | Release manager (human) | No agent credentials |
| Upload key / keystore | Release manager | Generated once, backed up encrypted offline; never committed, never pasted into an issue or CI log |
| App signing key | Google Play App Signing | Google holds it; the release manager controls the upload key and console |
| CI signing | None | CI builds debug/unsigned artifacts; a human signs the release |
| `assetlinks.json` fingerprints | Release manager | Play app signing required; upload optional; debug only on a preview |

Create the upload key once (example; use a real password and back it up):

```bash
mkdir -p "$HOME/keys"
keytool -genkeypair -v \
  -keystore "$HOME/keys/fenixreader-upload.jks" \
  -alias fenixreader \
  -keyalg RSA -keysize 4096 -validity 10000
```

Do not put the keystore inside the repository. `android/.gitignore` blocks
`.jks`, `.keystore`, `keystore.properties`, `local.properties` and build
outputs, and the build script fails if a signing file is already tracked.

If the upload key is lost, use Play Console's upload-key reset. If the app
signing key is lost without Play App Signing, the listing cannot be updated;
that is why Play App Signing is mandatory for this app. Never change the
`applicationId` to work around a key problem.

## 8. Release steps

1. **Freeze the origin.** Confirm the final HTTPS host and replace
   `fenix-reader.netlify.app` in `android/twa-manifest.json` and the
   `assetStatements` string in `android/app/src/main/res/values/strings.xml`.
   Deploy `assetlinks.json` on that host. The build script checks the two hosts
   agree but cannot check what is deployed.
2. **Install the fingerprint.** Put the Play App Signing SHA-256 in
   `public/.well-known/assetlinks.json`, deploy the web change, and verify §6.
   The web deploy is independent of the Android build.
3. **Choose the version.** Bump `package.json` if the web version changed. The
   tag (or the CI run number for a manual release) supplies `versionCode`; a
   local release needs an explicit `--version-code`.
4. **Build.** Push a tag such as `android-v0.1.0-1042` (the workflow uses
   `1042` as `versionCode`), or run the workflow with mode `release` (the run
   number supplies the code). Before the fingerprint exists this step fails by
   design.
5. **Download the artifact.** Fetch `fenixreader-release-<run>-<attempt>` from
   the workflow run and verify the checksum file.
6. **Sign the AAB** with the upload key if CI produced an unsigned one. Passwords
   come from the environment, not the command line history:
   ```bash
   export FENIX_ANDROID_KEYSTORE="$HOME/keys/fenixreader-upload.jks"
   export FENIX_ANDROID_KEYSTORE_PASSWORD='...'
   export FENIX_ANDROID_KEY_ALIAS='fenixreader'
   export FENIX_ANDROID_KEY_PASSWORD='...'

   jarsigner -keystore "$FENIX_ANDROID_KEYSTORE" \
     -storepass:env FENIX_ANDROID_KEYSTORE_PASSWORD \
     -keypass:env FENIX_ANDROID_KEY_PASSWORD \
     -sigalg SHA256withRSA -digestalg SHA-256 \
     android/artifacts/fenixReader-0.1.0-1042-release.aab \
     "$FENIX_ANDROID_KEY_ALIAS"

   jarsigner -verify -verbose -certs \
     android/artifacts/fenixReader-0.1.0-1042-release.aab
   ```
7. **Upload to the internal track.** Play re-signs with the app signing key.
   The signed AAB, not the debug APK, is the store artifact.
8. **Verify asset links and TWA mode on the internal build.** Launch cold with
   network; a verified TWA has no Chrome toolbar. A Custom Tab means the
   fingerprint or package does not match. Do not promote while it falls back.
9. **Promote** internal → closed → production. Use the staged rollout and soak
   gates in `docs/android/decision.md` §5.4 (10% → 50% → 100%, 24–48 h per
   step).

The physical-device checklist itself is deferred to FINAL; this phase does not
claim a device pass.

## 9. Rollback

Play does not support a version downgrade.

- **Web-side defect:** halt the rollout, fix and deploy the web app. TWA users
  receive the fix through the existing service-worker update path without a
  store release.
- **Shell defect:** halt the rollout and ship a higher `versionCode`. Keep the
  previous AAB and the matching web release tag for reference.
- **Broken asset links:** fix `assetlinks.json` and redeploy the web file. This
  needs no Android release; verify with §6 and relaunch the app.
- **Bad fingerprint rollout:** add the correct fingerprint, keep the old one
  until installs settle, then remove it. Do not rotate the app signing key to
  fix a typo.
- **Compromised upload key:** reset the upload key in Play Console, re-sign
  future uploads, and keep the same package and app signing certificate. Rotate
  the asset-links entry only if the app signing certificate itself changes.

Always keep the previous AAB, `build-info.json` and the web release tag.

## 10. Origin change and known blockers

`https://fenix-reader.netlify.app` is a **placeholder**, not a confirmed
production origin. Before the first store upload, settle the final HTTPS host
and update:

| File | Field |
|---|---|
| `android/twa-manifest.json` | `host`, `iconUrl`, `maskableIconUrl`, `webManifestUrl`, `fullScopeUrl` |
| `android/app/src/main/res/values/strings.xml` | `assetStatements` site |
| deployed `/.well-known/assetlinks.json` | hosted on the new origin |
| Plan 9 OAuth settings | redirect URLs (outside this phase) |
| Phase 4 store listing | privacy/support URLs (outside this phase) |

The start URL stays `/library` and the scope stays `/`; the reader routes are
unchanged. Existing installs keep the old host until they receive an app
update, so finalize the origin **before** the first production upload.

Known blockers for a real release:

- **Origin:** placeholder only; deployed `/library`, the service worker and
  `manifest.webmanifest` must be confirmed on the final host.
- **Fingerprint:** `assetlinks.json` contains the placeholder; the Play App
  Signing SHA-256 must be added from Play Console after the first upload.
- **No build evidence:** this phase ran no Gradle build and no device test.

## 11. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `Gradle executable "gradle" not found` | Install Gradle 8.11.1 or set `GRADLE_BIN` |
| `Android SDK not found` | Set `ANDROID_HOME`/`ANDROID_SDK_ROOT` or `android/local.properties` |
| AGP complains about API 36 | Install `platforms;android-36` and accept licences |
| Release build says assetlinks still placeholder | Replace the fingerprint from Play Console; do not use `--debug` for a release |
| App opens with a Chrome toolbar | Fingerprint/package mismatch, or a debug-signed build; verify §6 and install the Play-signed build |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | The installed app was signed with a different key or has a higher versionCode; uninstall the debug/store build before installing the other one |
| `assetlinks.json` returns HTML | The host is serving the SPA fallback; deploy the file at the real `/.well-known/` path and check `content-type` |
| Tag workflow red before first upload | Expected: CI enforces the fingerprint gate; finish §6 and rerun |
