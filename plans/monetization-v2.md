# Plan: Monetization v2 — remaining MVH loop, AI Actions, billing, sync and launch

## Spec

The local-first MVH tracking core is already merged (deduped forward page
tracking, daily ledger, local-timezone day rollover, streak, onboarding, status chip and
milestone toast). This plan implements the remainder of the monetization v2
handoff that can be built and verified without owner-only accounts, assets or
business decisions.

Goal: a reader can get a weighted monthly **AI Actions** balance, see/confirm
in-loop action costs, use an optional floor-completion comprehension check,
buy/serve packs, Founder and Refill through the existing manual/P2P path, use
Focus Mode with tiered audio, sync metadata and MVH progress across devices,
receive Push/email reminders when configured, export a Study/Research Pack, get
seeded onboarding documents, and use a revised MVH-led landing/blog/SEO. All
reading stays local-first; no book files leave the device.

**Assumptions**

- Test mode is **deferred** (repo convention): implementation phases run no
  tests, typecheck, build, lint or Playwright. Phase 11 writes/runs the tests
  and owns the real gates.
- Adversarial review/property/fuzz gates are **off** for this plan; the
  approval-gated FINAL plan remains the only adversarial QA executor. Gates
  below are functional.
- Owner decisions not provided use safe defaults: manual/P2P remains the live
  billing path; internal plan ids stay `brasa`/`llama`/`fenix` while public
  catalog values follow the handoff; existing paid periods are never shortened;
  no card data or source files enter the browser/server data model; the actual
  merchant-of-record adapter and live credentials are pending.
- AI Actions grants and weights are server-authoritative mirrors of the pure
  client catalog; clients never pass a price, limit or user id.
- No missing audio/licensed text is invented: code supports empty/placeholder
  assets with honest empty states; the owner supplies final licensed files.
- No external network is exercised in automated tests; Supabase/AI/email/push
  providers are mocked or env-disabled.

**Owner-required pendings (not executable by agents; do not block code)**

- Choose payment rail/merchant of record (Stripe/Paddle/LemonSqueezy/Hotmart or
  keep manual P2P) and provide account/webhook credentials; confirm the public
  plan names and final prices.
- Decide how existing $150 Fénix annual subscribers are grandfathered/credited
  and confirm Founder slot cap + fair-use/refund terms before publishing.
- Supply VAPID keys, transactional email provider/domain DNS/API key, secondary
  AI provider key and deployment environment access.
- Supply royalty-free audio tracks + licenses (2 free / Pro station) and 2–3
  licensed or public-domain seeded documents (or approve generated welcome
  placeholders).
- Supply the 3 demo reels, blog content, community/Product Hunt assets, ad
  accounts and final legal review.
- Perform one live manual payment/approval test and the 50–100 user telemetry
  soak; validate quotas/costs against real `ai_usage` data.
- Batch-queue infrastructure (Redis/Cloudflare Queues) and multi-account
  sharding are deferred until traffic/credentials justify them; this plan
  builds the concurrency-capped gateway and failover seam.

**Out of scope:** rewriting the merged MVH core; card storage/invoicing;
auto-merging FINAL QA; public launch execution; external content production.

Waves: 1 → {2,8} → {3,4,9} → 7 → 10 → 11 → 12

## Phase 1: AI Actions domain and ledger schema

**Depends on:** none
**Files:** `src/lib/actions/catalog.ts`, `src/lib/actions/types.ts`, `src/lib/actions/index.ts`, `supabase/migrations/20261225000000_ai_actions_ledger.sql`

- [ ] Add a pure action catalog with ids/weights 1–35 (quick/check 1, page/chat 2, deep chat 3, compare 4, URL conversion 5, short book 15, long book 35), monthly grants (Free 15, Pro 500, configurable ceiling) and Refill +500.
- [ ] Add the ledger migration: wallet balance (monthly + non-expiring purchased), transactions/grants, reservations with idempotent spend/refund, lazy monthly reset and server-side plan mirror; RLS selects own rows only and all writes go through security-definer RPCs.
- [ ] Add RPCs for `get_ai_actions_balance`, atomic consume/reserve, refund, and service-role grants for purchases/packs/Refill; derive user/plan from JWT, never parameters.
- [ ] Document security/ordering rules in code comments so Phase 2 can consume the contract.
- [ ] **Gate:** deferred → Phase 11

## Phase 2: Gateway and usage meter switch to AI Actions

**Depends on:** Phase 1
**Files:** `netlify/functions/ai.ts`, `src/lib/ai/usage.ts`, `src/lib/ai/budget.ts`, `src/lib/ai/config.ts`, `src/lib/usage/types.ts`, `src/lib/usage/client.ts`, `src/lib/usage/use-usage.ts`, `src/components/auth/UsageMeter.tsx`, `src/i18n/en/usage.ts`, `src/i18n/es/usage.ts`, `src/i18n/en/errors.ts`, `src/i18n/es/errors.ts`

- [ ] Reserve the mode/action weight from the ledger before the upstream call (with an env/fallback switch to legacy daily quota for one release); refund when no output is produced; keep token/cost metering unchanged.
- [ ] Return actionable 402/429 JSON and headers with remaining monthly/purchased actions and reset time; fail closed on ledger outage with a clear 503.
- [ ] Update client quota parsers, `useUsage` and `UsageMeter` to display monthly actions, reset date and exhausted state; keep BYOK independent of the ledger.
- [ ] Update EN/ES usage/error copy for Actions and ensure heavy streams keep the reservation rule documented.
- [ ] **Gate:** deferred → Phase 11

## Phase 3: In-loop action costs, comprehension check and bilingual export

**Depends on:** Phase 2
**Files:** `src/lib/mvh/comprehension.ts`, `src/lib/mvh/index.ts`, `src/components/mvh/MvhComprehension.tsx`, `src/components/mvh/MvhHost.tsx`, `src/components/selection/SelectionPanel.tsx`, `src/components/translation/TranslationStudio.tsx`, `src/components/web/WebImportDialog.tsx`, `src/lib/quick/run.ts`, `src/lib/translation/cost.ts`, `src/i18n/en/mvh.ts`, `src/i18n/es/mvh.ts`, `src/i18n/en/translate.ts`, `src/i18n/es/translate.ts`, `src/i18n/en/web.ts`, `src/i18n/es/web.ts`, `src/i18n/en/selection.ts`, `src/i18n/es/selection.ts`

- [ ] Add an action-cost + balance confirmation dialog for actions costing 5+ (URL conversion, full-book batches) and show action cost beside heavy controls; cancel makes no request and no reservation.
- [ ] Add the optional “Check comprehension” button after the floor is met (and from the MVH host/status when eligible): 1 action, 1–2 short questions on the current book/page excerpt via the existing hosted path, non-blocking, with a clear skip/close state.
- [ ] Add a one-click “Export bilingual EPUB” action for an existing derived translation, including cost/confirmation and a download/save path that never uploads source files.
- [ ] Update all EN/ES strings and keep the local MVH status working for signed-out/BYOK readers.
- [ ] **Gate:** deferred → Phase 11

## Phase 4: Billing v2 catalog, packs, Founder, Refill and manual checkout

**Depends on:** Phase 1, Phase 2
**Files:** `src/lib/plans/catalog.ts`, `src/lib/plans/entitlement.ts`, `src/lib/plans/gates.ts`, `src/lib/billing/config.ts`, `src/lib/billing/types.ts`, `src/lib/billing/manual.ts`, `src/lib/billing/play.ts`, `src/lib/billing/requests.ts`, `src/lib/billing/index.ts`, `src/components/billing/UpgradeSheet.tsx`, `src/components/billing/ManageSubscription.tsx`, `src/components/auth/UsageMeter.tsx`, `src/components/auth/PlanBadge.tsx`, `src/components/auth/UserMenu.tsx`, `src/components/landing/PlansSection.tsx`, `src/components/landing/copy.ts`, `src/i18n/en/billing.ts`, `src/i18n/es/billing.ts`, `src/i18n/en/plans.ts`, `src/i18n/es/plans.ts`, `supabase/migrations/20261225000100_billing_v2.sql`

- [ ] Refactor the plan/product catalog to handoff values: Free $0, Pro $15/mo, Pro **$56.99/yr** (cents-based), packs $5/60, $12/180, $25/450, Founder $79.99 one-time, Refill $8.99/+500; keep existing internal plan ids and display labels mapping so existing entitlements remain valid, but treat final public naming as an owner confirmation pending.
- [ ] Extend manual payment requests/approval trigger for products (pack/Founder/Refill), limited Founder slots, non-expiring action grants, Founder entitlement, and subscription period rules; never shorten an existing paid row and document grandfathering.
- [ ] Implement provider-neutral product methods in the billing provider interface and manual/P2P fallback for packs/Founder/Refill; keep Play product mappings behind its flag; add the Refill CTA when actions are exhausted.
- [ ] Add pack/Founder/Refill purchase flows to the upgrade/manage sheets with authoritative server pricing, support-only fallback and no card data collection; update plan table/copy and access labels.
- [ ] **Gate:** deferred → Phase 11

## Phase 5: Focus Mode and audio station gating

**Depends on:** none
**Files:** `src/lib/reader/focus-mode.ts`, `src/lib/player/tracks.ts`, `src/components/player/use-music.ts`, `src/components/player/PlayerBar.tsx`, `src/components/reader/ReaderBar.tsx`, `src/components/reader/ReaderLayout.tsx`, `src/components/reader/reader-layout.css`, `src/components/player/player.css`, `src/components/reader/ReaderLiveRegion.tsx`, `public/music/tracks.json`, `src/i18n/en/listen.ts`, `src/i18n/es/listen.ts`, `src/i18n/en/reader.ts`, `src/i18n/es/reader.ts`

- [ ] Add a persisted Focus Mode toggle that hides study/chat/selection distractions, keeps the page readable, exposes a clear exit and respects reduced motion/mobile chrome.
- [ ] Extend track manifest parsing with `tier: free|pro` and a station/collection concept; Free gets at most 2 marked tracks, Pro gets the full station; missing/empty assets keep the honest existing empty state and never 404-guess.
- [ ] Gate paid tracks using the authoritative entitlement (not a local flag), show a subtle Pro station upsell when locked, and keep ducking/media session behavior intact.
- [ ] Add EN/ES copy and accessible state announcements for Focus Mode/audio gating.
- [ ] **Gate:** deferred → Phase 11

## Phase 6: Zero-Cloud-Files hash sync and second-device UX

**Depends on:** none
**Files:** `src/lib/sync/hash.ts`, `src/lib/sync/types.ts`, `src/lib/sync/index.ts`, `src/lib/epub/ingest.ts`, `src/lib/translation/build-epub.ts`, `src/lib/web/build.ts`, `src/lib/storage/library.ts`, `src/components/library/Library.tsx`, `src/components/library/BookCard.tsx`, `src/components/library/ContinueHero.tsx`, `src/components/library/library.css`, `src/i18n/en/shelf.ts`, `src/i18n/es/shelf.ts`, `supabase/migrations/20261225000200_reading_metadata_sync.sql`

- [ ] Implement a fast client `file_hash` (SHA-256 over first 64 KB + last 64 KB + size) and deterministic `fenix_doc_id` embedding for generated Markdown/web/translated EPUBs; reuse the existing book digest where safe.
- [ ] Add Supabase metadata-only tables/RLS for `user_id + file_hash` with title, format, progress, bookmarks, highlights, notes and MVH profile/daily aggregate; no file/blob/text-body columns; conflict rules documented (latest timestamp plus explicit merge rules for annotations).
- [ ] Add local sync adapter/queue that pushes only metadata when signed in, pulls on sign-in/focus, and never blocks reading or replaces local data on failure; include MVH profile/daily totals for later reminders.
- [ ] Add second-device library UX: “progress only — drag the local file to continue”; when the hash matches, restore position, streak and annotations; signed-out/local behavior stays unchanged.
- [ ] Add EN/ES copy and privacy-safe state/error messages.
- [ ] **Gate:** deferred → Phase 11

## Phase 7: Push reminders and email automation

**Depends on:** Phase 3, Phase 6, Phase 9
**Files:** `public/push-sw.js`, `astro.config.mjs`, `netlify.toml`, `netlify/functions/push-subscribe.ts`, `netlify/functions/mvh-reminders.ts`, `src/lib/mvh/reminders.ts`, `src/components/mvh/MvhHost.tsx`, `src/components/mvh/MvhReminderSettings.tsx`, `src/i18n/en/mvh.ts`, `src/i18n/es/mvh.ts`, `supabase/migrations/20261225000300_push_and_reminders.sql`

- [ ] Add the Push service-worker handler + subscription flow (VAPID public config, permission prompt only on explicit action, save/delete subscription rows with RLS, unsubscribe on sign-out); when keys are missing, keep the setting hidden/disabled with an honest explanation.
- [ ] Add scheduled/Netlify function reminders using synced MVH totals: window reminder when below floor, weekly summary, 24–48h chain-risk alert; use the configured email provider via fetch, idempotency/log rows, safe unsubscribe/preferences and no message/book text in logs.
- [ ] Wire reminder preferences into the onboarding/edit sheet without re-asking onboarding; keep offline/local tracking fully functional.
- [ ] Add EN/ES copy and provider-disabled states; secrets stay server-only.
- [ ] **Gate:** deferred → Phase 11

## Phase 8: Study/Research Pack export and seeded library

**Depends on:** Phase 6
**Files:** `src/lib/study/export-pack.ts`, `src/lib/study/anki.ts`, `src/lib/library/seeded.ts`, `src/components/study/StudyShell.tsx`, `src/components/study/StudyNav.tsx`, `src/components/study/views.tsx`, `src/components/study/study.css`, `src/components/library/Library.tsx`, `src/i18n/en/study.ts`, `src/i18n/es/study.ts`, `src/i18n/en/shelf.ts`, `src/i18n/es/shelf.ts`, `public/samples/README.md`

- [ ] Implement a local Study/Research Pack export: Markdown/CSV (Anki-compatible cards), notes/bookmarks/highlights/group digest and Compare comparison when present; ZIP via existing JSZip; no AI call and no source-file upload.
- [ ] Add export actions/states to the study surfaces with honest empty/error handling and accessible labels.
- [ ] Seed 2–3 local onboarding documents once per device (generated Markdown/EPUB welcome guide plus owner-replaceable sample slots); marker prevents re-seeding after deletion; missing licensed assets fall back to generated content, not dead links.
- [ ] Add EN/ES copy for pack export/seeded state and keep library empty-state behavior intact.
- [ ] **Gate:** deferred → Phase 11

## Phase 9: Resilience, failover and prompt cache discipline

**Depends on:** Phase 2
**Files:** `netlify/functions/ai.ts`, `src/lib/ai/retry.ts`, `src/lib/ai/config.ts`, `src/lib/ai/usage.ts`, `src/lib/agent/context.ts`, `src/lib/agent/planner.ts`, `src/lib/quick/prompts.ts`, `src/lib/translation/prompts.ts`, `src/lib/web/prompts.ts`, `astro.config.mjs`, `supabase/migrations/20261225000400_ai_concurrency.sql`, `src/i18n/en/errors.ts`, `src/i18n/es/errors.ts`

- [ ] Add an env-gated secondary OpenAI-compatible provider with an allowlist and a circuit breaker that only fails over before any streamed output / on 429/5xx, preserving one ledger reservation and never double-charging.
- [ ] Add a per-user active-request/concurrency cap (configurable 2–3) through an atomic server-side slot/RPC with stale-slot expiry; distinguish Fast Lane interactive calls from batch/queue-capable calls without changing the API.
- [ ] Reorder prompt builders so static Style Bible/instructions/glossaries stay as a stable prefix and dynamic book context follows; keep cache behavior observable from usage rows.
- [ ] Extend server-secret hygiene/failover env reading and EN/ES error states for unavailable providers; document that external Redis/Queues and multi-account sharding remain owner/infra pending.
- [ ] **Gate:** deferred → Phase 11

## Phase 10: Landing v2, blog and technical SEO

**Depends on:** Phase 3, Phase 4, Phase 5, Phase 7, Phase 8
**Files:** `src/components/landing/LandingPage.astro`, `src/components/landing/HeroDemo.astro`, `src/components/landing/FeatureSection.tsx`, `src/components/landing/FeatureDemo.tsx`, `src/components/landing/PlansSection.tsx`, `src/components/landing/copy.ts`, `src/components/landing/landing-demo.ts`, `src/components/landing/landing.css`, `src/components/landing/Faq.tsx`, `src/pages/index.astro`, `src/pages/es/index.astro`, `src/pages/blog/index.astro`, `src/pages/blog/[slug].astro`, `src/content/blog/welcome.md`, `public/robots.txt`, `public/sitemap.xml`, `src/lib/landing/seo.ts`

- [ ] Rework the hero and feature narrative around MVH “Pages, never minutes”, seeded onboarding, Focus Mode/station, AI Actions and privacy; keep the existing interactive demo and add three demo cards/reel slots (owner supplies final recordings).
- [ ] Render the new Free/Pro/Founder/pack/Refill pricing and CTA states from the catalog; keep manual-payment explanation and no dead checkout links.
- [ ] Add `/blog` index and Markdown post route with starter article, bilingual metadata, canonical/hreflang, OG/Twitter cards, JSON-LD schema, `robots.txt`, `sitemap.xml`; no new server runtime or build-hygiene leak.
- [ ] Add EN/ES copy for the new sections and preserve reduced-motion/static fallback, keyboard accessibility and no-overflow behavior at 390/768/1440.
- [ ] **Gate:** deferred → Phase 11

## Phase 11: Verification

**Depends on:** Phase 1, Phase 2, Phase 3, Phase 4, Phase 5, Phase 6, Phase 7, Phase 8, Phase 9, Phase 10
**Files:** `tests/unit/`, `tests/e2e/`, `tests/security/`, `scripts/`, `supabase/migrations/`

- [ ] Write/update unit tests for action weights/catalog, balance parsers, ledger invariants (reserve/refund/no double-charge via pure/mocked seam), hash normalization, export pack/Anki generation, sync conflict rules, reminder eligibility/idempotency, focus/audio tier filtering and landing SEO helpers.
- [ ] Extend Playwright specs for onboarding-reminder settings, mocked action balance/confirmation/comprehension check, manual pack/Founder/Refill approval flows with mocked Supabase/network, second-device sync state, seeded library and landing/blog/SEO; keep existing MVH/reader/security specs green.
- [ ] Update `tests/unit/db-migrate.test.ts` for the new migrations and verify each migration applies cleanly on a fresh database/transaction dry-run; run SQL/RLS checks for new tables/RPCs where the environment is available.
- [ ] Run sequentially, one command at a time: `npx tsc --noEmit`, `npm test`, `npm run test:security`, `PUBLIC_E2E=true npx playwright test`, `npm run build`; fix only defects in this plan's files; record any owner-credential block honestly.
- [ ] **Gate:** typecheck, unit suite, security suite and production build pass cleanly
- [ ] **Gate:** all new/updated Playwright specs pass against the mocked build with no external network; existing MVH and reader specs remain green
- [ ] **Gate:** every new migration applies cleanly and the new RLS/RPC smoke checks pass (or the exact credential-bound check is recorded as an owner pending, never faked)

## Phase 12: Closeout

**Depends on:** Phase 1, Phase 2, Phase 3, Phase 4, Phase 5, Phase 6, Phase 7, Phase 8, Phase 9, Phase 10, Phase 11
**Files:** `docs/reference/monetization-v2.md`, `docs/reference/README.md`, `docs/ops/`, `plans/README.md`, plan file

- [ ] Write `docs/reference/monetization-v2.md` covering action weights/ledger/RPCs, billing products/grandfathering, Focus Mode/audio tiers, sync metadata contract, reminder functions/env, study export/seeding, failover/concurrency and landing/blog/SEO with exact paths and tests.
- [ ] Update `docs/reference/README.md` pointers and stale references in `docs/ops/` (`ai-budget.md`, `billing.md`, `production-checklist.md`) without inventing credentials.
- [ ] Update `plans/README.md` roadmap status for the new plan and note pending owner items.
- [ ] Delete `plans/monetization-v2.md`.
- [ ] **Gate:** plan file is gone; every path cited by `docs/reference/monetization-v2.md` exists; the reference/ops pointers resolve; no secrets or owner credentials were written into docs.