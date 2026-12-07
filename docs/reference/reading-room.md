# fenixReader

An installable Astro 5 + React static PWA: a shelf, a paginated EPUB/PDF reader,
and a right rail with four study surfaces — **Ask, Notes, Bookmarks, Listen**.
Notes and bookmarks are separate but linkable; Ask is a browser-local study
agent with persisted tasks. There is no server, account, sync or telemetry.
Books, progress, artifacts, chat and agent tasks live in IndexedDB; provider
keys are encrypted at rest with WebCrypto. After the first load the app shell
and the open book work offline.

**Boundaries:** EPUB 3/2 reflowable, fixed-layout PDF, BYOK agent. No DRM,
fixed-layout EPUB, cross-page text highlights, sharing, server library, audio
recording, file transcription or true background execution after the tab closes.

**Study workspace and agent:** see [`study-workspace.md`](./study-workspace.md)
and [`agent-harness.md`](./agent-harness.md) for the surface, relationship and
harness contracts. **Reader chrome parity** (what both readers share, what is
format-specific, and where a new feature goes) is in
[`reader-parity.md`](./reader-parity.md). **Security** controls, residual risks
and the deploy checklist are in [`security.md`](./security.md). This file
remains the app-wide reference.

## What it guarantees

These are behaviours, not feature names. Each row is enforced by code and
covered by the tests in [Tests](#tests).

| Promise | Behaviour | Where |
|---|---|---|
| **Exact resume (EPUB)** | A reload returns to the same CFI; the first paint is the stored page, not page one followed by a jump. A rejected CFI falls back to the start without blanking the reader. | `src/components/epub/EpubReader.tsx`, `src/lib/epub/location.ts` |
| **Exact resume (PDF)** | Opening page 7 and reloading returns to page 7. Page plus scroll ratio use the same debounce/flush rule. | `src/components/pdf/PdfReader.tsx`, `src/lib/pdf/progress.ts` |
| **Appearance survives** | 5 self-hosted fonts (Literata, Source Serif 4, Lora, Merriweather, Inter), 3 themes (paper, sepia, night), 16–40 px size, 50–400 % reading zoom shared with the PDF toolbar, 1.4–1.9 line height, margins and opt-in justify. A reload applies identical computed values. | `src/lib/appearance/`, `src/lib/reader/zoom.ts`, `src/components/appearance/AppearancePanel.tsx` |
| **Artifacts re-find their page** | A bookmark or note created before a reload still jumps to the same text after an appearance change; it stores CFI, chapter label, excerpt and timestamps. PDF artifacts use page numbers. | `src/lib/artifacts/`, `src/components/artifacts/BookmarksPanel.tsx`, `NotesPanel.tsx` |
| **Notes and bookmarks link freely** | A note can reference 0–32 bookmarks; a bookmark can carry many notes. The relation is stored on the note and derived in reverse. A note copies its own anchor, so deleting a bookmark never breaks it; missing refs render as Unavailable and are omitted from prompts. | `src/lib/artifacts/links.ts`, `src/lib/artifacts/store.ts` |
| **No plaintext key** | A provider key is encrypted with AES-GCM under a non-extractable device key in the `crypto` store. The UI shows only `sk-…abcd`; no key is written to `localStorage`. | `src/lib/byok/keys.ts`, `src/lib/byok/storage.ts` |
| **Offline after first load** | The service worker precaches the shell, pages, styles, fonts and the pdf.js worker. A reload with the network off renders the shell and the open book. | `astro.config.mjs`, `src/pwa.ts` |
| **Grounded study answers** | Answers use the book first and cite `[ch N · §Title]`; outside knowledge is marked, and "not in this book" is a valid answer. The agent planner selects one to eight skills; there is no user-facing study mode. | `src/lib/agent/`, `src/components/chat/AskPanel.tsx` |
| **Agent tasks resume** | A planning/running/paused task is persisted with its plan and step summaries. It resumes on the next page load (24 h automatic window); a paused task's manual Continue calls `run(taskId)` regardless of age. Proposed notes are never auto-saved. | `src/lib/agent/runner.ts`, `store.ts` |
| **Voice notes are text-only** | Browser dictation produces editable transcript text (`source: 'voice'`); no audio is recorded, stored or uploaded. | `src/lib/voice/`, `src/components/artifacts/voice/DictationControls.tsx` |
| **Delete means delete** | Deleting a book removes its progress, bookmarks, notes, chunks, thread, messages, tasks and per-book settings; other books are untouched. | `src/lib/storage/delete-book.ts`, `src/lib/storage/book-lock.ts` |
| **Music and Listen coexist** | A looping playlist from `public/music/tracks.json` ducks to 25 % while the composer is focused or TTS speaks. Listen is TTS-only and reads the current chapter with `speechSynthesis`; the music bar is a separate desktop surface. An empty manifest still renders the bar with an empty-state message, so the feature stays discoverable. | `src/components/player/`, `src/lib/tts/` |

## Module map

| Path | Responsibility |
|---|---|
| `src/lib/contracts/index.ts` | Frozen cross-phase types plus `FONTS`, `THEMES`, `DEFAULT_APPEARANCE`, `DEFAULT_THEME`, `THEME_STORAGE_KEY`. Must stay import-safe during `astro build` (no `window` at module scope). |
| `src/lib/db/schema.ts` | IndexedDB version 2: the 10 stores (including `tasks`) and their indexes. `src/lib/db/index.ts` is the single `openDb()` plus typed `get/put/del/all` helpers. |
| `src/lib/epub/` | `src/lib/epub/ingest.ts` parses container/OPF/nav/NCX, hashes for dedupe and rejects zip bombs before epub.js sees the file; `src/lib/epub/location.ts` owns progress, the locations cache and deep links; `src/lib/epub/fonts.ts` injects the iframe shell, palette and font wait. |
| `src/lib/appearance/` | Appearance defaults, per-book/global persistence, theme switching, the `ReaderHandle` bridge and the `useAppearance` hook. |
| `src/lib/reader/zoom.ts` | The shared zoom ladder (50–400 %) used by both EPUB text zoom and the PDF page toolbar, so both readers offer the same percentages. |
| `src/lib/byok/` | Provider registry (OpenAI, Anthropic, Google, DeepSeek, OpenRouter, Ollama, custom OpenAI-compatible), AES-GCM key storage, model discovery, one SSE client for three wire formats, typed errors, prompts and threads. |
| `src/lib/study/` | ~900-word chunks with 120-word overlap, BM25 retrieval with guaranteed slots (current chapter, outline), a budgeted `assembleContext`, citation parsing, and the selected-artifact digest used by the agent. The old mode prompts remain only as fallback text. |
| `src/lib/agent/` | The browser-local harness: `AgentTask`/`AgentStep`, eight skills, planner, isolated `StepContext`, persistent task store and the singleton runner with resume/cancel/retry and the per-book write lock. |
| `src/lib/artifacts/` | Bookmark/note persistence, many-to-many link helpers, auto labels, search, guards and the artifact bridge. |
| `src/lib/voice/` | `SpeechRecognition` wrapper, `useDictation`, terminal-error mapping, transcript joining and language settings. |
| `src/lib/tts/` | Sentence splitting, the `speechSynthesis` queue with pause/resume, voice filtering and language choice. |
| `src/lib/storage/` | Library import/dedupe, the delete cascade, the per-book async lock, `navigator.storage.estimate()`/`persist()` and ids/errors. |
| `src/lib/navigation.ts` | Resolves the runtime book id from `window.location.pathname` (the static shell is always built as `offline`). |
| `src/lib/pdf/` | pdf.js document loading, page/scroll progress and error sentences. |
| `src/components/chrome/` | The rail view store (`ask`/`notes`/`bookmarks`/`listen`), transient cross-surface focus, and the book scope kept for reader/shelf compatibility. |
| `src/components/library/` | Shelf, continue-reading hero, cover object URLs, empty state and storage panel. |
| `src/components/epub/` | `Reader`/`EpubReader`, loading/error state, reader context and CSS. The Contents drawer moved to `src/components/reader/`. |
| `src/components/reader/` | Shared reader chrome: `ReaderBar`, `ReaderPageNav`, `ReaderTocDrawer`, `ReaderNotice`, `ReaderLiveRegion`, `ReadingScale` and their CSS. See [`reader-parity.md`](./reader-parity.md). |
| `src/lib/reader/` | Cross-format reader rules: flow/direction/spread prefs, the 50–400 % zoom ladder, gesture/shortcut rules, edge-tap gesture, and the shared contents entry shape. |
| `src/components/appearance/` | Font previews, size/zoom/line-height/margin/justify controls and theme swatches. |
| `src/components/study/` | `StudyRail`, `StudyShell`, the four-tab `StudyNav`, the per-view error boundary and the view map. The shell owns the only scroll region. |
| `src/components/chat/` | Ask surface, `useAgent`, task/plan/step cards, context chips and picker, composer, message list/bubble, markdown and the provider settings sheet. No mode bar or bridge verbs. |
| `src/components/chat/bridge/` | The remaining answer helpers (markers, grounding, save-answer, events) and the legacy controller types. `BridgeVerbs` was deleted; the agent skills replaced the explicit verbs. |
| `src/components/chat/study/` | Citation chips used by message/task bubbles. The mode bar, study dock and suggestion list were deleted. |
| `src/components/pdf/` | pdf.js canvas reader, zoom/rotate, page counter, PDF messages and icons. |
| `src/components/artifacts/` | Separate `BookmarksPanel` (rows, linked notes, quick note, PDF page guard) and `NotesPanel` (cards, composer, bookmark picker, filters). The old tabbed `ArtifactsPanel` was deleted. |
| `src/components/artifacts/voice/` | Dictation controls: mic, interim text, elapsed time, error sentence and the privacy line. |
| `src/components/player/` | TTS-only Listen pane, a separate music bar (`use-music`), `use-speech`; ducks music to 25 % while TTS speaks or the composer is focused and wires `navigator.mediaSession`. |
| `src/pages/` | `src/pages/index.astro` mounts the shelf; `src/pages/read/[id].astro` builds the one shell at `/read/offline`; `src/pages/404.astro` is the not-on-the-shelf page. |
| `src/layouts/AppShell.astro` | Chrome, rail, mobile bottom sheet, PWA registration and the no-flash theme script. |
| `src/styles/` | `src/styles/tokens.css` (three theme blocks) and `src/styles/global.css`. |
| `proxy/` | `proxy/chat-stream.ts` + `proxy/README.md`: an optional same-origin streaming handler for CORS-hostile providers. Not part of the static build. |
| `scripts/preview.mjs` | Static preview server that applies the `/read/<id>` → `/read/offline/index.html` rewrite. |

## Frozen contracts and why

`src/lib/contracts/index.ts` and `src/lib/db/schema.ts`
were written once, before the parallel phases, so every phase could code against
the same shapes without redefining types or racing on the database.

**Contract types:** `Appearance`, `BookRecord`, `Progress`, `Bookmark`, `Note`,
`ChatMessage`, `ReaderLocation`, `ReaderHandle`, `DictationState`.

`Note` carries optional `bookmarkIds` (many-to-many links, cap 32),
`source: 'typed' | 'voice' | 'chat'`, and optional `taskId`/`proposalId`
provenance for notes saved from an Ask proposal. `ChatMessage` carries optional
`taskId`; `refs` may hold `bm_…`/`note_…` ids. All additions are optional, so
rows written before the fields existed still load.

**Database v2, 10 stores:**

| Store | Key / indexes |
|---|---|
| `books` | key `id`; indexes `updatedAt`, `hash` |
| `progress` | key `bookId` |
| `bookmarks` | key `id`; index `bookId` |
| `notes` | key `id`; index `bookId` |
| `threads` | key `id` |
| `messages` | key `id`; index `threadId` |
| `chunks` | key `[bookId, index]`; index `bookId` |
| `settings` | key `key` (`appearance`, `appearance:<bookId>`, `dictationLang`, `locations:<bookId>`, provider prefs) |
| `crypto` | key `id` (the non-extractable device key) |
| `tasks` | key `id`; indexes `bookId`, `updatedAt` (agent tasks, added at v2) |

Rules for the next change:

- Renaming a persisted field, changing its type, or making a required field
  optional is a **contract bump**: update the contract, every producer and
  consumer, and the database version if the stored shape changes.
- Adding a field to a persisted record is a contract bump, **not** a migration,
  only if readers tolerate its absence. Adding a store or index is a migration:
  bump `DB_VERSION` in `src/lib/db/schema.ts` and add an
  `if (oldVersion < N)` block inside the existing `if (oldVersion < 1)` guard.
  The v2 `tasks` store is the current example; a v1 visitor upgrades with every
  existing row intact.
- `contracts/index.ts` may not touch `window`, `document` or `indexedDB` at
  module scope; `astro build` imports it during static rendering.

Known v2 gaps: `BookRecord` has no `language`, `Appearance` has no theme field
(theme is chrome-wide, stored under `rr:theme` in `localStorage`), and
`ReaderHandle` has no annotations API.

## Commands

npm is the pinned package manager (`package-lock.json`). Run from the project root.

| Command | What it does |
|---|---|
| `npm install` | First setup and after dependency changes. Do not mix lockfiles with Bun. |
| `npm run build` | Astro static build plus PWA precache into `dist/`. |
| `npm run dev` | Dev server at `http://localhost:4321`, with the `/read/<id>` shell rewrite. |
| `npm run dev:phone` | Dev server on `0.0.0.0:4321` for a phone on the same Wi-Fi. HTTPS or `localhost` is required for the service worker and microphone. |
| `npm run preview` | Serves `dist/` on `0.0.0.0:4321` via `scripts/preview.mjs`, applying the `/read/<id>` → `/read/offline/index.html` rewrite. Do not substitute plain `astro preview` for this. |
| `npm test` | Vitest: 232 unit tests in 21 files, including the 200-case link property gate, the DB v1→v2 migration, and the agent planner/context/skills/resume fuzz suites. |
| `npm run test:e2e` | Playwright: builds with `PUBLIC_E2E=true` and previews, then runs 48 tests in 21 spec files; 47 pass and the “production bundle has no e2e hooks” check is skipped by design. |
| `npx tsc --noEmit` | Type check; passes on the verified tree. |
| `npm run build` | Production build; e2e hooks are absent from the bundle. |

`npm run preview -- --port 4321` is how Playwright starts the server. The
`test:e2e` webServer command is `npm run build && npm run preview -- --port 4321`.

## Gotchas

Keep the reason with the rule.

### 1. CFI re-anchoring after the font and viewport settle

A saved CFI is not stable until pagination is final. The first page map was
built before the chrome height and the web font settled, so `…/18/1:0` rendered
as `…/12/1:97` — resume landed one page early (the P1 found in verification).

**Rule:** read stored progress before the first `display()`; wait for the
selected reading face with `waitForReaderFont()`; resize the rendition to the
final viewer box; re-display the saved CFI under the loading overlay. A font
that finishes loading after a resize changes every line width without telling
epub.js, so repaginate once it is ready. Bounded wait: a font that never loads
must not keep a book closed. See `src/lib/epub/fonts.ts` and
`src/components/epub/EpubReader.tsx`.

### 2. `pagehide` / `visibilitychange` must flush synchronously

Progress is debounced 400 ms, but a phone reload never fires that timer: the
page is frozen or discarded first. **Rule:** on both events, cancel the
debounce and write immediately. Do not await inside `pagehide`; IndexedDB starts
the transaction synchronously, and the write is fired without awaiting. PDF
progress follows the same rule. See `src/lib/epub/location.ts`,
`src/components/epub/EpubReader.tsx` and
`src/lib/pdf/progress.ts`.

### 3. The epub.js iframe is a separate document

`epub.js` renders each section in an iframe. Parent CSS does not cascade in, and
a relative stylesheet URL resolves against the chapter file inside the EPUB zip,
not the app. **Rule:** inject `public/reader-fonts.css` by absolute
URL (`/reader-fonts.css`) into every section document, and inject the theme
palette per rendition as a `<style id="rr-reader-palette">` built from the parent
CSS variables. The theme lives in `localStorage` under `rr:theme` because
`Appearance` has no theme field. See `src/lib/epub/fonts.ts` and
`src/lib/appearance/theme.ts`.

### 4. Workbox must precache the `.mjs` pdf.js worker

The worker is roughly 2.1 MB, over Workbox's 2 MiB default, so an unset limit
makes the build throw instead of silently skipping the file. The worker is also
`.mjs`. **Rule:** keep `maximumFileSizeToCacheInBytes: 4 * 1024 * 1024` at the
top level of `AstroPWAIntegration` (v2 moved it out of `generateSW`) and keep
`mjs` in `globPatterns`. See `astro.config.mjs`.

### 5. Dictation is Chromium-only, secure-context-only and never retried after denial

`SpeechRecognition`/`webkitSpeechRecognition` is the whole audio pipeline: no
`MediaRecorder`, no audio blob, no transcription endpoint, no key. Chrome's
recognizer is server-side on most builds, so dictation needs a connection even
though the reader is offline. It requires HTTPS or `localhost`.

**Rule:** feature-detect at mount; do not render a dead mic when the constructor
is missing. Commit only `isFinal` results to the note body; interim text is
display-only. Stop on tab hide. Never restart after `not-allowed` or
`service-not-allowed` — retrying is the permission-prompt loop. See
`src/lib/voice/recognition.ts`,
`src/lib/voice/use-dictation.ts` and
`src/lib/voice/errors.ts`.

### 6. No audio transcription path exists in this app

DeepSeek is text-only, and the app's streaming client implements chat
completions only; nothing records or uploads an audio file, even for providers
whose catalog mentions speech-to-text. That is why voice notes are
transcript-only: the browser dictates text and the user edits before saving.

**Rule:** do not add an audio blob to the note flow without a real
transcription design (endpoint, key handling, retention, offline story). See
`src/lib/byok/providers.ts` and `src/lib/voice/`.

### 7. `BookRecord` has no `language`

TTS cannot filter voices by the book's language because the frozen contract
never carried one. It falls back to `navigator.language`, then
`document.documentElement.lang`, then `en`.

**Rule:** adding `language` is a v2 contract/schema bump, not a free field. Until
then, do not assume the voice matches the book. See
`src/lib/tts/voices.ts` and
`src/lib/contracts/index.ts`.

### 8. CORS: direct by default, proxy outside the build

DeepSeek reflects the browser `Origin`, so a direct browser request passes
CORS. Some providers do not. The static build has no server route because an
API route in the Astro pages tree breaks `output: 'static'` without an adapter.

**Rule:** keep the direct path as the default. The optional same-origin handler
lives in `proxy/chat-stream.ts` (documented in
`proxy/README.md`) and is enabled only by copying it into the pages
tree and adding `@astrojs/node`; that changes the deployment shape. It stores
nothing and is not needed by the reader. See `astro.config.mjs` and
`src/lib/byok/stream.ts`.

### 9. `./forge gates` has no standalone-EPUB branch

`./forge gates <project>` expects `input/<project>/source.json`; run on a bare
EPUB it exits 1 with "no project". `./forge pdf2epub` writes exactly such a bare
EPUB.

**Rule:** validate converter output with
`forge.convert.pdf2epub.verify_epub(path)` — mimetype first and STORED, XML
parses, manifest matches the zip, spine ids and nav targets resolve. Do not
weaken `./forge gates` to accept an arbitrary file. The converter lives in the
sibling `../resource-creator-pipeline` repository; the local gate is
`tests/e2e/pdf2epub.spec.ts`, which honours `FORGE_REPO` when the sibling is
checked out elsewhere.

### 10. iOS evicts IndexedDB for non-persisted origins

Safari may clear a site's storage under pressure unless the origin is persisted.
The library is device-local and has no cloud copy.

**Rule:** the shelf exposes `navigator.storage.estimate()` and requests
`navigator.storage.persist()`; treat the numbers as advisory (Safari rounds,
private mode refuses). Never describe the library as backed up. See
`src/lib/storage/estimate.ts` and
`src/components/library/StoragePanel.tsx`.

## Tests

Run `npm test`, `npx tsc --noEmit`, `npm run build` and `npm run test:e2e` from
the project root. Current verified tree: **232/232 unit**, **47/48 e2e passed
with 1 intentional skip**, and the Phase 8 adversarial gate reports **no open
P0/P1**.

The study workspace and harness have their own test maps in
[`study-workspace.md`](./study-workspace.md#tests) and
[`agent-harness.md`](./agent-harness.md#tests). The app-wide suites are:

### Unit — 21 files, 232 tests

| Group | Files | Proves |
|---|---|---|
| Reader core | `stream`, `citations`, `retrieval`, `keys`, `location`, `dictation`, `cascade` | SSE parsing, citation grammar, BM25/chunking, AES-GCM key storage, CFI percentage, dictation lifecycle, book cascade. |
| Study links and DB | `links`, `db-v2` | Normalization/caps, many-to-many round-trip, delete behavior, 200-case property gate, real v1→v2 migration with `tasks`. |
| Agent harness | `agent-planner`, `agent-context`, `agent-skills`, `agent-resume` | Plan validation/fallback, isolated context and valid JSON, eight skills, runner persistence/cancel/skip/retry/resume/budget, 500-case fuzz, per-book lock and final-write race. |
| Other features | `cover-*`, `engine`, `keys`, `location`, `stream`, security helpers | Cover pipeline, parser guards and existing security tests. |

### E2E — 21 spec files, 48 tests

Playwright builds with `PUBLIC_E2E=true`, previews the production artifact and
runs on 390 × 844 by default; desktop specs use 1440 × 900. Provider endpoints,
Open Library and `SpeechRecognition` are mocked.

| Group | Proves |
|---|---|
| Reader and formats | `reader.spec.ts` (5), `pdf.spec.ts`, `ingest.spec.ts`, `pdf2epub.spec.ts`, `offline.spec.ts` — import, resume, appearance, bookmark/note flows, PDF page, offline shell. |
| Property/fuzz | `property-resume.spec.ts` (200 locations), `fuzz-ingest.spec.ts` (200 malformed EPUBs). |
| Study workspace | `study-shell`, `study-bookmarks`, `study-notes`, `study-ask`, `study-mobile`, `study-resilience` — four tabs, one scroll, links, agent plan→answer, context isolation, cancel/retry, mobile sheet, missing refs, legacy rail. |
| Ask compatibility | `chat.spec.ts` — mocked agent answer, citations, no old chat chrome. |
| Other features | `cover.spec.ts` (7), `desktop.spec.ts` (2), `security-headers.spec.ts` (5), `security-platform.spec.ts` (6 incl. 1 skipped hook check). |

Fixtures are generated by `tests/fixtures/make_fixtures.py` through
`tests/fixtures/global-setup.ts`; the 40-page PDF needs the repo
`.venv` with PyMuPDF.
