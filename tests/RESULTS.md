# Phase 13 — Verification results (historical)

> This records the original Phase 13 verification (43 unit / 12 e2e). The
> current counts and the study workspace/agent suites live in
> [`docs/reference/reading-room.md`](../docs/reference/reading-room.md),
> [`docs/reference/study-workspace.md`](../docs/reference/study-workspace.md) and
> [`docs/reference/agent-harness.md`](../docs/reference/agent-harness.md).

## Security remediation closeout — 2026-12-05

This supersedes the Phase 13 numbers below for the security register. The
controls and accepted residuals are in
[`docs/reference/security.md`](../docs/reference/security.md); the independent
re-attack record is in [`security/ATTACK-LOG.md`](./security/ATTACK-LOG.md).

The original audit found **0 P0, 5 P1, 16 P2, 13 P3** after dedupe. Every P1
and P2 was fixed. The Phase 8b and 8c re-attacks added and then closed seven
more P2 guard gaps; the final re-tests report zero P2 successes and **no open
P0/P1/P2**.

| Command | Final result | Exit |
|---|---|---|
| `npm test` | 29 files, **351/351** tests (12.56 s) | 0 |
| `npm run test:security` | 7 files, **103/103** tests (8.48 s) | 0 |
| `npm run build` | 3 pages, PWA 81 precache entries (13.93 s) | 0 |
| `npx tsc --noEmit` | no diagnostics | 0 |
| `npm audit --omit=dev --audit-level=high` | **0 vulnerabilities** | 0 |
| `npm run test:e2e:security` | **8 passed, 1 skipped** (24.2 s) | 0 |

The security e2e skip is the dev-server case that requires `SECURITY_DEV_URL`.
Phase 9 re-ran `npm test` (**351/351**, exit 0) and `npm run build` (3 pages, 81
precache entries, exit 0) on the current tree. The installed `node_modules` is
Astro 5 while the source and lockfile target Astro 7.4.14: the first build after
a Vite cache invalidation emitted an Astro 5 absolute-path manifest and failed
the hygiene hook; the clean re-runs passed. The historical Phase 13 run follows.

Run on 2026-12-05. Browser: Chrome 147 (`channel: 'chrome'`), viewport
390×844, deviceScaleFactor 3, `localhost` (secure context). Node 24.22.2,
npm; Python from the repo `.venv` (PyMuPDF 2.2).

## Commands

```bash
cd apps/reader
npm run build                 # astro build + PWA, passes
npx tsc --noEmit              # passes
npm test                      # vitest, 43 tests
npm run test:e2e              # playwright, 12 tests
```

Unit: **43/43 passed** in 7 files — SSE/stream 11, citations 7, BM25 +
splitWords 8, key encryption 5, percentage helper 4, dictation 7, delete
cascade 1.

E2E: **12/12 passed** in 2.1 min. Movement, reload and reader state are real
production behaviour (`npm run build` + `npm run preview`); only the provider
endpoint and `SpeechRecognition` are mocked.

## The six behaviours

| # | Behaviour | Result | Evidence |
|---|---|---|---|
| 1 | Import EPUB → read forward 3 pages → reload | **PASS** | same visible page text; percent within 2 points (0); stored CFI re-anchored |
| 2 | Font + theme + size → reload | **PASS** | `file`: Lora, `22px`, `data-theme=night` identical before/after |
| 3 | Bookmark → reload → row exists → jump | **PASS** | row persists; jump restores the same CFI and visible text after moving away |
| 4 | Note: typed → reload; dictated → `source:'voice'` | **PASS** | interim never in textarea/DB; final text saved with Voice badge |
| 5 | PDF page 7 → reload | **PASS** | `Page 7 of 40` before and after |
| 6 | Offline reload after first load | **PASS** | shell + open book render with `context.setOffline(true)` |
| 7 | Mocked SSE chat | **PASS** | reply rendered, `[ch …]` markers absent, citation chip is a focusable `<button>` |

## Gates

| Gate | Measured |
|---|---|
| Adversarial review | 3 P1 found, all fixed; **0 P0/P1 open**. See `REVIEW.md`. |
| Resume property | **200/200 byte-identical CFIs**, 5 books × 40 generated locations, 1.3 min. Exact `toBe` string comparison. |
| Ingest fuzz | **200/200 rejected**, 0 imported, **0 page errors**, 0 `books`/`progress`/`chunks` rows; 4 distinct rejection sentences; 6.8 s. |
| pdf2epub | 40 pages, `pymupdf 2.2`, **24,813-byte EPUB**, `verify_epub` ok, reader opens at chapter 1 (0%). |

`./forge gates` on a standalone EPUB returns rc 1 (`no project … source.json
missing`): it has no generic EPUB branch, exactly as Phase 8 flagged. Per the
plan's fallback, gate 4 used `forge.convert.pdf2epub.verify_epub`. `src/forge`
was run, not edited.

## Build errors and fixes

| Error | Fix (file) |
|---|---|
| `Cannot find package 'rolldown'` from `@unplugin-pwa/core` | added the declared peer `rolldown` (package.json) |
| `Maximum file size exceeded … pdf.worker` — option ignored | v2 moved `maximumFileSizeToCacheInBytes` to the top level (astro.config.mjs) |
| `Could not resolve "../lib/e2e"` | corrected to `./lib/e2e` (src/pwa.ts) |
| TS: `StoreName` widened to `string` by `DBSchema` index signature | local `KnownStore` cast; schema untouched (src/lib/db/index.ts) |
| TS: `Uint8Array<ArrayBufferLike>` not assignable to `BufferSource` | return `Uint8Array<ArrayBuffer>` (src/lib/byok/keys.ts) |
| `astro preview` 404s every `/read/<id>` | added `scripts/preview.mjs` + `configurePreviewServer`; `npm run preview` now applies the host rewrite |

## Product bugs found by verification (fixed)

1. **P1 — resume landed one page early.** The first page map was built before
   the chrome height and web font settled; a saved CFI then resolved to the
   previous page. Fixed by waiting for the selected font, resizing to the final
   viewer box, and re-displaying the saved CFI under the loading overlay
   (`src/lib/epub/fonts.ts`, `src/components/epub/EpubReader.tsx`).
2. **P1 — zip-bomb header raised an uncaught page error inside JSZip.** Added a
   central-directory pre-flight size/ratio check before epub.js sees the file
   (`src/lib/epub/ingest.ts`).
3. **P1 — chat log rendered every persisted message.** Capped the initial DOM
   at the latest 300 with a "Show earlier" control; nothing deleted
   (`src/components/chat/MessageList.tsx`, `chat.css`).
4. **P2 — dangling citation left a trailing space** after being trimmed
   (`src/components/chat/bridge/markers.ts`).

## Notes

- The fixture EPUBs are generated by the repo's builder via
  `tests/fixtures/make_fixtures.py`; `global-setup.ts` regenerates them when
  `tests/fixtures/generated/` is absent (needs `.venv` for the PDF).
- `/tmp/opencode/` scratch logs were removed; no dev, preview or browser
  process is left running.
