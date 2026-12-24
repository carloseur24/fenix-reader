# Plan — Markdown → EPUB 3 on the home shelf

> **Superseded 2026-12-08.** The user chose to keep the roadmap's ingest-level
> path ([`plan-reader-core.md`](./plan-reader-core.md), `markdown-it`,
> `BookRecord.sourceFormat`, `src/lib/markdown/core/`) and merge the skill
> rules into it. Continue in
> [`md-to-epub-merge.md`](./md-to-epub-merge.md). Phases 1–3 below are the
> completed shelf-level attempt and are kept as a record; **Phase 4 is not
> started** and must not run.

## Goal

A reader drops a Markdown file (`.md` / `.markdown`) on the home shelf, or uses
a dedicated **Import Markdown** action. The app converts it, entirely in the
browser, into a valid EPUB 3 package following the supplied `md-to-epub` rules,
then sends that EPUB through the existing ingest path. The result is a normal
book on the shelf with every reader benefit: pagination, exact resume,
appearance, bookmarks, notes, Ask, Listen and the delete cascade.

The supplied `md-to-epub` skill is the conversion contract. It is **not** a
prompt sent to the Ask agent: the Ask skills only build prompts and may never
write storage, and a static PWA cannot run a Python interpreter. The converter
is deterministic local code, so it works offline, costs no tokens and always
produces the same EPUB for the same source.

## Non-goals

- Native Markdown rendering in the reader. The user said Markdown will be
  supported natively later; this plan only adds the EPUB bridge.
- Editing Markdown in-app, a Markdown source viewer, or a re-convert button.
- YAML front matter, footnotes, definition lists, custom stylesheets, or remote
  images. Images render as their alt text in v1.
- Cover generation for converted books (the existing Cover Studio can add one
  after import).
- Any new Ask-agent skill or any model call.
- Any new IndexedDB store, `BookRecord` change or `DB_VERSION` bump.

## Frozen decisions

| Item | Decision |
|---|---|
| Entry points | Main file picker accepts `.md`, drop anywhere on the shelf, header **Import Markdown** button and an empty-shelf link |
| Pipeline | `File.text()` → preprocess → `marked` (GFM) → postprocess → chapter split → XHTML/OPF/nav/NCX → ZIP → `ingestFile()` |
| Markdown parser | `marked` (GFM: tables, fenced code, task lists). Raw HTML is escaped, never parsed. Links allow only `http:`, `https:` and `mailto:`; images render alt text only. |
| ZIP writer | `jszip` declared as a direct dependency (it is already in the tree through epub.js). `mimetype` is the first entry and `STORE`d; everything else is `DEFLATE`d. |
| EPUB version | EPUB 3 package + `nav.xhtml`; `toc.ncx` included for EPUB 2 readers. `mimetype` is `application/epub+zip`. |
| Chapter model | First `<h1>` is the book title. Everything before the first `<h2>` is `OEBPS/chap_00.xhtml` labelled **Overview**; each `<h2>` starts one chapter. `<h3>`+ stay inside their chapter. |
| Determinism | Fixed `dcterms:modified` (`1970-01-01T00:00:00Z`), content-derived identifier, fixed ZIP dates. Re-importing the same Markdown dedupes through the existing hash. |
| Limits | Source `.md` ≤ 8 MiB, ≤ 500 chapters. Empty file rejected. Generated EPUB stays under the ingest 64 MiB cap. |
| Styling | External `OEBPS/style.css` with the supplied rules plus inline styles on task items and inline code. Body typography is **not** inlined, so fenixReader's appearance panel keeps control. |
| Security | No raw HTML, no `<script>`, `<iframe>`, `<object>`, `<embed>`, `<form>`, `<input>` or event-handler attributes in the output. No network requests during conversion. |
| Bundle | The converter is dynamically imported only when a Markdown file is imported; normal EPUB/PDF imports never download `marked` or `jszip` for this. |
| Ask agent | The eight-skill registry is untouched. Conversion is a shelf action, not a model task. |

## Supplied rules that must survive implementation

These are the exact behaviours from the `md-to-epub` skill, adapted only where
fenixReader owns the reader chrome.

### Preprocess

- Read UTF-8, strip a leading BOM, normalise CRLF/CR to LF.
- Outside fenced code blocks, insert a blank line between consecutive bold
  metadata lines (for example `**Depends on:**` followed by `**Files:**`), and
  before a list item that immediately follows a non-blank, non-list line.
- Never rewrite text inside ``` / ~~~ fences.

### Render and postprocess

- Task items must use `display: block` and no marker, so readers that force
  `li { display: list-item }` cannot add a second bullet:

```html
<ul class="task-list" style="list-style: none; padding-left: 0; margin-left: 0;">
<li class="task-item" style="display: block; list-style: none; margin-left: 0; padding-left: 1.5em; text-indent: -1.5em; margin-bottom: 0.85em;"><span class="checkbox" style="display: inline-block; width: 1.5em; text-indent: 0;">&#9744;</span> Text</li>
<li class="task-item" style="display: block; list-style: none; margin-left: 0; padding-left: 1.5em; text-indent: -1.5em; margin-bottom: 0.85em;"><span class="checkbox" style="display: inline-block; width: 1.5em; text-indent: 0;">&#9745;</span> Done</li>
</ul>
```

`&#9744;` is unchecked, `&#9745;` is checked.

- Inline `<code>` outside `<pre>` gets the pill style and wrap points:

```html
<code style="font-size: 0.88em; background-color: rgba(128, 128, 128, 0.16); border: 1px solid rgba(128, 128, 128, 0.28); border-radius: 4px; padding: 0.1em 0.35em; overflow-wrap: break-word; word-break: break-word;">src/lib/epub/ingest.ts</code>
```

Insert `<wbr />` after `/`, `::` and `-&gt;` (and a literal `->` if it survives
before escaping). Insert `&#8288;` between `</code>` and an immediately
following `. , ; : ! ?` so the punctuation stays bound to the pill. Do not
insert either inside `<pre><code>`.

- Self-close `<br>` and `<hr>` as `<br />` and `<hr />`.
- Escape all metadata and heading strings with XML escaping.
- Validate every XHTML/XML document with `DOMParser(..., 'application/xml')`
  before the ZIP is written; a `parsererror` document fails the conversion.
- Normalise named HTML entities (`&nbsp;`, `&mdash;`, …) to numeric references;
  XML does not define them without a DTD.

### Chapter split

- Extract the title from the first `<h1>` (decode entities first), strip tags,
  collapse whitespace and cap at 200 characters.
- `chap_00.xhtml` is the content before the first `<h2>`, labelled **Overview**.
  If the document begins with an `<h2>`, the Overview still exists and contains
  the `<h1>` if one was present; if there is no pre-H2 content at all, the
  Overview is the title page.
- Each `<h2>` section is `chap_01.xhtml`, `chap_02.xhtml`, …; the label is the
  cleaned `<h2>` text, capped at 200 characters, with a `Section N` fallback.
- Never split an `<h2>` nested inside a blockquote or list: only top-level
  headings start a chapter.

### CSS (`OEBPS/style.css`)

Must contain, at minimum:

- `body` sans-serif stack (`-apple-system, BlinkMacSystemFont, "Segoe UI",
  Roboto, Helvetica, Arial, sans-serif`), `line-height: 1.55`,
  `text-align: left`, `hyphens: none`, readable padding and ink/paper colours.
- `li { margin-bottom: 0.85em !important; }`.
- `ul.task-list { list-style: none !important; padding-left: 0 !important;
  margin-left: 0 !important; }`.
- `li.task-item { display: block !important; list-style: none !important;
  margin-left: 0 !important; padding-left: 1.5em !important;
  text-indent: -1.5em !important; margin-bottom: 0.85em !important; }`.
- `li.task-item > span.checkbox { display: inline-block !important;
  width: 1.5em !important; text-indent: 0 !important; }`.
- `code` pill rules with `overflow-wrap: break-word; word-break: break-word;`.
- `pre` horizontal/soft wrapping, `pre code` without the pill.
- table borders, blockquote rule, heading spacing, `img { max-width: 100% }`.

The external CSS may use `!important`; **no inline body style** with
`font-family`, `font-size` or `line-height` is emitted. fenixReader injects its
own `!important` typography for the appearance panel, and an inline body style
would beat it. In other EPUB readers the external CSS still applies.

## Contracts (frozen for every phase)

### `src/lib/markdown/types.ts`

```ts
export const MARKDOWN_EXTENSIONS = ['.md', '.markdown'] as const;
export const MARKDOWN_ACCEPT = '.md,.markdown,text/markdown';
export const MAX_MARKDOWN_BYTES = 8 * 1024 * 1024;
export const MAX_CHAPTERS = 500;

export type MarkdownEpubWarning = 'no-title';

export interface MarkdownEpubResult {
  blob: Blob;
  title: string;
  chapterCount: number;
  warnings: MarkdownEpubWarning[];
}

export interface MarkdownEpubOptions {
  signal?: AbortSignal;
}
```

### `src/lib/markdown/errors.ts`

```ts
export type MarkdownEpubErrorCode =
  | 'empty'
  | 'too-large'
  | 'not-markdown'
  | 'too-many-chapters'
  | 'parse-failed'
  | 'package-failed'
  | 'aborted';

export class MarkdownEpubError extends Error {
  readonly code: MarkdownEpubErrorCode;
  constructor(code: MarkdownEpubErrorCode, detail?: string);
}
```

The module stays locale-free. Phase 2 maps codes to `errors.md*` i18n keys.

### Module surface

```ts
// preprocess.ts
export function preprocessMarkdown(source: string): string;

// render.ts
export function renderMarkdownBody(source: string): string;

// chapters.ts
export interface MarkdownChapter {
  id: string;          // chap_00, chap_01, …
  label: string;       // Overview or the cleaned h2 text
  html: string;        // XHTML fragment, no <html> shell
}
export function splitChapters(bodyHtml: string): {
  title: string | null;
  chapters: MarkdownChapter[];
};

// xhtml.ts
export function escapeXml(value: string): string;
export function assertWellFormedXml(xml: string, label: string): void;

// convert.ts
export function isMarkdownFile(file: Pick<File, 'name' | 'type'>): boolean;
export async function convertMarkdownText(
  markdown: string,
  options: { sourceName: string; signal?: AbortSignal },
): Promise<MarkdownEpubResult>;
export async function convertMarkdownToEpub(
  file: File,
  options?: MarkdownEpubOptions,
): Promise<MarkdownEpubResult>;

// index.ts
export * from './types';
export * from './errors';
export * from './convert';
```

### Generated package

```
mimetype                      application/epub+zip, STORED, first entry
META-INF/container.xml
OEBPS/content.opf             EPUB 3 manifest/spine, toc="ncx"
OEBPS/nav.xhtml               EPUB 3 navigation
OEBPS/toc.ncx                 EPUB 2 fallback
OEBPS/style.css
OEBPS/chap_00.xhtml           Overview
OEBPS/chap_01.xhtml           first h2
...
```

`content.opf` carries `dc:identifier`, `dc:title`, `dc:language`, and
`<meta property="dcterms:modified">`. The identifier is
`urn:fenix-reader:markdown:<16 hex>` derived from the normalised Markdown
(two FNV-1a 32-bit passes with different seeds); no random UUID. ZIP entries use
a fixed date (`new Date('1980-01-01T00:00:00Z')`).

### Phase 2 integration surface

```ts
// src/lib/markdown/ingest.ts
export interface MarkdownIngestOptions {
  onPhase?: (phase: 'converting' | IngestPhase) => void;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}
export async function ingestMarkdownFile(
  file: File,
  options?: MarkdownIngestOptions,
): Promise<ImportResult>;
```

It converts, wraps the generated ZIP in a `File` named `<safe-title>.epub`, and
delegates to `ingestFile`. Conversion errors become `IngestError` with the
matching `errors.md*` key. No storage write happens in the converter.

## Phase 1 — Converter engine, packaging and unit tests

**Scope**

- Create: `src/lib/markdown/{types,errors,preprocess,render,chapters,xhtml,entities,package,zip,convert,index}.ts`
- Edit: `package.json`, `package-lock.json` (add `marked` and an explicit
  `jszip@^3.10.2`)
- Create: `tests/unit/markdown-preprocess.test.ts`,
  `tests/unit/markdown-render.test.ts`, `tests/unit/markdown-epub.test.ts`
- Do not touch: `src/components/**`, `src/pages/**`, `src/i18n/**`,
  `src/lib/epub/**`, `src/lib/contracts/**`, `src/lib/db/**`,
  `src/lib/storage/**`, `src/lib/agent/**`, `tests/e2e/**`

**Tasks**

- [x] Add `marked` (current major, verified against Context7) and `jszip` as
      direct dependencies. Use npm, keep `package-lock.json` authoritative, and
      report the installed versions. Do not add a second Markdown or ZIP
      library.
- [x] Implement `types.ts` and `errors.ts` exactly as contracted.
- [x] Implement `preprocessMarkdown` with the bold-metadata blank line, the
      list-after-paragraph blank line, CRLF/BOM normalisation and fence
      passthrough.
- [x] Implement `renderMarkdownBody` with marked GFM, raw HTML escaped, link
      scheme allow-list, alt-text-only images, fenced code untouched by the
      inline-code pass, exact task-list markup, inline-code pill + `<wbr />` +
      `&#8288;` rules, and self-closed voids.
- [x] Implement `splitChapters` with a top-level-only `<h2>` split (a
      `<template>`/DOM walk is acceptable), h1 title extraction, Overview and
      the 500-chapter cap.
- [x] Implement `xhtml.ts`, `entities.ts`, `package.ts`, `zip.ts` and
      `convert.ts`: chapter shells, OPF, nav, NCX, CSS, deterministic
      identifier/modified/zip dates, mimetype first + STORE, DEFLATE for the
      rest, XML validation, forbidden-markup scan.
- [x] Unit-test preprocessing: bold metadata, tight list after a paragraph,
      fenced code untouched, CRLF/BOM.
- [x] Unit-test rendering: both checkbox glyphs, parent `ul.task-list`, inline
      code `<wbr />` after `/`, `::`, `-&gt;`, `&#8288;` before punctuation, no
      `<wbr />` inside `<pre>`, escaped `<script>`/`<img onerror>`,
      `javascript:` link dropped, alt text for images, tables, named entities.
- [x] Unit-test packaging: title and chapter count, every XHTML/XML parses,
      `mimetype` is the first entry and method 0, other entries are deflated,
      manifest ids match spine ids and nav targets, duplicate conversion bytes
      are identical, empty/oversized/too-many-chapters errors, CSS contains the
      required rules and the output has no forbidden tag/attribute.
- [x] Keep the converter import-safe for `astro build`: no `window`,
      `document` or `indexedDB` at module scope.
- [x] Do not add an Ask-agent skill, a DB store, a contract field or a cover.

**Out of scope**

Shelf components, i18n, reader components, `src/lib/epub/**`, contracts, DB,
E2E specs. The only package change is `marked` + `jszip`.

**Gate**

```bash
npm test
npx tsc --noEmit
```

Expected: both exit 0; every new unit test passes; the existing suite still
passes. Report the exact commands, exit codes, test counts and tail output.

## Phase 2 — Shelf import wiring and home entry points

**Depends on:** Phase 1. **Files:** `src/lib/markdown/ingest.ts`,
`src/components/library/Library.tsx`, `src/components/library/EmptyShelf.tsx`,
`src/components/library/library.css`, `src/i18n/en/shelf.ts`,
`src/i18n/es/shelf.ts`, `src/i18n/en/errors.ts`,
`src/i18n/es/errors.ts`, `src/lib/epub/ingest.ts` (the accept constant only).

**Scope**

- [x] Create `src/lib/markdown/ingest.ts` exactly as contracted. It imports the
  frozen Phase 1 engine, maps `MarkdownEpubError` codes to `IngestError` keys,
  converts markdown warnings to `MessageKey`s, and calls `ingestFile`.
- [x] Edit `Library.tsx`: route `.md`/`.markdown` through `ingestMarkdownFile`,
  keep EPUB/PDF on `ingestFile`, add a `'converting'` phase label, update the
  skip notice to mention Markdown, and add the dedicated Markdown
  picker/button.
- [x] Edit `EmptyShelf.tsx`: a second, quieter **Import Markdown** action next
  to **Choose files**; keep the primary CTA primary.
- [x] Edit `library.css` only for the new secondary action/hint; reuse
  `.lib-btn`. (No new rule was needed; existing classes cover it.)
- [x] Add English and Spanish keys:
  `shelf.importMarkdown`, `shelf.orImportMarkdown`,
  `shelf.phaseConvertingMarkdown`, `shelf.mdHint`, `shelf.mdNoTitle`,
  `errors.mdEmpty`, `errors.mdTooLarge`, `errors.mdTooManyChapters`,
  `errors.mdConvertFailed`, `errors.mdUnsupported`.
  Update `shelf.acceptedFormats` to `.epub · .pdf · .md`, the empty-shelf body
  to mention Markdown, and the skipped-import sentence to list Markdown.
- [x] `ACCEPTED_FILE_TYPES` becomes `.epub,.pdf,.md,.markdown`; keep
  `isSupportedFile` EPUB/PDF-only so a direct `ingestFile('.md')` still fails
  honestly. The Library uses `isMarkdownFile` for routing.
- [x] Dynamically import `ingestMarkdownFile` on first Markdown import so the
  converter stays out of the normal EPUB/PDF shelf bundle.
- [x] On success reuse `shelf.added`; push `shelf.mdNoTitle` when the converter
  warns. Conversion failures show `file.name — <sentence>` like other imports.
- [x] No DB, contract, reader or Ask-agent changes. No new dependency.

**Out of scope**

`src/lib/markdown/{types,errors,preprocess,render,chapters,xhtml,entities,package,zip,convert,index}.ts`
are frozen; fix only a real bug and report it. `src/lib/contracts/**`,
`src/lib/db/**`, `src/lib/agent/**`, `src/pages/**`, `tests/**`.

**Gate**

```bash
npm test
npx tsc --noEmit
npm run build
```

Expected: all exit 0; the production build succeeds and the markdown converter
is not in the entry bundle (it is a lazy chunk). Report the build output and the
asset names that contain `marked`/`jszip`.

## Phase 3 — End-to-end coverage and reference doc

**Depends on:** Phase 2. **Files:** `tests/e2e/md-epub.spec.ts`,
`docs/reference/markdown-to-epub.md`, `README.md`,
`docs/reference/reading-room.md`.

**Scope**

- [x] Create `tests/e2e/md-epub.spec.ts`. Use an inline Markdown buffer with
  the exact dedicated accept string (a bare `input[accept*=".md"]` matches both
  pickers); no fixture download and no network.
- [x] Cover:
  - Import a document with an h1, two h2s, a task list, inline code with a long
    path, a table and a fenced code block. Assert the shelf card, the book title,
    `kind: 'epub'`, the chapter count and the stored EPUB blob.
  - Open the reader and assert the chapter text, `li.task-item` with no marker,
    the checkbox span, `<wbr />` + `&#8288;` in inline code, and no `<wbr />`
    inside `pre code`.
  - Re-import the same Markdown and assert the duplicate path (one book).
  - Empty and oversized Markdown show the specific errors and create no book.
  - A raw-HTML/`javascript:` document stores escaped text and no forbidden
    tags.
- [x] Create `docs/reference/markdown-to-epub.md`: pipeline diagram, frozen
  rules, chapter model, determinism/dedupe, limits, security model, reader
  appearance adaptation, how to add a syntax feature, and the test map.
- [x] Update `README.md` (supported import formats and the home entry point) and
  `docs/reference/reading-room.md` (module map row, test map and any gotcha).
- [x] Do not change source outside a defect the new spec proves; report any such
  fix with the failing assertion. (No source defect: 7/7 new tests and the
  ingest smoke passed.)

**Out of scope**

New dependencies, DB/contract changes, native Markdown reading, cover
generation, Ask-agent skills.

**Gate**

```bash
npm test
npx tsc --noEmit
npm run build
npx playwright test tests/e2e/md-epub.spec.ts
npx playwright test tests/e2e/ingest.spec.ts
```

Expected: unit tests, type-check and build exit 0; the new spec passes every
test; the ingest smoke still passes. Report the Playwright summary lines.

## Phase 4 — Adversarial verification

**Depends on:** Phase 3. **Files:** `tests/unit/markdown-fuzz.test.ts`,
`tests/e2e/md-epub.spec.ts`, `docs/reference/markdown-to-epub.md`, and any
Phase 1–2 file only for a P0/P1 fix.

**Blocked 2026-12-08:** this phase has **not started**. The concurrent
`plan-reader-core.md` Phase 1 now owns `src/lib/epub/ingest.ts` (source-level
Markdown conversion), `src/lib/contracts/index.ts` (`sourceFormat`) and
`src/lib/markdown/core/`. Running Phase 4 would edit shared files and add a
fuzz gate for a converter that may be replaced. Resume only after one Markdown
path is chosen.

**Scope**

- Add a seeded property/fuzz suite (200 generated documents) over headings,
  nested lists, task items, tables, fences, inline code, entities, raw HTML,
  unicode controls and very long tokens. For each: conversion succeeds or fails
  with a declared error; every generated XHTML parses as XML; nav targets,
  manifest ids and spine ids agree; `mimetype` is first and STORE; the same
  input produces identical bytes; no forbidden tag or event attribute exists.
- Run a fresh-context adversarial review with break-it rules: XSS through
  Markdown, XML injection, entity handling, zip ordering, DoS via huge nesting
  or long lines, memory, duplicate detection, reader breakage. Report P0/P1/P2.
- Fix every P0/P1 inside the files this plan owns; add a regression assertion
  for each. Do not weaken the forbidden-markup scan or the XML gate to make a
  test pass.
- Update the security section of the reference doc with the fuzz rules and the
  review result.

**Out of scope**

New dependencies, changes to EPUB ingest/zip guard, contracts, DB, reader or
Ask agent.

**Gate**

```bash
npm test
npx tsc --noEmit
npm run build
npx playwright test tests/e2e/md-epub.spec.ts
```

Expected: all exit 0; the fuzz suite passes; the adversarial review reports
**no open P0/P1** (P2s may be documented as accepted limits). Report the exact
commands and the review verdict.

## Risks and notes

- **New dependency:** `marked` is the one new package. It is lazy-loaded with
  the converter; if its API shifts, pin the installed major and adapt the
  renderer, never hand-roll a second parser.
- **JSZip determinism:** fixed entry dates and a fixed modified date are what
  make dedupe work. Do not introduce `Date.now()` or a random UUID into the
  package.
- **Reader appearance:** the absence of inline body typography is deliberate.
  The external CSS still serves Foliate/KOReader; fenixReader keeps its font,
  size and line-height.
- **Named entities:** XML has no `&nbsp;` without a DTD. Normalise them or the
  XHTML gate fails — do not relax the gate.
- **Images:** alt text only in v1; remote images would break offline reading and
  the reader strips external URLs anyway.
- **Markdown scope:** GFM tables, task lists and fenced code work. Footnotes,
  definition lists and YAML front matter are documented as unsupported.
- **No native MD reading:** this plan is the bridge. A future native Markdown
  reader must not duplicate the converter; it can read the same source.
