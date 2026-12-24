# fenixReader roadmap — plan index

The 23-item blueprint and three follow-ups are split into thirteen feature plans
plus one final E2E/adversarial plan. Each feature plan follows the plan-executor
contract: phases with `**Depends on:**` and `**Files:**`, deferred implementation
gates, one **unit Verification** phase, and a **Closeout** that writes the
reference doc and deletes the plan file. Every E2E and adversarial gate is
extracted into `plan-final-e2e-adversarial.md`, which runs last.

**Test mode:** deferred everywhere. Implementation phases intentionally run no
tests, typecheck, lint or build; the Verification phase writes all tests and
holds the real gates.

## Execution order

Tier 1 is what you can use today. Tier 2 is the public face. Tier 3 adds the
server AI runtime and the pro translation engine. Tier 4 adds accounts, limits
and money. Tier 5 packages Android.

| # | Plan | Scope | Tier | Depends on | Status |
|---|---|---|---|---|---|
| 1 | [`reader-core.md`](../docs/reference/reader-core.md) | Markdown reader (EPUB-backed), EPUB margin fix, duplicate-title replace/rename | 1 | none | **complete** — plan deleted; E2E/adversarial in FINAL |
| 1A | [`markdown-editing.md`](../docs/reference/markdown-editing.md) | Edit only Markdown-derived books in place; `source.md`; same-id rebuild | 1 | 1; sequence after 2 | **complete** — plan deleted; all gates in FINAL |
| 2 | [`selection-actions.md`](../docs/reference/selection-actions.md) | Selection panel (EPUB+PDF), fast define/translate, chat quick path, selection quotes | 1 | 1 | **complete** — plan deleted; E2E in FINAL |
| 2A | [`pdf-highlights.md`](../docs/reference/pdf-highlights.md) | Persistent PDF text highlights with normalized rects; Note-based, no new store | 1 | 2 | **complete** — plan deleted; all gates in FINAL |
| 3 | [`notes-groups.md`](../docs/reference/notes-groups.md) | Notes groups, automatic vocabulary cards, `@group` agent context | 1 | 2 | **complete** — plan deleted; all gates in FINAL |
| 4 | [`listen-voice.md`](../docs/reference/listen-voice.md) | Karaoke caption band, EPUB word highlight, chat read-aloud, chat dictation | 1 | 1, 2 | **complete** — plan deleted; all gates in FINAL |
| 5 | [`compare.md`](../docs/reference/compare.md) | Compare 2–3 books, linked progress, mobile tabs | 1 | 1, 4 | **complete** — plan deleted; all gates in FINAL |
| 6 | [`landing.md`](../docs/reference/landing.md) | `/` landing with real motion demo, feature stories, Brasa/Llama/Fénix, app at `/library` | 2 | 1–5 | **complete** — plan deleted; all gates in FINAL |
| 7 | [`ai-runtime.md`](../docs/reference/ai-runtime.md) | `byok`/`hosted` modes, secret gateway, budget guard, $10 credit runbook | 3 | 2 | **complete** — plan deleted; all gates in FINAL |
| 7A | [`web-import.md`](../docs/reference/web-import.md) | URL → sanitized article → Markdown/EPUB with images; SSRF-safe fetch; no raw HTML | 3 | 1, 7 | **complete** — plan deleted; all gates in FINAL |
| 8 | [`translation-studio.md`](../docs/reference/translation-studio.md) | BYOB style-bible translation, aligned derived EPUB, legal boundary | 3 | 1, 7 | **complete** — plan deleted; all gates in FINAL |
| 9 | [`accounts-billing.md`](../docs/reference/accounts-billing.md) | Supabase auth, entitlements, daily limits, manual/P2P checkout + Play Billing flag (no web MoR or invoices) | 4 | 6, 7, 8 | **complete** — plan deleted; E2E, live manual payment/approval/RLS and device smoke in FINAL |
| 10 | [`android.md`](../docs/reference/android.md) | TWA shell, asset links, share/open, store readiness | 5 | 1–9 | **complete** — plan deleted; device/Play gates in FINAL |
| FINAL | [`plan-final-e2e-adversarial.md`](./plan-final-e2e-adversarial.md) | All extracted E2E specs, adversarial/property/fuzz gates, live purchase/RLS, device smoke, final report | Final | 1–10 + explicit user approval | **approval-gated** — never auto-started |

## Why this order

- Plans 1–5 are local-first and need no account, database or payment tooling.
  They deliver the reading features you want to use today and can be tested
  without production friction.
- Plan 1A (Markdown editing) is separate because Plan 1 freezes the import as
  read-only. The original Markdown lives inside the generated EPUB as
  `source.md`, so editing is additive and needs no migration. It touches the
  reader page, so it runs after Plan 2.
- Plan 2A (PDF highlights) is separate because the selection panel is frozen
  first. It reuses `Note` fields (`kind`, `rects`, `color`) instead of a new
  store or a DB version bump, and it keeps EPUB CFI annotations untouched.
- Plan 6 is static marketing work; it can start once the demos have real
  features to show. It creates the plan catalog that Plan 9 consumes.
- Plan 7 adds the hosted AI runtime with a secret key. Until it lands, BYOK and
  the existing OpenCode Go proxy cover development.
- Plan 7A (web import) runs after the AI runtime because the cleanup uses the
  gateway. HTML is input only: the pipeline extracts, sanitizes and rebuilds a
  controlled Markdown/EPUB. PDF output is deferred because a headless renderer
  costs more and is less comfortable than the EPUB reader.
- Plan 8 is the pro language utility. It depends on the AI runtime and the
  reader, not on the billing system; the Pro gate is a placeholder until Plan 9.
- Plan 9 is deliberately last for production configuration: accounts, quotas,
  checkout, invoices and the production cutover. Reading stays usable without an
  account throughout.
- Plan 10 packages the finished PWA; it depends on the `/library` route and the
  auth/checkout decisions.
- The **FINAL** plan owns every E2E spec and every adversarial/property/fuzz gate
  extracted from the feature plans, plus the live purchase/invoice/RLS probe and
  the physical Android device smoke. It is **approval-gated**: implementation
  completion never starts it. The user explicitly says when the final QA run is
  worth executing.

## Cross-plan waves

```
1 → 2 → {1A, 2A} → 3 → 4 → 5 → 6 → 7 → 7A → 8 → 9 → 10
FINAL: only after the user explicitly approves the QA run
```

`1A` (Markdown editing) and `2A` (PDF highlights) touch disjoint files and may
run in parallel after `2`. `6` (landing) and `7` (AI runtime) also touch
disjoint areas and may run in parallel if there are two implementers. `7A` (web
import) runs after `7` and before `8` because both `7A` and `8` touch the book
contract and shelf; `8` can start once `7`'s gateway contract is frozen, even if
`9` has not shipped billing. Keep the Pro gate behind `canUseTranslation()`.

## Git

One plan, one feature branch:

```
fenix-reader/feat-reader-core
fenix-reader/feat-markdown-editing
fenix-reader/feat-selection-intelligence
fenix-reader/feat-pdf-highlights
fenix-reader/feat-notes-vocabulary
fenix-reader/feat-listen-voice
fenix-reader/feat-compare-sources
fenix-reader/feat-landing-pricing
fenix-reader/feat-ai-runtime
fenix-reader/feat-web-import
fenix-reader/feat-translation-studio
fenix-reader/feat-accounts-billing
fenix-reader/feat-android
fenix-reader/test-final-e2e-adversarial
```

Never commit on `main`/`master`. Delegate commits, pushes and PRs to the
`git-operator`; one Conventional Commit per file, as the global rules require.

## Execution rules

- Execute one plan at a time; within it, respect `**Depends on:**`. Phases whose
  files do not overlap may run concurrently (the `Waves:` line in each Spec).
- Leave `**Gate:** deferred → Phase N` unchecked until the Verification phase
  passes; then tick every deferred gate in that plan.
- **Implementation-only mode is active.** No feature agent runs `npm test`,
  typecheck, build, lint, Playwright, analysis or any verification gate. Feature
  agents implement and report; docs Closeouts may run in parallel.
- **FINAL is the only test executor and runs as a single agent, phase by phase.**
  It owns every unit, E2E, adversarial/property/fuzz, live purchase/invoice/RLS
  and Android device-smoke gate. It does **not** start when implementation
  finishes; it starts only on the user's explicit approval. Never parallelize
  FINAL, and never run another session's tests/build while it runs.
- **One test/build command at a time in the whole repository.** WSL has crashed
  with concurrent browser/test sessions; a feature plan may close after its docs
  and implementation, with all gates deferred to FINAL.
- Closeout deletes the plan file. `docs/reference/README.md` is the long-lived
  index; `plans/README.md` is the roadmap history.
- `plans/covers.md` is a historical completed plan. Do not execute it.
  `plans/md-to-epub.md` is superseded; do not execute it.
  `plans/md-to-epub-merge.md` M1/M2 are already merged into Plan 1; its pending
  M3 is extracted into the FINAL plan, and FINAL deletes it.

**Next:** implementation is complete; only the user's explicit approval to run
**FINAL** remains. The production checklist is operational and lives in
[`docs/ops/production-checklist.md`](../docs/ops/production-checklist.md).
