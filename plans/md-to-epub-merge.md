# Plan — Merge Markdown → EPUB into reader-core

> **Status 2026-12-09:** M1/M2 are merged into `plan-reader-core.md` Phase 1.
> The remaining M3 (seeded fuzz, adversarial review, full-suite triage) is
> extracted into `plan-final-e2e-adversarial.md` Phase 6. Do not execute this
> plan separately; FINAL deletes it.

## Decision

**2026-12-08:** the user chose to keep the roadmap's ingest-level Markdown path
([`plan-reader-core.md`](./plan-reader-core.md)) and merge the supplied
`md-to-epub` rules into it. The shelf-level `marked` implementation from
[`md-to-epub.md`](./md-to-epub.md) is removed at the end of this plan.

The surviving architecture:

- `src/lib/epub/ingest.ts` accepts `.md` / `.markdown`, converts through
  `src/lib/markdown/core/`, parses the generated EPUB through the ordinary
  EPUB path, stores `BookRecord.sourceFormat: 'md'` and hashes the **source
  bytes** with an `md:` prefix.
- One parser: `markdown-it`. Remove `marked`.
- One chapter model: the core's. Multiple H1s are chapters; a single H1 is the
  book title and H2s are chapters; no headings means one chapter. There is no
  separate **Overview** chapter. This is the roadmap's model; it matches the
  supplied skill for the common one-H1 technical document and documents the
  deviation.
- Front matter (`title`, `author`, `lang`) and the MD badge architecture stay.
  The badge UI is roadmap Phase 3's deliverable, not this plan's.
- The home entry point is the existing **main picker / drop zone**. There is no
  dedicated Markdown button and no second import branch.
- The skill rules ported here: task-list markup, inline-code pill + `<wbr />` +
  word joiner, external CSS, named-entity/XML gate, forbidden-markup gate, and
  the bold-metadata/list preprocess. NCX is added for EPUB 2 readers.
- No new dependency beyond `markdown-it` and `jszip`.

**Why this order:** the other session's Phase 1 is idle but complete; its
`src/lib/markdown/ingest.ts` is already a shim that calls `ingestFile`. Port the
rules while both engines still compile, then delete the dead `marked` engine and
its shelf branch in one green step.

## Execution status (2026-12-08)

- **M1 complete:** core `entities`, `preprocess`, `finalize`, task lists, inline
  code, CSS, XML/forbidden gates and NCX; 495 unit tests (451 old + 44 core),
  tsc and build green.
- **M2 complete:** old `marked` engine/shim/tests deleted, `marked` removed
  from the package, the shelf has one picker/drop and calls `ingestFile`,
  `EmptyShelf` has one button, e2e rewritten to the two-chapter core model,
  docs updated. 449/450 unit (the M1 ZIP-order assertion predated `source.md`),
  tsc/build and 8/8 targeted e2e green. M3 fixed the assertion.
- **M3 complete:** 521 unit tests in 51 files (the concurrent reader-core
  Phase 4/5 tests joined the tree; this merge's P1 fix adds 5), tsc/build and
  8/8 targeted e2e green; 200-document fuzz (200×2 determinism) green; two P1s
  fixed (the fuzz's raw-tag false positive and the review's ZIP expansion
  bypass); the full-suite triage was 71 passed / 3 failed / 2 skipped, the three
  category (b) Ask/offline drift outside the Markdown path. `source.md` is the
  original Markdown entry; it is in the manifest but not the spine. Three P2s
  are accepted below.

## Phase M1 — Port the skill rules into `src/lib/markdown/core/`

**Depends on:** none. **Files:** `src/lib/markdown/core/preprocess.ts`,
`src/lib/markdown/core/entities.ts`, `src/lib/markdown/core/render.ts`,
`src/lib/markdown/core/chapters.ts`, `src/lib/markdown/core/epub.ts`,
`src/lib/markdown/core/convert.ts`, `tests/unit/markdown-core-*.test.ts`.

Do not touch the old `src/lib/markdown/*.ts` engine, the shelf, i18n,
`src/lib/epub/ingest.ts`, contracts, or package.json in this phase. The old
engine stays compilable until M2.

### M1 tasks

- [x] Create `src/lib/markdown/core/entities.ts` by porting the proven
      `src/lib/markdown/entities.ts` logic: `sanitizeXmlChars` (replace invalid
      XML characters, including unpaired surrogates, with U+FFFD),
      `normalizeEntities` (known HTML names → numeric; unknown names →
      `&amp;name;`; bare `&` escaped; XML built-ins preserved) and
      `decodeEntities` for titles/labels.
- [x] Create `src/lib/markdown/core/preprocess.ts` by porting
      `preprocessMarkdown`: BOM/CRLF normalisation, blank line between
      consecutive bold metadata lines, blank line before a list that follows a
      non-list prose line, fence passthrough, XML-character sanitisation.
      Call it in `convert.ts` after `parseFrontMatter` and before
      `splitMarkdownChapters`.
- [x] Add `finalizeFragment(html: string): string` to `core/render.ts` (or a
      new `core/finalize.ts`; export it from `core/index.ts`):
  - Task-list pass. Use a `<template>` DOM when available:
    - detect an `li` whose first meaningful text starts with `[ ]`, `[x]` or
      `[X]`; remove the marker; set
      `class="task-item"` and
      `style="display: block; list-style: none; margin-left: 0; padding-left: 1.5em; text-indent: -1.5em; margin-bottom: 0.85em;"`;
    - insert `<span class="checkbox" style="display: inline-block; width: 1.5em; text-indent: 0;">&#9744;</span> `
      (or `&#9745;` when checked) as the first child;
    - unwrap a single `<p>` child so the item is one readable line when
      possible;
    - tag the parent `ul` with
      `class="task-list"` and
      `style="list-style: none; padding-left: 0; margin-left: 0;"`;
    - strip any `<input>`; never emit two glyphs for a loose item.
  - Inline-code pass outside `<pre>`: add the exact pill style
    `font-size: 0.88em; background-color: rgba(128, 128, 128, 0.16); border: 1px solid rgba(128, 128, 128, 0.28); border-radius: 4px; padding: 0.1em 0.35em; overflow-wrap: break-word; word-break: break-word;`,
    insert `<wbr />` after `/`, `::` and `-&gt;`, and insert `&#8288;` between
    `</code>` and an immediately following `. , ; : ! ?`. No `<wbr />` or
    word joiner inside `<pre><code>`.
  - Self-close `<br>`, `<hr>`, `<img>` and `<wbr>` after any DOM
    serialization; normalise named entities last.
  - If the DOM is unavailable, return the entity-normalised HTML and let the
    XML gate run; browser and happy-dom both have a DOM.
- [x] Extend `core/epub.ts`:
  - Add the external CSS rules for the sans-serif body stack
    (`-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`),
    `line-height: 1.55`, `text-align: left`, `hyphens: none`,
    `li { margin-bottom: 0.85em !important; }`, the exact
    `ul.task-list` / `li.task-item` / `span.checkbox` block, the inline-code
    pill, `pre code` reset, tables, blockquote and `img { max-width: 100% }`.
    Do **not** emit inline body typography; fenixReader's appearance panel must
    win.
  - Replace the local XML helpers with `core/entities.ts`; hard-fail
    `assertWellFormedXml` when `DOMParser` is unavailable, and strip
    comments/CDATA/PIs before the entity-reference check.
  - Add `OEBPS/toc.ncx` (EPUB 2 fallback): manifest item
    `media-type="application/x-dtbncx+xml"`, `<spine toc="ncx">`, one
    `navPoint` per chapter, `playOrder` starting at 1, escaped labels.
    Validate the `.ncx` with `assertWellFormedXml`.
  - Keep the forbidden-markup scan; include the `.ncx` in the XML validation.
  - Keep the deterministic identifier, fixed modified date and fixed ZIP
    dates; `mimetype` remains first and STORED.
- [x] Update `core/convert.ts`:
  - call `preprocessMarkdown` before the split;
  - apply `finalizeFragment` to every chapter before packaging;
  - decode entities in front-matter/title/label values where they are cleaned;
  - keep the core chapter model (no Overview) and the existing limits.
- [x] Add focused unit tests:
  - `tests/unit/markdown-core-preprocess.test.ts` — BOM/CRLF, bold metadata,
    list-after-prose, fenced code untouched.
  - `tests/unit/markdown-core-render.test.ts` — exact task-list markup and
    glyphs, one glyph for loose items, no `<input>`, mixed/nested lists,
    inline-code `<wbr />` after `/`, `::`, `-&gt;`, `&#8288;` before
    punctuation, no wrap inside `<pre>`, escaped raw HTML, link allow-list,
    alt-text images, tables, named entities, self-closed voids.
  - `tests/unit/markdown-core-epub.test.ts` — ZIP order, `mimetype` first and
    method 0, other entries deflated, OPF/nav/NCX/spine agreement, every XML
    document parses, fixed metadata/identifier, byte-identical repeat
    conversion, CSS rules, forbidden-markup rejection, chapter model (single
    H1 → H2 chapters; multiple H1 → H1 chapters; nested headings do not split),
    limits and abort.
- [x] Do not add a new dependency; do not delete the old engine or its tests.

**Gate**

```bash
npm test
npx tsc --noEmit
npm run build
```

Expected: all exit 0. Both the old `marked` tests and the new core tests pass.

## Phase M2 — Remove the duplicate shelf path, `marked`, and the old engine

**Depends on:** M1. **Files:** `src/components/library/Library.tsx`,
`src/components/library/EmptyShelf.tsx`, `src/i18n/en/shelf.ts`,
`src/i18n/es/shelf.ts`, `src/i18n/en/errors.ts`,
`src/i18n/es/errors.ts`, `package.json`, `package-lock.json`,
`tests/e2e/md-epub.spec.ts`, `docs/reference/markdown-to-epub.md`,
`README.md`, `docs/reference/reading-room.md`, and deletion of the old
`src/lib/markdown/*.ts` engine + its three unit tests.

### M2 tasks

- [x] Delete the duplicate engine: `src/lib/markdown/{types,errors,preprocess,render,chapters,xhtml,entities,package,zip,convert,index,ingest}.ts`
      and `tests/unit/markdown-{preprocess,render,epub}.test.ts`. Keep
      `src/lib/markdown/core/` and the new `markdown-core-*` tests.
- [x] `Library.tsx`: remove `MARKDOWN_ACCEPT`/`MARKDOWN_EXTENSIONS`,
      `loadMarkdownIngest`, the local `isMarkdownFile`, the `ImportPhase`
      union and `'converting'`, `markdownInputRef`, the header **Import
      Markdown** button, the second hidden input and `onPickMarkdown`. Use
      `ingestFile` for every `isSupportedFile` file (it now accepts `.md`).
      Keep the existing progress, notices, duplicate, delete, cover and
      storage behaviour.
- [x] `EmptyShelf.tsx`: remove the second action and the `onPickMarkdown`
      prop; keep the empty-body mention, the small `shelf.mdHint` line and the
      `.epub · .pdf · .md` accepted-formats line. The primary **Choose files**
      remains the only button.
- [x] i18n: remove the now-unused `shelf.importMarkdown`,
      `shelf.orImportMarkdown` and `shelf.phaseConvertingMarkdown` keys in both
      locales. Move `errors.mdTooManyHeadings` and `errors.mdEpubTooLarge` from
      `shelf.ts` to `errors.ts` in both locales (they are error keys; keep the
      exact text). Keep `shelf.mdHint`, `shelf.mdNoTitle`,
      `shelf.acceptedFormats`, `shelf.emptyBody`, the skip copy and every
      `errors.md*` key used by `ingest.ts`.
- [x] `package.json` / lock: remove `marked` (use npm); keep `markdown-it` and
      `jszip`. Confirm no `marked` import remains anywhere.
- [x] Rewrite `tests/e2e/md-epub.spec.ts` for the single path:
  - use the now-unique `input[type="file"]` (the actual accept is
    `.epub,.pdf,.md,.markdown,text/markdown`);
  - the fixture has one H1 and two H2s, so it yields **2 chapters**
    (`Reading flow`, `Notes`); the overview, task list, table and fenced code
    are in chapter 1, not a separate Overview;
  - assert `sourceFormat === 'md'` on the stored row;
  - keep the task-list/inline-code, duplicate, empty/oversized, raw-HTML and
    no-H1 tests, adapted to the two-chapter model.
- [x] Delete `docs/reference/markdown-to-epub.md` (the roadmap's Phase 6 will
      write `docs/reference/reader-core.md`). Update `README.md` and
      `docs/reference/reading-room.md` to the surviving path: main picker/drop,
      `src/lib/markdown/core/`, `sourceFormat: 'md'`, no dedicated Markdown
      button. Keep the reading-room Gotcha "Markdown is converted at import,
      not read natively" but point it at the core + ingest.
- [x] Do not touch `src/lib/epub/ingest.ts`, contracts, DB, reader or agent in
      this phase; the other session already owns that path.

**Gate**

```bash
npm test
npx tsc --noEmit
npm run build
pnpm run test:e2e tests/e2e/md-epub.spec.ts tests/e2e/ingest.spec.ts
```

Expected: all exit 0; the rewritten spec passes; the ingest smoke passes. The
full e2e suite may still have the other session's unrelated failures; report
them, do not hide them.

**Execution note (2026-12-08):** `tsc`, `build` and the 8 targeted e2e tests
pass. `npm test` is **449/450**: the M1 ZIP-order assertion still lists the
pre-`source.md` order. `core/epub.ts` now stores the original Markdown as the
root `source.md` entry (manifest `href="../source.md"`), a concurrent change
that landed while M1 ran. M3 owns adding `source.md` to that expected order;
no M2 task is incomplete.

## Phase M3 — Fuzz, adversarial verification and full-suite triage

**Depends on:** M2. **Files:** `tests/unit/markdown-core-fuzz.test.ts`,
`tests/e2e/md-epub.spec.ts`, the core files for P0/P1 fixes only.

### M3 tasks

- [x] Add a seeded property/fuzz suite (200 generated documents) over headings,
      nested lists, task items, tables, fences, inline code, entities, raw HTML,
      unicode controls and long tokens. For each: conversion succeeds or fails
      with a declared error; every XHTML/XML document parses; nav/NCX/spine/
      manifest ids agree; `mimetype` is first and STORE; the same input yields
      identical bytes; no forbidden tag or event attribute exists.
- [x] Run a fresh-context adversarial review with break-it rules: XSS through
      Markdown, XML injection, entity handling, zip ordering, DoS via huge
      nesting/long lines, memory, dedupe and reader breakage. Report P0/P1/P2.
      (Verdict: no P0, one P1 — the generated EPUB bypassed the ZIP expansion
      guard. Fixed by applying `guardZip` + `assertEpubPackageLimits` to the
      generated archive and capping inline-code spans, task items, chapter XHTML
      and total XHTML before the DOM expansion. 5 regressions, 521/521 green.
      Three P2s accepted below.)
- [x] Fix every P0/P1 in the core; add a regression assertion for each. Do not
      weaken the XML gate or the forbidden-markup scan. (Fuzz P1 fixed:
      `assertNoForbiddenMarkup` now parses the XHTML DOM and checks element
      local names/attributes, not a raw tag regex; two regressions added.
      Review P1 fixed: the `.md` ingest branch now runs `guardZip` +
      `assertEpubPackageLimits`; `core/limits.ts` + `finalize.ts` +
      `convert.ts` cap inline-code spans (10k), task items (20k), chapter XHTML
      (32 MiB) and total XHTML (64 MiB); 5 regressions added.)
- [x] Run the full e2e suite once and triage the 10 failures observed during
      the earlier full-suite run. Classify each as (a) caused by this merge and
      fixed, or (b) pre-existing/roadmap-incomplete and reported with the
      failing spec. Do not change unrelated tests to hide a failure.
      (Full suite: 71 passed, 3 failed, 2 skipped. The three are `chat.spec.ts`,
      `offline.spec.ts` and `study-ask.spec.ts`, category (b) Ask citation/UI
      drift and a reading-settings/offline timing issue; `cover` and
      `reader-layout` now pass. No Markdown-path failure.)
- [x] Update the surviving docs only where the merge changed a cited path
      (`README.md`, `docs/reference/reading-room.md`); the roadmap's Phase 6
      owns `docs/reference/reader-core.md`.

**Gate**

```bash
npm test
npx tsc --noEmit
npm run build
pnpm run test:e2e tests/e2e/md-epub.spec.ts tests/e2e/ingest.spec.ts
```

Expected: all exit 0; the fuzz suite passes; the targeted e2e passes; the full
suite triage is reported; no open P0/P1 from the adversarial review.

### P2 accepted limits (2026-12-08)

- **`dc:identifier` hashes decoded text.** A BOM-only variant and the original
  can share `urn:fenix-reader:md:<16 hex>` while `source.md` and the import hash
  differ. Dedupe uses the source-byte hash; no consumer keys on the identifier.
- **Four-space-indented fence close.** `preprocess.ts` uses `line.trim()` to
  close a fence, so `"    ```"` inside a fence ends fence mode; following bold
  metadata lines may gain a blank line inside the rendered code. Cosmetic only;
  `source.md` is the untouched original.
- **Mixed task lists lose bullets on non-task siblings.** The parent list is
  tagged `task-list`, so regular items lose their marker; content is preserved.
  The supplied rule tags the parent list; splitting it would change the list.

## Risks

- **The other session may resume.** It is idle now. Before editing, confirm its
  `Reader core Phase 1` session is still idle; do not run M1/M2 concurrently
  with it. If it resumes, stop and report.
- **Task-list DOM pass vs XML.** The core deliberately renders strings and
  validates them as XML. `finalizeFragment` must restore XHTML forms after any
  DOM serialization (`<br />`, `<hr />`, numeric entities) and must never
  process `<pre>` code.
- **One chapter model.** The core folds pre-H2 content into the first chapter
  and has no Overview. The e2e and docs must reflect that; do not reintroduce an
  Overview chapter.
- **PDF/EPUB parity.** The change must not alter native EPUB/PDF import; the
  ZIP guard, `parseEpub`, dedupe and cascade stay as they are.
- **`marked` removal.** After M2, `grep -R "marked" src tests` must be clean
  except prose. The lockfile may still mention it as a transitive string; that
  is fine only if no dependency remains.
