# Plan: Final E2E and adversarial verification

## Spec

This is the **last plan and it is approval-gated**. Every feature plan stops at
implementation; all end-to-end specs, adversarial reviews, property tests and
fuzz gates were extracted from those plans and live here. This plan owns no
feature work: it proves the whole product on the real build, records the evidence,
fixes only P0/P1 defects found by the gates, and closes the QA gate.

> **Do not start this plan automatically.** Completing every feature plan means
> **implementation is complete**, not that this plan runs. It starts only when
> the user explicitly approves the final QA run. The user's QA decides when the
> expensive adversarial suite is worth executing.

**Why this plan exists**

Running e2e and adversarial suites after every plan would block local feature
work on environment, browser and live-credential friction. Instead, each feature
plan closes with its unit suite, typecheck and build; this plan runs the expensive
cross-plan checks once, at the end, against the integrated product.

**Assumptions**

- All feature plans have completed their implementation and docs: Reader core,
  Markdown editing, Selection, PDF highlights, Notes/vocabulary, Listen/voice,
  Compare, Landing, AI runtime, Web import, Translation, Accounts/billing and
  Android. Closed plan files are deleted; their reference docs are under
  `docs/reference/`.
- No real network in automated tests. AI providers, Supabase, the manual payment
  links, `fetch-page`, speech synthesis/recognition and Open Library are mocked
  or routed. The only live checks are the explicit human gates (one real manual
  payment/approval and one physical Android device) and they are recorded as
  evidence, not faked.
- The full suite runs against the production build (`PUBLIC_E2E` only for the
  test artifact) and the security suite runs against the production artifact.
- A P0/P1 defect may be fixed in the owning plan's files; every fix is reported
  with the failing test and the re-run evidence. No test is weakened to pass.
- The live-payment and physical-device gates can block; a blocker is reported,
  never bypassed.
- **Approval is the first gate.** No phase may start until the user has said to
  run the final plan. Implementation completion does not imply this approval.
- **Single executor only.** One agent runs this whole plan, phase by phase.
  Do not dispatch its phases to parallel subagents, and do not run another
  session's tests, build or Playwright while it runs. WSL has crashed under
  concurrent browser/test sessions; this is a hard stability rule, not a
  preference.
- **One command at a time.** No parallel Playwright workers, no unit test and
  build in the same shell burst. Use `--workers=1` for the final e2e run and
  wait for each command to exit before starting the next.
- Test mode: **this plan is the test plan**. It has no separate deferred phase.

**Extracted sections**

| Source plan | E2E specs | Adversarial gates |
|---|---|---|
| Reader core | `markdown-reader`, `ingest-conflict`, `epub-margins` | Markdown round-trip property, margin property, Markdown fuzz, merge-M3 200-doc fuzz/review |
| Markdown editing | `markdown-edit` | round-trip property, save-preservation property, editor fuzz |
| Selection intelligence | `selection-panel`, `selection-pdf`, `chat-quick` | normalization property, cache property, parser fuzz |
| PDF highlights | `pdf-highlights` | rect property, transform property, rect fuzz |
| Notes & vocabulary | `notes-groups`, `vocabulary`, `ask-groups` | group round-trip property, digest property, group-name fuzz |
| Listen & voice | `listen-caption`, `chat-speech`, `chat-dictation` | boundary property, single-utterance property, boundary fuzz |
| Compare sources | `compare-two`, `compare-three`, `compare-mobile` | progress property, loop property, query fuzz |
| Landing & pricing | `landing`, `landing-plans`, `library-route` | viewport property, demo-beat property, query fuzz |
| AI runtime | `ai-hosted` | request-schema property, bundle-secret property, gateway fuzz |
| Web import | `web-import` | sanitizer property, image property, SSRF/fetch fuzz |
| Translation studio | `translation-studio` | alignment property, cost property, JSON fuzz |
| Accounts & billing | `auth-gate`, `checkout`, `limits` + live manual payment | quota property, payment-approval property, payment-request fuzz, RLS audit |
| Android | `android-ready` + device smoke | deep-link property, intent fuzz, artifact-secret property |

**Out of scope:** new features, refactors that are not a P0/P1 fix, changing a
feature contract, weakening a test, real customer charges beyond the single
manual test payment, app-store submission.

Waves: 1 → 2 → 3 → 4 → 5 → 6 → 7 → 8 → 9
(sequential by design: one executor, one test/build command at a time)

## Phase 1: Harness, fixtures and the no-network contract

**Depends on:** none
**Files:** `playwright.config.ts`, `tests/e2e/helpers.ts`, `tests/fixtures/`, `tests/unit/`, `vitest.config.ts`

- [ ] Confirm the user has explicitly approved the final QA run. If approval is
      absent, stop immediately and report "awaiting final-plan approval"; do not
      run any test, build or Playwright.
- [ ] Confirm every spec named in the extracted-sections table exists. Create the
      missing files as skeletons; do not weaken or duplicate an existing spec.
- [ ] One fixture strategy: deterministic EPUB/MD/PDF fixtures, a generated
      Markdown fixture, a two-chapter translation fixture, a PDF with a real text
      layer, and a web-import HTML fixture with images. Reuse
      `tests/fixtures/make_fixtures.py`/`global-setup.ts`; no fixture downloads at
      test time.
- [ ] WSL stability config: `workers: 1`, no fullyParallel, one browser project at
      a time; run unit tests, build and Playwright in separate sequential
      commands, never in parallel shells. Document the command order in the final
      report.
- [ ] Mock contract: `page.route` for AI providers, Supabase, the manual payment
      links, `fetch-page`, Open Library, images, `speechSynthesis` and
      `SpeechRecognition`. A test that performs a real external request fails.
- [ ] Build once with `PUBLIC_E2E=true` for the e2e artifact; run the security
      suite against the production build. Confirm `/read/offline`,
      `/library` and `/` answer in both.
- [ ] **Gate:** the e2e artifact builds, the security artifact builds, and every
      listed spec is discoverable by Playwright

## Phase 2: Reader-surface e2e

**Depends on:** Phase 1
**Files:** `tests/e2e/markdown-reader.spec.ts`, `tests/e2e/ingest-conflict.spec.ts`, `tests/e2e/epub-margins.spec.ts`, `tests/e2e/markdown-edit.spec.ts`, `tests/e2e/selection-panel.spec.ts`, `tests/e2e/selection-pdf.spec.ts`, `tests/e2e/chat-quick.spec.ts`, `tests/e2e/pdf-highlights.spec.ts`, `tests/e2e/notes-groups.spec.ts`, `tests/e2e/vocabulary.spec.ts`, `tests/e2e/ask-groups.spec.ts`, `tests/e2e/listen-caption.spec.ts`, `tests/e2e/chat-speech.spec.ts`, `tests/e2e/chat-dictation.spec.ts`

- [ ] Plan 1: import a Markdown fixture, open it, reload to the same place, select
      text, create a note, confirm the **MD** badge; replace/rename/cancel a
      same-title import; measure the frame gutter at 390/1440 for narrow/medium/
      wide (16/32/56 at 390; ordering and centred column at 1440).
- [ ] Plan 1A: edit a Markdown book, save, reopen at the same approximate place,
      confirm a note survives, confirm EPUB/PDF have no Edit entry, and exercise
      the unsaved guard + Download.
- [ ] Plan 2: EPUB selection → panel → Note/Ask/Translate (mocked); PDF selection
      → page-correct Note; a short "qué significa" uses the quick path, a long
      question uses the agent, and a failure falls back.
- [ ] Plan 2A: PDF select → Highlight → reload → zoom/rotate → edit/delete from
      Notes; cross-page and scanned-PDF explanations.
- [ ] Plan 3: create a group, assign/filter/delete (note survives), translate to a
      vocabulary card with the sentence quote, Review `@vocabulary`, and a mocked
      `@group` story reaches the step prompt.
- [ ] Plan 4: fake speech events drive the caption band and word mark; chat
      read-aloud toggles and stops the previous answer; dictation appends and never
      sends; unsupported browser hides the mic.
- [ ] **Gate:** every Phase 2 spec passes at 390 × 844 and 1440 × 900 where the spec
      is layout-sensitive, with no real external request

## Phase 3: Compare and landing e2e

**Depends on:** Phase 1
**Files:** `tests/e2e/compare-two.spec.ts`, `tests/e2e/compare-three.spec.ts`, `tests/e2e/compare-mobile.spec.ts`, `tests/e2e/landing.spec.ts`, `tests/e2e/landing-plans.spec.ts`, `tests/e2e/library-route.spec.ts`

- [ ] Plan 5: two-book compare with linked movement on/off; three-book compare;
      remove a pane; single-book reader still works; mobile tabs preserve each
      pane's position.
- [ ] Plan 6: `/` hero demo beats, pause/replay, reduced-motion static fallback;
      `/es/` Spanish; every feature section and plan card at 390/768/1440 with no
      horizontal overflow; `/library` renders the shelf; `/read/offline` boots.
- [ ] **Gate:** every Phase 3 spec passes with no horizontal overflow and no real
      external request

## Phase 4: AI, web import and translation e2e

**Depends on:** Phase 1
**Files:** `tests/e2e/ai-hosted.spec.ts`, `tests/e2e/web-import.spec.ts`, `tests/e2e/translation-studio.spec.ts`

- [ ] Plan 7: hosted mode renders a ready chat with no BYOK sheet; a mocked
      `/api/ai` streams; 401/429/402/502 map to sentences; offline fails
      gracefully; BYOK mode still works.
- [ ] Plan 7A: mocked `fetch-page` + AI; Text import with no image requests; Rich
      import with two validated images; Web badge/source chip; robots refusal;
      cost-cap refusal; no raw HTML in the reader DOM.
- [ ] Plan 8: mocked translation job → progress → derived EPUB opens → read a
      chapter; cancel/resume; cost-cap refusal; legal notice before Start.
- [ ] **Gate:** every Phase 4 spec passes with mocked providers and no real key,
      network or charge

## Phase 5: Accounts, billing and Android e2e

**Depends on:** Phase 1
**Files:** `tests/e2e/auth-gate.spec.ts`, `tests/e2e/checkout.spec.ts`, `tests/e2e/limits.spec.ts`, `tests/e2e/android-ready.spec.ts`, `docs/android/device-smoke.md`

- [ ] Plan 9 (mocked): signed-out chat preserves the goal and prompts sign-in;
      mock Google/magic-link signs in; free limit stops with `remaining`; a mocked
      manual payment request lands `pending` and does not grant Pro; a mocked
      operator approval grants Pro; Pro chat/translation unlock; rejection leaves
      access unchanged; expired/canceled falls back without locking reading;
      manage/support/renewal links are present and no card data is collected.
- [ ] Plan 9 (live human gate): one real manual payment (Tropipay, Binance Pay,
      Zinli, PayPal or Zelle), a real `payment_requests` row approved in Supabase,
      the entitlement active in the app, a rejection on a second request leaving
      access unchanged, a refund/end-of-access path, a manual receipt delivered,
      and a second-account RLS probe. Record the evidence in
      `docs/ops/production-checklist.md`; if credentials are unavailable, report a
      blocker and do not fake it.
- [ ] Plan 10: `/library` is the manifest start URL, manifest/scope/icons and
      `.well-known/assetlinks.json` are valid, PWA installs offline. On a physical
      Android device: install, offline book, TTS caption, dictation, Google
      sign-in, shared EPUB/PDF/MD, back button, safe areas, rotation. Record
      device/OS/Chrome versions in `docs/android/device-smoke.md`.
- [ ] **Gate:** every mocked Phase 5 spec passes
- [ ] **Gate:** the live manual payment/approval/RLS evidence is recorded
- [ ] **Gate:** the Android device smoke checklist is complete

## Phase 6: Adversarial gates — local reader surface

**Depends on:** Phase 2
**Files:** `tests/unit/`, `tests/e2e/`, the owning plan's source files for P0/P1 fixes only

- [ ] Run fresh-context adversarial reviews of the whole local reader surface:
      Markdown core/ingest/editing/conflict/margins, selection and quick actions,
      PDF highlights, notes/groups/vocabulary, voice/captions/dictation and
      compare panes. Break-it rules: XSS, prompt injection, malformed storage
      rows, memory, iframe ranges, contrast, focus and cross-tab races.
- [ ] **Gate:** adversarial review → no P0/P1 findings open
- [ ] **Gate:** property: Markdown → EPUB preserves heading order and every
      paragraph's normalized text over 100 generated documents
- [ ] **Gate:** property: `narrow < medium < wide` gutters hold at 390, 768 and
      1440 px with no horizontal overflow
- [ ] **Gate:** fuzz: the Markdown importer survives 200 malformed or oversized
      inputs (invalid UTF-8, NUL, 10k headings, unterminated fences, 20 MiB text)
      with an `IngestError` or a valid book, never an uncaught exception
- [ ] Absorb `plans/md-to-epub-merge.md` M3: run its seeded 200-document fuzz/
      adversarial regression and the review of the generated XHTML/OPF/NCX/zip;
      record the evidence here. The full-suite triage is Phase 8.
- [ ] **Gate:** property: source → EPUB → source round-trips every visible
      heading/paragraph over 100 generated Markdown documents (editing)
- [ ] **Gate:** property: a save never changes the book id, never deletes a note
      or bookmark, and keeps progress within one location of the old percentage
      over 100 generated edits
- [ ] **Gate:** fuzz: the editor/save path survives 200 malformed Markdown
      payloads with a typed error and the old book intact
- [ ] **Gate:** property: selection normalization is idempotent and never exceeds
      4,000 chars over 200 generated selections
- [ ] **Gate:** property: a cached quick action returns the same result and makes
      zero additional provider calls over 100 repeated inputs
- [ ] **Gate:** fuzz: the selection parser and quick-reply parser survive 200
      malformed payloads with no uncaught exception
- [ ] **Gate:** property: every stored PDF rect stays within 0–1 and the rect order
      is preserved over 200 generated page/selection shapes
- [ ] **Gate:** property: a PDF highlight survives reload/zoom/rotation with the
      same normalized page position over 100 generated viewport transforms
- [ ] **Gate:** fuzz: the PDF highlight validator survives 200 malformed rect
      arrays (NaN, Infinity, negative, >1, 10k entries, missing page) with a typed
      rejection and no lost existing note
- [ ] **Gate:** property: group assignment round-trips and group delete ungroups
      exactly that group's notes over 100 generated note sets
- [ ] **Gate:** property: the group digest never exceeds 2,400 chars and keeps the
      most recent notes over 100 generated groups
- [ ] **Gate:** fuzz: group names, slugs and `@mentions` survive 200 malformed or
      oversized inputs with no uncaught exception
- [ ] **Gate:** property: TTS boundary offsets are monotonic and stay within the
      current sentence over 200 generated sentences/boundary sequences
- [ ] **Gate:** property: the speech controller never has more than one active
      utterance across 100 generated play/stop/read-aloud interleavings
- [ ] **Gate:** fuzz: the TTS boundary handler survives 200 malformed or
      out-of-range events with no uncaught exception
- [ ] **Gate:** property: the compare linked-progress mapping is monotonic and
      clamped to 0–1 over 200 generated progress pairs
- [ ] **Gate:** property: a compare follower never broadcasts back to its source
      over 100 generated interleavings
- [ ] **Gate:** fuzz: the compare query parser survives 200 malformed sets (empty,
      1, 4, 100 ids, control chars, duplicates) with a rendered error, never a
      crash

## Phase 7: Adversarial gates — AI, web, billing and Android

**Depends on:** Phase 4, Phase 5, Phase 6
**Files:** `tests/unit/`, `tests/e2e/`, the owning plan's source files for P0/P1 fixes only

- [ ] Fresh-context adversarial review of the landing claims/pricing, AI gateway,
      web fetcher/extractor, translation job, billing/RLS and Android manifest.
- [ ] **Gate:** adversarial review → no P0/P1 findings open
- [ ] **Gate:** property: every landing feature section and plan card renders from
      the catalog at 390, 768 and 1440 px with no horizontal overflow
- [ ] **Gate:** property: the landing hero demo reaches every beat exactly once
      per loop and never leaves a stale panel over 100 generated cycles
- [ ] **Gate:** fuzz: the landing survives 100 malformed query/hash values with no
      crash and no broken CTA
- [ ] **Gate:** property: the hosted AI request schema clamps messages/maxTokens
      and ignores every client-supplied key/baseUrl over 200 generated requests
- [ ] **Gate:** property: the produced client bundle contains no server-only secret
      sentinel across 100 build variants
- [ ] **Gate:** fuzz: the AI gateway survives 200 malformed requests (missing auth,
      huge body, bad JSON, bad upstream SSE, redirect, timeout) with a typed error,
      no crash, no key in response or log
- [ ] Run the explicit SSRF/security matrix for web import: direct private IPv4/
      IPv6, `localhost`, `169.254.169.254`, redirect to private, scheme downgrade,
      oversized response and image bomb; plus a page with scripts/iframes/event
      handlers/`javascript:` links. The sanitized output must contain none of them.
- [ ] **Gate:** the SSRF matrix refuses every private/metadata target and redirect,
      and the sanitized page contains no executable markup
- [ ] **Gate:** property: sanitized web output never contains a script/style/
      iframe/event handler/`javascript:`/`data:` URL over 200 generated pages
- [ ] **Gate:** property: every imported web image is a validated raster under the
      size/pixel cap and the EPUB still opens over 100 generated image sets
- [ ] **Gate:** fuzz: the web fetcher, extractor and sanitizer survive 200
      malformed HTML/URL/redirect payloads with a typed error, no SSRF and no
      uncaught exception
- [ ] **Gate:** property: every translation source paragraph id appears exactly
      once in the aligned output and order is preserved over 200 chapter shapes
- [ ] **Gate:** property: the translation pre-flight estimate never undercuts the
      actual recorded tokens by more than the documented tolerance over 100 jobs
- [ ] **Gate:** fuzz: the translation JSON parser survives 200 malformed model
      replies with repair or a typed error, no uncaught exception
- [ ] **Gate:** property: quota transitions are monotonic and never allow more
      than the plan limit over 200 generated request sequences
- [ ] **Gate:** property: only an operator-approved `payment_requests` row grants
      an entitlement; pending, rejected, duplicate and client-forged rows never
      do, over 200 generated states
- [ ] **Gate:** fuzz: the payment-request insert/parse path and the approval
      trigger survive 200 malformed rows (bad method/plan/status, huge note,
      duplicate reference, SQL-ish text, missing user) with a typed error and no
      entitlement change
- [ ] RLS audit: a second user cannot read the first user's profile, subscription
      or usage; the anon key cannot write entitlements/usage; the service key is
      absent from `dist/`.
- [ ] **Gate:** RLS probe returns no cross-account data and no privileged write
      succeeds with the anon key
- [ ] **Gate:** property: every generated Android deep link resolves to the same
      book id on web and in the TWA over 100 generated URLs
- [ ] **Gate:** fuzz: the Android intent/share handler survives 200 malformed URIs
      and MIME types with a typed error, no crash and no arbitrary import
- [ ] **Gate:** property: the Android artifact and manifest contain no purchase/
      payment URL and no keystore/secret over the release build

## Phase 8: Full-suite triage and final report

**Depends on:** Phase 6, Phase 7
**Files:** `tests/`, `docs/reference/final-verification.md`, `docs/reference/README.md`, `docs/ops/production-checklist.md`, `docs/android/device-smoke.md`

- [ ] Run exactly: `npm test`, `npx tsc --noEmit`, `npm run build`, `npm run test:e2e`, `npm run test:e2e:security`, `npm run test:security`.
- [ ] Triage every failure: caused-by-this-plan (fix and re-run) or pre-existing/
      roadmap-incomplete (report the spec and the reason). Do not change an
      unrelated test to hide a failure.
- [ ] Write `docs/reference/final-verification.md`: per source plan, the e2e specs,
      the adversarial/property/fuzz evidence, the live manual payment/approval/RLS
      evidence, the Android device smoke, residual risks and known limitations.
- [ ] Add the pointer in `docs/reference/README.md`; update the production
      checklist and device smoke doc with the final evidence.
- [ ] **Gate:** all six commands exit 0, every extracted section has recorded evidence,
      and every file path cited by the report exists

## Phase 9: Closeout

**Depends on:** Phase 1, Phase 2, Phase 3, Phase 4, Phase 5, Phase 6, Phase 7, Phase 8
**Files:** `docs/reference/final-verification.md`, `docs/reference/README.md`, `plans/README.md`, `plans/plan-final-e2e-adversarial.md`, `plans/md-to-epub-merge.md`

- [ ] Mark the roadmap complete in `plans/README.md`; record the final evidence
      pointer.
- [ ] Delete `plans/plan-final-e2e-adversarial.md` and
      `plans/md-to-epub-merge.md` (its M3 evidence is in the final report). Keep
      `plans/md-to-epub.md` and `plans/covers.md` as historical records.
- [ ] **Gate:** final plan file gone; `final-verification.md` exists and every path
      it cites exists; the roadmap pointer resolves to it
