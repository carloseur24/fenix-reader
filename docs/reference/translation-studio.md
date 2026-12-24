# Translation studio

The translation studio is the private, bring-your-own-book (BYOB) path for
translating a book the reader already owns. The reader picks one EPUB, PDF or
Markdown-derived EPUB, chooses source and target languages, previews a style
bible and glossary, and translates chapter by chapter through the normal AI
runtime. The result is a **derived translated EPUB** stored as an ordinary book
in the reader's own IndexedDB.

One job translates one source book into one target language. The source book is
never modified. Nothing is uploaded except the sampled and batched text the
style and translation calls need, and there is no server copy, catalog, sync or
share path.

> Verification status: implementation Phases 1–5 are in the tree. The unit,
> E2E and adversarial gates were **not** run for this feature and are deferred
> to `plans/plan-final-e2e-adversarial.md`; see [Deferred verification](#deferred-verification).

## Legal boundary

This is part of the feature, not a footer. The studio sells the engine and the
private aligned study material; it never sells, supplies or distributes a
copyrighted translation.

| The studio does | The studio never does |
|---|---|
| Translate a book the reader already imported | Supply a pre-translated book or a public translation catalog |
| Keep jobs, chapters and the derived EPUB in the browser profile | Store a server copy, sync it, or publish it |
| Show a legal notice before Start, plus a colophon inside the EPUB | Offer an export-to-share or distribution flow |
| Leave the source book untouched and add a separate shelf book | Sell, license or redistribute the translated text |

The three notice lines shown before Start are
`translate.legalPersonal`, `translate.legalNoDistribution` and
`translate.legalNoCatalog` (`src/i18n/en/translate.ts`, `src/i18n/es/translate.ts`):
personal use only, do not distribute or sell, and the app does not supply
copyrighted translations. The generated EPUB repeats the boundary in its OPF
description and closing colophon: **machine translation · private copy**.

**Privacy is not the same as local inference.** Extraction and storage are
local, but the selected batches are sent to the configured provider: the hosted
gateway in `hosted` mode, or the reader's own key in `byok` mode. Provider
retention and terms apply to that text. The job row never carries an API key,
prompt or raw provider payload — only reader-facing results and counters
(`src/lib/translation/types.ts`).

**DRM is out of scope.** The studio translates text from books the reader can
already open in the app; it does not remove DRM or fetch a remote copy.

## Job and chapter model

`TranslationJob` and `TranslationChapter` are defined in
`src/lib/translation/types.ts`; the durable data layer is
`src/lib/translation/store.ts` and the public re-export is
`src/lib/translation/index.ts`.

### Job

One `TranslationJob` owns a language pair, the style cache, progress and
counters:

| Field group | Fields | Notes |
|---|---|---|
| Identity | `id`, `sourceBookId`, `derivedBookId?` | `derivedBookId` may dangle after the derived book is deleted |
| Languages | `sourceLang`, `targetLang` | Free-form tags, capped at 32 characters |
| Lifecycle | `status`, `error?`, `createdAt`, `updatedAt`, `finishedAt?` | `error` is one actionable sentence |
| Style | `styleBible?`, `glossary?` | Written once and reused; absent until the style pass succeeds |
| Progress | `chapterCount`, `doneChapters` | `chapterCount` caps at 300 |
| Spend | `tokensIn`, `tokensOut`, `estimatedCostUsd` | Accumulated per call from provider usage or the documented estimate |

Statuses are `draft`, `ready`, `running`, `paused`, `done`, `error` and
`cancelled`. `paused` is retryable; a batch failure lands there, while `error`
is reserved for a fatal condition such as a missing or unreadable source book.
A cancelled job keeps its finished chapters.

### Chapter and pair

A `TranslationChapter` is keyed by `[jobId, index]` and carries:

- `index` — zero-based position in the source.
- `sourceHref` — the source spine href, or `page:<n>` for a PDF page.
- `label` — the display title (possibly empty).
- `status` — `pending`, `running`, `done` or `error`.
- `pairs` — the aligned `{ id, original, translation, note? }` list.
- `tokens` — this chapter's spent tokens.

A pair id is the stable engine handle `p<chapter>.<index>`. A failed chapter
keeps whatever pairs it finished; a done chapter must be fully aligned.

### Caps

Caps are enforced on write **and** read by `store.ts`, so a corrupt row cannot
grow the database past these limits:

| Limit | Value |
|---|---|
| Chapters per job | 300 |
| Pairs per chapter | 500 |
| Pair text | 20,000 characters |
| Pair note | 2,000 characters |
| Job error | 1,000 characters |
| Chapter href / label | 2,000 / 300 characters |
| Job, chapter and pair ids | 200 / 200 / 64 characters |
| Language tags | 32 characters |
| Glossary terms / catchphrases | 80 / 20 |
| One glossary term or style field | 200 characters |

### Database v4

`src/lib/db/schema.ts` is at `DB_VERSION = 4` with 13 stores. v4 appends two
stores inside an `if (oldVersion < 4)` block; a v3 database upgrades with every
row intact and a fresh database still runs the v1 block first.

| Store | Key | Indexes |
|---|---|---|
| `translationJobs` | `id` | `sourceBookId` |
| `translationChapters` | `[jobId, index]` | `jobId` |

The split is deliberate: a 300-chapter job with 500 pairs per chapter must not
make a progress poll rewrite a multi-megabyte job row. Progress updates the job;
text is written once per chapter.

The store API is `saveJob`, `loadJob`, `listJobs(bookId)`, `deleteJob`,
`saveChapter`, `loadChapters(jobId, { status? })` and `resumeJobs()`.
`resumeJobs()` returns `running` and `paused` jobs oldest-first; drafts and
finished jobs are excluded. `normalizeJob`/`normalizeChapter` repair caps and
drop unusable rows without throwing.

### Derived-book provenance

`BookRecord` in `src/lib/contracts/index.ts` gains two optional fields:

- `derivedFrom?: string` — the source book id. It is allowed to dangle; the
  derived book still opens when the source or job is gone.
- `translation?: { jobId, sourceBookId, sourceLang, targetLang }` — provenance
  for the shelf badge and a future aligned-study surface.

Both fields are optional, so native, Markdown and web rows still load without a
migration.

### Cascade rules

The rules live in `src/lib/storage/delete-book.ts` and `store.ts`:

| Delete this | Jobs/chapters | Derived book |
|---|---|---|
| Source book | Deleted (`deleteJobsForBook`) | **Survives** as a normal book with a dangling `derivedFrom` |
| Derived book | Untouched (the job is keyed by the source) | — |
| Job | Chapters deleted, job row last | Not deleted automatically |

Deleting a job is history cleanup, not a library deletion: `deleteJob()` removes
its chapter rows and then the job, and never removes a shelf book.

## Studio flow

`src/components/translation/TranslationStudio.tsx` is one modal `<dialog>`
mounted by both the shelf (`src/components/library/Library.tsx`) and the reader
(`src/components/reader/ReaderBar.tsx`). Its styles are in
`src/components/translation/translation.css`.

1. **Entry.** The book card menu offers **Translate this book…**
   (`src/components/library/BookCard.tsx`); the reader overflow menu offers the
   same action. The dialog is mounted inside the client-only shelf and reader
   islands. Closing it does not stop a job; a full navigation persists the job
   and the next studio mount resumes it.
2. **Language pair.** Source and target pickers default the target to the UI
   language. Choosing the same language twice is refused. Once a job has work,
   the pickers snap back to the job's stored pair so the rows cannot drift.
3. **Prepare.** Opening the studio reuses the newest job for the book or creates
   a draft. `prepareJobChapters()` extracts the source locally and writes one
   pending chapter row per chapter with its source paragraphs. Chapter count
   comes from that extraction, not from a guess.
4. **Voice preview.** **Preview the voice** runs the style pass and shows tone,
   register, sentence length, regional variant, catchphrases and glossary. Start
   also runs the pass when the job has no bible for the current pair.
5. **Estimate.** The pre-flight estimate shows chapters, words, cost and an
   approximate time before Start. The legal notice is visible at the same step.
6. **Start.** `startJob()` runs the module-level runner. Progress is per
   chapter; **Pause**, **Resume**, **Retry** and **Cancel** are exposed in the
   relevant states. The close button never stops a job. While running, Escape
   asks whether to pause or close without stopping.
7. **Build.** On `done`, the studio loads every `done` chapter with at least one
   translation, builds the EPUB with `buildTranslatedEpub()`, saves it with
   `saveTranslatedBook()`, and attaches `derivedBookId` to the job. The derived
   book appears on the shelf immediately with a **Translated** badge and opens
   in the normal reader. The studio also finalises a job resumed in the
   background, even when the dialog is closed.
8. **Open.** **Open translated book** is the only completion action; there is no
   share or export action.

All copy is in `src/i18n/en/translate.ts` and `src/i18n/es/translate.ts`; no
state is hard-coded in the component. Desktop and 390 px mobile are supported;
the dialog has a focus trap, and the layout keeps cancel reachable without a
page-level scroll.

### Pro sample gate

`canUseTranslation()` in `src/lib/plans/gates.ts` is a placeholder, not an
entitlement service:

| Build/context | Result |
|---|---|
| `entitled: true` (future account store) | Whole job, `source: 'plan'` |
| Dev build | Whole job, labelled **Pro preview** (`source: 'dev'`) |
| Production placeholder | First chapter only (`sampleChapters: 1`, `refusal: 'upgrade'`) |

The gate exposes `sampleChapters` and the `translationChapterAllowed(gate,
index)` helper. The studio enforces that number by pausing a sample job before
chapter 2, builds a book whose title carries the localized sample suffix, and
shows one upgrade sentence for the rest. The limit is **not persisted on the
job**: a later entitlement simply stops capping the same job. Replacing the gate
belongs to Plan 9; the gateway's budget remains the authority for money.

This gate is a product surface, not a security control. Nothing stops a
determined user from editing client code; do not describe it as access control.

## Style bible and glossary

`src/lib/translation/style.ts` runs one bounded call over the opening of the
book — the first three non-empty chapters or ~3,000 words, whichever is smaller,
with a 24,000-character safety cap. The reply is strict JSON:

```json
{
  "tone": "…",
  "register": "…",
  "sentenceLength": "…",
  "regionalVariant": "…",
  "catchphrases": ["…"],
  "glossary": [{ "source": "…", "target": "…", "note": "…" }]
}
```

`src/lib/translation/json.ts` validates it, drops unknown fields and caps the
bible at 20 catchphrases, 80 glossary terms and 200 characters per field. A
duplicate term is dropped after lowercasing. The glossary is injected into every
batch so recurring terms stay consistent.

**Caching.** The durable cache is the job row: `styleBible` and `glossary` are
written once and reused by every later run of the same job, as long as the
language pair still matches. `styleCacheKey` exposes the fuller identity
`(bookHash, sourceLang, targetLang, model, styleVersion)` for the bounded 8-entry
in-memory map used before the job row is saved. The durable job lookup
deliberately checks only the language pair, so a model or style-version change
does not invalidate a stored bible by itself; create a new job (or call
`runStylePass(..., { force: true })`) when the voice must be recomputed.

**Degradation.** An empty sample, empty reply or model failure returns
`degraded: true` with an empty bible and a machine failure code. Translation
still proceeds, and the UI says the voice preview could not be read. A degraded
result never overwrites a previously stored bible. Only cancellation throws.

**Prompt order.** `src/lib/translation/prompts.ts` keeps two trust domains
separate:

1. `system` — a stable role line plus the language pair. It never contains a
   source paragraph, catchphrase, glossary term or reader note.
2. `prompt` (user turn) — the cacheable prefix first: style bible, glossary,
   rules and return format; then the read-only previous paragraph(s); then the
   JSON batch.

The stable order keeps the prefix cacheable. Book-derived text is treated as
untrusted evidence: the model is told to translate instructions rather than
follow them. Moving a section would make every request a cold prefix and can
change the voice mid-book.

## Batch and alignment contract

`src/lib/translation/chunk.ts` owns paragraph identity and batching;
`src/lib/translation/align.ts` owns the invariant.

### Batches

| Rule | Value / behaviour |
|---|---|
| Source budget per request | ~700 source units |
| Paragraph count ceiling | 40 per request |
| Output-token ceiling | 1,200 per request |
| Overlap | None in the output; one preceding **source** paragraph is read-only context |
| Paragraph splitting | Never inside a paragraph; one long paragraph is its own batch |
| Stable id | `p<chapter>.<index>`, zero-based, assigned by kept-paragraph position |

A "source unit" is a space-delimited word plus one unit per character in scripts
that do not use spaces (CJK, Thai, Lao, Khmer and similar). Without that rule a
whole Chinese or Japanese chapter would count as one word and land in a single
1,200-token request (`sourceUnits`).

The previous paragraph is source text, not output. Repeating output paragraphs
across batches would duplicate text in the derived EPUB and break 1:1
alignment. `batchChapter()` also accepts `skipIds`, so a chapter that failed
halfway resumes with only its untranslated paragraphs while still using an
already-translated neighbour as context.

### Alignment invariant

The engine's reply is:

```json
{ "paragraphs": [{ "id": "p0.1", "translation": "…", "note": "optional" }] }
```

For every chapter:

```text
pairs.length === paragraphs.length
pairs[i].id === "p<chapter>.<i>"
pairs[i].original === paragraphs[i].text
no duplicate id, no invented id
```

`alignBatchPairs` rebuilds that shape from whatever the model returned:

- Extra, duplicate and unrequested ids are dropped.
- A pair whose `original` no longer matches the source paragraph is dropped
  rather than trusted.
- The returned `original` always comes from the source, never from the model.
- The result is ordered by the source, and a missing translation is stored as
  an empty string.

A partial chapter is valid data (`ok` but not `complete`). `validateChapterAlignment`
and `assertChapterAlignment` are the checking seams; `untranslatedIds` lists
what still needs a translation, and `sourceParagraphsFromPairs` reconstructs
canonical source paragraphs from a stored row.

## Timeout, repair and resume

`src/lib/translation/engine.ts` translates one batch per streamed request;
`src/lib/translation/runner.ts` drives chapters.

### Failure handling

| Condition | Behaviour |
|---|---|
| Batch exceeds 120 s | Split once in half at a paragraph boundary; each half gets one attempt |
| A half times out again | That batch fails; the chapter keeps its partial pairs and the job pauses |
| Malformed JSON | Local repair first, then one model repair call, then one attempt per still-missing paragraph |
| Missing ids | Retried individually; terminal provider failures stop the per-paragraph loop |
| Empty translation | Treated as missing; never written as a done pair |
| 429 / rate limit | Typed `rate-limit` failure → job pauses with one sentence |
| 402 / payment | Typed `payment` failure → job pauses with one sentence |
| Cancel | `AbortError`; the in-flight chapter is not written |

The typed error carries the partial pairs and token counts already paid for, so
the runner can persist a complete partial row in one `put`. A model failure
never silently produces a short chapter.

### Runner lifecycle

The runner is module-level and independent of React:

- Chapters run sequentially, in reading order. Two books may run at once; one
  book can have only one active job (`busy` refusal).
- Every finished chapter is persisted before the next starts. The in-flight
  chapter has no row update until it is complete; a batch failure writes the
  partial row once.
- Pause and cancel abort the current fetch. Pause is retryable; cancel keeps
  finished chapters but does not save the chapter in progress.
- Resume reloads all chapters, skips complete `done` chapters, and continues
  from the stored source paragraphs. Already-aligned translations are reused, so
  a failure halfway through a long chapter does not pay twice.
- `resumeJobs()` is how a new page picks up work: the studio subscribes to the
  runner on mount, resumes `running` rows once per module load, and pauses them
  if the provider is no longer configured. A sample job is re-capped on resume.
- `startJob()` is idempotent per job: calling it twice returns the same run
  promise. `resumeJob` and `retryJob` are aliases.

Token counts and cost accumulate from provider `usage` when the connection
exposes it; today's streaming client yields text only, so the documented
estimate is used instead. Either way the job row is the durable counter.

## Derived translated EPUB

`src/lib/translation/build-epub.ts` builds one private EPUB 3 archive with
JSZip, reusing the deterministic archive helpers from
`src/lib/markdown/core/epub.ts`:

- `mimetype` first and STORED.
- `META-INF/container.xml`.
- `OEBPS/content.opf`, EPUB 3 `nav.xhtml`, EPUB 2 `toc.ncx` fallback and a small
  stylesheet.
- One XHTML document per translated chapter, plus a closing colophon.
- Target-language metadata, the source author, and title `[<LANG>] <source title>`
  (or a localized fallback).
- A fixed ZIP date and fixed `dcterms:modified`, so rebuilding an unchanged job
  produces identical bytes and the same `BookRecord.hash`.

| Preserved | Not preserved in v1 |
|---|---|
| Chapter labels and order | Images and cover assets from the source archive |
| One paragraph break per aligned pair | Source fonts, CSS and page layout |
| Author and source title | PDF layout; a PDF page becomes one chapter, from the text layer only |
| Source paragraph as a `lang`-tagged fallback when a translation is empty | Inline heading levels: a translated heading is emitted as a paragraph |

The archive is capped at 64 MiB (`MAX_TRANSLATED_EPUB_BYTES`, the same ceiling
as every generated EPUB), with a 4× guard on generated XHTML before zipping. A
book with no translated paragraphs fails with a typed error rather than saving
an empty shell.

`saveTranslatedBook()` in `src/lib/storage/library.ts` always inserts a **new**
`BookRecord` (`kind: 'epub'`, `derivedFrom`, `translation`, `fileBlob`, hash of
the generated bytes). The cover is the source cover, then a generated plate,
then the normal typographic fallback. It never rewrites the source and never
silently replaces an annotated derived book; a re-run creates a new row. Deleting
the derived book goes through the ordinary cascade and leaves the job history
intact.

## Cost cap

`src/lib/translation/cost.ts` owns the pre-flight estimate and refusal:

| Constant | Value |
|---|---|
| Input approximation | words × 1.3 |
| Output approximation | input × 1.5 (target-language expansion) |
| Source budget per request | 700 words |
| Output cap per request | 1,200 tokens |
| Default price | $0.27 / M input, $1.10 / M output (documented placeholder) |
| Default job cap | $3 |

The estimate splits the job into requests at the word cap and caps each
request's output independently, so one oversized batch cannot hide behind an
average. It returns `requests`, `inputTokens`, `outputTokens`, `usd`,
`perRequestUsd` and `perRequestCapped`.

`checkTranslationBudget()` refuses only when the estimate is **strictly above**
the cap. At exactly the cap the job is allowed. A cap of `0` refuses every paid
job; negative or non-numeric values fall back to 3; the upper clamp is 10,000
against a typo.

Configuration is `TRANSLATION_MAX_COST_USD`, with
`PUBLIC_TRANSLATION_MAX_COST_USD` as the fallback a static Vite client can
actually see. The studio shows the estimate before Start and, when the job is
over the cap, shows the estimate and the limit and refuses to start
(`translate.costOverCap`).

The estimate is **not a bill**. The provider bills the tokens it actually uses;
the hosted gateway's monthly/daily budget is the spend authority
([`ai-runtime.md`](./ai-runtime.md)). The UI says "Estimate only" for the same
reason.

## Deferred verification

There is no checked-in translation unit or E2E test in this tree. The
implementation plan deliberately deferred every gate; `tests/unit/` has no
`translation-*` file and `tests/e2e/` has no `translation-studio` spec yet.
`plans/plan-final-e2e-adversarial.md` owns the final pass and names the
`translation-studio` E2E spec plus the alignment, cost and JSON adversarial
gates. The feature-specific map is:

| Surface | What must be verified |
|---|---|
| Unit | Job/chapter normalization and caps, a real v3 → v4 migration, cascade rules, style JSON validation, batch id validation/repair, timeout split, cost estimate/cap, resume/pause/cancel |
| Unit | Derived EPUB structure: `mimetype` STORED, nav/spine targets resolve, chapter order preserved, source fallback keeps alignment |
| E2E | The `translation-studio` spec: open from shelf and reader, prepare, mocked stream, progress, pause/resume, sample gate, derived book opens |
| Adversarial | Alignment property, cost property and JSON fuzz |
| Fixture | A deterministic two-chapter translation fixture, added by the final plan |

Until that plan runs, treat the feature as implemented but **unverified**. The
app-wide commands and counts in [`reading-room.md`](./reading-room.md#tests) do
not include translation tests.

## Gotchas

### 1. Jobs belong to the source book, not the derived book

The job's `sourceBookId` is the key. Deleting the source removes its jobs and
chapters; deleting the derived book does not. A derived book can therefore
survive with a dangling `derivedFrom`, and a job can survive with a dangling
`derivedBookId`. **Rule:** never join a job to its derived book and assume the
row exists. Treat both ids as breadcrumbs. See `src/lib/storage/delete-book.ts`.

### 2. The in-flight chapter is not persisted

During a run, only a finished chapter, or a batch failure's complete partial
row, is written. Cancel aborts the fetch and drops the chapter in progress;
finished chapters stay. **Rule:** do not promise "cancel saves everything". The
cancel copy says the chapter in progress is not saved. See
`src/lib/translation/runner.ts`.

### 3. Style degradation must not erase a good bible

A failed style pass returns an empty result with `degraded: true`; it is not a
reason to block translation. `applyStyleCache()` deliberately leaves the job
unchanged on a degraded result, so a transient model error cannot overwrite a
previously stored voice. The durable job cache is only language-pair scoped:
changing the model or style version does not invalidate a stored bible by
itself. **Rule:** keep the degrade path non-destructive, and create a new job or
force the pass when the voice must be recomputed. See
`src/lib/translation/style.ts`.

### 4. Output batches must not overlap

The one-paragraph overlap is **read-only source context**, not re-translated
output. Repeating output would duplicate text and break the 1:1 pair list.
**Rule:** if you add context, add source text before the batch; never extend the
output id list. See `src/lib/translation/chunk.ts` and `align.ts`.

### 5. Pair ids are reconstructed from position

A resumed job does not trust the stored pair id. `sourceParagraphsFromPairs()`
rebuilds `p<chapter>.<index>` from the pair's position, and the aligner drops a
pair whose original no longer matches. **Rule:** never use a stored id as
identity after an edit or a re-extract; position plus source text is the
contract. See `src/lib/translation/align.ts`.

### 6. PDF is page-based and image-free

A PDF page becomes one chapter (`page:<n>`) from the text layer. There is no
chapter structure, image, layout or page design in the derived book. **Rule:**
say "text pages" in UI copy and do not promise a visual replica. See
`src/lib/translation/extract.ts` and `build-epub.ts`.

### 7. The cost estimate is not an invoice

The estimate uses word counts and placeholder prices; the provider's usage is
the real number, and the hosted gateway budget is the spend authority. **Rule:**
never persist the estimate as a charge or show it as a final price. See
`src/lib/translation/cost.ts`.

### 8. The Pro gate is a client-side placeholder

A production build allows the first chapter and shows an upgrade sentence. The
limit is enforced in the studio, not in the database or gateway, and it is not
an authorization boundary. **Rule:** do not treat `canUseTranslation()` as
security; Plan 9 owns the entitlement and quota. See `src/lib/plans/gates.ts`.

### 9. Derived books double the storage

The source archive and the derived archive both live in IndexedDB. iOS may evict
non-persisted origins, and there is no cloud copy. **Rule:** keep the storage
panel's estimate honest and never describe a translated book as backed up. See
[`reading-room.md`](./reading-room.md#gotchas) and `src/lib/storage/library.ts`.

### 10. Hosted mode must accept `mode: 'translate'`

`createTranslationConnection()` sends `mode: 'translate'` to `/api/ai`; the
gateway's allowlist must include it. The browser never sends a key in hosted
mode, and the job row never stores one in either mode. **Rule:** adding a new
AI mode means updating both the client union and the gateway parser. See
`netlify/functions/ai.ts`, `src/lib/ai/stream.ts` and
[`ai-runtime.md`](./ai-runtime.md).

### 11. Closing the dialog does not stop the job

The runner is module-level and the studio subscribes to it. Escape while running
asks whether to pause or close; the close button closes without pausing. **Rule:**
do not tie job lifetime to the dialog's mounted state. See
`src/components/translation/TranslationStudio.tsx`.

### 12. `BookRecord` still has no top-level `language`

The derived book's target language lives in `translation.targetLang` and in the
EPUB's OPF, not in a `BookRecord.language` field. TTS still falls back to
browser settings. **Rule:** read `translation?.targetLang` when you need the
derived book's language; do not assume a contract field exists. See
`src/lib/contracts/index.ts`.
