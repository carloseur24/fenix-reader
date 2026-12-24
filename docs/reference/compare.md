# Compare sources

Compare mode reads two or three books side by side. The route book is the
**primary** pane and keeps the full reader bar, docked inside its own column;
the companions named in `?compare=` are **compact** panes in the same
workspace, each with its own bar. A **Link movement**
switch maps normalized progress between panes so they advance together, and
each pane can opt out with its own **Follow** control.

There is no `/compare` route, no new rewrite rule and no database row. The set
lives in the URL, which makes it shareable, and only the toolbar preference is
persisted.

## URL contract

```text
/read/<primary>?compare=<id2>          two books
/read/<primary>?compare=<id2>,<id3>    three books
```

- The route book is the primary. The query carries companions only; a primary
  id repeated inside `compare` is dropped.
- Ids are trimmed, deduplicated and kept in URL order.
- An id must match the app's own shape: safe alphabet, at most 128 characters,
  no control characters, not `offline`, `.` or `..`. Anything else is
  malformed.
- The parser rejects a set that cannot total two or three books: an empty
  value, one companion, four or more, a repeated `?compare=` parameter, or a
  malformed segment. It reports `{ ids, invalid }` rather than silently
  repairing the link.
- An **absent** parameter is the ordinary single-book reader and is not
  invalid. A present but unusable parameter is invalid.

`parseCompareQuery` in `src/lib/compare/url.ts` is the pure parser (also accepts
a bare comma-separated value). `parseCompareFromSearch` reads
`location.search` and preserves the absent-vs-empty distinction. Constants
(`COMPARE_MIN_BOOKS`, `COMPARE_MAX_BOOKS`, `COMPARE_QUERY_PARAM`) and the shared
types live in `src/lib/compare/types.ts`.

**Invalid links never mount a half-empty workspace.** The single reader stays
alive and one sentence explains that compare needs two or three books.

## One workspace, many readers

`src/components/reader/ReaderWorkspace.tsx` owns the book load, the format
switch and the pane tree. `src/pages/read/[id].astro` mounts that one island and
only adds the pre-hydration rail hide; the island decides what to mount.

- **Primary pane:** `chrome="full"` plus `dockBar`, the route book, full reader
  bar docked inside the pane, appearance handoff, player and study-rail
  behavior.
- **Companion panes:** `chrome="compact"`, loaded independently from IndexedDB
  with the same 12 s timeout and empty-file check.
- **Rail:** the route's inline script sets `html[data-compare="true"]` before
  hydration when exactly one non-empty `compare` parameter exists; CSS hides the
  rail, sheet and rail trigger and collapses the shell grid. The rail island
  stays mounted but is hidden and is not populated with the compare books. A
  malformed query removes the attribute again.
- **Removing a pane:** `ReaderWorkspace` edits the query with
  `history.replaceState`; it does not navigate. Removing a companion rewrites
  the query, and when no companion remains the parameter is deleted. The primary
  is never removable, and removal is hidden while only two books remain.
- **Book set changes:** mount is one-shot. A new set is a new URL load; there is
  no in-place add/remove beyond the pane remove control.

### Pane handles

The frozen global `ReaderHandle` is a one-reader contract used by the appearance
panel, player and chat. Compare has two or three readers at once, so each pane
publishes a `ComparePaneHandle` (`bookId`, `kind`, `getFraction`,
`goToFraction`, `getLabel`, `isReady`) through a per-pane context in
`src/lib/compare/pane.ts`. The compact panes never publish into the global
handle, so the primary keeps the single-book contract.

Markdown-derived books are EPUBs and use the EPUB path.

### Per-pane bars

Every compare pane owns a bar inside its own column. `ReaderWorkspace` passes
`dockBar` on the primary `<PaneReader>` and leaves it off for companions, and
`EpubReader` / `PdfReader` forward it to `ReaderBar` as `dock`. The shell's
`#reader-top-bar-slot` strip stays empty in compare mode: no pane portals into
it.

A docked bar renders `ReaderBar`'s single-row `topBar` cluster, not the sheet
`bar`: a start group (back, Contents, title) and a `.reader-bar__center` group
holding zoom, page navigation, the ⋯ menu and Aa. The PDF pane adds its rotate,
dim, download and ⓘ tools to that same center group, so both formats stay one
row.

| Pane | Chrome | Bar contents |
|---|---|---|
| Primary | `full`, docked | Back, Contents, title, zoom, page navigation, the ⋯ translation menu and the Aa settings trigger; the PDF pane adds rotate, dim, download and the ⓘ marker. |
| Companion | `compact` | Contents, title with chapter/page label, scale, page navigation, and remove while three books are mounted. |

- `ReaderBar` computes `inTopBar = !dock && desktop && slot`, so `dock` forces
  the non-portal branch and the complete bar renders in place.
- `dock` returns `topBar` unchanged, which is why the docked bar is one row. The
  sheet `bar` remains for the phone sheet only: `contentsInMobileBar` and the
  mobile Contents portal exist on that path. That layout has no `scale` node for
  EPUB, so docking is also what gives the EPUB primary its zoom back; for PDF it
  is the layout that stacked page navigation and `footExtra` on a second row.
- `compare.css` makes the row work inside a pane: `.reader-bar__center` is the
  right-aligned flex cluster and `.pdf-bar__foot` stays on the same row.
  `.pdf-bar__head` and `.rr-epub__bar-start` get `min-width: 0`, so the existing
  title ellipsis keeps the cluster on screen.
- The primary keeps the full bar for a functional reason, not a stylistic one.
  `EpubReader` returns `<ReaderProvider handle={handle} publish={!compact}>`, so
  a compact pane still provides the context for its own zoom but stops
  publishing the global `ReaderHandle`; `PdfReader` omits the provider entirely
  when compact. Either way, compacting the primary would leave the appearance
  panel, player and chat without their target.
- `compare.css` neutralises the phone-sheet rules that the reader route applies
  to these bars: `position: fixed`, `visibility: hidden`, `transform`,
  `pointer-events: none`, `max-height` and the shadow. A docked bar becomes a
  static header — `min-height: 44px`, a hairline bottom border and a
  `var(--paper-sunk)` surface. **`pointer-events` is the gotcha:** without
  `pointer-events: auto` the bar still looks right and is completely inert
  below 1024 px.

### Fixed-layout marker (ⓘ)

The PDF fixed-layout sentence is no longer rendered as text. It is the
accessible name and tooltip of an ⓘ marker in the PDF tools cluster:

```tsx
<span
  className="pdf-btn pdf-btn--info"
  role="img"
  aria-label={t('pdf.fixedLayoutNotice')}
  title={t('pdf.fixedLayoutNotice')}
>
  <span aria-hidden="true">ⓘ</span>
</span>
```

- It is a marker, not a button: no `type`, `onClick` or `tabIndex`, so it cannot
  become a dead control.
- The glyph is `aria-hidden`; the sentence lives on the wrapper, and `role="img"`
  makes it a named image rather than unlabelled text.
- It renders wherever the PDF tools cluster does: the docked bar in a compare
  pane and the ordinary single-book PDF reader. `compare.css` gives it
  `cursor: help` and a dimmed resting opacity that returns to full on hover.

### Compact reader mode

`ReaderBar` (`src/components/reader/ReaderBar.tsx`) renders a compact pane as an
in-flow header: title, Contents, page navigation and a remove button. It does
not portal into the shell top strip and does not render the appearance trigger.

- EPUB compact: skips the reader-wide keyboard shortcuts, deep links and
  `ReaderProvider`; a compact pane exists only in compare, so it resolves the
  **global** appearance row (or the default) and re-resolves on every global
  write, which is how one panel restyles every pane. It never reads the book's
  own row. Outside compare, per-book scoping is unchanged.
- PDF compact: skips the reader live region, appearance trigger and keyboard
  page turns.
- A compact pane never steals focus or page turns from the pane the reader is
  using.

### Appearance in compare

One Aa panel restyles the whole compare workspace: while a compare request is
present it resolves and persists the **global** appearance, never a per-book
override.

- `AppearancePanel` detects compare once at mount from
  `window.location.search` (`COMPARE_QUERY_PARAM`), not from
  `document.documentElement.dataset.compare`, which `ReaderWorkspace` sets later
  in an effect.
- It calls `useAppearance(bookId, { compare })`; in compare `scopeId` is `null`,
  so every read resolves the global row and every write calls
  `saveGlobalAppearance`. No per-book row is read or written.
- A per-book override stored for the primary therefore cannot move the panel's
  controls or the value it writes.
- Every compact EPUB pane resolves the global row only, and listens only for
  `GLOBAL_APPEARANCE_KEY` writes (`EpubReader.tsx:1316-1346`), so one global
  value drives every pane.
- A stored per-book override never applies inside a compare session. The pane
  never reads the book's own row, so an override stored earlier for a companion
  cannot make two panes disagree there.
- Outside compare, `scopeId` is the book id and per-book overrides are unchanged.
- A malformed `?compare=` link also enters compare scope, because the check is
  presence rather than validity. Writing global there is harmless: the global row
  is the fallback every reader resolves through.

### Contents drawer anchor

`ReaderTocDrawer` keeps `position: absolute; inset: 0` inside the reader root
for the single book. A compare pane mounts the same drawer under its own bar, so
when the drawer root sits inside `.compare-pane` it sets `data-anchor="window"`
and a measured `--rr-toc-top`: the bottom edge of `[data-reader-topbar]`,
falling back to the primary pane head. In compare mode that strip is empty and
reports a zero-height rect, so the fallback normally wins. The fixed panel
then hangs from the reader top bar at `z-index: 60`, and its scrim covers the
compare toolbar. The offset is remeasured on window resize; no chrome height is
hardcoded.

## Fraction mapping

Linked movement works in **normalized progress (0–1)**, never page numbers. An
EPUB and a PDF cannot share a page index, so a PDF page maps to the nearest
percentage in an EPUB and a CFI maps to the nearest PDF page.

| Direction | EPUB | PDF |
|---|---|---|
| Read | `progressPercent(locations, cfi, percentage)` from the generated locations cache | `page / numPages` (`fractionFromPage`) |
| Jump | nearest location index → `cfiFromLocation` | `round(fraction * numPages)`, clamped to 1…`numPages` (`pageFromFraction`) |

Both adapters clamp to 0–1, treat `NaN` as the start of the book and round only
at the destination. The mapping is monotonic: a larger fraction never maps to an
earlier position. It is a **relative** mapping, not an alignment claim — a
chapter at 40 % of an EPUB is not guaranteed to match 40 % of a PDF.

The helpers are pure and live in `src/lib/compare/pane.ts`; the EPUB adapter is
in `src/components/epub/EpubReader.tsx`, the PDF adapter in
`src/components/pdf/PdfReader.tsx`.

## Linked movement and the loop guard

`CompareSyncStore` in `src/lib/compare/sync.ts` owns the policy. `CompareStage`
samples every mounted pane every **250 ms** and reports the fraction; the frozen
pane contract has no progress event.

- **Source:** the pane whose fraction changed becomes `sourceId`; the toolbar
  shows a **Source** badge and a polite live region announces it once.
- **Follow:** every other pane with `follow: true` receives one
  `goToFraction`. Followers that are not ready keep only the latest target
  (`pending`) and catch up when `isReady()` turns true.
- **No echo:** a pane moved by the store is recorded as `moved` with a target and
  a **2,500 ms** guard. It reports nothing until it reaches the target or the
  guard expires, so A → B cannot echo back into A.
- **No overtaking:** jumps are serialized per pane. While a `display()` or page
  jump is in flight, a newer target waits in `pending`; an older jump cannot land
  after a newer one.
- **Noise floor:** changes below `0.0005` of the book (0.05 %) are ignored, so a
  sub-page scroll does not broadcast while one PDF page (0.1 % of 1,000) still
  does.
- **Hidden tab:** the sampling interval skips while
  `document.visibilityState === 'hidden'`.

The readers add their own 1.5 s silent window on a linked jump. EPUB flushes the
pane's pre-jump position first, then updates the view without writing the
follower's progress row; PDF does the same with `silentPageUntilRef`. A linked
jump is a view change, not a reading choice in the follower.

### Persistence

| What | Where | Notes |
|---|---|---|
| Book set | `?compare=` | The URL is the source of truth; shareable and reload-safe. |
| Link movement | `localStorage` key `rr:compare-linked` | `true`/`false`; unreadable storage falls back to on. |
| Pane positions | Each book's existing `progress` row | A follower jump does not write one. |

`linked` defaults on. Turning the switch off keeps every current position and
drops queued jumps; turning it on snaps every follower to the current source
(primary if no pane has moved yet). Each pane's Follow toggle is component
state, not persisted.

## Shelf picker

`src/components/library/Library.tsx` adds a **Compare** action to the shelf
toolbar. It enters a multi-select mode rendered by
`src/components/library/ComparePicker.tsx`:

- Pick books in order; the first pick becomes `/read/<first>`, the rest become
  `?compare=`.
- The count and the two/three limit stay visible. Compare is disabled below two
  selections; a fourth pick is refused with an info notice.
- **Escape** cancels unless a native dialog owns the key. Cancel and leaving the
  page discard the selection; nothing is persisted.
- `BookCard` turns its card action into a selection control while the mode is
  on. A book's card action can seed the picker with that book as the primary.
- Opening compare uses `window.location.assign` with the companions
  percent-encoded and comma-joined.

A book deleted between selection and open is dropped by the shelf effect, so the
picker cannot build a URL that names a missing row.

## Mobile tabs

Below **1024 px** the stage keeps the same mounted panes but shows one at a
time. `CompareStage` renders a tab strip and gives each tab the title, format and
sampled progress.

- Tabs are a real `tablist`: roving `tabIndex`, Arrow Left/Right wrap, Home and
  End move, and each tab points at its `tabpanel`.
- Inactive panes use `hidden`, not unmount, so switching tabs preserves the
  exact CFI, PDF page and scroll offset.
- Linked movement still applies across mounted panes while only one is visible;
  the 250 ms sampling continues for the hidden ones.
- The toolbar is the same component at both widths, with the same accessible
  names. One compact row holds the kicker, title and pane count, then Link
  movement, a **Manage books** disclosure and **Back to single book**. The hint
  and the per-book chips (Follow, remove, Source badge, Add a book) sit in the
  disclosure, which is collapsed by default at every width — not
  viewport-dependent, because the island hydrates from server HTML. The switch
  keeps `aria-describedby` on a visually hidden copy of the hint that always
  exists outside the collapsed region.

This is deliberately **not** a phone split-screen: two readable columns do not
fit.

## Error states

| Situation | What renders |
|---|---|
| No `compare` parameter | Ordinary single-book reader; no compare chrome. |
| Malformed, empty, repeated or 4+ id set | Single reader plus `compare.invalidBody` in normal flow (`role="status"`). |
| Valid parse, only the primary resolves | Stage empty card: “Nothing to compare”, **Open single book** and **Back to library**. |
| A companion was deleted or is unreadable | The stage still mounts; that pane shows an error/empty card with the same two actions. |
| Primary missing, companion ready | Primary pane shows the error card; **Open single book** falls back to the first ready pane instead of the dead route id. |
| Book row exists but the EPUB blob is empty | Pane error with `reader.emptyFile`. |
| Load exceeds 12 s | Pane error with the timeout sentence. |

Every state is one sentence plus a way out; no state is a blank reading surface.
The empty stage exposes `data-compare-state` and `data-compare-reason`
(`only-primary` or `no-panes`) for tests.

## Known gaps

- The **Add a book** control in the compare toolbar is rendered but disabled:
  `CompareStage` accepts `onAddPane`, and `ReaderWorkspace` does not pass one.
  Adding a book today starts from the shelf picker, not from inside the reader.
- Unit, E2E and adversarial coverage for compare is deferred; see below.
- Compare does not align translations, diff text, sync highlights or persist a
  named collection. Those are separate features, not missing wiring.

## Deferred tests

No compare spec is checked in yet. The planned unit, browser and adversarial
gates are owned by
[`../../plans/plan-final-e2e-adversarial.md`](../../plans/plan-final-e2e-adversarial.md).

| Area | Planned check |
|---|---|
| URL parser | Absent vs empty, 0/1/2/3/4 ids, duplicates, primary repeated, malformed alphabet/control/length, repeated parameter, encoded comma. |
| Fraction adapters | PDF page ↔ fraction round-trip, clamps at 0/1 and out-of-range pages, `NaN`/infinity, mocked EPUB and PDF handles. |
| Sync mapping | Monotonic and clamped broadcasts, epsilon noise floor, not-ready queue and catch-up, 2.5 s guard expiry, serialized jumps. |
| Loop guard | A store-driven jump never reports back; a user move after the guard still broadcasts. |
| Browser flow | Two-book linked on/off, three-book, shelf picker limit/Escape, invalid-link sentence, deleted companion, mobile tab position preservation. |
| Property/fuzz | Linked-progress mapping monotonic; follower never echoes to its source; 200 malformed query sets. |

Until then, do not describe compare as test-covered.

## Gotchas

1. **The URL is the state.** Do not add a compare store for the book set or a
   `/compare` route. Removing a pane is `replaceState`; a reload or shared link
   must reproduce the set.
2. **Do not route compare through the global `ReaderHandle`.** The appearance
   panel, player and chat target the primary reader. A second provider would
   steal the handoff; companions use `ComparePaneHandle`.
3. **A linked jump is not progress.** Keep the readers' silent window and the
   flush-before-jump. “Fixing” the follower's missing progress write would make
   a browse in one book overwrite the other's saved position.
4. **The 250 ms tick is the only interaction signal.** The pane contract has no
   progress event. If you change the tick or the epsilon, check that one PDF page
   still broadcasts and that a slow EPUB jump cannot be overtaken.
5. **Pane ids are book ids.** `createComparePaneBinding` keys a module-level
   registry, so one compare workspace per page is an invariant. Duplicate ids
   are removed by the parser, not by React keys.
6. **Compact means contained.** A compact pane must not portal into the top
   strip, mount a second appearance panel, register global keyboard page turns
   or publish the global reader handle. The primary pane also avoids the strip,
   but by docking the full bar rather than compacting it.
7. **Hidden tabs stay mounted.** Unmounting an inactive pane loses its CFI and
   PDF page; `hidden` is the contract. The hidden pane also stays in the sync
   loop on purpose.
8. **Invalid links keep the single reader alive.** Never repair a malformed set
   into a partial workspace; the user must be able to keep reading the route
   book.
9. **Two EPUBs are two renditions.** They need independent CFIs, TOCs and TTS;
   typography comes from the shared global appearance (see Appearance in
   compare). Release image object URLs and cancel the PDF render loop when a pane
   unmounts.

## Files

| Path | Role |
|---|---|
| `src/lib/compare/url.ts` | Pure `?compare=` parser and id sanitizer. |
| `src/lib/compare/types.ts` | Limits, query name, `CompareSet`, `ComparePaneHandle`, sync state. |
| `src/lib/compare/sync.ts` | Linked-movement store, guard, queue and `rr:compare-linked`. |
| `src/lib/compare/pane.ts` | Per-pane context, binding registry and fraction helpers. |
| `src/components/compare/CompareStage.tsx` | Pane grid, mobile tabs, sync sampling and empty state. |
| `src/components/compare/CompareToolbar.tsx` | Compact title row, Link movement, the **Manage books** disclosure (hint, Follow, remove, pane list) and Back to single book. |
| `src/components/compare/compare.css` | Layout, compact header overrides and responsive rules. |
| `src/components/reader/ReaderWorkspace.tsx` | Book load, primary/companion split and URL removal. |
| `src/components/reader/ReaderBar.tsx` | Reader bar; `dock` renders the single-row top-strip cluster in the pane, `compact` renders the companion header, `bar` is the phone sheet. |
| `src/components/appearance/AppearancePanel.tsx` | Aa trigger and panel; detects a compare request and scopes appearance to the global row. |
| `src/lib/appearance/use-appearance.ts` | `compare` option sets `scopeId` to `null`, so reads and writes use the global appearance. |
| `src/components/library/Library.tsx` | Shelf compare mode, selection and URL open. |
| `src/components/library/ComparePicker.tsx` | Selection bar, count, limit and actions. |
| `src/pages/read/[id].astro` | Route shell, pre-hydration rail hide. |
| `src/i18n/en/compare.ts`, `src/i18n/es/compare.ts` | Toolbar, error, tab and empty copy. |
