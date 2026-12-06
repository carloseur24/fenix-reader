# fenixReader

An installable, offline-first EPUB and PDF reader with four study surfaces —
**Ask, Notes, Bookmarks, Listen**. Import a book from the device, read it
paginated, keep your exact place across reloads, link notes and bookmarks
freely, and run a browser-local study agent with your own API key (BYOK).

Everything lives in the browser: books, progress, bookmarks, notes, chat and
agent tasks are stored in IndexedDB; provider keys are encrypted at rest with
WebCrypto. There is no server, no account and no sync. The agent plans tasks,
keeps step context isolated, and resumes after a reload; it does not run after
the tab is closed.

This directory is an Astro 5 + React + TypeScript app with a static build. The
shelf, reader, appearance panel, PDF engine, study workspace and player are
implemented; [`docs/reference/reading-room.md`](docs/reference/reading-room.md)
is the app-wide reference, with
[`study-workspace.md`](docs/reference/study-workspace.md) and
[`agent-harness.md`](docs/reference/agent-harness.md) for the new surfaces.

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
pnpm dev                       # http://127.0.0.1:4321
pnpm dev:phone                 # 0.0.0.0:4321 for a phone on the LAN (see warning)
pnpm dev:phone -- 192.168.1.24 # narrow the bind to one LAN address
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

## Reader URLs (static hosting)

Books are created in the visitor's browser, so `/read/<id>` cannot be
prerendered. One shell is built at `/read/offline`, and the static host serves it
for every `/read/<id>`. The id is read from `window.location.pathname` by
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
  file, absolute local path or e2e hook survives into the bundle.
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
    epub/         epub.js reader
    appearance/   fonts, themes, size
    chat/         Ask agent workspace, task cards, context picker
    pdf/          pdfjs reader
    artifacts/    Bookmarks and Notes surfaces, composer, links
    player/       TTS Listen and the separate music bar
  layouts/        AppShell (chrome + rail + bottom sheet)
  lib/
    contracts/    FROZEN types, THEMES, FONTS, stubs
    db/           IndexedDB v2: schema, openDb, typed helpers, tasks
    agent/        task model, planner, runner, store, eight skills
    artifacts/    bookmark/note persistence and link helpers
    storage/      library, cascade, per-book write lock
    navigation.ts resolve the book id from the URL
  pages/          index (shelf), read/[id] (reader + four-view rail), 404
  styles/         tokens.css (3 themes), global.css
```

The contracts in `src/lib/contracts/index.ts` are frozen, and the schema is at
v2. New stores or indexes require a `DB_VERSION` bump and an
`if (oldVersion < N)` block; additive optional fields are contract bumps, not
migrations. The rail is one slot with four first-class views; the view/focus
state lives in `src/components/chrome/rail-store.ts`.

- `src/pages/index.astro` and `src/pages/read/[id].astro` mount every island
  once.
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

## Deploy

`netlify.toml`, `public/_headers` and `public/_redirects` are ready for a static
host. See [`docs/deploy-netlify.md`](docs/deploy-netlify.md) for the Netlify
setup, verification commands and the Cloudflare Pages equivalent. The default
build needs no environment variables and no server.

Licensing is in [`LICENSE`](LICENSE), [`NOTICE`](NOTICE) and
[`LICENSING.md`](LICENSING.md) (AGPL-3.0-or-later with a commercial option).
