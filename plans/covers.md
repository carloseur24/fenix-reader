# Plan — Book covers: upload, link, online lookup, PDF page, generated

## Goal

Let a reader give any book on the shelf a cover, from four sources:

1. **Upload** a local image with a basic editor (crop/pan/zoom, rotate, brightness,
   contrast, saturation, highlights, shadows, sharpen, vignette).
2. **Link**: paste an image URL; the app fetches, validates and re-encodes it.
3. **Online lookup**: search Open Library by title, author or ISBN and pick a cover.
4. **PDF first page** (PDFs only) and **generated cover** (offline, deterministic).

Every source ends in the same normalizer: a **600 × 900 (2:3) WebP blob** stored in
`BookRecord.coverBlob`. No new database store, no migration, no server, no new
npm dependency.

## Execution status (2026-12-05)

**Cover feature complete.** Cover-owned verification is green: 112 unit tests, the
production build, and **7/7 cover e2e tests**. The repo-wide `tsc --noEmit` and the
NCX-only ingest regression are blocked by a *different* concurrent session editing
`src/lib/agent/runner.ts` and `src/lib/epub/ingest.ts`; see the Phase 4 verification
note for the exact failures. Re-run those two checks after that session lands.

## Non-goals

- No title/author editing (the online search prefills from the book, not the reverse).
- No cover sync, no server upload, no image hosting.
- No free-form crop rectangle: the crop is a fixed 2:3 frame with pan/zoom.
- No SVG input anywhere (see security model).
- No changes to the reader, PDF reader or chat.

## Frozen decisions

| Item | Decision |
| --- | --- |
| Output size | `600 × 900` px, aspect `2:3` |
| Output format | `image/webp`, quality `0.86`; if the browser cannot encode WebP, store the PNG/JPEG it returns |
| Source byte cap | `12 MiB` |
| Source pixel cap | `24_000_000` px |
| Source side cap | `12_000` px |
| Recommended minimum | `400 × 600`; smaller is a warning, never a block |
| Remote URL schemes | `http:` / `https:` only; `http:` refused on a secure page |
| Online provider | Open Library only (`openlibrary.org/search.json`, `covers.openlibrary.org`) |
| Attribution | Visible "Covers from Open Library" link in the lookup tab |
| Entry points | Book card cover button + continue-reading hero button |
| Persistence | `updateBookCover()` writes the normalized blob to IndexedDB |
| Dependencies | none |

Verified on 2026-12-05: `https://openlibrary.org/search.json` returns
`Access-Control-Allow-Origin: *` when sent an `Origin` header, and
`https://covers.openlibrary.org/b/id/<id>-L.jpg?default=false` returns
`Access-Control-Allow-Origin: *`. Both are therefore usable from the browser-only app.

## Security model for user-supplied URLs

XSS is not the interesting risk in `<img src>`; the risks are URL-scheme injection,
SVG payloads, decompression bombs, mixed content and privacy leaks. The pipeline
therefore **never stores or renders the remote bytes directly**:

1. Parse with `new URL()`. Allow only `http:` / `https:`. Refuse credentials
   (`url.username || url.password`). Refuse `http:` when `window.isSecureContext`.
2. `fetch(url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer',
   redirect: 'follow' })` with a 15 s abort timeout.
3. Enforce `Content-Length <= 12 MiB` before reading, and the real blob size after.
4. Sniff magic bytes. Accept JPEG, PNG, WebP, GIF and AVIF. Refuse SVG, HTML and
   unknown bytes even when the server lies about `Content-Type`.
5. Decode with `createImageBitmap(..., { imageOrientation: 'from-image' })` (fallback
   to an `<img>` element), enforce the pixel and side caps.
6. Re-encode through the canvas pipeline. Only pixels survive; metadata and any
   embedded payload do not.
7. No **user-supplied** remote URL ever reaches an `<img src>`, `href`, CSS `url()`
   or the database. The single exception is the Open Library lookup grid, which may
   render `https://covers.openlibrary.org/b/id/{numeric-id}-L.jpg?default=false` as a
   preview thumbnail: that URL is constructed from a validated integer cover id and
   cannot carry a scheme or markup. The selected cover is re-fetched through this
   pipeline. No other remote URL is used as an image source.

Open Library thumbnails go through the same steps, so a compromised CDN response
still cannot inject anything beyond pixels.

## Contracts (frozen for every phase)

### `src/lib/cover/types.ts`

```ts
export type CoverRotation = 0 | 90 | 180 | 270;
export type CoverSourceKind = 'upload' | 'url' | 'openlibrary' | 'pdf-page' | 'generated';

export interface CoverTransform {
  /** Clockwise rotation applied before cover-fitting. */
  rotation: CoverRotation;
  /** 1 = cover-fit. Editor range 1–4. */
  zoom: number;
  /** Pan in fractions of the target size, applied after fitting. Editor range -1–1. */
  offsetX: number;
  offsetY: number;
}

export interface CoverAdjustments {
  brightness: number; // -100..100, 0 = identity
  contrast: number;   // -100..100
  saturation: number; // -100..100
  highlights: number; // -100..100, negative recovers highlights
  shadows: number;    // -100..100, positive lifts shadows
  sharpen: number;    // 0..100
  vignette: number;   // 0..100
}

export const COVER_WIDTH = 600;
export const COVER_HEIGHT = 900;
export const COVER_MIME = 'image/webp';
export const COVER_QUALITY = 0.86;
export const MAX_COVER_SOURCE_BYTES = 12 * 1024 * 1024;
export const MAX_COVER_SOURCE_PIXELS = 24_000_000;
export const MAX_COVER_SOURCE_SIDE = 12_000;
export const MIN_RECOMMENDED_COVER_WIDTH = 400;
export const MIN_RECOMMENDED_COVER_HEIGHT = 600;

export const DEFAULT_COVER_TRANSFORM: CoverTransform = {
  rotation: 0, zoom: 1, offsetX: 0, offsetY: 0,
};

export const DEFAULT_COVER_ADJUSTMENTS: CoverAdjustments = {
  brightness: 0, contrast: 0, saturation: 0,
  highlights: 0, shadows: 0, sharpen: 0, vignette: 0,
};

export type CoverWarning = 'low-resolution' | 'very-wide' | 'very-tall';

export interface CoverImageInfo {
  width: number;
  height: number;
  type: string;
  bytes: number;
}

export interface CoverRenderResult {
  blob: Blob;
  width: number;
  height: number;
  type: string;
}

export interface CoverCandidate {
  /** Stable within a search: the Open Library cover id. */
  id: string;
  title: string;
  author: string;
  year?: number;
  coverUrl: string;
  source: 'openlibrary';
}

export interface GeneratedCoverOptions {
  title: string;
  author: string;
  kind: 'epub' | 'pdf';
  /** Increment to shuffle the palette/layout. Default 0. */
  seed?: number;
}

export interface CoverDrawOptions {
  blob: Blob;
  transform?: CoverTransform;
  adjustments?: CoverAdjustments;
  signal?: AbortSignal;
}
```

### Errors — `src/lib/cover/errors.ts`

The engine stays locale-free. It exposes a code union; the UI maps each code to a
`MessageKey`.

```ts
export type CoverErrorCode =
  | 'url-empty' | 'url-invalid' | 'url-scheme' | 'url-credentials' | 'url-insecure'
  | 'fetch-network' | 'fetch-status' | 'fetch-timeout'
  | 'not-image' | 'svg' | 'source-too-large' | 'too-many-pixels'
  | 'decode-failed' | 'canvas-unavailable' | 'pdf-failed'
  | 'lookup-failed' | 'lookup-empty'
  | 'save-failed';

export class CoverError extends Error {
  readonly code: CoverErrorCode;
  readonly vars?: Record<string, string | number>;
  constructor(code: CoverErrorCode, vars?: Record<string, string | number>);
}
```

### Engine API

```ts
// url.ts
export function parseCoverUrl(raw: string, secureContext: boolean): URL;
export function fetchCoverBlob(
  url: URL,
  options?: { signal?: AbortSignal; timeoutMs?: number },
): Promise<Blob>; // validated, sniffed, capped; never SVG

// sniff.ts
export type RasterImageType = 'jpeg' | 'png' | 'webp' | 'gif' | 'avif';
export function sniffImageType(bytes: Uint8Array): RasterImageType | null;
export function isSvg(bytes: Uint8Array): boolean;

// decode.ts
export interface DecodedCoverImage {
  source: CanvasImageSource;
  info: CoverImageInfo;
  close(): void;
}
export function decodeCoverBlob(blob: Blob): Promise<DecodedCoverImage>;
export function coverWarnings(width: number, height: number): CoverWarning[];

// geometry.ts (pure — unit tested)
export function rotatedSize(
  width: number, height: number, rotation: CoverRotation,
): { width: number; height: number };
export function computeCoverScale(
  sourceWidth: number, sourceHeight: number, transform: CoverTransform,
  targetWidth: number, targetHeight: number,
): number;
export function clampTransform(
  transform: CoverTransform, sourceWidth: number, sourceHeight: number,
  targetWidth: number, targetHeight: number,
): CoverTransform;

// tone.ts (pure — unit tested)
export function buildToneLut(
  adjustments: Pick<CoverAdjustments, 'brightness' | 'contrast' | 'highlights' | 'shadows'>,
): Uint8ClampedArray; // 256 entries
export function applyToneAndSaturation(
  data: Uint8ClampedArray, adjustments: CoverAdjustments,
): void; // in place
export function applySharpen(
  data: Uint8ClampedArray, width: number, height: number, amount: number,
): void; // in place, no-op at 0 or on flat areas

// render.ts
export function drawCoverToCanvas(
  canvas: HTMLCanvasElement,
  image: DecodedCoverImage,
  transform?: CoverTransform,
  adjustments?: CoverAdjustments,
): void; // synchronous preview; uses canvas.width/height
export function renderCover(options: CoverDrawOptions): Promise<CoverRenderResult>;

// sources/openlibrary.ts
export function searchOpenLibrary(
  query: string,
  options?: { signal?: AbortSignal; limit?: number },
): Promise<CoverCandidate[]>;
export const OPEN_LIBRARY_SEARCH_URL = 'https://openlibrary.org/search.json';
export const OPEN_LIBRARY_COVER_BASE = 'https://covers.openlibrary.org/b/id/';

// sources/pdf.ts
export function renderPdfFirstPage(
  blob: Blob,
  options?: { signal?: AbortSignal },
): Promise<Blob>; // 600×900-ish raster; caller still runs renderCover

// sources/generated.ts
export function renderGeneratedCover(options: GeneratedCoverOptions): Promise<Blob>;
export function generatedCoverSeed(title: string, author: string, seed?: number): number;
```

`renderCover` steps:

1. `decodeCoverBlob`.
2. Create a 600×900 canvas; fill `#ffffff`.
3. `clampTransform`; apply rotation around the center; draw with `imageSmoothingQuality = 'high'`.
4. Apply the tone LUT + saturation, then sharpen when `sharpen > 0`.
5. Paint the vignette radial gradient when `vignette > 0`.
6. `canvas.toBlob(..., COVER_MIME, COVER_QUALITY)`; reject `canvas-unavailable` if null.
7. Return `{ blob, width: 600, height: 900, type: blob.type }`; always `image.close()`.

`drawCoverToCanvas` shares steps 3–5 and is the editor preview. It must not allocate
a second canvas per frame; reuse the canvas passed in.

### Storage API — `src/lib/storage/cover.ts`

```ts
export async function updateBookCover(
  bookId: string,
  coverBlob: Blob | undefined,
): Promise<BookRecord>;
```

- Reads the book; throws `CoverError('save-failed', { reason: 'missing book' })` when absent.
- Writes `{ ...book, coverBlob }`, preserving every other field, `addedAt` and
  `lastOpenedAt` included.
- When `coverBlob` is `undefined`, writes the record **without** the `coverBlob`
  property so IndexedDB does not keep a stale blob.
- Exported from `src/lib/storage/index.ts`.

### UI contract — `src/components/library/CoverStudio.tsx`

```ts
interface CoverStudioProps {
  entry: ShelfEntry | null;
  onClose: () => void;
  onSaved: (book: BookRecord) => void;
}
```

- Renders a native `<dialog>` opened with `showModal()` while `entry !== null`.
- Tabs/sources: `upload`, `url`, `online`, `pdf`, `generate` (PDF tab only for `kind === 'pdf'`).
- All sources call the engine; the component never decodes or writes storage itself.
- Applying calls `updateBookCover`, then `onSaved(book)` and closes.
- On error, keep the dialog open, show the mapped message, and keep the current preview.
- Focus returns to the element that opened the dialog (Library handles it).
- `data-cover-studio` on the dialog, `data-cover-tab="<source>"` on each tab.

### i18n keys — `cover.*`

Add an `en/cover.ts` and `es/cover.ts` surface merged into both dictionaries. Required
keys (Phase 2 may add more, Phase 3 adds lookup/pdf/generate keys):

```
cover.title, cover.change, cover.sourceLabel, cover.upload, cover.link, cover.online,
cover.firstPage, cover.generate, cover.chooseImage, cover.dropImage, cover.acceptedTypes,
cover.urlLabel, cover.urlPlaceholder, cover.load, cover.searchLabel, cover.search,
cover.searching, cover.noResults, cover.attribution, cover.useFirstPage,
cover.generating, cover.shuffle, cover.preview, cover.zoom, cover.rotate, cover.reset,
cover.brightness, cover.contrast, cover.saturation, cover.highlights, cover.shadows,
cover.sharpen, cover.vignette, cover.save, cover.saving, cover.saved,
cover.noSource, cover.warningLowRes, cover.errorUrlEmpty, cover.errorUrlInvalid,
cover.errorUrlScheme, cover.errorUrlCredentials, cover.errorUrlInsecure,
cover.errorNetwork, cover.errorStatus, cover.errorTimeout, cover.errorNotImage,
cover.errorSvg, cover.errorTooLarge, cover.errorPixels, cover.errorDecode,
cover.errorCanvas, cover.errorPdf, cover.errorLookup, cover.errorEmptyLookup,
cover.errorSave, a11y.changeCover
```

## Phase 1 — Cover engine, storage helper and unit tests

**Scope**

- Create: `src/lib/cover/{types,errors,sniff,url,decode,geometry,tone,render,index}.ts`
- Create: `src/lib/cover/sources/{openlibrary,pdf,generated}.ts`
- Create: `src/lib/storage/cover.ts`
- Edit: `src/lib/storage/index.ts` (add `export * from './cover';`)
- Create: `tests/unit/cover-{url,sniff,tone,lookup,storage}.test.ts`

**Tasks**

- [x] Implement the exact contracts above. No i18n import in `src/lib/cover/**`.
- [x] `parseCoverUrl`: trim, `new URL`, scheme allow-list, credential refusal,
      secure-context mixed-content refusal; each failure throws `CoverError` with the
      exact code.
- [x] `fetchCoverBlob`: CORS fetch, `credentials: 'omit'`, `referrerPolicy: 'no-referrer'`,
      default 15 s timeout, `Content-Length` pre-check, post-read size check, magic-byte
      sniff, SVG refusal. Map network rejection to `fetch-network`, non-2xx to
      `fetch-status`, abort timeout to `fetch-timeout`, bad bytes to `not-image`/`svg`.
- [x] `decodeCoverBlob`: `createImageBitmap` with `imageOrientation: 'from-image'`,
      `<img>` fallback with an object URL revoked in `close()`, reject over-cap sources,
      return `info.type` from the blob and the real decoded dimensions.
- [x] `coverWarnings`: low-resolution below 400×600; `very-wide` above 2.4:1;
      `very-tall` below 1:2.4.
- [x] `geometry`: `rotatedSize`, `computeCoverScale`, `clampTransform` pure and exact.
      At zoom 1 the cover fills both axes; pan is clamped to the overflow so no edge
      is ever blank. Extra `tests/unit/cover-geometry.test.ts` added (reported).
- [x] `tone`: one 256-entry LUT for brightness/contrast/highlights/shadows; saturation
      by luma mixing; separable box-blur unsharp mask for sharpen; all in place.
- [x] `drawCoverToCanvas` + `renderCover` with the 600×900 pipeline. White background,
      high smoothing, rotation, pan, zoom, adjustments, vignette, WebP q0.86.
- [x] `searchOpenLibrary`: trim and reject empty queries (`lookup-empty`); build
      `q`, `fields=key,title,author_name,cover_i,first_publish_year,isbn`, `limit`;
      accept both `numFound` and `num_found`; skip docs without `cover_i`; dedupe by
      cover id; map authors with `Array.isArray`; cover URL is
      `${OPEN_LIBRARY_COVER_BASE}${cover_i}-L.jpg?default=false`; non-2xx/network/
      malformed JSON -> `lookup-failed`; abort is silent.
- [x] `renderPdfFirstPage`: use `beginPdfDocument`/`awaitPdfDocument` from
      `src/lib/pdf/document.ts`; page 1; v6 render signature
      `page.render({ canvas, viewport, background: '#ffffff' })`; scale to cover
      600×900, centre-crop, white background; 30 s overall timeout; destroy the
      loading task and `page.cleanup()` in `finally`; failure -> `pdf-failed`.
- [x] `renderGeneratedCover`: deterministic from `title + author + seed`; six curated
      palettes; 600×900; wrapped title (max 5 lines, ellipsis), author, accent rule,
      subtle "READING ROOM" footer; await `document.fonts.ready` best-effort; WebP.
- [x] `updateBookCover` exactly as contracted; unit-test round-trip, preservation of
      fields, clearing the property, missing book.
- [x] Unit tests cover: URL validation matrix, magic-byte sniffing (JPEG/PNG/WebP/GIF/
      AVIF/SVG/garbage), tone LUT and sharpen flatness, geometry (rotation swaps axes,
      pan clamping), Open Library mapping with mocked `fetch` (skip no-cover, dedupe,
      error paths), storage round-trip.
- [x] Do **not** touch `ingest.ts`, components, pages, i18n or the DB schema.

**Out of scope**

`src/components/**`, `src/pages/**`, `src/i18n/**`, `src/lib/epub/**`,
`src/lib/contracts/**`, `src/lib/db/**`, `tests/e2e/**`.

**Gate**

```bash
npx tsc --noEmit
npm run test
```

Expected: both exit 0; every new unit test passes; no existing test changes.
Report the exact commands and their tail output.

## Phase 2 — Cover Studio shell, editor, upload + link, shelf entry points

**Scope**

- Create: `src/components/library/CoverStudio.tsx`
- Create: `src/components/library/cover-studio.css`
- Create: `src/i18n/en/cover.ts`, `src/i18n/es/cover.ts`
- Edit: `src/i18n/en/index.ts`, `src/i18n/es/index.ts`
- Edit: `src/components/library/BookCard.tsx`, `ContinueHero.tsx`, `Library.tsx`,
  `library.css`
- Reuse: `src/lib/cover/**` from Phase 1 (frozen; fix only real bugs)

**Tasks**

- [x] Build the dialog: native `<dialog>`, `showModal`, `aria-labelledby`, close on
      Escape/backdrop, no body scroll leak. Two-pane desktop layout; single column
      under 720 px; usable at 390×844 with the dialog scrolling internally.
- [x] Source tabs: **Upload** and **Link** fully working. Online/PDF/Generate tabs left
      out of the tab list until Phase 3, as allowed.
- [x] Upload: hidden file input + click/drop target; accepted raster types; show
      filename and `{width}×{height}`; low-resolution warning; replace-image action.
      SVG rejected with `cover.errorSvg`.
- [x] Link: URL input + Load button; loading state; engine errors mapped to messages;
      CORS/network failure explains that the site does not allow downloads and
      suggests uploading the file; never inserts the URL into the DOM as an image.
- [x] Preview: 600×900 backing canvas displayed at ~300 px wide desktop / 220 px
      mobile; pointer drag pans, wheel zooms, zoom slider 1–4; rotate button cycles
      0→90→180→270; reset restores `DEFAULT_COVER_TRANSFORM` and
      `DEFAULT_COVER_ADJUSTMENTS`.
- [x] Adjustment sliders: brightness, contrast, saturation, highlights, shadows,
      sharpen, vignette, each -100..100 (sharpen/vignette 0..100) with a numeric
      readout; redraw via `requestAnimationFrame`; no layout jank.
- [x] Save: `renderCover` at 600×900, `updateBookCover`, `onSaved`, close; disabled
      while saving; `cover.errorSave` keeps the dialog open on failure.
- [x] Shelf integration: `Library` owns `coverTarget: ShelfEntry | null`; `BookCard`
      and `ContinueHero` get an `onEditCover` prop; card button has
      `data-cover-edit="<bookId>"`, `aria-label` with the title, and is always visible
      on coarse pointers (`@media (hover: none)`). On save, the entry is replaced in
      `shelf` state; a `cover.saved` notice is pushed; focus returns to the card.
- [x] i18n: complete `cover.*` and `a11y.changeCover` in English and Spanish; no
      hard-coded user-facing strings in the component.
- [x] Error-code → `MessageKey` table covers every `CoverErrorCode`.
- [x] No new npm dependencies. No changes to the reader, PDF reader, contracts or DB.

**Out of scope**

`src/lib/epub/**`, `src/lib/pdf/**`, `src/lib/contracts/**`, `src/lib/db/**`,
`src/pages/**`, `tests/e2e/**` (Phase 4 owns e2e). `src/lib/cover/**` is frozen;
fix only a bug that blocks the UI, and report it.

**Gate**

```bash
npx tsc --noEmit
npm run build
npm run test
```

Expected: all exit 0. Also run `npm run dev` briefly and confirm `/` renders; report
the console output. Report the dialog at 390 px and desktop as visually checked.

## Phase 3 — Online lookup, PDF first page and generated cover

**Scope**

- Edit: `src/components/library/CoverStudio.tsx`, `cover-studio.css`,
  `src/i18n/en/cover.ts`, `src/i18n/es/cover.ts`
- Fix only genuine bugs in `src/lib/cover/**`; report any change.

**Tasks**

- [x] **Online tab**: search input prefilled with `${title} ${author}`; Search button
      (no autocomplete); abort the previous request; loading skeleton; results grid of
      cover thumbnails with title/author/year; selecting one fetches the cover through
      `fetchCoverBlob`, decodes it, and loads it into the editor; broken thumbnails
      hide themselves; empty state `cover.noResults`; errors `cover.errorLookup`.
      Visible attribution link `Covers from Open Library` →
      `https://openlibrary.org`, `target="_blank"`, `rel="noopener noreferrer"`.
      Thumbnails may use the constructed `covers.openlibrary.org` URL directly, with
      `referrerPolicy="no-referrer"`, `loading="lazy"`, `alt=""`; a failed thumbnail
      hides itself. No user-supplied URL is ever rendered as an image. Selecting a
      result fetches through `fetchCoverBlob`, so the stored cover is always validated
      and re-encoded.
- [x] **PDF tab**: visible only when `entry.book.kind === 'pdf'`; button
      "Use the first page of this PDF"; calls `renderPdfFirstPage`, then loads the
      blob into the editor; loading and `cover.errorPdf` states.
- [x] **Generate tab**: button generates a cover via `renderGeneratedCover`; "Shuffle
      style" increments the seed and regenerates; title/author/kind come from the
      entry; loads into the editor; `cover.generating` while working.
- [x] All sources converge on the same preview/save path. Switching sources must
      discard the previous decoded image (`close()`) and reset transform/adjustments
      to defaults, while keeping the dialog open.
- [x] i18n: add the Phase 3 keys in both locales (`cover.search*`, `cover.noResults`,
      `cover.attribution`, `cover.useFirstPage`, `cover.generating`, `cover.shuffle`,
      `cover.errorPdf`, `cover.errorLookup`, `cover.errorEmptyLookup`).
- [x] Keyboard: tabs are real buttons with `role="tab"`/`aria-selected` or a simple
      button group with `aria-pressed`; arrows optional. Every action reachable by Tab.
- [x] No new dependencies. No contract changes.

**Out of scope**

`src/lib/epub/**`, `src/lib/pdf/**` (consume only), `src/lib/contracts/**`,
`src/lib/db/**`, `src/pages/**`, `tests/e2e/**`.

**Gate**

```bash
npx tsc --noEmit
npm run build
npm run test
```

Expected: all exit 0. Report any `src/lib/cover/**` fix separately with the reason.

Execution note (2026-12-05): the repo-wide `npx tsc --noEmit` was blocked by an
unrelated one-line type widening in `src/components/study/StudyNav.tsx`
(`focusable: 'false'` inferred as `string`). It was narrowed to
`focusable: 'false' as const` with no behavior change; the full gate then passed.

## Phase 4 — End-to-end coverage, accessibility and reference doc

**Scope**

- Create: `tests/e2e/cover.spec.ts`, `tests/e2e/cover-fixture.ts`
- Edit: `tests/e2e/helpers.ts` (add `coverInfo` only)
- Create: `docs/reference/covers.md`
- Fix only defects found by the tests, inside the files already owned by Phases 1–3

**Tasks**

- [x] `cover-fixture.ts`: dependency-free PNG encoder (`node:zlib` + CRC32) producing a
      real 800×1200 RGB image with a coloured pattern. Export `coverPng()` returning
      `{ name, mimeType, buffer }` for `setInputFiles`.
- [x] `helpers.ts`: add `coverInfo(page, bookId)` that reads the `books` row inside the
      page and returns `{ hasCover, type, size, width, height }` without dropping the blob.
- [x] E2E tests (one `test` each, fresh context):
  - Upload flow: import `three-chapter.epub`, open the card's cover button, upload the
    PNG, change zoom/contrast/vignette, save, assert the dialog closed, the card shows
    an `<img>`, and IndexedDB holds a `Blob` with `image/webp` and size > 0.
  - Adjustments are actually applied: save two covers with different brightness and
    assert the stored byte sizes differ (cheap non-determinism check) **or** assert the
    canvas preview's pixel sample changes. Do not assert exact colours.
  - Link flow: `page.route('https://example.test/cover.png')` fulfils the PNG; paste,
    load, save, assert storage. Also paste `javascript:alert(1)` and
    `http://example.test/cover.png` (secure page) and assert the inline errors and that
    no request was made.
  - Online flow: route `https://openlibrary.org/search.json**` to a fixture JSON and
    `https://covers.openlibrary.org/**` to the PNG; search, pick the first result,
    save, assert storage. Assert the attribution link exists and opens a new tab.
  - PDF flow: import `forty-page.pdf`, open the studio, use the first page, save,
    assert a raster cover exists.
  - Generate flow: open the studio, generate, shuffle, save, assert `image/webp`.
  - Accessibility: Escape closes; focus returns to the card cover button; every slider
    has a label; the dialog is `aria-modal` and labelled.
- [x] `docs/reference/covers.md`: sources, limits, 2:3 rule, security model, CORS
      reality, Open Library attribution, storage/offline behaviour, how to add a source.
- [x] No test may call a real network. All remote endpoints are routed.
- [ ] Keep existing e2e green: run `tests/e2e/ingest.spec.ts` as the regression smoke.
      **Blocked externally**: it failed on the NCX-only reader with
      `Cannot read properties of undefined (reading 'spine')` while another session was
      editing `src/lib/epub/ingest.ts`. The cover spec itself was 7/7 green.

**Out of scope**

Any source change not required by a failing test. No new dependencies. No contract or
DB changes.

**Gate**

```bash
npm run test
npx tsc --noEmit
npm run build
npx playwright test tests/e2e/cover.spec.ts
npx playwright test tests/e2e/ingest.spec.ts
```

Expected: unit tests, type-check and build exit 0; the new cover spec passes every
test; the ingest spec still passes. Report the Playwright summary line.

**Verification 2026-12-05 (cover-owned results):**

- `npm run test`: **112/112 passed** (14 files; 9 extra tests came from the other
  concurrent session, not from this plan).
- `npm run build`: **PASS**, 3 pages.
- `npx playwright test tests/e2e/cover.spec.ts`: **7/7 passed** — upload/adjust/save,
  link, URL-scheme security, Open Library, PDF first page, generated/shuffle and the
  labelled modal/focus/keyboard test.
- `npx tsc --noEmit`: the cover-owned error in `tests/unit/cover-url.test.ts` was
  fixed with `Uint8Array.from(SVG)`. The only remaining errors are 2 × `TS2367` in
  `src/lib/agent/runner.ts`, a file owned by the other concurrent session.
- `npx playwright test tests/e2e/ingest.spec.ts`: **FAILED externally** on the
  NCX-only reader (`Cannot read properties of undefined (reading 'spine')`) while the
  other session was editing `src/lib/epub/ingest.ts`; the cover spec was unaffected.
  Re-run the two external checks after that session lands.

## Risks and notes

- **Canvas availability**: `renderCover` must fail with `canvas-unavailable` on a
  browser that refuses a 2D context or WebP encode; the UI keeps the previous cover.
- **Memory**: close every `ImageBitmap` and revoke every object URL; a 24 MP source is
  ~96 MB decoded. The editor holds at most one decoded source.
- **Safari**: `createImageBitmap` exists since 15; the `<img>` fallback covers older
  WebKit. `toBlob('image/webp')` may return PNG on old Safari; storage accepts the
  returned type and the card renders it.
- **Open Library rate limits**: one request per explicit search, no autocomplete, no
  crawling. A 429 maps to `lookup-failed`; the UI suggests retrying.
- **Remote thumbnails in the lookup grid**: preview only, never persisted. The chosen
  cover is re-fetched and re-encoded. If a future CSP is added, allow
  `https://covers.openlibrary.org` in `img-src` **or** switch thumbnails to fetched
  blob URLs; do not widen `script-src`.
- **No server**: the app stays static and offline-first. CORS failures are a normal,
  explained outcome, not a bug.
