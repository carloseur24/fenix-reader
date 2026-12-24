# Reader parity contract

The EPUB reader and the PDF reader share one chrome contract. This file is the
single place to answer: **"does this feature belong on both, and where do I add
it?"** Do not re-derive parity by reading both components.

Source of truth:

- EPUB: `src/components/epub/EpubReader.tsx`
- PDF: `src/components/pdf/PdfReader.tsx`
- Shared chrome: `src/components/reader/`
- Shared workspace: `src/components/reader/ReaderWorkspace.tsx`
- Shared preferences: `src/lib/reader/`

## The rule

There are exactly three buckets. Every new reader feature goes in one of them
before any code is written.

1. **Shared** — same job, same UI contract. Put it in `src/components/reader/`
   or `src/lib/reader/` and consume it from both readers.
2. **Format-specific** — the format makes it impossible or dishonest on the
   other side. Put it behind a capability flag and a slot; never copy it.
3. **Adapter** — same UI, different data source. Share the component; convert
   each format's data into the shared shape in a `lib/<format>/` adapter.

If a feature does not fit one bucket, the design is wrong. Stop and decide
before writing.

## Fully compatible — must be one component

| # | Shared piece | Contract | Status / owner |
|---|---|---|---|
| 1 | **Top bar shell** | Back, leading slot (Contents), title/subtitle, page nav, action slot, `Aa` | done — `src/components/reader/ReaderBar.tsx` |
| 2 | **Page navigation** | Jump input + total, prev/next, disabled states | done — `src/components/reader/ReaderPageNav.tsx` |
| 3 | **Progress readout** | Percent; PDF derives `page / total` | done — `ReaderPageNav` |
| 4 | **Contents trigger + drawer** | Same button and drawer on both formats; on phones the trigger stays in the visible reader bar, not the settings sheet; focus trap and help panel shared; entries are an adapter | done — `ReaderTocDrawer.tsx` + `lib/pdf/outline.ts` |
| 5 | **Swipe / keyboard rules** | Same constants, dominance rule, blocker rule, axis choice | done — `src/lib/reader/gestures.ts`; each reader owns its DOM wiring (iframe vs canvas) |
| 6 | **Live region** | Same announcement shape (title, page, percent) | done — `ReaderLiveRegion.tsx` |
| 7 | **Settings handoff** | Click the existing `.appearance__trigger`; never mount a second panel | done — inside `ReaderBar` |
| 8 | **Reading scale** | One slider and step buttons; EPUB edits text px, PDF edits page zoom %, same position | done — `ReadingScale.tsx` (`EpubScale`, PDF `ReadingScale`) |
| 9 | **Fault / notice card** | Same actions (retry, library, dismiss), different copy | done — `ReaderNotice.tsx` (EPUB overlay, PDF problem card) |
| 10 | **Edge-tap affordance** | Same tap-zone rule | done — `lib/reader/use-edge-tap.ts` (EPUB arrows, PDF invisible zones) |
| 11 | **ReaderHandle** | Same frozen contract for both formats | done — PDF publishes `goTo`/`getLocation`/`getChapterText`; `applyAppearance` is an honest no-op |
| 12 | **Speech queue + caption band** | One global TTS queue; same sentence band while playing or paused | done — `src/lib/tts/controller.ts`, `src/components/player/SpeechCaption.tsx` |
| 13 | **Workspace + pane host** | One island owns book load, format switch and the pane tree; the same EPUB/PDF readers render full or compact | done — `ReaderWorkspace.tsx`; compare panes use `ReaderBar` `compact` |

Shared **preferences** already live in `src/lib/reader/view-prefs.ts`
(flow/direction/spread) and `src/lib/reader/zoom.ts` (50–400 % ladder). Do not
add a second store.

### PDF stage gestures on touch

Row 5 is one contract but two DOM wirings. Inside `.pdf-stage` with
`flow='fixed'`, precedence is fixed: two fingers run the PDF zoom ladder
(`changeZoom`, the same re-raster as `+`/`−`); a sheet that overflows the stage
on the reader axis is panned by the browser, not by the reader — the fixed render
effect sets `data-pan="both"` and CSS gives the stage `touch-action: pan-x pan-y`,
so both axes scroll natively with momentum and a drag never turns the page; only
when the sheet fits do the shared swipe rules turn the page. In that fitted state
`data-pan` is cleared and the stage keeps `touch-action: pan-y` for a horizontal
page or `pan-x` for a vertical one, so the secondary axis stays native while the
reader owns the primary axis. Pinch is owned by non-passive `touchmove` handlers
that `preventDefault()`, so the browser cannot claim the two-finger gesture and it
still steps the zoom ladder. `pinch-zoom` is deliberately absent from the stage;
with it Chrome magnifies the visual viewport and clips the sheet, which is the
bug this split fixes. `src/layouts/AppShell.astro` keeps its viewport meta
unchanged on purpose, so browser page zoom still works everywhere outside the
stage. The arbitration is pinned by `stageOverflow` and `pinchZoomStep` in
`tests/unit/reader-gestures.test.ts`, and on a phone by "PDF: a zoomed sheet
pans instead of turning the page" in `tests/e2e/reader-layout.spec.ts`.

## Adapters — same UI, different source

| Shared UI | EPUB adapter | PDF adapter |
|---|---|---|
| `ReaderTocDrawer` entries | `flattenToc()` → `TocEntry` (`src/lib/epub/location.ts`) | `getOutline()` + `getDestination()` + `getPageIndex()` (`src/lib/pdf/outline.ts`) |
| `ReaderPageNav` page | generated location map (`locations`) | `numPages` and `page` |

Rules for an adapter:

- Return the shared `ReaderTocEntry` shape (`id`, `label`, `depth`, optional
  `href`/`spineIndex`/`page`).
- Never let presentation code import a format module.
- A missing source is an empty list, not an error.

## Not compatible — keep format-specific

| # | Feature | Why | Owner |
|---|---|---|---|
| 1 | Typography: font, size, leading, margins, justify, text reflow | PDF is a bitmap; restyling would destroy the page | `AppearancePanel.tsx`, EPUB only |
| 2 | Page model: EPUB CFI/locations vs PDF fixed pages | Different coordinate systems | each `lib/` |
| 3 | Raster controls: rotate, dim, pixel zoom, download | No equivalent on reflowable text | `PdfReader.tsx` |
| 4 | Fit modes: page / width / fill | Only a fixed sheet has an aspect ratio to fit | `PdfFitControls.tsx` |
| 5 | Annotation anchoring | EPUB annotations use CFIs; PDF highlights use a 1-based page plus normalized rects. Same Notes surface, different stored anchor | each `lib/`; see [`pdf-highlights.md`](./pdf-highlights.md) |
| 6 | `ReaderHandle.getChapterText` semantics | EPUB returns a chapter; PDF returns the current page's text layer | each `lib/`; the contract is the same |
| 7 | In-page TTS word highlight | EPUB text nodes can be wrapped; PDF is a canvas with no stable word nodes. Both keep the caption band | `src/lib/epub/fonts.ts` (`paintSpeechHighlight`), EPUB only |

These are **not** parity bugs. Do not add them to the other reader.

## Voice and highlight limits

- Both formats share one speech queue and one caption band. A per-reader
  `SpeechReader`, or a second band, is a parity bug: `speechSynthesis` is a
  global browser singleton and the two would talk over each other.
- The band is mounted at the route level in `src/pages/read/[id].astro`, not
  behind a `ReaderCapabilities` flag. There is no per-format voice control.
- The in-page mark is EPUB-only and best effort: it needs the matched range to
  live in a single text node of the current section. Inline markup, a live
  selection or a detached iframe falls back silently to the band.
- PDF gets the band and no painted highlight; do not add a canvas overlay to
  fake word timing. See [`listen-voice.md`](./listen-voice.md#epub-in-page-highlight).
- Chat read-aloud and dictation are not reader-parity features. They live in
  Ask and use the same global queue or recognizer.

## Capability flags

Each reader declares what it can do. The shared bar renders a control only when
its flag is on, and format actions go in an `actions` slot.

```ts
// src/lib/reader/capabilities.ts
export interface ReaderCapabilities {
  toc: boolean;          // shared trigger + drawer
  pageNumbers: boolean;  // page jump + total
  percent: boolean;      // progress readout
  typography: boolean;   // font/size/leading/margin/justify/zoom
  rasterZoom: boolean;   // pixel zoom %
  rotate: boolean;
  dim: boolean;
  fit: boolean;
  download: boolean;
  selection: boolean;    // notes/highlights
  chapterText: boolean;  // ReaderHandle.getChapterText
}
```

EPUB: `toc, pageNumbers, percent, typography, selection, chapterText`.
PDF: `toc, pageNumbers, percent, rasterZoom, rotate, dim, fit, download, chapterText`.

## Compare panes (compact chrome)

The workspace, not a second reader, is what makes compare work.
`ReaderWorkspace` mounts the route book with `chrome="full"` and each
`?compare=` companion with `chrome="compact"`. Both are the same `EpubReader` /
`PdfReader`; only the surrounding chrome and the published handle differ.

- **Compact is a `ReaderBar` branch**, not a copied bar: no portal into the
  shell top strip, no back link, no appearance trigger, and a remove control
  only while three books are open. The pane header stays in the pane's flow.
- **Handles split at the pane boundary.** The primary keeps the frozen global
  `ReaderHandle`; every pane publishes a `ComparePaneHandle` (normalized
  fraction, jump, label, ready) through `src/lib/compare/pane.ts`. A compact pane
  must never publish the global handle.
- **Appearance is per book in compact mode.** EPUB resolves the book's own
  appearance row and follows later writes, so two EPUB panes can differ. The
  primary's `Aa` still drives only the primary.
- **Scope stays local.** A compact pane does not register global keyboard page
  turns, does not render the PDF live region, and never steals focus on a linked
  jump.
- **The rail is hidden**, not re-created per pane: compare needs the width and a
  second study surface would have to choose a book.

The full contract, including the fraction mapping and loop guard, is in
[`compare.md`](./compare.md).

## Adding a feature — checklist

1. Pick a bucket above. If it is a new bucket, update this file first.
2. **Shared:** add it to the shared component and both readers get it. Add one
   assertion to `tests/e2e/reader-parity.spec.ts`.
3. **Format-specific:** add a capability flag and put the control in that
   reader's action slot. Do not touch the other reader.
4. **Adapter:** define the shared shape, then write one adapter per format that
   can supply it.
5. Run the parity test. If it fails, the UI drifted, not the test.

## Tests

- `tests/e2e/reader-parity.spec.ts` — both formats render the same shared
  controls (Contents, page nav, settings, back) on the phone sheet and the
  desktop top strip.
- `tests/unit/pdf-outline.test.ts` — outline flattening and destination
  resolution.
- `tests/unit/reader-gestures.test.ts` — swipe/shortcut rules shared by both.
- Compare panes have no checked-in spec yet; their URL, sync, browser and
  property gates are mapped in [`compare.md`](./compare.md#deferred-tests) and
  owned by `plans/plan-final-e2e-adversarial.md`.

## Current known gaps

Tracked here so they are not rediscovered as "bugs":

- PDF Contents prefers `doc.getOutline()` through `lib/pdf/outline.ts`; when a
  PDF publishes no outline, `lib/pdf/toc.ts` derives one from a printed
  contents page, then from the running headings, so the drawer is rarely empty.
- PDF publishes a `ReaderHandle`; `getChapterText` returns the current page's
  text layer (a PDF has pages, not chapters).
- PDF pages carry a selectable pdf.js text layer over the canvas. PDF text
  highlights are `Note` rows with normalized rects; EPUB annotations stay
  CFI-based. See [`pdf-highlights.md`](./pdf-highlights.md).
- Derived PDF contents also label study chunks, so a citation names the
  chapter rather than only the page number.
- Fault cards share `ReaderNotice`; their placement (EPUB overlay, PDF replaces
  the stage) is intentionally format-specific.
- The Listen mark only paints a range that lives in one text node. A word split
  by `<em>`, a link or other inline markup stays on the caption band. This is a
  deliberate best-effort fallback, not a parity gap.
