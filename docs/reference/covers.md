# Book Covers

Every book on the shelf can carry a cover. Five sources feed one normalizer, so
the shelf, the card, the continue-reading hero and IndexedDB only ever see one
shape: a **600 × 900 (2:3) WebP**. There is no cover store, no server, no image
hosting and no new dependency.

**Boundaries:** raster images only (JPEG, PNG, WebP, GIF, AVIF). No SVG, no
free-form crop rectangle, no title/author editing from the lookup, no cover
sync, and no remote URL persisted or rendered directly.

## One pipeline

| Stage | Behaviour | Where |
|---|---|---|
| Source | Upload, link, Open Library, PDF first page or generated art produces an image blob. | `src/components/library/CoverStudio.tsx`, `src/lib/cover/sources/` |
| Decode | `createImageBitmap` (or an `<img>` fallback) reports the real dimensions and rejects sources over the caps. | `src/lib/cover/decode.ts` |
| Preview | `drawCoverToCanvas` paints the shared 600 × 900 canvas: rotation, cover-fit, pan, tone, sharpen, vignette. | `src/lib/cover/render.ts` |
| Save | `renderCover` runs the same paint into a fresh canvas and encodes `image/webp` at quality `0.86`. | `src/lib/cover/render.ts` |
| Persist | `updateBookCover` writes the blob to `BookRecord.coverBlob` and preserves every other field. | `src/lib/storage/cover.ts` |
| Display | `CoverImage` makes one object URL per blob and revokes it on replace, unmount or delete. | `src/components/library/CoverImage.tsx` |

`renderCover` always returns `600 × 900`. If the browser cannot encode WebP,
`canvas.toBlob` returns the PNG or JPEG it can produce; storage keeps the
returned type and the card renders it. The editor's preview is synchronous and
reuses its canvas, so sliders and dragging do not allocate a canvas per frame.

## Sources

| Source | What the reader does | Network | Engine entry point |
|---|---|---|---|
| **Upload** | Chooses or drops a local raster file; the file name and `{width} × {height} px` are shown, with a low-resolution warning when applicable. | None | `decodeCoverBlob` |
| **Link** | Pastes an image address, presses **Load image**; the app validates the URL, fetches it, sniffs the bytes and decodes the result. | Yes, CORS | `parseCoverUrl` → `fetchCoverBlob` → `decodeCoverBlob` |
| **Open Library** | Searches by title, author or ISBN (prefilled with the book), picks one cover thumbnail. | Yes, CORS | `searchOpenLibrary` → `fetchCoverBlob` |
| **PDF page** | PDF entries only: **Use the first page of this PDF** rasterises page 1 at cover scale. | None | `renderPdfFirstPage` |
| **Generate** | Draws deterministic title/author art; **Shuffle style** increments the seed. | None | `renderGeneratedCover` |

Upload, PDF and generated covers work offline. Link and Open Library need the
network; the app shell and every already saved cover do not.

## Limits

| Limit | Value | Effect |
|---|---|---|
| Source bytes | `12 MiB` | Refused before decode (`source-too-large`). |
| Source pixels | `24_000_000` | Refused after decode (`too-many-pixels`). |
| Source side | `12_000 px` | Refused after decode. |
| Recommended minimum | `400 × 600` | Warning only; never blocks a save. |
| Extreme aspect | wider than `2.4:1`, taller than `1:2.4` | Warning that the 2:3 frame will crop the sides or the top/bottom. |
| Output | `600 × 900`, WebP q`0.86` | Fixed; no user-facing size or quality control. |

Constants live in `src/lib/cover/types.ts`; the warning calculation is
`coverWarnings` in `src/lib/cover/decode.ts`.

## The editor

The preview is a real 600 × 900 backing canvas, displayed at up to 300 px on
desktop and 220 px on a phone.

| Control | Range / behaviour |
|---|---|
| Drag | Pans the image inside the fixed frame. |
| Wheel / **Zoom** | `1×` to `4×`; `1×` is cover-fit. |
| **Rotate** | Cycles `0° → 90° → 180° → 270°` clockwise. |
| **Reset** | Restores the default transform and every adjustment. |
| **Brightness** | `-100…100`, `0` is identity. |
| **Contrast** | `-100…100`. |
| **Saturation** | `-100…100`. |
| **Highlights** | `-100…100`; negative recovers highlights. |
| **Shadows** | `-100…100`; positive lifts shadows. |
| **Sharpen** | `0…100` unsharp mask. |
| **Vignette** | `0…100` radial darkening. |
| **Save cover** | Re-renders at 600 × 900, writes IndexedDB, updates the shelf and closes. |

The transform is clamped so no edge of the frame is ever blank. Switching
sources discards the previous decoded image, its object URLs and any in-flight
request, and resets the transform and adjustments.

## Security model

`<img src>` is not the danger; URL-scheme injection, SVG payloads,
decompression bombs, mixed content and privacy leaks are. A remote cover never
reaches the DOM or storage as remote bytes:

1. `new URL()` parse. Only `http:` / `https:`; credentials refused; `http:`
   refused when `window.isSecureContext` is true (`url-scheme`,
   `url-credentials`, `url-insecure`).
2. `fetch(url, { mode: 'cors', credentials: 'omit', referrerPolicy:
   'no-referrer', redirect: 'follow' })` with a 15 s abort timeout.
3. `Content-Length` is checked before reading and the real blob size after,
   against the 12 MiB cap.
4. Magic bytes decide the type. JPEG, PNG, WebP, GIF and AVIF pass; SVG, HTML
   and unknown bytes are refused even when the server lies about
   `Content-Type` (`svg`, `not-image`).
5. Decode, enforce the pixel and side caps, then re-encode through the canvas.
   Only pixels survive; metadata and embedded payloads do not.
6. No user-supplied URL is ever written to `<img src>`, `href`, CSS `url()` or
   IndexedDB.

**The single exception** is the Open Library results grid: it renders
`https://covers.openlibrary.org/b/id/{integer}-L.jpg?default=false` as a
preview thumbnail, with `referrerPolicy="no-referrer"`, `loading="lazy"` and
`alt=""`; a broken thumbnail hides itself. The URL is built by the engine from
a validated integer cover id and cannot carry a scheme or markup. Selecting a
result re-fetches the same URL through the pipeline above, so the stored cover
is still validated and re-encoded.

## CORS reality

Open Library sends `Access-Control-Allow-Origin: *` on both
`openlibrary.org/search.json` and `covers.openlibrary.org`, so the browser-only
app can use it directly. Most arbitrary image hosts do not send that header.

A CORS or network failure is therefore a normal, explained outcome, not a bug:
the studio shows `cover.errorNetwork`, which says the site does not allow
downloads from other pages and suggests saving the image and uploading it from
the device. There is no proxy; the static build has no server route, and adding
one would change the deployment shape.

## Storage and offline

- **Field:** `BookRecord.coverBlob` (`src/lib/contracts/index.ts`). No new
  store, no schema version bump, no migration.
- **Writer:** `updateBookCover(bookId, coverBlob)` (`src/lib/storage/cover.ts`)
  reads the book, writes `{ ...book, coverBlob }` and returns the stored record.
  Passing `undefined` removes the property entirely so IndexedDB does not keep
  a stale blob.
- **Reader:** `CoverImage` (`src/components/library/CoverImage.tsx`) creates an
  object URL per blob and revokes it when the blob changes, the card unmounts or
  the book is deleted.
- **Offline:** a saved cover is a local blob, so it survives reload and offline
  use. Upload, PDF first page and generated art need no network at all. Link
  and Open Library do.

## Open Library attribution

The lookup tab keeps a visible **Covers from Open Library** link to
`https://openlibrary.org`, opened with `target="_blank"` and
`rel="noopener noreferrer"`. It is part of the source's contract, not a
decoration: keep it whenever the Open Library tab exists.

## Adding a source

1. Add a locale-free engine function under `src/lib/cover/sources/` that returns
   an image `Blob`; throw `CoverError` codes, never translated strings.
2. Export it from `src/lib/cover/index.ts`.
3. Extend `CoverSourceKind` in `src/lib/cover/types.ts`, then add the tab label
   to `SOURCE_LABEL`, `SOURCE_TABS` and the panel branch in
   `src/components/library/CoverStudio.tsx`.
4. Add the `cover.*` keys in both `src/i18n/en/cover.ts` and
   `src/i18n/es/cover.ts`; the error-code table in `CoverStudio.tsx` must stay
   exhaustive.
5. The source must end in `decodeCoverBlob`/`adoptImage`; never write storage or
   render remote bytes from the source itself.
6. Add unit coverage for its mapping/validation and an e2e path in
   `tests/e2e/cover.spec.ts` with every remote endpoint routed.

## Tests

| Command | What it runs |
|---|---|
| `npm test` | Vitest, including `tests/unit/cover-url.test.ts`, `cover-sniff.test.ts`, `cover-tone.test.ts`, `cover-geometry.test.ts`, `cover-lookup.test.ts` and `cover-storage.test.ts`. |
| `npx tsc --noEmit` | Type check, tests included. |
| `npm run build` | Production build and PWA precache. |
| `npx playwright test tests/e2e/cover.spec.ts` | The seven cover scenarios: upload + adjustment + save, link, URL security, Open Library, PDF first page, generated/shuffle and accessibility. |
| `npx playwright test tests/e2e/ingest.spec.ts` | Shelf-import regression smoke. |

`tests/e2e/cover-fixture.ts` builds a real 800 × 1200 RGB PNG with Node's
`zlib` and a local CRC32; `tests/e2e/helpers.ts` exposes `coverInfo(page,
bookId)`, which reads the `books` row inside the page without dropping the
blob. Playwright runs the production build on a 390 × 844 mobile viewport; all
remote cover endpoints are routed in the spec, so no test touches the internet.
