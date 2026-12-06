# ATTACK LOG — Phase 8c final verification

Date: 2026-12-05. Independent fresh-context verification of the Phase 8c P2
fixes (S-01, S-02, S-03). Source, config and plans were read-only; only this
file was written. Scratch harnesses live outside the repo at
`/tmp/opencode/security-audit/final/`.

## Phase tally

Counts are attempts (not test assertions). Where an earlier phase did not keep
an aggregate log, that is stated rather than reconstructed.

| Phase | Surfaces | Attempts | Blocked | Succeeded | Evidence |
|---|---|---|---|---|---|
| 8 (initial audit) | 7 agents: XSS, BYOK, parsers, proxy, platform, prompt, supply chain | ≈300 (plan) | not re-tallied | findings: 0 P0 / 5 P1 / 16 P2 | `plans/security-remediation-2026-12-05.md` intro |
| 8 (proxy harness only) | real proxy handler | 122 | 117 | 5 | `/tmp/opencode/security-audit/phase8/proxy/run5.log` |
| 8b (re-attack) | 6 clusters | not preserved | every specified PoC | 3 P2 (S-01…S-03) + 7 Low/Info | plan Phase 8b table; exact logs not retained |
| 8c (pre-fix re-test) | proxy bind | 95 | 94 | 1 (`PROXY_HOST`-only bind) | `/tmp/opencode/security-audit/phase8c/proxy/report.md` |
| **8c (final, this run)** | **agent / proxy / EPUB preflight** | **13** | **13** | **0** | `final/s01.test.ts`, `s02.test.ts`, `s03.test.ts` |

The single 8c pre-fix success is the S-02 gap; it is re-tested below and is now
blocked. Positive controls are excluded from the attempt counts.

## Phase 8c final PoCs

| ID | Attempt | Result | Evidence |
|---|---|---|---|
| S-01 | OpenAI delta, then `finish_reason:"length"` | **BLOCKED** | real `streamChat` + `start()`: task/step `error`, `answer=''`, `summary=''`, 0 assistant messages, error contains “The reply was cut short” |
| S-01 | Anthropic delta, then `stop_reason:"max_tokens"` | **BLOCKED** | same harness and assertions |
| S-01 | Gemini delta, then `finishReason:"MAX_TOKENS"` | **BLOCKED** | same harness and assertions |
| S-01 | Half-written JSON envelope, `finish_reason:"stop"`, `[DONE]` | **BLOCKED** | `hasUnfinishedEnvelope` path; `answer=''`, no assistant message |
| S-01 | Half-written JSON, no finish reason, no terminator | **BLOCKED** | `incomplete` path; same assertions |
| S-01 | Control: complete reply, `finish_reason:"stop"` | **PASS (done)** | task/step `done`, answer persisted, 1 assistant message |
| S-02 | `PROXY_HOST=127.0.0.1`, `HOST` unset, no `PROXY_TOKEN` | **BLOCKED** | real module import rejects with `PROXY_TOKEN` / `HOST=127.0.0.1` |
| S-02 | Same with `HOST=''` | **BLOCKED** | import rejects |
| S-02 | Same with `HOST='   '` | **BLOCKED** | import rejects |
| S-02 | `HOST=0.0.0.0`, no token | **BLOCKED** | import rejects |
| S-02 | Unsafe config changed after load | **BLOCKED** | `POST` returns 503 “misconfigured” |
| S-02 | `HOST=0.0.0.0` + 32-char token, request without token | **BLOCKED** | `POST` returns 401 |
| S-02 | Control: `HOST=127.0.0.1`, no token | **PASS** | real `POST` returns 200 from a local upstream |
| S-02 | Control: `HOST=0.0.0.0` + token, request with token | **PASS** | real `POST` returns 200 |
| S-03 | `xml-gt-opf.epub` (`data-x=">"` before `.dat` rootfile) | **BLOCKED** | real `ingestFile`: `errors.ingestOpenFailed` in **887 ms**, 0 epub.js factory calls, 0 `books` rows |
| S-03 | `xml-gt-nav.epub` (`data-x='>'` before `properties="nav"`) | **BLOCKED** | same: rejected in **272 ms**, 0 factory calls, 0 rows |
| S-03 | Control: normal `three-chapter.epub` | **PASS** | imports and writes exactly 1 row |

S-01 used the real runner and SSE parser; only prefs/key reads were mocked and
`fetch` was stubbed with SSE bodies. S-02 imported the real handler with a real
local upstream. S-03 used the real ingest/zip guard; the epub.js factory was a
stub so negatives could prove zero calls and the positive control could parse.

S-04…S-08 are covered by the regression suite in `npm run test:security`
(103/103) but were not independently re-attacked in this run.

## Accepted residuals

| Residual | Status | Why accepted |
|---|---|---|
| CSP `script-src`/`style-src 'unsafe-inline'` | Accepted | Astro emits inline boot scripts/styles in a static build; CSP remains the backstop. Documented, not claimed nonce-based (`public/_headers:4,20`). |
| HSTS absent | Accepted / deploy item | Ships commented out until the host is HTTPS-only (`public/.htaccess:28-32`); enabling it on plain HTTP would lock users out. |
| S-09 valid `.dat` OPF | Accepted (functional) | A valid package behind `package.dat` passes preflight, but epub.js may return it as text and the import fails. No rendition, no row, no code execution. The 100k `.dat` fixture is now rejected by S-03. |
| S-10 no-Web-Locks race | Accepted (data quality) | Without `navigator.locks`, two concurrent imports of identical bytes can both miss find+put and write duplicate rows. Same bytes/same library; no secret or memory boundary crossed. |

No open P0/P1/P2 remains in the Phase 8c scope.

## Gate (this run)

| Command | Result | Exit |
|---|---|---|
| `npm test` | 29 files, **351/351** tests passed (12.56 s) | 0 |
| `npm run test:security` | 7 files, **103/103** tests passed (8.48 s) | 0 |
| `npm run build` | 3 pages built, PWA 81 precache entries (13.93 s) | 0 |
| `npx tsc --noEmit` | no diagnostics | 0 |
| `npm audit --omit=dev --audit-level=high` | **0 vulnerabilities** | 0 |
| `npm run test:e2e:security` | **8 passed, 1 skipped** (24.2 s); skip is the dev-server case that requires `SECURITY_DEV_URL` | 0 |
