# fenixReader

The public page is bilingual: `/` in English, `/es/` in Spanish. The shelf is
at `/library`; the app is an installable, offline-first EPUB and PDF reader with
four study surfaces — **Ask, Notes, Bookmarks, Listen**. Import an EPUB, a PDF
or a Markdown file from the device; Markdown is converted to a normal EPUB on
import. Read paginated, keep your exact place across reloads, link notes and
bookmarks freely, and run a browser-local study agent with your own API key
(BYOK). You can also translate a book you own, chapter by chapter, into a
private derived EPUB that stays in the browser.

Everything lives in the browser: books, progress, bookmarks, notes, chat and
agent tasks are stored in IndexedDB; provider keys are encrypted at rest with
WebCrypto. By default there is no server, no account and no sync. Optional
Supabase accounts (below) add identity, a plan and hosted-AI quotas, not book or
note sync. The agent plans tasks, keeps step context isolated, and resumes after
a reload; it does not run after the tab is closed.

This directory is an Astro 5 + React + TypeScript app with a static build. The
landing, shelf, reader, appearance panel, PDF engine, study workspace and player
are implemented; [`docs/reference/reading-room.md`](docs/reference/reading-room.md)
is the app-wide reference, with
[`landing.md`](docs/reference/landing.md) for the public page, plan catalog and
`/library` route, and
[`study-workspace.md`](docs/reference/study-workspace.md) and
[`agent-harness.md`](docs/reference/agent-harness.md) for the new surfaces.

Markdown (`.md`, `.markdown`) goes through a browser-local converter in
`src/lib/markdown/core/`: the file becomes an ordinary EPUB on the shelf, so
pagination, resume, appearance, notes and the study rail work unchanged. The
resulting reader contract is
[`docs/reference/reader-core.md`](docs/reference/reader-core.md).

## AI modes

Chat runs in one of two modes, picked at build time by `PUBLIC_AI_MODE`:

| Mode | Chat readiness | Where the key lives |
| --- | --- | --- |
| `byok` (default) | The reader adds a provider key in Settings | Encrypted in the reader's browser |
| `hosted` | Ready with no setup; no BYOK controls | Server-only env on the instance, never in the bundle |

The translation studio uses the same mode and transport: hosted builds send
`mode: 'translate'` to `/api/ai`, and BYOK builds use the reader's encrypted key.

**Self-hosting:** the default `byok` build stays a static PWA with no server
secret. To ship a provider and model preconfigured, set
`PUBLIC_BYOK_PROVIDER`, `PUBLIC_BYOK_MODEL` and optionally
`PUBLIC_BYOK_BASE_URL`; the reader still brings their own key. `hosted` is for
the fenix deployment, where a Netlify Function at `/api/ai` holds the key. See
[`.env.example`](.env.example) for the public-vs-server split, and
[`docs/reference/ai-runtime.md`](docs/reference/ai-runtime.md) for the gateway
contract, limits and local `dev:netlify` workflow. The hosted provider and
budget runbook is [`docs/ops/ai-budget.md`](docs/ops/ai-budget.md).

## Translation studio

The shelf and reader offer **Translate this book…**. The studio reads a book the
reader already imported (EPUB, PDF text layer or Markdown-derived EPUB), samples
its opening for a style bible and glossary, and translates chapter by chapter in
bounded batches. The result is a separate, private EPUB on the shelf with 1:1
paragraph alignment stored alongside it; the source book is untouched.

The boundary is BYOB and personal use: no public translated catalog, no server
copy, no share/export path. A legal notice appears before Start and the EPUB
carries a "machine translation · private copy" colophon. PDF is page-based and
v1 does not copy images or layout. The pre-flight estimate caps one book at $3
by default (`TRANSLATION_MAX_COST_USD`, or the `PUBLIC_*` alias a static client
can read, changes it).

Pro gating is a placeholder: a dev build unlocks the whole book, a production
build translates the first chapter as a labelled sample and points at Pro. The
data model, batch/alignment contract, timeout/repair/resume behaviour, derived
EPUB limits and deferred tests are in
[`docs/reference/translation-studio.md`](docs/reference/translation-studio.md).

## Accounts (optional)

Accounts use Supabase Auth (Google OAuth plus an email magic-link fallback).
Auth is off by default: with either `PUBLIC_SUPABASE_URL` or
`PUBLIC_SUPABASE_ANON_KEY` missing, the header renders no account control,
nothing is stored and no auth request is made. Reading, notes, bookmarks and
import never require an account, and `/library` and `/read/*` have no route
guard. In a hosted build, Ask asks for sign-in only when the reader tries to
send a question.

Set `PUBLIC_SUPABASE_URL` (for example `https://<project-ref>.supabase.co`) and
`PUBLIC_SUPABASE_ANON_KEY` at build time. The anon key is public by design and
every table it reaches is protected by RLS. **Never** put a `service_role` key
in a `PUBLIC_*` variable; it bypasses RLS and is a server-only secret.

1. Apply `supabase/migrations/20261209000000_accounts_foundation.sql` with
   `supabase db push` or the project's SQL editor. It creates `profiles`, the
   `auth.users` insert trigger, user-only RLS and the account-deletion request
   table/function. No service key runs in the browser.
2. In Supabase **Authentication → URL Configuration**, set the Site URL and
   allow the app origins:
   - Development: `http://localhost:4321` and `http://localhost:4321/**`.
   - Production: `https://<domain>` and `https://<domain>/**` (or narrow the
     allowlist to `/library` and `/read/**`).
3. In the Google Cloud OAuth client, add the Supabase callback
   `https://<project-ref>.supabase.co/auth/v1/callback` as an authorized
   redirect URI, then enable Google (and Email) under Supabase Auth providers.
   Keep the default magic-link template (or include `{{ .ConfirmationURL }}`)
   so the email carries the return URL.

The sheet returns to the reader's current path and query, so
`/read/<id>?page=2` comes back to the same book and page. See
[`.env.example`](.env.example) for the public-vs-server split.

**Plans and quotas.** The same optional project holds the plan catalog and
usage counters. **Brasa** is free with 20 Ask questions, 30 quick actions and
one translation sample chapter per UTC day; **Llama** ($15/month) and **Fénix**
($150/year) raise that to 1,000 / 2,000 / 300. Entitlement comes from the
`get_entitlement` RPC and each AI call reserves a unit through `consume_quota`;
the browser never supplies a plan, limit or price. A missing config, failed
read, timeout or malformed reply stays on Brasa. Reading, notes, bookmarks,
highlights, Listen, compare and import/export never consume quota. Contract,
RLS and the full gating matrix:
[`docs/reference/accounts-billing.md`](docs/reference/accounts-billing.md).

**Manual payment, not a card checkout.** Llama and Fénix are paid by Tropipay
pay link, Binance Pay, Zinli, PayPal or Zelle/US account. The reader submits the
reference in the upgrade sheet, which inserts a **pending** `payment_requests`
row; the operator reviews it in Supabase and approval writes the
`subscriptions` entitlement. There is no merchant of record, no automatic charge
and no auto-renewal. The Android TWA is reader-only and hides every purchase
surface; Play Billing is a flagged client only until Play Console products and
server verification exist. Setup and enforcement:
[`docs/ops/billing-setup.md`](docs/ops/billing-setup.md),
[`docs/ops/billing.md`](docs/ops/billing.md) and
[`docs/ops/production-checklist.md`](docs/ops/production-checklist.md). Public
privacy, terms and support pages: `/privacy`, `/terms` and `/support`.

For hosted Ask, the gateway verifies the reader's Supabase access token and
calls `consume_quota` before the upstream. Set `SUPABASE_URL` /
`SUPABASE_ANON_KEY` in the Netlify **Functions** scope (it falls back to the
`PUBLIC_*` pair). On production Netlify contexts `AI_REQUIRE_AUTH` defaults on;
`AI_DEV_TOKEN` is local-only and must never be set on the site.

## Package manager

**pnpm** is the primary local manager, pinned in `packageManager` as
`pnpm@10.33.2`. The commands below use it.

CI still runs `npm ci` against the committed `package-lock.json`. That lockfile
stays in the repository: do not generate a competing `pnpm-lock.yaml` or mix
lockfiles. A full pnpm lockfile and CI migration is a separate decision. Until
then, install or change dependencies with npm, and use pnpm to run scripts.

Bun may be installed on a development machine, but its resolver can hang on
hosts whose IPv6 route to `registry.npmjs.org` is black-holed; npm's Happy
Eyeballs falls back to IPv4.

## Commands

```bash
# from the repository root
npm install                    # first setup / dependency changes (see above)
pnpm dev                       # http://127.0.0.1:4321 (BYOK)
pnpm dev:phone                 # 0.0.0.0:4321 for a phone on the LAN (see warning)
pnpm dev:phone -- 192.168.1.24 # narrow the bind to one LAN address
pnpm dev:netlify               # Netlify Dev: Astro + /api/* functions (hosted AI)
pnpm build                     # clean dist/ and build the static output
pnpm preview                   # serve dist/ on 127.0.0.1:4321
pnpm preview -- --host 0.0.0.0 # explicit LAN bind (see warning below)
pnpm test                      # Vitest unit suite
pnpm run test:e2e              # Playwright against a PUBLIC_E2E=true build
pnpm run test:e2e:security     # Playwright against the production build
```

The npm equivalents (`npm run build`, `npm run preview`) execute the same
scripts; CI is the one place that must use npm (`npm ci`).

`pnpm build` deletes `dist/` first. The production build must not contain the
Playwright hooks: `pnpm run test:e2e` sets `PUBLIC_E2E=true` and builds a test
artifact, while `pnpm run test:e2e:security` and CI build without it and assert
the bundle has no `__rrReader` / `__rrIngest`.

### Open it on a phone

`pnpm dev:phone` starts the dev server on `0.0.0.0:4321` so a phone on the same
Wi-Fi can reach it. It warns before it starts: binding `0.0.0.0` exposes the
server to every device on the LAN. `server.fs.deny` still blocks `package.json`,
the lockfile, `plans/`, `docs/`, `tests/`, `proxy/`, `.env*` and `.git/`, but do
not treat a LAN dev server as a hardened origin.

Narrow the bind to one interface with an explicit host:

```bash
hostname -I                    # Linux: take the LAN address, e.g. 192.168.1.24
pnpm dev:phone -- 192.168.1.24
```

Prefer an **HTTPS tunnel** for untrusted networks. It gives the phone a secure
context (required by service workers and the install prompt) without exposing
the dev server to every device on the network:

```bash
pnpm dev -- --host 127.0.0.1
cloudflared tunnel --url http://127.0.0.1:4321   # or: ngrok http 4321
```

Open the tunnel's `https://…` URL on the phone. To install it, use the browser
menu → **Add to Home Screen** (iOS Safari: Share → Add to Home Screen). A plain
LAN IP is not a secure context, so offline installation will not be offered.

### Android app

The Android app is a **Trusted Web Activity** shell over the deployed PWA: it
opens `/library` in Chrome and reuses the same service worker, IndexedDB
library, speech engines and sign-in. `android/` holds the shell,
`scripts/build-android.mjs` builds debug/release artifacts, and
`.github/workflows/android.yml` is independent of the web deploy. A release
needs the final HTTPS origin and the Play App Signing fingerprint in
`public/.well-known/assetlinks.json`; both are placeholders today. See
[`docs/reference/android.md`](docs/reference/android.md) for the decision,
share/open behavior, Play policy guard, store readiness and blockers.

## Offline-first

- The service worker precaches the app shell, the pages, the styles and every
  self-hosted `.woff2` file (`@vite-pwa/astro`, `registerType: 'prompt'`).
- **Updates are explicit.** A new build waits behind an "Update now" banner
  (`src/pwa.ts`); the worker never calls `skipWaiting()` to replace the shell
  under an open book. `sw.js` is served `Cache-Control: no-cache`.
- Books, progress and artifacts never leave IndexedDB. A reload with the network
  offline still restores the open book at the same CFI.
- Fonts are self-hosted in Phase 4. A reader that needs the Google CDN to
  typeset is not offline.
- `navigateFallback` is `/read/offline/index.html`: a reader navigation that is
  not in the precache boots the same static shell. `/api/` (and any future
  dynamic path) stays in `navigateFallbackDenylist` and is never answered with
  the shell.

## Routes (static hosting)

| Route | What it serves |
|---|---|
| `/` | English landing page; `/es/` is the Spanish copy. Static marketing, no app state. |
| `/library` | The shelf. This is the PWA `start_url` and the target of every in-app library link. |
| `/read/<id>` | The reader. The static host serves the one `/read/offline` shell for every book id. |

Books are created in the visitor's browser, so `/read/<id>` cannot be
prerendered. The id is read from `window.location.pathname` by
`src/lib/navigation.ts` — never from Astro route params.

Already shipped for the common hosts:

- `public/_redirects` — Netlify and Cloudflare Pages.
- `public/.htaccess` — Apache/cPanel (copied to `dist/` by Vite).
- `astro.config.mjs` dev middleware — `astro dev` matches production.

For another host, rewrite `/read/*` to `/read/offline/index.html` with status
200. **`astro preview` and `npx astro preview` are unsupported**: they serve
`dist/` without the `/read/*` rewrite or the security headers, and the repo
deliberately has no `astro` passthrough script. Use `pnpm preview` for a
production-faithful local preview. `pnpm preview:astro` is an alias for the
same hardened server, so no documented command bypasses it.

## Build, preview and CI

- `pnpm preview` mirrors production: the `/read/*` rewrite, the same security
  headers, GET/HEAD only, bounded URL length, and 400 on malformed escapes.
  Dotfiles and symlinks are refused, so `.htaccess`, `.env` and `.git/` can never
  be fetched; `/.well-known/` is the one exception, for ACME. `_headers` and
  `_redirects` stay public on purpose: static hosts read them. `/read/offlineX`
  is treated as an ordinary book id, exactly like the `.htaccess` rewrite.
- `pnpm build` starts from an empty `dist/`. A build hook removes Astro's
  unreachable page-SSR chunks, copied fixtures and the dangling
  `pdf.worker.mjs.map` reference, then fails the build if a source map, dotenv
  file, absolute local path, e2e hook or the configured `AI_API_KEY` value
  survives into the bundle. The key value is never logged.
- `.github/workflows/ci.yml` runs `npm ci`, the production dependency audit,
  `npm test`, `npm run test:security`, `npx tsc --noEmit`, `npm run build` and
  the security platform e2e. Dependabot (`.github/dependabot.yml`) opens
  grouped, weekly dependency PRs.

## Security

The default build is a static, no-account origin: books, notes, chat and
encrypted BYOK keys stay in the browser. The threat model, CSP/header set, key
lifecycle, prompt trust boundary, parser limits and accepted residuals are
documented in [`docs/reference/security.md`](docs/reference/security.md).

The optional proxy in `proxy/` is **not part of the default build**. It is a
copy-in escape hatch for CORS-hostile providers and must stay loopback-only
unless a token and HTTPS front end are configured (see `proxy/README.md`).
Re-verify with `pnpm test`, `pnpm run test:security`, `pnpm build`,
`npx tsc --noEmit`, `pnpm audit --omit=dev` and
`pnpm run test:e2e:security`.

## Layout

```
src/
  components/
    chrome/       four-view rail store (ask/notes/bookmarks/listen)
    study/        StudyRail, StudyShell, StudyNav, view boundary
    library/      shelf, ingest, cover studio
    landing/      public page, hero demo, feature stories, plans
    epub/         epub.js reader
    appearance/   fonts, themes, size
    chat/         Ask agent workspace, task cards, context picker
    auth/         sign-in sheet, account menu, shell provider
    pdf/          pdfjs reader
    artifacts/    Bookmarks and Notes surfaces, composer, links
    player/       TTS Listen and the separate music bar
    translation/  private BYOB translation studio dialog
  layouts/        AppShell (chrome + rail + bottom sheet)
  lib/
    contracts/    FROZEN types, THEMES, FONTS, stubs
    db/           IndexedDB v4: schema, openDb, typed helpers, translation stores
    markdown/     browser-local Markdown → EPUB 3 converter
    agent/        task model, planner, runner, store, eight skills
    artifacts/    bookmark/note persistence and link helpers
    storage/      library, cascade, per-book write lock
    plans/        pure plan catalog: prices, limits and CTA targets
    auth/         Supabase client, session store, sign-in actions
    translation/  job/chapter store, extraction, batches, style, derived EPUB
    navigation.ts resolve the book id from the URL
  pages/          index (landing), es/index (Spanish landing),
                  library (shelf), read/[id] (reader + four-view rail), 404
  styles/         tokens.css (3 themes), global.css
```

The contracts in `src/lib/contracts/index.ts` are frozen, and the schema is at
v4. New stores or indexes require a `DB_VERSION` bump and an
`if (oldVersion < N)` block; additive optional fields are contract bumps, not
migrations. The rail is one slot with four first-class views; the view/focus
state lives in `src/components/chrome/rail-store.ts`.

- `src/pages/index.astro` (landing), `src/pages/library.astro` (shelf) and
  `src/pages/read/[id].astro` mount every island once.
- `/read/<id>` also mounts the PDF reader, so **both** reader islands receive
  `bookId` and must return `null` unless the stored `book.kind` is theirs.
- Get the real id with `resolveBookId(bookId)` from `src/lib/navigation.ts`.
  `Astro.params` is only the build-time shell (`offline`).
- Study views must not add a page-level scroll; `StudyShell` owns the only one.

## Icons

The PNGs under `public/icons/` are committed production assets: real
192/512/maskable/apple-touch files. They are generated without any image
dependency; the original placeholder generator is retired under
`scripts/make-icons.placeholders.mjs.retired`. Replace the files directly, or
restore and adapt that script, if the brand changes.

## Legal

- [Legal documents index](docs/legal/README.md)
- [Privacy policy](docs/legal/privacy.md) — published at `/privacy` (Version 0.1, counsel review pending)
- [Terms of use](docs/legal/terms.md) — published at `/terms` (Version 0.1, counsel review pending)
- [Support page](src/pages/support.astro) — published at `/support`; the operator runbook is [`docs/ops/billing.md`](docs/ops/billing.md)

The legal pages are rendered at build time from `docs/legal/*.md`. Operator
identity is public build config (`PUBLIC_LEGAL_OPERATOR_*`); a missing value
leaves the bracketed placeholder visible. These documents are not legal advice,
and no counsel review has been recorded.

## Deploy

`netlify.toml`, `public/_headers` and `public/_redirects` are ready for a static
host. See [`docs/deploy-netlify.md`](docs/deploy-netlify.md) for the Netlify
setup, verification commands and the Cloudflare Pages equivalent. The default
build needs no environment variables and no server. On a custom domain, set
`PUBLIC_SITE_URL` at build time so the landing's canonical, `hreflang` and Open
Graph URLs use that origin; without it they fall back to
`https://fenix-reader.netlify.app`. The Android shell is a separate release:
`.github/workflows/android.yml` never deploys Netlify and cannot block the web
deploy. Its origin, asset links, signing and store steps are in
[`docs/reference/android.md`](docs/reference/android.md).

The hosted AI variant keeps the same static artifact and adds the
`netlify/functions/ai.ts` gateway. Set `PUBLIC_AI_MODE=hosted`,
`PUBLIC_AI_PROVIDER_LABEL` and `PUBLIC_AI_MODEL` at build time, and the
server-only `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL`, `AI_ALLOWED_HOSTS` and
budget variables in the Netlify **Functions** scope. Keep the key out of
`[build.environment]` and never use a `PUBLIC_*` value: the build does not need
the secret, and a `PUBLIC_*` value ships to the browser. Setup and the provider
runbook are in
[`docs/reference/ai-runtime.md`](docs/reference/ai-runtime.md) and
[`docs/ops/ai-budget.md`](docs/ops/ai-budget.md).

Licensing is in [`LICENSE`](LICENSE), [`NOTICE`](NOTICE) and
[`LICENSING.md`](LICENSING.md) (AGPL-3.0-or-later with a commercial option).
