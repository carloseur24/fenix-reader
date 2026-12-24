# PDF highlights

A persistent PDF highlight is a **`Note` row**, not a second store: the reader
selects words in a PDF, the page geometry is normalized to fractions, and the
result is saved with `kind: 'highlight'`. It survives reloads, appears in Notes,
and paints over the page again. EPUB annotations keep their CFI model; this page
covers the PDF side only.

The contract lives in `src/lib/contracts/index.ts`, the geometry in
`src/lib/pdf/highlights.ts`, the writes in `src/lib/artifacts/store.ts`, and the
two surfaces in `src/components/selection/SelectionPanel.tsx` and
`src/components/artifacts/NotesPanel.tsx`. App-wide storage and module rules are
in [`reading-room.md`](./reading-room.md); the EPUB/PDF split is in
[`reader-parity.md`](./reader-parity.md).

## Note-based contract

A highlight is additive to `Note`; there is **no database migration** and no
separate highlights store.

```ts
interface PdfHighlightRect {
  x: number; // left edge, 0–1 of the page width
  y: number; // top edge, 0–1 of the page height
  w: number; // width, 0–1
  h: number; // height, 0–1
}

type PdfHighlightColor = 'accent' | 'amber' | 'teal';

interface Note {
  // ...existing fields...
  kind?: 'note' | 'highlight'; // omitted or 'note' = ordinary note
  rects?: PdfHighlightRect[];  // highlights only
  color?: PdfHighlightColor;   // omitted = 'accent'
}
```

A valid highlight carries:

| Field | Rule |
|---|---|
| `page` | 1-based PDF page, finite and positive. This is the anchor; a PDF has no CFI. |
| `quote` | The selected words, whitespace-collapsed to one line, capped at **2,000** characters. Required. |
| `rects` | At least one rectangle on creation, capped at **200**. Repaired on read. |
| `body` | Optional prose, up to **8,000** characters. `''` is a pure highlight. |
| `color` | `accent`, `amber` or `teal`; unknown values fall back to `accent`. |
| `source` | `'typed'` for highlights created by the panel. |

Ordinary notes are unchanged: they omit `kind`/`rects`/`color`, and `saveNote`
still rejects an empty body for them. A row written before these fields existed
loads as a normal note.

## Geometry: `src/lib/pdf/highlights.ts`

The module is pure and import-safe during `astro build`: no `window`,
`document`, pdf.js or React at module scope.

**`normalizeRects(pageBox, clientRects, cap = 200)`** turns live `DOMRect`s into
stored fractions.

- `pageBox` is the page's **text-layer** box, not the canvas or viewport.
- Each `Range.getClientRects()` entry is converted with
  `(rect - pageBox) / pageBox.size`, clamped to 0–1 and rounded to four
  decimals.
- Zero-sized and sub-`MIN_HIGHLIGHT_RECT_SIDE` (**0.001**) rectangles are
  dropped as selection noise.
- Exact duplicates collapse.
- Rects are sorted in **reading order**: top-to-bottom rows, then left-to-right.
  Rows use half the smaller rect height as tolerance, so separate spans on one
  baseline do not interleave.
- The **200**-rect cap is applied *after* sorting, so it keeps the top of the
  page rather than arbitrary insertion order.
- A missing/zero page box, a bad cap or malformed input returns `[]`; it never
  throws.

**`normalizeStoredRects(value, cap = 200)`** is the read-side repair. It drops
non-objects, non-finite numbers and non-positive sizes, clips both edges (so a
corrupt `x` with a valid width keeps the visible part), dedupes, sorts and caps
the same way. A highlight whose rects all disappear still loads with `rects: []`
and is rendered as a Notes-only card instead of vanishing.

**`rectStyle(rect)`** returns `{ left, top, width, height }` as CSS
percentages for one overlay span. Malformed values degrade to a zero-size box,
never `NaN%`.

**`highlightColorToken(color)`** maps a stored tint to its CSS token
(`var(--hl-accent, ...)`, etc.); an unknown value falls back to `accent`, so a
hand-edited row cannot paint an arbitrary colour. The `--hl-*` custom properties
are defined per theme in `src/components/pdf/pdf-reader.css`.

## Overlay: canvas → highlights → text

Each PDF page container gets one `.pdf-highlight-layer` between the canvas and
the pdf.js text layer:

```
.pdf-page
├── canvas                    static page pixels
├── .pdf-highlight-layer      z-index 0, pointer-events: none, aria-hidden
│   └── one span per rect     percentage left/top/width/height
├── .pdf-page__text           pdf.js text layer, z-index 1
└── edge-tap / gesture zones
```

- The layer is `position: absolute; inset: 0` over the page box and is
  `aria-hidden`, because the words are already in the text layer and the Notes
  card is the accessible record.
- The layer and every span are **`pointer-events: none`**. Text selection, page
  turns and gestures pass straight through. Editing and deleting happen from
  Notes, never by clicking a painted rectangle.
- `src/components/pdf/PdfReader.tsx` groups stored rows by page once
  (`highlightsByPage`) and renders the fixed-page sheet;
  `src/components/pdf/PdfContinuous.tsx` renders the same layer inside every
  page it mounts. Both call `rectStyle` and `highlightColorToken`.
- The layer uses `opacity: 0.3` and `mix-blend-mode: multiply`; a dimmed page
  flips to `0.42` + `screen` and the brighter `--hl-*` palette. The blend mode
  is on the layer, not the spans, so the tint mixes as one group.
- Only the **page box** is recomputed on zoom, rotation, DPR change or a new
  render. Stored fractions never change and the database is not re-read.

### Same-page only

One rect list describes one page box, so a range that crosses a page boundary
cannot be stored honestly. `src/lib/pdf/text-layer.ts` clips the quote to the
page that owns the range start and sets `highlightIssue: 'cross-page'`; the
selection panel then disables **Highlight** with one sentence. Do not “fix”
this by dividing a cross-page range between two rows.

### Scanned PDFs

A page with no text spans has no selectable words, so it cannot be highlighted.
The capture sets `highlightIssue: 'no-text-layer'` and the panel disables the
action with one sentence. There is no OCR in this feature.

## Capture and the Highlight action

Geometry is captured **while the live `Range` exists**, in
`src/lib/pdf/text-layer.ts`:

1. Resolve the page boundary that owns the range start.
2. If the range ends outside that boundary, record `cross-page`.
3. If the boundary has no text spans, record `no-text-layer`.
4. Otherwise call
   `normalizeRects(boundary.getBoundingClientRect(), range.getClientRects())`.
5. Keep the result on the transient selection as
   `ActiveSelection.highlightRects`; keep the failure as `highlightIssue`.

`highlightRects` lives **beside** the quote on `ActiveSelection`
(`src/lib/selection/store.ts`), never on `SelectionQuote`. Saving a quote to a
note or task therefore cannot persist geometry by accident.

`src/components/selection/SelectionPanel.tsx` shows **Highlight** only for
`source === 'pdf'`. It is
disabled when the page is unknown, when `highlightRects` is empty, or when an
issue is present; the disabled button carries the one-sentence explanation via
`aria-describedby`. The panel offers three **44 px** swatches
(accent/amber/teal), keyboard reachable with `aria-pressed` and an accessible
colour name. The chosen tint is used for the new highlight.

Saving behaves differently from an ordinary note:

1. Normalize the draft with `normalizeHighlightDraft`.
2. Before writing, look for an existing highlight with the same page, quote and
   rect set. `saveHighlight` itself also dedupes and returns the existing row.
3. If it already exists, dismiss the panel and show **“Already highlighted”**.
   There is **no Undo**, because deleting that row would destroy a highlight the
   reader made earlier.
4. If this call created the row, show a short confirmation with **Undo**. A
   timestamp check (`createdAt >= startedAt`) covers the cross-tab race where
   another tab won the dedupe; only a row created by this call is undoable.
5. Announce `rr:artifacts-changed` so the PDF overlay repaints without a
   reopen. Undo deletes the row and announces again.

## Storage API

All writes live in `src/lib/artifacts/store.ts`; validation is shared with
`src/lib/artifacts/guards.ts`.

| Function | Behaviour |
|---|---|
| `listHighlights(bookId)` | `listNotes(bookId)` filtered to `kind === 'highlight'`, newest first (`sortNotes`). |
| `saveHighlight({ bookId, page, quote, rects, color?, body? })` | Validates; returns the existing identical row unchanged when page + normalized quote + rect set match; otherwise creates a `Note` with `kind: 'highlight'`, `source: 'typed'`, fresh timestamps. Colour and body are **not** part of identity, so a second save cannot recolour or add prose. |
| `updateHighlight(id, { body?, color? })` | Highlight rows only. Omitted `body` keeps the current body; `''` makes it a pure highlight again. An unknown colour keeps the stored colour. Page, quote and rects never move here. Missing ids and ordinary notes return `null`. |
| `deleteHighlight(id)` | Deletes one highlight row. Returns `false` for a missing id or an ordinary note; ordinary notes keep their existing delete path. A corrupt highlight row is still deletable by raw `kind`. |

**Empty-body rule.** `saveNote` enforces the difference:

- an ordinary note requires a non-empty body — “A note needs a body.”;
- a highlight may have `body: ''` and stand on its quote;
- a highlight still requires a page, a non-empty quote and at least one rect.

Adding prose to a highlight via `updateHighlight` keeps `kind: 'highlight'` and
its rects; the card simply starts rendering like a note card with a quote.

**Caps.** 200 rects per highlight, 2,000 characters for the quote, 8,000 for
the body, 1-based finite page. A highlight with no surviving rects is tolerated
on read and shown as a Notes-only card. Book deletion already cascades notes, so
highlights go with the book.

## Notes surface

`src/components/artifacts/NotesPanel.tsx` adds a **Highlights** filter beside
All / Linked / Standalone / This chapter. Filters are derived in memory, and
search matches the quote and body as well as the anchor label.

A highlight card (`src/components/artifacts/NoteCard.tsx`) shows:

- a colour chip and the page label;
- the quote, or the quote **as the card body** when it is a pure highlight;
- optional prose when the highlight has a body;
- **Edit highlight** (colour + optional body), **Delete** (inline confirm) and
  **Go to page**.

Editing is in place: `updateHighlight` saves colour/body and keeps the row's
kind, page, quote and rects. Deleting uses `deleteHighlight`. **Go to page**
calls `goToPdfPage(page)` (`src/lib/artifacts/bridge.ts`), which dispatches
`rr:go-to-page`; the PDF reader listens and jumps. EPUB notes keep their CFI
jump and their existing card; no CFI is synthesized for a PDF.

### Repaint without reopening

`rr:artifacts-changed` is the existing cross-island signal
(`src/components/chat/bridge/events.ts`). The PDF reader subscribes and reloads
`listHighlights`; create, edit, delete and Undo all announce. A monotonic load
token ensures only the newest read paints, so a quick create-then-delete cannot
let an older response resurrect the row. Visibility and window focus are the
fallback for a change made in another tab. Zoom, rotation and page turns never
reload: they only change the page box.

## Tests

The unit gate is `npm test`, `npx tsc --noEmit` and `npm run build`. The PDF
highlight unit suite (part of the normal `npm test` run) covers:

- rect normalization, clamping, rounding and reading order;
- tiny/empty rect filtering, duplicate collapse and the 200 cap;
- page and quote validation, including an empty-body highlight and the
  normal-note body requirement;
- `saveHighlight` dedupe (same page + quote + rects returns one row);
- `updateHighlight` colour/body, including `body: ''`;
- `deleteHighlight` refusing ordinary notes;
- old notes without `kind`/`rects` loading unchanged.

**E2E and adversarial gates are not duplicated here.** They live in
`plans/plan-final-e2e-adversarial.md`: the PDF highlight E2E spec, the rect
property, the transform property and the 200-case malformed-rect fuzz gate.
Do not treat this page as evidence that those gates ran.

## Gotchas

- **PDF has no CFI.** The anchor is the 1-based page plus normalized rects.
  Never synthesize a CFI or pass `''` to an EPUB API.
- **Never intercept pointer events on the highlight layer.** The layer and its
  spans stay `pointer-events: none`; editing belongs to Notes. A click handler
  on a painted rect breaks selection and page gestures.
- **Pure highlights are omitted from the agent digest.** `noteEntry` in
  `src/lib/study/artifacts-context.ts` skips a note whose body is empty, so a
  highlight without prose is not offered as selected-artifact context. A
  highlight with prose is included as a normal note entry. This is a known
  limitation, not a storage bug.
- **Rotation after capture is the final E2E check.** Stored fractions are
  relative to the text-layer box at capture time. Zoom and a re-render are
  covered by the box recomputation; rotating a page *after* capture must be
  confirmed by the deferred final E2E gate before calling it verified.
- **Identity is page + quote + rects.** Re-highlighting the same passage is
  idempotent. Change colour or prose through `updateHighlight`, not by saving a
  second row.
- **One overlay, one signal.** Do not add a second highlight layer or a second
  `rr:artifacts-changed` listener; the reader already repaints from the existing
  event.
- **No OCR.** A scanned page cannot be highlighted. Do not fake a text layer or
  paint over the canvas to work around it.
