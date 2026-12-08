# Reader parity contract

The EPUB reader and the PDF reader share one chrome contract. This file is the
single place to answer: **"does this feature belong on both, and where do I add
it?"** Do not re-derive parity by reading both components.

Source of truth:

- EPUB: `src/components/epub/EpubReader.tsx`
- PDF: `src/components/pdf/PdfReader.tsx`
- Shared chrome: `src/components/reader/`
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

Shared **preferences** already live in `src/lib/reader/view-prefs.ts`
(flow/direction/spread) and `src/lib/reader/zoom.ts` (50–400 % ladder). Do not
add a second store.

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
| 5 | Highlights, notes | Selection works through a pdf.js text layer, but highlight painting and notes are EPUB-only | EPUB only |
| 6 | `ReaderHandle.getChapterText` semantics | EPUB returns a chapter; PDF returns the current page's text layer | each `lib/`; the contract is the same |

These are **not** parity bugs. Do not add them to the other reader.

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

## Current known gaps

Tracked here so they are not rediscovered as "bugs":

- PDF Contents prefers `doc.getOutline()` through `lib/pdf/outline.ts`; when a
  PDF publishes no outline, `lib/pdf/toc.ts` derives one from a printed
  contents page, then from the running headings, so the drawer is rarely empty.
- PDF publishes a `ReaderHandle`; `getChapterText` returns the current page's
  text layer (a PDF has pages, not chapters).
- PDF pages carry a selectable pdf.js text layer over the canvas; highlight
  painting and notes are still EPUB-only.
- Derived PDF contents also label study chunks, so a citation names the
  chapter rather than only the page number.
- Fault cards share `ReaderNotice`; their placement (EPUB overlay, PDF replaces
  the stage) is intentionally format-specific.
