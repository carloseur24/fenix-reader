# Markdown editing

A book imported from Markdown can be edited in place. The exception is narrow:
only a book stored with `BookRecord.sourceFormat === 'md'` whose generated EPUB
still carries a readable `source.md` is editable. EPUB, PDF and web-imported
books stay read-only. Save rebuilds the **same** book through the same
Markdown → EPUB pipeline; it does not create a second row and does not change
`id`.

The editor is a full-screen dialog on the existing reader route at
`/read/<id>?edit=md`. It is not a new route, so the static `/read/*` shell and
offline precache are unchanged.

Source of truth:

- `src/lib/markdown/core/epub.ts` — archive layout, `readMarkdownSource()` and
  `readMarkdownSourceBytes()`.
- `src/lib/storage/markdown-edit.ts` — book-aware source recovery and
  `rebuildMarkdownBook()`.
- `src/components/markdown/MarkdownEditor.tsx` and
  `src/components/markdown/markdown-editor.css` — the editor surface, preview
  sanitizer and unsaved guard.
- `src/components/library/Library.tsx` and
  `src/components/library/BookCard.tsx` — the shelf probe and **Edit Markdown**
  entry.
- `src/components/epub/EpubReader.tsx` and `src/pages/read/[id].astro` — reader
  suppression and the single editor mount.
- `src/i18n/en/editor.ts` and `src/i18n/es/editor.ts` — editor copy.
- For the import-side contract and generated archive, see
  [`reader-core.md`](./reader-core.md).

## What is editable

`readMarkdownSourceForEdit(book)` is the single gate: it returns `null` unless
`book.sourceFormat === 'md'` **and** the book blob yields a non-empty,
valid-UTF-8 source at or below the 8 MiB cap.

| Book state | Editor / shelf entry | Direct `?edit=md` |
|---|---|---|
| `sourceFormat === 'md'` and `source.md` is readable | Editor opens; book card shows **Edit Markdown** | Editor opens |
| Markdown row without `source.md` (older or foreign EPUB) | No editor, no dead link | Normal reader |
| Native EPUB, PDF or web import | No editor, no dead link | Normal reader |
| Row deleted while the editor was open | Editor load fails or Save reports `missing-book` | Reader handles the missing book |

`BookCard` only renders the link when `sourceFormat === 'md'` and `Library`
has proved the source recoverable. The probe runs once per Markdown card per
shelf load through `readMarkdownSourceForEdit()` with a 15 s timeout; a timeout
or failure simply omits the link. There is **no reader-bar or Continue Hero
entry yet** — the only entries are the shelf card and the direct query.

The query is not authorization: the editor re-reads the row and the source
before opening. If either check fails it returns `null`, reports itself closed,
and the reader owns the page. The same happens when `edit` has any value other
than `md`.

## Source recovery contract

All four readers are total: a damaged or foreign archive looks like "no
editable source" and never throws into the shelf.

| Function | Returns | Contract |
|---|---|---|
| `readMarkdownSource(blob)` | `Promise<string \| null>` | Reads `source.md` from the archive root (falling back to `OEBPS/source.md`). Returns `null` when the entry is absent, empty or whitespace-only, over 8 MiB, not valid UTF-8 under a fatal decode, or the ZIP cannot be opened. Preserves a BOM (`ignoreBOM: true`) so a later save can reproduce the importer's exact bytes. |
| `readMarkdownSourceBytes(blob, maxBytes = MAX_MARKDOWN_BYTES)` | `Promise<Uint8Array \| null>` | Same entry lookup and absence/size rules, but returns the raw bytes. It does **not** validate UTF-8; the caller owns decoding. |
| `readMarkdownSourceText(blob)` | `Promise<string \| null>` | Lazy storage wrapper around `readMarkdownSource()`. Turns a failed dynamic import or decode into `null`. Used by the editor load and Download .md. |
| `readMarkdownSourceForEdit(book)` | `Promise<string \| null>` | Book-aware gate. Requires `sourceFormat === 'md'`, then delegates to `readMarkdownSourceText(book.fileBlob)`. A foreign EPUB that happens to contain `source.md` is still not editable. |

Caps:

- `MAX_EDITABLE_MARKDOWN_BYTES` is the same `MAX_MARKDOWN_BYTES` as import:
  **8 MiB**, measured in bytes, not characters. The 8 MiB check applies to the
  recovered entry and to every save.
- An empty or whitespace-only source is not editable; import never writes such
  a book.
- `source.md` is declared in the OPF manifest but is **not** in the spine. The
  reader never paginates it.

## Save: `rebuildMarkdownBook`

`rebuildMarkdownBook(bookId, source, options?)` lives in
`src/lib/storage/markdown-edit.ts`. It returns the updated `BookRecord`. The
whole save runs under `withBookLock(bookId)`, so concurrent edits and ingest
replacements are serialized per book. `options.signal` aborts conversion and is
re-checked before the first write; an abort before that write leaves the old
row untouched.

Save order:

1. **Pre-lock validation.** Reject a blank `bookId`, a blank source, a source
   over 8 MiB in string length or UTF-8 bytes, or an already-aborted signal.
2. **Acquire the lock** with `withBookLock(bookId)`.
3. **Re-read the row.** Missing → `MarkdownEditError('missing-book')`;
   `sourceFormat !== 'md'` → `('not-markdown')`.
4. **Read progress.** Read the existing `progress` row and clamp its `percent`
   to 0–1; a missing or invalid value becomes 0. This fraction is what survives
   the edit.
5. **Hash and dedupe.** Hash the new source with the same `md:`-prefixed digest
   shape as import and call `findByDigest()`. A match owned by a **different**
   book id throws `('hash-collision', { title, id })`; nothing is written and
   the old row is untouched. A match on this same book is allowed (an unchanged
   or restored source).
6. **Rebuild and prove it.** Run the Markdown core converter
   (`convertMarkdownToEpub`, with `sourceBytes` set to the exact bytes that were
   hashed) and then parse the regenerated archive through the ordinary
   `parseEpub()` path. A conversion failure is mapped to `invalid-source` or
   `rebuild-failed`; a parser failure is `rebuild-failed`.
7. **Abort check**, then the **first write**: `put('books', record)`.
8. **Write progress without a CFI.** `put('progress', { bookId, percent,
   updatedAt })`; there is deliberately no `cfi`. If this write fails, the
   progress row is deleted rather than left pointing into the old text.
9. **Clear retrieval chunks.** Every `chunks` row for the book is deleted
   (`allByIndex('chunks', 'bookId')` + `delMany`).
10. **Refresh word stats.** `saveBookStats()` stores the word count sampled
    from the rebuilt archive with `source: 'sample'`. If no sample is available
    or the write fails, the old stats key is deleted; a stale count would lie.
11. **Drop the locations cache.** Delete `locations:<bookId>`; the map is
    indexed by old CFIs.
12. **Release the lock** and return the new record.

Everything before step 7 is pure computation, so a missing book, a non-Markdown
row, a hash collision, an invalid source, an aborted signal or a failed rebuild
leaves the old row exactly as it was. Steps 9–11 are derived-data cleanup:
their failures are logged and do not turn an already-saved book into a failed
save. A failed `books` write is `save-failed`.

| Preserved | Reset or refreshed |
|---|---|
| `id`, `addedAt`, `coverBlob` | Progress **CFI** (the percentage is kept) |
| Notes, bookmarks, chat threads/messages, agent tasks | Retrieval `chunks` |
| Book appearance and other per-book settings | Word-count stats (resampled) |
| Progress **percentage** | `locations:<bookId>` cache |

Notes and bookmarks keep their stored CFI and excerpt. Those CFIs point into
text that may no longer exist; the existing Unavailable behavior applies. The
save never deletes an artifact because its anchor drifted.

Typed failures (`MarkdownEditError`):

| Code | Meaning |
|---|---|
| `missing-book` | The row disappeared before or during save. |
| `not-markdown` | The row is no longer `sourceFormat === 'md'`. |
| `hash-collision` | Another book already owns this source digest. Refused, never merged or overwritten. |
| `invalid-source` | Empty, over 8 MiB, too many chapters/headings, or a converter rejection. |
| `rebuild-failed` | The regenerated archive could not be built or parsed. |
| `save-failed` | The `books` write itself failed. |

`MarkdownEditError.vars` feeds translated placeholders; `detail` is developer
text and is never rendered.

## Editor surface

### Mount and reader suppression

One `MarkdownEditor` island is mounted for the whole reader route in
`src/pages/read/[id].astro`. It returns `null` unless the query is `edit=md`,
the book is editable, and the dialog is open.

While it is open it is a native modal `<dialog>` (`showModal()`): the top layer
covers the reader, body and root scrolling are locked, and `.reader-stage` is
made `inert`. The reader island itself returns `null` when the editor is open,
so there is no double scroll, no rail focus target and no rendition persisting
underneath.

The reader and editor handshake through the `rr:markdown-editor` window event
and `document.documentElement.dataset.markdownEditorState`. A reader that
mounts first on a Markdown book with `?edit=md` starts suppressed and only
boots if the editor reports `closed` (bad source, non-Markdown row, load
failure). This prevents a rendition that is about to be replaced from
flushing an old CFI. Save additionally waits for two animation frames (bounded
at 250 ms) after suppressing the reader before it rebuilds.

### Layout and controls

- Desktop: source textarea and live preview side by side.
- At `max-width: 820px`: one pane at a time with **Source / Preview** tabs,
  full-screen dialog, a 16 px textarea (so iOS does not zoom the field), a
  footer that clears the safe area, and no horizontal overflow.
- Header: book title, word count, dirty/no-changes state, **Download .md**,
  **Close** and **Save**. Save is disabled when the source is unchanged or a
  save is in flight. There is no autosave.
- Textarea: monospace, `spellCheck`, smart quotes/autocorrect/autocapitalize
  off, `tab-size: 2`, soft wrap, soft keyboard safe.
- `Tab` moves focus; two spaces are the documented indent. `Cmd/Ctrl+S` saves
  (Alt/Shift modifiers are ignored).
- The editor is deliberately plain: a textarea plus preview, not a WYSIWYG or
  IDE. There is no collaboration, version history, remote image upload or
  autosave in this version.

### Preview is sanitized

The preview uses the Markdown core's own renderer, not a second dialect:

- `createMarkdownRenderer()` runs with `html: false`, `xhtmlOut: true`,
  `linkify: false` and `breaks: false`. Raw HTML is escaped text.
- Only `http:`, `https:` and `mailto:` links keep an anchor; images become
  their alt text. Front matter is stripped before rendering.
- `sanitizePreviewHtml()` is a second DOM pass. It removes `script`, `iframe`,
  `object`, `embed`, `form`, `input`, `button`, `select`, `textarea`, `link`,
  `meta`, `base` and `style`, then strips every `on*` attribute, `style`,
  `srcdoc` and `formaction`. Non-allowlisted `href` and non-`data:image/` `src`
  values are removed.
- The sanitized HTML is placed in a `sandbox="allow-same-origin"` iframe
  (no `allow-scripts`), with a CSP of `default-src 'none'; style-src
  'unsafe-inline'; img-src data:; object-src 'none'; frame-src 'none';
  form-action 'none'`. The frame cannot run a script, submit a form or take
  over the top-level page; the CSP blocks network subresources.
- Preview updates are debounced 180 ms; the renderer is lazily imported, so
  the Markdown engine does not join the bundle unless the editor opens.

### Save, reload and re-anchor

Save validates empty and oversized sources, requires a dirty buffer, and runs
under an `AbortController` with an abort check before the first write. It waits
for reader teardown, then calls `rebuildMarkdownBook()`. On success the editor
shows **Saved** and navigates to `/read/<id>` after 700 ms; on failure it stays
open with the text intact and maps the typed error to translated copy.

The reload is a real navigation, so the reader opens the rebuilt blob with no
stale rendition. The new progress row has a percentage but no CFI:

- The reader resolves the preserved percentage to an exact CFI when a location
  map exists, or builds one with a 4 s cap (`cfiAtPercent()`).
- If the map cannot be built in time, it lands on the proportional spine
  section (`round(percent × (sections − 1))`) instead of discarding the
  position. A single-chapter book has no section-level precision, so its exact
  place depends on the location map.
- The first relocated page persists a real CFI; later opens are exact.
- An explicit deep link wins over the stored percentage.

The same reader keeps a CFI-based path for layout changes. After a rebuild the
stale CFI is gone, so the percentage is the only resume source. A rotation,
margin or typography change still has a valid CFI; the reader keeps it, reflows
the rendition and re-anchors against the new page map rather than switching to
the percentage path.

### Unsaved guard and close

- `beforeunload` fires while the buffer is dirty, covering tab close, reload and
  a route change.
- **Close** or `Escape` intercepts the dialog's `cancel`: a dirty buffer opens
  the discard prompt, whose safe default is **Keep editing**. `Escape` again
  cancels the prompt and returns focus to the textarea.
- **Discard changes** aborts any in-flight save and navigates to the clean
  `/read/<id>` URL with `location.replace`, so Back does not reopen the editor.
- No autosave exists in this version.

### Download .md

**Download .md** re-reads `book.fileBlob` through `readMarkdownSourceText()`,
so it exports the **last saved** source, never the unsaved draft. The filename
is derived from the book title with filesystem characters removed, the blob is
downloaded as `text/markdown;charset=utf-8`, and the object URL is revoked. A
source that cannot be recovered produces a translated error, and the button is
disabled while saving or downloading.

### Entry point

The only shelf entry is the **Edit Markdown** link rendered by `BookCard` for a
Markdown book whose source probe succeeded. Native EPUB/PDF rows never render
it. There is no reader-bar entry yet. The direct `?edit=md` URL is the other
entry and is safe because the editor re-checks the gate.

## Tests

Current unit coverage for the source contract:

- `tests/unit/markdown-epub-structure.test.ts` proves `source.md` is at the
  archive root, declared in the manifest, absent from the spine, stored
  byte-for-byte (including a BOM/invalid-UTF-8 payload), recoverable through
  `readMarkdownSource()`, and that the declared source/EPUB caps are exact.

The edit-path unit suite is the **Phase 3 gate** in
`plans/plan-markdown-editing.md` and is still pending at this closeout. It must
prove source recovery on a generated EPUB, a missing entry, invalid UTF-8 and
an oversized source; rebuild preservation of `id`/`addedAt`/notes, updates to
title/hash/size, CFI reset with percent kept, chunk clearing, collision
refusal, lock behavior, and no raw HTML in the preview. Until it lands, treat
unit verification of the edit path as pending.

E2E and adversarial gates are **not** part of this feature's unit gate. They
live in `plans/plan-final-e2e-adversarial.md`: the `markdown-edit` spec, the
source → EPUB → source round-trip property, the save-preservation property and
the editor/save fuzz gate. Do not report those as passed from this page.

Commands, when the gates run: `npm test`, `npx tsc --noEmit`, `npm run build`;
E2E uses `npm run test:e2e`.

## Gotchas

### 1. `source.md` is untrusted text

It is recovered from a ZIP and fed to an editor. Treat it as hostile on read
and on save: escape it, never inject it as raw HTML, and keep the importer's
link/image/chapter guards. The fact that the app wrote the archive does not make
a later edit safe.

### 2. A missing `source.md` is `null`, not empty

Old Markdown rows and every native EPUB return `null`. `readMarkdownSourceForEdit()`
then returns `null`, so the shelf shows no link and a direct `?edit=md` opens
the normal reader. Never open an empty document that could overwrite the book.

### 3. CFIs drift after a save

The rebuilt book has new text and a new page map. Notes and bookmarks keep
their old CFI/excerpt and may render as Unavailable; messages and tasks keep
their stored anchors too. Reading progress is protected by the percentage, not
the CFI. Do not delete artifacts, and do not "repair" them by resetting the
book.

### 4. Rotation and percentage re-anchor are different paths

A rebuilt book has no CFI, so its resume is the preserved percentage: an exact
CFI from the generated location map when possible, otherwise the proportional
spine section. A single-chapter book cannot be positioned more precisely than
its chapter start when the map is unavailable; do not claim exact page restore
in that case.

A rotation, margin or typography change keeps the CFI and asks the rendition to
reflow; the reader re-anchors that CFI against the new page map. Do not replace
that path with the percentage fallback, or a layout change will lose a precise
position that still exists.

### 5. Download exports the saved source, not the draft

The button re-reads the book blob. Unsaved textarea content is never exported.
Do not change it to read component state without deciding how dirty drafts
should behave.

### 6. There is no reader-bar entry yet

The shelf book card and the direct `?edit=md` URL are the only entries. A new
entry must use the same gate (`sourceFormat === 'md'` plus a recoverable
source), or it will produce a link that opens the reader instead of the editor.

### 7. Save is in place, not a merge

A save never creates a second row, overwrites another book or resurrects a
deleted one. A hash match on another book is a typed refusal. Keep that
behavior: merging would silently destroy one book's reading history.
