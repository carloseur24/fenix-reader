# Phase 13 — adversarial review (historical)

> This records the original Phase 13 review. The current study workspace and
> agent harness have their own maps in
> [`docs/reference/study-workspace.md`](../docs/reference/study-workspace.md)
> and [`docs/reference/agent-harness.md`](../docs/reference/agent-harness.md).

## Security remediation review — 2026-12-05

The Phase 13 findings below are historical. The 2026-12-05 adversarial audit
and its remediation are the current security register, documented in
[`docs/reference/security.md`](../docs/reference/security.md).

| Severity | Original | Final |
|---|---|---|
| P0 | 0 | none |
| P1 | 5 | all fixed |
| P2 | 16 | all fixed |
| P3 | 13 | fixed or documented |

Phase 8b added four P2s (agent citation spoofing, proxy all-interface bind,
active SVG cover, word-count split bomb) and Phase 8c added three P2 guard gaps
(truncated provider replies, `PROXY_HOST`-only bind, `>`-in-attribute XML
preflight bypass). All seven were fixed and re-run; the round-2 proxy, parser,
BYOK, prompt and platform probes report zero P2 successes. **No open P0/P1/P2
remains.**

Evidence: [`security/ATTACK-LOG.md`](./security/ATTACK-LOG.md) (Phase 8c final
PoCs and exact gate) and [`RESULTS.md`](./RESULTS.md) (351/351 unit, 103/103
security, 8 passed / 1 skipped security e2e, build/tsc/audit exit 0). Accepted
residuals — CSP `'unsafe-inline'`, HSTS at the host, valid `.dat` OPF, the
no-Web-Locks duplicate-import race, and same-origin XSS using the device key —
are listed with rationale in `docs/reference/security.md`.

Scope: the Phase 13 diff plus the Spec's five promises: **resume, offline, key
handling, delete cascade, no plaintext key, no `window` leak, no unbounded
render**. Reviewed against source, then re-checked with the tests below. No
`src/forge`, `plans/`, `proxy/` or docs changes were made.

## Findings

| Severity | Finding | Disposition |
|---|---|---|
| **P1** | **Resume restored one page early.** Boot displayed the saved CFI before the chapter title changed the viewer's height (and before the reading font loaded). The page map was rebuilt afterwards, but the position was not re-anchored: stored `…/18/1:0` rendered as `…/12/1:97`. | **Fixed.** `waitForReaderFont()` before first display; explicit `rendition.resize()` to the final viewer box; saved CFI re-displayed under the loading overlay. Re-measured: 200/200 byte-identical; E2E page text identical. |
| **P1** | **Zip-bomb central directory escaped as an uncaught page error.** JSZip threw `uncompressed data size mismatch` asynchronously; the import promise rejected but `window.onerror` still fired 5 times across the corpus. | **Fixed.** `assertNoZipBomb()` validates central-directory sizes (entry >128 MB, total >1 GB, or >250× ratio over 8 MB) before epub.js opens the archive. Re-measured: 0 page errors on 200 cases. |
| **P1** | **Unbounded chat DOM.** `MessageList` mapped every persisted message; a long-lived thread grows without limit. | **Fixed.** Latest 300 visible messages render initially; a focusable "Show earlier" button reveals the rest. No rows deleted. |
| P2 | A dangling citation was trimmed but left one trailing space in the rendered body. | **Fixed.** `.trimEnd()` after `trimDanglingMarker`; unit test pins it. |
| P2 | `getLocation()` reports epub.js's normalised page-start CFI, not the tracker's exact CFI. | Accepted: the frozen contract is the reader's location, and the re-anchor now makes the normalised value equal the persisted one (200/200). No API change. |
| P2 | The shelf grid renders the whole personal library; artifacts paginate at 50, messages now at 300, one rendition per reader. | Accepted for a single-user library (Spec assumes a personal shelf of ~40). No unbounded stream renderer. |

**Open P0/P1: none.**

## Evidence checked per promise

- **Resume** — E2E page text + percent (`reader.spec.ts`); 200/200 exact CFIs
  (`property-resume.spec.ts`); debounce + `pagehide`/`visibilitychange` flush
  read in source; deep-link path clears its query after use.
- **Offline** — E2E waits for `navigator.serviceWorker.ready` and a controller,
  then `setOffline(true)` and reloads: shell and open book render
  (`offline.spec.ts`).
- **Key handling** — unit test stores a key, reads it back, and greps the
  serialized settings row for the secret (absent); device key is
  non-extractable AES-GCM; copying a ciphertext row to another provider id is
  undecryptable (AES-GCM additional data).
- **Delete cascade** — unit test seeds two books with progress, bookmark, note,
  chunk, thread, messages and book/global settings; cascade removes only the
  deleted book's rows and settings (`cascade.test.ts`).
- **No plaintext key** — no key is written to `localStorage`; the only
  persistent form is the AES-GCM record. UI shows `sk-…abcd`.
- **No `window` leak** — `__rrReader`/`__rrIngest` are installed only when the
  URL has `?e2e=1`; the dev check at `/` reports both `undefined`. The reader
  handle registry (`__rrReaderHandleRegistry`) predates Phase 13 and is the
  sanctioned cross-island boundary.
- **No unbounded render** — chat capped; artifacts paginate 50/page; one
  iframe rendition; location tables persisted once; object URLs revoked in
  `CoverImage` and `PdfReader` cleanups.

## Re-check

```bash
cd apps/reader && npx vitest run && npx playwright test
# 43/43 unit, 12/12 e2e, including the four gates.
```
