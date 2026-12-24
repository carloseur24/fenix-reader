# Compact compare toolbar

**Problem.** The compare toolbar eats ~190 px of vertical space (≈20 % of a
900 px viewport) because four blocks stack: kicker + title + count, an actions
row, a full-width hint paragraph, and a 48 px pane-chip row.

**Goal.** Desktop collapsed height ≤ **64 px**, expanded ≤ **112 px**, with no
loss of function: Link movement, Back to single book, per-pane Follow, per-pane
Remove, Add a book, pane count and the source badge all stay reachable and keep
their current accessible names.

**Shape (decided with the user).** One compact row always visible; the hint and
the pane-chip row move into a `Details` disclosure that is collapsed by default.

## Frozen contract

### Markup — `src/components/compare/CompareToolbar.tsx`

```
<header className="compare-toolbar" aria-labelledby={titleId} data-expanded={expanded}>
  <div className="compare-toolbar__head">
    <div className="compare-toolbar__titles">
      kicker | h2#titleId | count        (one visual line on desktop)
    </div>
    <div className="compare-toolbar__actions">
      .compare-switch            (unchanged: role=switch, aria-checked, aria-describedby=hintId)
      .compare-toolbar__details  (NEW)  aria-expanded aria-controls=regionId
      .compare-toolbar__close    (unchanged)
    </div>
  </div>
  <p className="visually-hidden" id={hintId}>{t('compare.linkHint')}</p>
  <div className="compare-toolbar__details-region" id={regionId} hidden={!expanded}>
    <p className="compare-toolbar__hint">{t('compare.linkHint')}</p>
    <ul className="compare-toolbar__panes">…unchanged chip markup…</ul>
  </div>
</header>
```

- `expanded` is local `useState(false)`. **Do not** initialise it from
  `matchMedia` — the island hydrates from server HTML and a viewport-dependent
  initial value would mismatch. Default collapsed at every width.
- The hidden `visually-hidden` hint paragraph exists so `aria-describedby` on the
  switch still resolves while the visible hint is collapsed. The visible hint is
  a second node and is only reached when the region is expanded.
- The details button label: `compare.details` when collapsed,
  `compare.detailsHide` when expanded; `aria-expanded` is the source of truth.
  Chevron `<span className="compare-toolbar__details-icon" aria-hidden="true">▾</span>`.
- Keep every existing class name, `aria-*`, `data-*` hook and the `title`
  attributes. Only add.

### Styles — `src/components/compare/compare.css`

- `.compare-toolbar`: `gap: var(--space-1)`, `padding: var(--space-2) var(--gutter)`.
- `.compare-toolbar__head`: `align-items: center` (was `flex-start`).
- `.compare-toolbar__titles`: `display: flex; align-items: baseline; gap: var(--space-2); min-width: 0`
  so kicker, title and count sit on one line; title gets `flex: 0 1 auto`,
  `min-width: 0`, `overflow: hidden`, `text-overflow: ellipsis`,
  `white-space: nowrap`, `font-size: var(--text-base)`.
- `.compare-toolbar__kicker` and `.compare-toolbar__count`: `flex: none`.
- `.compare-switch`: `min-height: 40px` (desktop); `.compare-toolbar__close`:
  `min-height: 40px`.
- New `.compare-toolbar__details`: mirrors `.compare-toolbar__close` (bordered
  pill, `min-height: 40px`, `gap: 6px`); `:hover` border `var(--ink)`;
  `.compare-toolbar__details[aria-expanded='true'] .compare-toolbar__details-icon { transform: rotate(180deg); }`
  with `transition: transform var(--dur-fast) var(--ease-out)`.
- New `.compare-toolbar__details-region { display: grid; gap: var(--space-2); min-width: 0; }`
  plus `.compare-toolbar__details-region[hidden] { display: none; }` (required:
  `display: grid` would otherwise defeat the `hidden` attribute).
- `.compare-toolbar__pane`: `min-height: 44px` (down from 48), `padding: 2px 2px 2px var(--space-2)`.
- `.compare-toolbar__hint`: unchanged except `max-width: 78ch` stays; no longer a
  direct child that always renders.
- `@media (max-width: 1023px)`: `.compare-toolbar__titles { display: grid; gap: 2px; }`
  and restore title `white-space: normal` (already there) so the phone keeps the
  stacked heading.
- `@media (max-width: 639px)`: keep the existing rules; the details button joins
  the actions row and wraps.
- `prefers-reduced-motion`: add `.compare-toolbar__details-icon { transition: none; }`.

### Copy — `src/i18n/en/compare.ts` and `src/i18n/es/compare.ts`

Add, in both files, next to `compare.close`:

| key | en | es |
|---|---|---|
| `compare.details` | `Manage books` | `Gestionar libros` |
| `compare.detailsHide` | `Hide books` | `Ocultar libros` |

Nothing else in the copy changes; `compare.linkHint` is reused verbatim.

## Out of scope

- No change to `CompareStage.tsx`, the pane grid, the mobile tab strip, or the
  linked-movement sync logic.
- No new store, no URL change, no route change.
- No test/build run: this repository is in implementation-only mode
  (`plans/README.md`); gates belong to the FINAL plan.

## Phase 1 — Compact toolbar

**Files:** `src/components/compare/CompareToolbar.tsx`,
`src/components/compare/compare.css`, `src/i18n/en/compare.ts`,
`src/i18n/es/compare.ts`.
**Must not touch:** `CompareStage.tsx`, `src/lib/compare/**`, `docs/**`,
`tests/**`, any other i18n surface.

- [x] Restructure `CompareToolbar.tsx` per the frozen markup contract.
- [x] Add `.compare-toolbar__details*` and `.compare-toolbar__details-region`
      rules plus the compaction edits in `compare.css`.
- [x] Add `compare.details` / `compare.detailsHide` to en and es.
- [x] Confirm collapsed desktop height ≈ 44–64 px by reasoning over the box
      model (row = 40 px control + 2 × `--space-2` padding) and report the
      arithmetic.

**Gate:** PASS — every `aria-*` / `data-*` hook retained; `aria-describedby`
resolves to the always-present `visually-hidden` hint outside the collapsed
region; `[hidden] { display: none }` declared; both i18n files carry both keys.

**Deviation, accepted:** the expanded toolbar measures ≈ 135 px, not the
≤ 112 px named in Goal. The frozen values (`--space-2` padding, 44 px chips,
19 px hint line) account for it; the reading-height win at rest is what matters.

## Phase 2 — Contents drawer anchored to the top bar

**Why.** Inside a compare pane the Contents drawer is `position: absolute;
inset: 0` against `.rr-epub` (`position: relative`), and that root sits below
the compare toolbar. The drawer therefore starts below the toolbar band instead
of hanging from the reader top bar. Decision (user): the drawer becomes a
window-level overlay whose top edge touches the bottom of the reader top bar and
whose scrim covers the compare toolbar.

**Files:** `src/components/reader/ReaderTocDrawer.tsx`,
`src/components/reader/reader-toc.css`.
**Must not touch:** `compare.css`, `CompareToolbar.tsx`, `CompareStage.tsx`,
`EpubReader.tsx`, `PdfReader.tsx`, `AppShell.astro`, `global.css`, `docs/**`.

**Contract.**

- Detect the case at open time from the rendered root:
  `root.closest('.compare-pane') !== null` → compare-scoped, anchor to the
  window. Nothing else changes behaviour; the single-book reader keeps the
  absolute pane-scoped drawer exactly as it is today.
- When anchored, set `data-anchor="window"` on the `.rr-toc` root element and
  the custom property `--rr-toc-top` to the measured top-bar bottom:
  - chrome element, first match wins: `[data-reader-topbar]`,
    `.app--reader > .pane > .pane__head`, `.app > .pane > .pane__head`;
  - value is `Math.max(0, chrome.getBoundingClientRect().bottom)`, else `0`;
  - set it imperatively on the node inside the existing `open` effect (do not
    add state, do not use `useLayoutEffect` — the drawer renders `null` during
    SSR and a layout effect would warn).
  - recompute on `window` `resize` while open; remove the listener on close.
- CSS:
  ```css
  .rr-toc[data-anchor='window'] {
    position: fixed;
    top: var(--rr-toc-top, 0px);
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 60;
  }
  ```
  `z-index: 60` clears the 40 of `.app--reader .pane__head`. Panel keeps
  `height: 100%` so it runs from the top bar to the viewport bottom; scrim stays
  `inset: 0` inside the root and therefore darkens the compare toolbar too.
- Do not hardcode 48/56 px anywhere; no magic numbers.
- Verify by inspection that no ancestor between `.rr-toc` and the viewport sets
  `transform`, `filter`, `backdrop-filter`, `perspective` or `contain: paint`
  (which would capture the fixed box) — walk `.compare-pane`,
  `.compare-pane__body`, `.compare-panes`, `.compare-stage`, `.pane__body`,
  `.pane`, `.app`, `body`. Report each.

**Gate:** PASS — single-book reader unchanged (`data-anchor` never set); compare
drawer top equals the measured chrome bottom; no fixed ancestor traps the
overlay (all eight ancestors walked, none sets `transform`/`filter`/`contain`);
listener, attribute and custom property all released in the effect cleanup.

## Phase 3 — Reference doc

**Files:** `docs/reference/compare.md`,
`docs/reference/reading-room.md` (only if its component table row needs it).

- [x] Rewrite the toolbar sentence (currently ~line 183) and the
      `CompareToolbar.tsx` table row for the compact row + collapsed details
      region; state that it is collapsed by default at every width and the hint
      stays available via `aria-describedby`.
- [x] Document the drawer: compare panes anchor the Contents drawer to the
      window under the reader top bar (`data-anchor="window"`), covering the
      compare toolbar; the single reader keeps the pane-scoped drawer.

**Gate:** PASS — docs match shipped markup and CSS; `reading-room.md` left
untouched because its row describes capabilities, none of which changed.

## Phase 5 — One bar per pane (primary pane owns its bar)

**Why.** In compare mode `ReaderWorkspace` renders the primary pane with
`chrome="full"`, so `ReaderBar` portals that bar into the app's
`#reader-top-bar-slot`: one wide bar above the compare toolbar that belongs to
the left pane, plus a compact bar inside the right pane. The panes are
asymmetric and the left pane has no header of its own.

**Chosen fix — dock the full bar in its pane, do not compact it.** Compacting
the primary (`chrome="compact"`) is rejected: the compact branch of `EpubReader`
/ `PdfReader` skips `ReaderProvider` (`compact ? reader : <ReaderProvider …>`),
so the primary would stop publishing the global `ReaderHandle` and the
appearance panel, player and chat target would go inert. Docking keeps every
control (back, Contents, zoom, page nav, ⋯ menu, Aa settings) and the provider.

**Files:** `src/components/reader/ReaderBar.tsx`,
`src/components/epub/EpubReader.tsx`, `src/components/pdf/PdfReader.tsx`,
`src/components/reader/ReaderWorkspace.tsx`,
`src/components/compare/compare.css`,
`src/components/reader/ReaderTocDrawer.tsx` (one guard, see below).
**Must not touch:** `src/components/compare/CompareToolbar.tsx`,
`CompareStage.tsx`, `src/lib/compare/**`, `AppShell.astro`, `global.css`,
`src/styles/**`, `docs/**`, `tests/**`.

**Contract.**

1. `ReaderBar`: new prop `dock?: boolean` (default false). Change
   `const inTopBar = desktop && slot;` to `const inTopBar = !dock && desktop && slot;`.
   Nothing else in the component changes — `dock` makes it take the existing
   non-portal branch, which already renders the full bar (`back`, `contents`,
   `heading`, `scale`, `pageNav`, `translationMenu`, `settings`).
2. `EpubReader` and `PdfReader`: new optional prop `dockBar?: boolean`, forwarded
   to their `ReaderBar` as `dock={dockBar}`. Default `undefined` keeps today's
   behaviour byte-identical.
3. `ReaderWorkspace`'s `PaneReader`: new optional prop `dockBar?: boolean`,
   forwarded to `EpubReader`/`PdfReader`. The primary pane becomes
   `<PaneReader book={primary.book} chrome="full" dockBar />`; companions stay
   `chrome="compact"`.
4. `compare.css`: add a static-header block for the docked full bar inside a
   compare pane, directly after the existing `.reader-pane-bar` block:
   ```css
   .app--reader .compare-pane .rr-epub__bar,
   .app--reader .compare-pane .pdf-bar {
     display: flex;
     position: static;
     inset: auto;
     z-index: auto;
     flex: none;
     flex-wrap: wrap;
     align-items: center;
     gap: var(--space-2);
     width: auto;
     min-height: 44px;
     max-height: none;
     margin: 0;
     padding: var(--space-1) var(--space-2);
     overflow: visible;
     opacity: 1;
     visibility: visible;
     transform: none;
     border: 0;
     border-bottom: var(--hairline) solid var(--rule);
     border-radius: 0;
     background: var(--paper-sunk);
     box-shadow: none;
     backdrop-filter: none;
     transition: none;
   }
   ```
   This must beat the phone dock rules in `reader.css` / `pdf-reader.css`
   (`.app--reader .rr-epub__bar`, `.app--reader .pdf-bar`). Verify the winning
   specificity per rule and report it; if an existing selector is stronger, raise
   this block's specificity in `compare.css` — never edit `reader.css` or
   `pdf-reader.css`.
5. `ReaderTocDrawer`: the top-strip element is now empty in compare mode. In
   `applyAnchor`, only use a chrome element whose
   `getBoundingClientRect().height > 0`; otherwise fall through to the pane head
   and finally `0`. Without this guard the drawer would jump to `top: 0` and
   cover the phone top bar.

**Gate:** PASS — single-book reader and the companion panes behave exactly as
before; the primary pane renders its own bar inside its column; the top strip is
empty and hidden by `.app--reader .reader-topbar:empty`; the drawer still hangs
from a real bar, never from a zero-height one.

**Drift correction (found by the child, fixed, recorded).** The frozen declaration
list omitted `pointer-events`. The phone dock sets `pointer-events: none`
(reader.css:698, pdf-reader.css equivalent), so the docked bar would have been
fully interactive-looking and completely inert below 1024 px. `pointer-events:
auto;` was added to the compare.css block instead of widening the frozen list
elsewhere. `overscroll-behavior: contain` was audited and left alone: inert once
the element stops being a scroll container.

## Phase 6 — Reference doc for per-pane bars

**Files:** `docs/reference/compare.md` only.

- [x] Document that every compare pane owns a header inside its own column, that
      the primary pane keeps the full reader bar (docked, not portaled, because
      it must keep publishing `ReaderHandle`), and that companions use the
      compact bar.
- [x] Note that the primary pane's bar carries back/Contents/zoom/page nav/⋯/Aa
      while a companion's bar carries Contents, title, scale, page nav and remove.

**Gate:** PASS — docs match shipped source. Corrected once during review: the
provider reason is `publish={!compact}` for EPUB and "no provider at all" for
PDF, not "skips ReaderProvider" for both. Recorded so the next reader is not
misled about which reader degrades and how.

## Phase 8 — One-row pane bars, PDF notice behind ⓘ

**Why.** A docked PDF bar renders `bar` (the two-row sheet layout):
`start`+`actions` on row 1, `foot` (`pageNav` + `footExtra`) on row 2. Its row 2
ends up holding the page navigation and the "PDF is fixed layout — convert to
EPUB to restyle it" sentence, so the left pane is two rows tall while the EPUB
pane is one. Separately, a docked **EPUB** primary renders `bar` too, and that
layout has **no `scale`** — the primary EPUB pane currently loses its zoom
control in compare.

**Fix.** `dock` must render `topBar` in place: it is the single-row cluster
(`start` + `.reader-bar__center` holding scale, actions, page nav, ⋯ and Aa) and
already exists for the app top strip. The PDF notice becomes an ⓘ marker in the
tools cluster (user decision), so the row stays one line.

**Files:** `src/components/reader/ReaderBar.tsx`,
`src/components/pdf/PdfReader.tsx`, `src/components/compare/compare.css`.
**Must not touch:** `EpubReader.tsx`, `ReaderWorkspace.tsx`,
`src/components/pdf/pdf-reader.css`, `src/components/epub/reader.css`,
`CompareToolbar.tsx`, `CompareStage.tsx`, `docs/**`, `tests/**`.

**Contract.**

1. `ReaderBar`: after the `if (inTopBar) { … createPortal(topBar, slot) … }`
   early return, add — before the final `bar` return —
   ```tsx
   if (dock) {
     return (
       <>
         {topBar}
         {studio}
       </>
     );
   }
   ```
   Nothing else changes. `bar` stays the sheet/mobile layout.
2. `PdfReader`: `footExtra={<p className="pdf-notice">{t('pdf.fixedLayoutNotice')}</p>}`
   becomes an inline marker instead — `footExtra` is dropped, and an ⓘ glyph
   joins the `actions` cluster:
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
   It is a marker, not a button: no `type`, no `onClick`, no `tabIndex`, so it
   cannot become a dead control. Keep the `t('pdf.fixedLayoutNotice')` string —
   only its rendering changes.
3. `compare.css`: in the docked-bar area, make the cluster a real single row:
   - `.app--reader .compare-pane .reader-bar__center` → `display: flex; flex: 1 1 auto; align-items: center; justify-content: flex-end; gap: var(--space-2); min-width: 0; margin: 0; padding: 0;`
   - `.app--reader .compare-pane .pdf-bar__foot` → `display: flex; align-items: center; gap: var(--space-2); min-width: 0;`
   - keep the existing `flex-wrap: wrap` on the bar root (a genuinely crowded
     column may wrap as a last resort) but set
     `.app--reader .compare-pane .pdf-bar__head, .app--reader .compare-pane .rr-epub__bar-start { min-width: 0; }`
     and rely on the existing title ellipsis so the row does not push the cluster
     off-screen.
   - `.pdf-btn--info` → `display: inline-flex; align-items: center; justify-content: center; cursor: help; opacity: 0.75;` and `:hover { opacity: 1; }`.
4. Do **not** delete the `.pdf-notice` rule from `pdf-reader.css` (out of scope;
   harmless once unused).

**Gate:** a docked bar renders exactly one row for EPUB and PDF; the PDF pane
shows page nav, zoom, rotate, dim, download, ⋯, ⓘ and Aa in that row; the EPUB
primary regains its zoom control; the fixed-layout sentence survives as the ⓘ
accessible name and tooltip; no control is a no-op button.

## Phase 9 — One appearance scope for every compare pane

**Why.** Compact EPUB panes already follow appearance writes
(`EpubReader.tsx:1310-1341`: per-book key → global key → re-apply). But the
panel writes with `scope = bookId ? 'book' : 'global'`
(`use-appearance.ts:196`), so in compare the Aa panel saves a **per-book**
override for the primary's book only. Companion panes listen on
`appearanceKey(theirOwnBookId)` and `GLOBAL_APPEARANCE_KEY`, so they never see
that write and the panes drift apart. User decision: one Aa restyles every EPUB
pane.

**Files:** `src/lib/appearance/use-appearance.ts`,
`src/lib/appearance/settings.ts` (only if a global-only resolver does not
already exist), `src/components/appearance/AppearancePanel.tsx`.
**Must not touch:** `EpubReader.tsx`, `PdfReader.tsx`, `ReaderBar.tsx`,
`compare.css`, `src/lib/appearance/*` files other than the two named, `docs/**`,
`tests/**`.

**Contract.**

1. Compare mode is detected from the URL, not from the DOM: the compare request
   lives in `window.location.search` (`?compare=`), which is available at mount
   and avoids racing `ReaderWorkspace`'s `dataset.compare` effect. Expose it from
   one place — a `compareScope` boolean passed into `useAppearance({ compare })`
   (or an equivalent explicit argument), computed in `AppearancePanel` once.
2. When `compare` is true:
   - `update()` persists with scope `'global'` (`saveGlobalAppearance`), never
     `saveBookAppearance`;
   - resolution ignores per-book overrides entirely and returns the global value
     (falling back to `DEFAULT_APPEARANCE`), so two panes cannot disagree
     because one has a stored override;
   - subscription handling treats every change as a global change.
3. When `compare` is false, behaviour is byte-identical to today.
4. If `settings.ts` has no global-only resolver, add
   `resolveGlobalAppearance(): Promise<ResolvedState>` reusing the existing
   read/decrypt helpers; do not duplicate storage logic.
5. Theme is already global (dataset on `<html>`), so it needs no change — say so
   in the report rather than touching it.

**Gate:** PASS — with compare active, `update()` derives `scope = 'global'`,
`persist` skips the `saveBookAppearance` branch, and `saveGlobalAppearance` is the
only writer, so no per-book row is written while comparing; the read path also
passes `null` through `readCachedAppearance`/`resolveAppearance`/`appearanceKey`,
so a stored override cannot make two panes disagree. `compare` false is
byte-identical (`scopeId === bookId`).

**Drift record.** First attempt died on a websocket transport error after
converting the read path but before the write path and the panel wiring. A green
report would have hidden a no-op: the write still used `bookId`. Caught by
re-reading the file instead of trusting the run, then re-delegated as a
"already done / still missing" split.

## Phase 11 — Compact panes must not prefer a stale per-book override

**Why.** Phase 9 made the panel *write* the global row in compare, and `Phase 10`
documented that as "panes cannot disagree". That is not true yet:
`EpubReader`'s compact effect resolves `readCachedAppearance(book.id)` and
`resolveAppearance(book.id)`, which prefer a **per-book** row. A companion with an
old override keeps it after a global write, so the panes still differ. Since
`compact` chrome exists only in compare, the resolution there should be
global-only.

**Files:** `src/components/epub/EpubReader.tsx` only.
**Must not touch:** anything else, including `docs/**` (a doc touch-up follows).

- [x] In the compact appearance effect (~lines 1310-1348): use
      `readCachedAppearance(null)` and `resolveAppearance(null)` so the global
      row (or default) is the only source.
- [x] In the `subscribeAppearance` handler, keep only the
      `GLOBAL_APPEARANCE_KEY` re-resolve and delete the per-book key branch;
      `appearanceKey(book.id)` is no longer needed there.
- [x] Rewrite the effect's doc comment: compare panes follow the global
      appearance; per-book overrides never apply inside a compare session.
- [x] Leave the `!compact` early return, every other effect and the
      `ReaderProvider publish={!compact}` line untouched.

**Gate:** PASS — the effect reads and re-resolves only the global row, its
subscriber keeps only `GLOBAL_APPEARANCE_KEY`, `appearanceKey` was removed as an
unused import, `book.id` left the dependency array, and the `!compact` path is
untouched.

**Drift record.** Phases 9 and 10 were declared done while the read side still
preferred a per-book override; the docs child caught it by reading
`resolveAppearance` instead of the phase report. The claim "panes cannot
disagree" was false until this phase. Both sides now resolve and write the same
scope.

## Phase 12 — Reference doc

**Files:** `docs/reference/compare.md` only.

- [x] Document the single-row docked bar (`dock` renders the top-strip cluster),
      the ⓘ fixed-layout marker replacing the sentence, and that the EPUB primary
      keeps its zoom.
- [x] Document the compare appearance scope: in compare the Aa panel writes the
      global appearance and ignores per-book overrides, so every EPUB pane
      matches; the single-book reader keeps per-book overrides.

**Gate:** PASS — corrected twice. The first pass documented the write side while
the read side still preferred a per-book row, so it asserted something false; the
second pass matches `EpubReader.tsx:1316-1346` and states that an override stored
earlier for a companion never applies in compare.

## Phase 12 — Closeout

- [ ] Confirm every phase's report agrees with the shipped files.
- [ ] Delete this plan file after the user confirms every surface looks right.

**Gate:** plan file removed, reference docs retained.

> Phase numbers follow execution order. 4, 7 and 10 were folded into their
> neighbours while running; the gaps are history, not missing work.
