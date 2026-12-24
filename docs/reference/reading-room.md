# fenixReader

An installable Astro 5 + React static PWA: a public landing page, a shelf, a
paginated EPUB/PDF reader, and a right rail with four study surfaces — **Ask,
Notes, Bookmarks, Listen**.
Notes and bookmarks are separate but linkable; notes can be grouped per book,
and a Define/Translate can become a vocabulary card that keeps its sentence. Ask
is a browser-local study agent with persisted tasks. There is no server, account, sync or telemetry.
Books, progress, artifacts, chat, agent tasks and private translation jobs live
in IndexedDB; provider keys are encrypted at rest with WebCrypto. After the first
load the app shell and the open book work offline. A book the reader owns can be
translated into a separate, private EPUB without modifying the source.

**Boundaries:** EPUB 3/2 reflowable, fixed-layout PDF, BYOK agent. No DRM,
fixed-layout EPUB, cross-page text highlights, sharing, server library, audio
recording, file transcription, true background execution after the tab closes,
or a public translation catalog / translated-book distribution path.

**Study workspace and agent:** see [`study-workspace.md`](./study-workspace.md)
and [`agent-harness.md`](./agent-harness.md) for the surface, relationship and
harness contracts. **Note groups, vocabulary capture and `@group` context** are
in [`notes-groups.md`](./notes-groups.md). **Reader chrome parity** (what both
readers share, what is format-specific, and where a new feature goes) is in
[`reader-parity.md`](./reader-parity.md). **Two- and three-book compare**
(`?compare=`, linked movement, compact panes, mobile tabs) is in
[`compare.md`](./compare.md). **Markdown import, EPUB margins and
duplicate-title handling** are in [`reader-core.md`](./reader-core.md);
**in-place Markdown editing** is in
[`markdown-editing.md`](./markdown-editing.md).
**Importing a public article URL** — the guarded fetch, extraction, Text/Rich
images and AI cleanup — is in [`web-import.md`](./web-import.md).
**Landing, plans and the `/library` route** are in
[`landing.md`](./landing.md).
**Private BYOB translation**, the style bible, derived EPUB and Pro sample gate
are in [`translation-studio.md`](./translation-studio.md).
**Security** controls, residual risks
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
| **Markdown imports as EPUB** | A `.md`/`.markdown` file is converted in the browser into a normal EPUB (`kind: 'epub'`, `sourceFormat: 'md'`): front matter or the first `<h1>` is the title, top-level `<h2>`s start chapters (two or more `<h1>`s are the chapters), the original text rides along as `source.md`, and a re-import of identical bytes dedupes through the `md:`-prefixed source hash. | `src/lib/markdown/core/`, `src/lib/epub/ingest.ts` |
| **A URL becomes a calm book** | A public article URL is fetched through a guarded function, extracted in a detached document and stored as an ordinary EPUB (`kind: 'epub'`, `sourceFormat: 'web'`). Page HTML is never stored or rendered; Text is the default and Rich adds validated images. | `src/lib/web/`, `netlify/functions/fetch-page.ts` |
| **Same-title imports ask** | Byte-identical files dedupe first. A different file with the same normalized title + author offers Replace / Import as a copy / Cancel: Replace keeps `id`, notes, bookmarks and messages but resets progress, chunks, locations and stats; copy appends ` (n)`; cancel is an info notice. | `src/lib/epub/ingest.ts`, `src/components/library/ImportConflictDialog.tsx` |
| **Artifacts re-find their page** | A bookmark or note created before a reload still jumps to the same text after an appearance change; it stores CFI, chapter label, excerpt and timestamps. PDF artifacts use page numbers. | `src/lib/artifacts/`, `src/components/artifacts/BookmarksPanel.tsx`, `NotesPanel.tsx` |
| **Notes and bookmarks link freely** | A note can reference 0–32 bookmarks; a bookmark can carry many notes. The relation is stored on the note and derived in reverse. A note copies its own anchor, so deleting a bookmark never breaks it; missing refs render as Unavailable and are omitted from prompts. | `src/lib/artifacts/links.ts`, `src/lib/artifacts/store.ts` |
| **Groups stay per book** | A book holds at most 50 custom note groups; the system vocabulary group is exempt from that cap. A note points at one group through `groupId`. Deleting a group ungroups its notes instead of deleting them, and deleting a book cascades its groups. The vocabulary group is localized and refuses rename/delete. | `src/lib/artifacts/groups.ts`, `src/lib/storage/delete-book.ts` |
| **Vocabulary keeps the sentence** | A successful Define/Translate can become a `source: 'quick'` note whose body is `word — translation` and whose quote is the exact sentence. Auto-capture is on by default, deduped by normalized word + book, and Undo deletes only an unedited capture. | `src/lib/vocabulary/`, `src/components/selection/SelectionPanel.tsx` |
| **Selection is one action** | Selecting text in either reader opens the same toolbar: Note, Highlight (PDF text layers only), Bookmark, Ask, Translate, Define, Copy. Note/Bookmark/Ask work without AI; Translate/Define use one 320-token call with a 5 s soft/12 s hard deadline and a 200-entry memory cache. A PDF quote carries a page, not a CFI. | `src/lib/selection/`, `src/lib/quick/`, `src/components/selection/SelectionPanel.tsx` |
| **No plaintext key** | A provider key is encrypted with AES-GCM under a non-extractable device key in the `crypto` store. The UI shows only `sk-…abcd`; no key is written to `localStorage`. | `src/lib/byok/keys.ts`, `src/lib/byok/storage.ts` |
| **Offline after first load** | The service worker precaches the shell, pages, styles, fonts and the pdf.js worker. A reload with the network off renders the shell and the open book. | `astro.config.mjs`, `src/pwa.ts` |
| **Grounded study answers** | Answers use the book first and cite `[ch N · §Title]`; outside knowledge is marked, and "not in this book" is a valid answer. The agent planner selects one to nine skills; there is no user-facing study mode. | `src/lib/agent/`, `src/components/chat/AskPanel.tsx` |
| **Agent tasks resume** | A planning/running/paused task is persisted with its plan and step summaries. It resumes on the next page load (24 h automatic window); a paused task's manual Continue calls `run(taskId)` regardless of age. Proposed notes are never auto-saved. | `src/lib/agent/runner.ts`, `store.ts` |
| **Voice notes are text-only** | Browser dictation produces editable transcript text (`source: 'voice'`); no audio is recorded, stored or uploaded. | `src/lib/voice/`, `src/components/artifacts/voice/DictationControls.tsx` |
| **Delete means delete** | Deleting a book removes its progress, bookmarks, notes, note groups, chunks, thread, messages, tasks and per-book settings; when it is a translation source, its jobs and chapters go too. A derived translated EPUB is a separate normal book and survives with a dangling `derivedFrom`; other books are untouched. | `src/lib/storage/delete-book.ts`, `src/lib/storage/book-lock.ts` |
| **Music and Listen coexist** | A looping playlist from `public/music/tracks.json` ducks to 25 % while the composer is focused or TTS speaks. Listen is TTS-only and reads the current chapter with `speechSynthesis`; the music bar is a separate desktop surface. An empty manifest still renders the bar with an empty-state message, so the feature stays discoverable. | `src/components/player/`, `src/lib/tts/` |

## Module map

| Path | Responsibility |
|---|---|
| `src/lib/contracts/index.ts` | Frozen cross-phase types (including `NoteGroup` and `Note.groupId`) plus `FONTS`, `THEMES`, `DEFAULT_APPEARANCE`, `DEFAULT_THEME`, `THEME_STORAGE_KEY`. Must stay import-safe during `astro build` (no `window` at module scope). |
| `src/lib/db/schema.ts` | IndexedDB version 4: the 13 stores (including `tasks`, `noteGroups` and the two translation stores) and their indexes. `src/lib/db/index.ts` is the single `openDb()` plus typed `get/put/del/all` helpers. |
| `src/lib/epub/` | `src/lib/epub/ingest.ts` parses container/OPF/nav/NCX, hashes for dedupe and rejects zip bombs before epub.js sees the file; it is also the only Markdown bridge — `.md` is converted to a generated EPUB and re-enters the same zip guard and parser. `src/lib/epub/location.ts` owns progress, the locations cache and deep links; `src/lib/epub/fonts.ts` injects the iframe shell, palette, font wait and the reader typography/code rules. |
| `src/lib/markdown/core/` | Browser-local Markdown → EPUB 3: preprocess, markdown-it with raw-HTML/link/image guards, the core chapter model (single H1 → H2 chapters, multiple H1s → H1 chapters), task-list and inline-code finalize, deterministic OPF/nav/NCX/ZIP, and the original Markdown preserved as `source.md` (manifest, not spine) with `readMarkdownSource`/`readMarkdownSourceBytes`. `src/lib/epub/ingest.ts` is the only import bridge, reached through the main picker/drop zone; the editor reuses this converter for an in-place rebuild. |
| `src/lib/web/` | URL/IP validation, detached Readability extraction, the block sanitizer, the Rich image pipeline, the EPUB builder and the one AI cleanup call. The only network hop is `netlify/functions/fetch-page.ts`; web books are `sourceFormat: 'web'`, read-only, and documented in [`web-import.md`](./web-import.md). |
| `src/lib/appearance/` | Appearance defaults, per-book/global persistence, theme switching, the `ReaderHandle` bridge and the `useAppearance` hook. |
| `src/lib/reader/zoom.ts` | The shared zoom ladder (50–400 %) used by both EPUB text zoom and the PDF page toolbar, so both readers offer the same percentages. |
| `src/lib/byok/` | Provider registry (OpenAI, Anthropic, Google, DeepSeek, OpenRouter, Ollama, custom OpenAI-compatible), AES-GCM key storage, model discovery, one SSE client for three wire formats, typed errors, prompts and threads. |
| `src/lib/study/` | ~900-word chunks with 120-word overlap, BM25 retrieval with guaranteed slots (current chapter, outline), a budgeted `assembleContext`, citation parsing, and the selected-artifact digest used by the agent. The old mode prompts remain only as fallback text. |
| `src/lib/agent/` | The browser-local harness: `AgentTask`/`AgentStep`, nine skills, `@slug` mention parsing, planner, isolated `StepContext` (including the bounded group digest), persistent task store and the singleton runner with resume/cancel/retry and the per-book write lock. |
| `src/lib/artifacts/` | Bookmark/note persistence, per-book note groups (`src/lib/artifacts/groups.ts`), many-to-many link helpers, auto labels, search, guards and the artifact bridge. |
| `src/lib/vocabulary/` | Vocabulary capture and dedupe, the `word — translation` body grammar, the `vocab:autoCapture` setting and the two review intents. |
| `src/lib/selection/` | One quote contract: text normalization plus the 4,000/500/160/2,048 caps, the tolerant `parseSelectionDetail` for the `rr:selection` window boundary, and the transient active-selection store. No database write. |
| `src/lib/quick/` | The fast define/translate engine: intent classifier (ES/EN), one bounded prompt, tolerant JSON parsing, the 200-entry/30-minute memory cache and the streamed call with 5 s soft and 12 s hard deadlines. |
| `src/lib/translation/` | The private BYOB pipeline: `types.ts`/`store.ts` (DB v4 jobs and chapters), `extract.ts` (EPUB/Markdown-derived EPUB paragraphs, PDF pages), `chunk.ts`/`align.ts` (stable `p<chapter>.<index>` ids and 1:1 pairs), `style.ts`/`prompts.ts`/`json.ts` (voice and glossary), `engine.ts`/`runner.ts` (batch repair, timeout split, pause/resume), `cost.ts` and `build-epub.ts`. See [`translation-studio.md`](./translation-studio.md). |
| `src/lib/voice/` | `SpeechRecognition` wrapper, `useDictation`, terminal-error mapping, transcript joining and language settings. |
| `src/lib/tts/` | Sentence splitting, the `speechSynthesis` queue with pause/resume, voice filtering and language choice. |
| `src/lib/storage/` | Library import/dedupe, the delete cascade, the per-book async lock, `navigator.storage.estimate()`/`persist()`, ids/errors and `markdown-edit.ts` (book-aware `source.md` recovery plus the in-place `rebuildMarkdownBook` save order). |
| `src/lib/navigation.ts` | Resolves the runtime book id from `window.location.pathname` (the static shell is always built as `offline`). |
| `src/lib/android/` | Android TWA integration: the `?app=android` / `android-app://` app-mode marker (`twa.ts`), the share-target cache reader and limits (`share.ts`), the `launchQueue` open-with consumer (`launch-queue.ts`) and the self-contained service-worker POST handler (`share-target-sw.js`). See [`android.md`](./android.md). |
| `src/lib/plans/` | `catalog.ts`: the pure plan source for `brasa`/`llama`/`fenix`, prices and 10× annual math, daily limits, feature matrix and `/library?upgrade=` CTA targets. No DOM, network, locale or clock reads. See [`landing.md`](./landing.md#plan-catalog). |
| `src/lib/pdf/` | pdf.js document loading, page/scroll progress and error sentences; `src/lib/pdf/highlights.ts` owns normalized highlight rects, reading order and colour tokens. |
| `src/components/chrome/` | The rail view store (`ask`/`notes`/`bookmarks`/`listen`), transient cross-surface focus, and the book scope kept for reader/shelf compatibility. |
| `src/components/library/` | Shelf, continue-reading hero, cover object URLs, empty state and storage panel. Also probes which Markdown cards have a recoverable source before showing **Edit Markdown**. |
| `src/components/translation/` | The `TranslationStudio` dialog and CSS: language pair, voice/glossary preview, estimate and legal gate, per-chapter progress, pause/resume/cancel and **Open translated book**; mounted by both the shelf and the reader. See [`translation-studio.md`](./translation-studio.md). |
| `src/components/landing/` | The public front door: `LandingPage.astro`, the server-rendered `HeroDemo` plus its lazy beat runner, six feature miniatures, `PlansSection`, native-disclosure `Faq` and `Footer`, all styled by `landing.css`. Copy lives in `copy.ts` (English + Spanish). See [`landing.md`](./landing.md). |
| `src/components/markdown/` | One `MarkdownEditor` island: the `?edit=md` modal dialog, source textarea, sanitized iframe preview, save/reload, unsaved guard and Download .md. See [`markdown-editing.md`](./markdown-editing.md). |
| `src/components/epub/` | `Reader`/`EpubReader`, loading/error state, reader context and CSS. The Contents drawer moved to `src/components/reader/`. |
| `src/components/reader/` | Shared reader chrome: `ReaderBar`, `ReaderPageNav`, `ReaderTocDrawer`, `ReaderNotice`, `ReaderLiveRegion`, `ReadingScale` and their CSS. `ReaderWorkspace` is the one island that owns the book load, the format switch and the compare pane tree; the single-book path still renders the same reader and state cards. See [`reader-parity.md`](./reader-parity.md). |
| `src/components/compare/` | `CompareStage` (pane grid, mobile tabs, 250 ms sync sampling), `CompareToolbar` (Link movement, Follow, remove) and `compare.css`. See [`compare.md`](./compare.md). |
| `src/components/selection/` | The one `SelectionPanel` island and its CSS: quote preview, Note/Bookmark/Ask/Translate/Define/Copy plus the PDF-only Highlight action, the fast result card, placement/dismissal and the sub-720 px sheet. See [`selection-actions.md`](./selection-actions.md) and [`pdf-highlights.md`](./pdf-highlights.md). |
| `src/lib/reader/` | Cross-format reader rules: flow/direction/spread prefs, the 50–400 % zoom ladder, gesture/shortcut rules, edge-tap gesture, and the shared contents entry shape. |
| `src/lib/compare/` | `url.ts` parses `?compare=` (two or three ids), `pane.ts` owns the per-pane handle context and the EPUB/PDF fraction adapters, and `sync.ts` owns linked movement, the loop guard, the not-ready queue and `rr:compare-linked`. The book set stays in the URL and positions in each book's progress row. See [`compare.md`](./compare.md). |
| `src/components/appearance/` | Font previews, size/zoom/line-height/margin/justify controls and theme swatches. |
| `src/components/study/` | `StudyRail`, `StudyShell`, the four-tab `StudyNav`, the per-view error boundary and the view map. The shell owns the only scroll region. |
| `src/components/chat/` | Ask surface, `useAgent`, task/plan/step cards, context chips and picker (including `@group` chips), composer, message list/bubble, markdown and the provider settings sheet. No mode bar or bridge verbs. |
| `src/components/chat/bridge/` | The remaining answer helpers (markers, grounding, save-answer, events) and the legacy controller types. `BridgeVerbs` was deleted; the agent skills replaced the explicit verbs. |
| `src/components/chat/study/` | Citation chips used by message/task bubbles. The mode bar, study dock and suggestion list were deleted. |
| `src/components/pdf/` | pdf.js canvas reader, zoom/rotate, page counter, PDF messages and icons; renders the per-page highlight overlay between canvas and text layer. |
| `src/components/artifacts/` | Separate `BookmarksPanel` (rows, linked notes, quick note, PDF page guard) and `NotesPanel` (cards, composer, bookmark picker, status and group filters, group create/rename/delete, vocabulary cards, PDF highlight cards with colour/edit/delete/go-to-page). The old tabbed `ArtifactsPanel` was deleted. |
| `src/components/artifacts/voice/` | Dictation controls: mic, interim text, elapsed time, error sentence and the privacy line. |
| `src/components/player/` | TTS-only Listen pane, a separate music bar (`use-music`), `use-speech`; ducks music to 25 % while TTS speaks or the composer is focused and wires `navigator.mediaSession`. |
| `src/pages/` | `src/pages/index.astro` mounts the English landing; `src/pages/es/index.astro` the Spanish one; `src/pages/library.astro` the shelf at `/library`; `src/pages/read/[id].astro` builds the one reader shell at `/read/offline` and mounts the Markdown editor island; `src/pages/404.astro` is the not-on-the-shelf page. At runtime the route book comes from the pathname and `?compare=` adds one or two companion panes in the same shell; there is no `/compare` route. See [`landing.md`](./landing.md#route-map) and [`compare.md`](./compare.md). |
| `src/layouts/AppShell.astro` | Chrome, rail, mobile bottom sheet, PWA registration, the pre-paint TWA app-mode marker and the no-flash theme script. |
| `src/styles/` | `src/styles/tokens.css` (three theme blocks), `src/styles/global.css` and `src/styles/twa.css` (the app-mode purchase guard). |
| `proxy/` | `proxy/chat-stream.ts` + `proxy/README.md`: an optional same-origin streaming handler for CORS-hostile providers. Not part of the static build. |
| `scripts/preview.mjs` | Static preview server that applies the `/read/<id>` → `/read/offline/index.html` rewrite. |

## Frozen contracts and why

`src/lib/contracts/index.ts` and `src/lib/db/schema.ts`
were written once, before the parallel phases, so every phase could code against
the same shapes without redefining types or racing on the database.

**Contract types:** `Appearance`, `BookRecord`, `Progress`, `Bookmark`, `Note`,
`NoteGroup`, `ChatMessage`, `SelectionQuote`, `SelectionSnapshot`,
`ReaderLocation`, `ReaderHandle`, `DictationState`.

`BookRecord` carries optional `sourceFormat: 'md' | 'web'` when the stored EPUB
was generated from Markdown or a public page, plus optional `sourceUrl` and
`sourceFetchedAt` for web rows; native rows omit all three, so old rows need no
migration. The stored `fileBlob` and `size` always describe the generated EPUB,
never the `.md` source or the page HTML.

A translated EPUB carries two further optional fields: `derivedFrom` (the source
book id) and `translation: { jobId, sourceBookId, sourceLang, targetLang }`.
They are breadcrumbs, not joins: deleting the source leaves `derivedFrom`
dangling and the derived book still opens; deleting the derived book leaves the
job history intact. See [`translation-studio.md`](./translation-studio.md).

`SelectionQuote` is transient: `text` (cap 4,000), `source`, `bookId`, optional
range `cfiRange` (2,048) or 1-based `page`, `chapterLabel` (160), `context`
(500) and `createdAt`. `SelectionSnapshot` is the event/Notes alias that makes
`cfiRange`/`chapterLabel` required (PDF passes `''` for the CFI) and adds a
viewport-only `rect`. `ChatMessage` may carry `selection?: SelectionQuote` and
`quick?: { kind; latencyMs }`; `AgentTask` may carry `selection?: SelectionQuote`
and `groupIds?: string[]` (resolved `@slug` mentions, max 3). All are optional.
See [`selection-actions.md`](./selection-actions.md) and
[`notes-groups.md`](./notes-groups.md).

`Note` carries optional `bookmarkIds` (many-to-many links, cap 32),
`groupId` (the optional per-book group), and
`source: 'typed' | 'voice' | 'chat' | 'quick'`; `'quick'` is a vocabulary
capture. It also carries optional `taskId`/`proposalId`
provenance for notes saved from an Ask proposal, plus additive
PDF-highlight fields: optional `kind?: 'note' | 'highlight'`,
`rects?: PdfHighlightRect[]` (fractions of the page's text-layer box) and
`color?: 'accent' | 'amber' | 'teal'`. A highlight requires a page and quote but
may have an empty body; an ordinary note still requires one. `ChatMessage`
carries optional `taskId`; `refs` may hold `bm_…`/`note_…` ids. All additions
are optional, so rows written before the fields existed still load. See
[`pdf-highlights.md`](./pdf-highlights.md).

**Database v4, 13 stores:**

| Store | Key / indexes |
|---|---|
| `books` | key `id`; indexes `updatedAt`, `hash` |
| `progress` | key `bookId` |
| `bookmarks` | key `id`; index `bookId` |
| `notes` | key `id`; index `bookId` |
| `threads` | key `id` |
| `messages` | key `id`; index `threadId` |
| `chunks` | key `[bookId, index]`; index `bookId` |
| `settings` | key `key` (`appearance`, `appearance:<bookId>`, `dictationLang`, `locations:<bookId>`, `vocab:autoCapture`, provider prefs) |
| `crypto` | key `id` (the non-extractable device key) |
| `tasks` | key `id`; indexes `bookId`, `updatedAt` (agent tasks, added at v2) |
| `noteGroups` | key `id`; index `bookId` (per-book note groups, added at v3) |
| `translationJobs` | key `id`; index `sourceBookId` (translation studio, added at v4) |
| `translationChapters` | key `[jobId, index]`; index `jobId` (translation studio, added at v4) |

Rules for the next change:

- Renaming a persisted field, changing its type, or making a required field
  optional is a **contract bump**: update the contract, every producer and
  consumer, and the database version if the stored shape changes.
- Adding a field to a persisted record is a contract bump, **not** a migration,
  only if readers tolerate its absence. Adding a store or index is a migration:
  bump `DB_VERSION` in `src/lib/db/schema.ts` and add an
  `if (oldVersion < N)` block inside the existing `if (oldVersion < 1)` guard.
  The v3 `noteGroups` and v4 translation stores are the current examples; an
  older visitor upgrades with every existing row intact.
- `contracts/index.ts` may not touch `window`, `document` or `indexedDB` at
  module scope; `astro build` imports it during static rendering.

Known gaps: `BookRecord` has no `language`, `Appearance` has no theme field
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
| `npm test` | Vitest: 618 unit tests in 59 files, including the 200-case link property gate, the DB v1→v2 migration, the agent planner/context/skills/resume fuzz suites, the 97 selection/quick tests, the 200-document Markdown converter fuzz gate and the Markdown core converter suite. The PDF highlight unit suite adds to this total. |
| `npm run test:e2e` | Playwright: builds with `PUBLIC_E2E=true` and previews, then runs 76 tests in 23 spec files; two checks skip by design in this configuration (the dev-server probe and the production-bundle hook gate). |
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

### 11. Markdown is converted at import, not read natively

The stored `BookRecord.kind` is `epub`, not `md`. The converter runs once, at
import, and the shelf keeps the generated EPUB bytes as `fileBlob`; the original
`.md` is not a separate row, but its bytes are preserved inside the archive as
`source.md`. **Editing now exists, but it also targets the stored archive**:
`?edit=md` on a Markdown book with a recoverable source reruns the same
converter in place (`rebuildMarkdownBook`) and keeps the row. Re-importing an
external file with changed bytes still creates a new book (or asks
replace/rename), while a byte-identical re-import dedupes through the
`md:`-prefixed hash. There is no native Markdown reader and no external
re-convert action.

**Rule:** do not branch the reader on a Markdown source file, and do not add a
re-convert button that reads an external `.md`. The editor gates through
`readMarkdownSourceForEdit()` and saves through `rebuildMarkdownBook()`; keep
`source.md` and the preview sanitized. The main picker/drop zone remains the
only import entry point; a same-title file asks Replace / Import as a copy /
Cancel. See [`markdown-editing.md`](./markdown-editing.md) and
[`reader-core.md`](./reader-core.md).

### 12. EPUB margins go on the rendition frame

epub.js owns the iframe body padding and re-asserts it inline on every layout, so
a body margin is overwritten. **Rule:** keep the `narrow`/`medium`/`wide` inset
on `.rr-epub__viewer` through `data-margin`, then repaginate in the layout effect
once the new box is measured. See [`reader-core.md`](./reader-core.md).

### 13. Web import never renders the page HTML

The article is fetched as text, parsed in a detached `DOMParser`, reduced to
`sanitize.ts` blocks and rebuilt as escaped XHTML. Storing the page or showing
it in an iframe would bring back scripts, third-party requests and the layout
the reader exists to remove.

**Rule:** every web-import network hop (page, robots, cover, article image) goes
through `/api/fetch-page`, and no page HTML string reaches storage or the
reader DOM. See [`web-import.md`](./web-import.md).

## Tests

Run `npm test`, `npx tsc --noEmit`, `npm run build` and `npm run test:e2e` from
the project root. Current tree: **618 unit tests in 59 files** before the PDF
highlight suite; the Phase 8 adversarial gate reported **no open P0/P1**. PDF
highlight unit coverage and the deferred E2E/adversarial gates are mapped in
[`pdf-highlights.md`](./pdf-highlights.md#tests). Notes groups and vocabulary
have no checked-in tests yet; their unit, E2E and adversarial gates are deferred
to `plans/plan-final-e2e-adversarial.md` and mapped in
[`notes-groups.md`](./notes-groups.md#tests). The Markdown bridge is covered
by `tests/e2e/md-epub.spec.ts` (7 tests) plus the existing ingest smoke, **8/8
passing**. Markdown editing's unit suite is the pending Phase 3 gate in
`plans/plan-markdown-editing.md`; its E2E and adversarial gates live in
`plans/plan-final-e2e-adversarial.md`. Web import has no checked-in unit or E2E
spec yet; its URL/IP, sanitizer, image and fetch coverage is mapped in
[`web-import.md`](./web-import.md#deferred-tests) and owned by
`plans/plan-final-e2e-adversarial.md`.

The translation studio also has no checked-in unit or E2E spec yet. Its unit,
E2E and adversarial gates are deferred to
`plans/plan-final-e2e-adversarial.md` and mapped in
[`translation-studio.md`](./translation-studio.md#deferred-verification).

The study workspace and harness have their own test maps in
[`study-workspace.md`](./study-workspace.md#tests) and
[`agent-harness.md`](./agent-harness.md#tests); selection and quick-answer
coverage is in [`selection-actions.md`](./selection-actions.md#tests). The
app-wide suites are:

### Unit — 59 files, 618 tests

| Group | Files | Proves |
|---|---|---|
| Reader core | `stream`, `citations`, `retrieval`, `keys`, `location`, `dictation`, `cascade`, `epub-margins` | SSE parsing, citation grammar, BM25/chunking, AES-GCM key storage, CFI percentage, dictation lifecycle, book cascade, margin clamps at 390/768/684 px. |
| Markdown import | `markdown-core-preprocess`, `markdown-core-render`, `markdown-core-epub`, `markdown-core-fuzz`, `markdown-core-limits`, `markdown-property`, `markdown-epub-structure`, `markdown-ingest-fuzz`, `markdown-frontmatter`, `markdown-chapters`, `markdown-links-images`, `ingest-conflict` | BOM/CRLF and fence-safe preprocessing; exact task-list/inline-code markup, escaped raw HTML and link allow-list; deterministic OPF/nav/NCX/ZIP order, core chapter model, XML gate and forbidden-markup scan; 200 seeded documents with byte-identical repeat conversion; expansion caps and property preservation; `source.md` at the root/manifest/not-spine plus `readMarkdownSource`; malformed ingest; front matter, chapter split, links/images; `md:` identity and replace/rename/cancel invariants. |
| Study links and DB | `links`, `db-v2` | Normalization/caps, many-to-many round-trip, delete behavior, 200-case property gate, real v1→v2 migration with `tasks`. |
| Selection and quick answers | `selection-text`, `selection-parse`, `selection-store`, `quick-intent`, `quick-parse`, `quick-cache`, `quick-run` | Quote normalization/caps, PDF-without-CFI parsing, transient store identity/subscribers, ES/EN intent routing, tolerant JSON/degradation, 200-entry cache and the 5 s/12 s deadlines. |
| Agent harness | `agent-planner`, `agent-context`, `agent-skills`, `agent-resume`, `agent-selection` | Plan validation/fallback, isolated context and valid JSON, nine skills, runner persistence/cancel/skip/retry/resume/budget, 500-case fuzz, per-book lock and final-write race, bounded selected passage and cross-book drop. |
| Other features | `cover-*`, `engine`, `keys`, `location`, `stream`, security helpers | Cover pipeline, parser guards and existing security tests. |

### E2E — 23 spec files, 76 tests

Playwright builds with `PUBLIC_E2E=true`, previews the production artifact and
runs on 390 × 844 by default; desktop specs use 1440 × 900. Provider endpoints,
Open Library and `SpeechRecognition` are mocked.

| Group | Proves |
|---|---|
| Reader and formats | `reader.spec.ts` (5), `pdf.spec.ts`, `ingest.spec.ts`, `pdf2epub.spec.ts`, `offline.spec.ts` — import, resume, appearance, bookmark/note flows, PDF page, offline shell. |
| Markdown import | `md-epub.spec.ts` (7) — Markdown → EPUB import and stored blob, the two-chapter core Contents model (no Overview), task-list and inline-code rendering, duplicate dedupe, empty/oversized rejection, escaped raw HTML and the no-H1 warning. |
| Property/fuzz | `property-resume.spec.ts` (200 locations), `fuzz-ingest.spec.ts` (200 malformed EPUBs). |
| Study workspace | `study-shell`, `study-bookmarks`, `study-notes`, `study-ask`, `study-mobile`, `study-resilience` — four tabs, one scroll, links, agent plan→answer, context isolation, cancel/retry, mobile sheet, missing refs, legacy rail. |
| Ask compatibility | `chat.spec.ts` — mocked agent answer, citations, no old chat chrome. |
| Other features | `cover.spec.ts` (7), `desktop.spec.ts` (2), `security-headers.spec.ts` (5), `security-platform.spec.ts` (6 incl. 1 skipped hook check). |

Fixtures are generated by `tests/fixtures/make_fixtures.py` through
`tests/fixtures/global-setup.ts`; the 40-page PDF needs the repo
`.venv` with PyMuPDF.
