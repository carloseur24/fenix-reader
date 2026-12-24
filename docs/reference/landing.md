# Landing page and plans

The public front door. `/` is an English landing page, `/es/` is its Spanish
twin, and the actual app moved to `/library`. The landing demonstrates the
reader with a scripted miniature of the real UI, tells six feature stories, and
publishes the Brasa / Llama / Fénix plan catalog. It is static output: no
account, no server, no analytics, no card checkout.

**Boundaries:** no blog or CMS, no A/B testing, no testimonials or invented
usage numbers, no video asset, no real payment flow. The hero is a scripted
demo, not live AI; it says so in the copy. Manual/P2P payment lives in the app
sheet (`/library?upgrade=…`), not on the landing.

## Route map

| URL | What it is | Source |
|---|---|---|
| `/` | English landing page; marketing only | `src/pages/index.astro` |
| `/es/` | Spanish landing page; same components, different copy | `src/pages/es/index.astro` |
| `/library` | The shelf: import, continue reading, storage | `src/pages/library.astro` |
| `/read/<id>` | The reader shell; one static build served for every book id | `src/pages/read/[id].astro` |
| `/read/offline` | The one built shell behind every `/read/<id>` | `src/pages/read/[id].astro` |
| `/404` | "This page is not on the shelf" with a link back to `/library` | `src/pages/404.astro` |
| `/privacy` | Public privacy policy rendered from `docs/legal/privacy.md` | `src/pages/privacy.astro` |
| `/terms` | Public terms of use rendered from `docs/legal/terms.md` | `src/pages/terms.astro` |
| `/support` | Support channels, deletion path, manual payment help, rights-holder route | `src/pages/support.astro` |

Anchors inside the landing are `#features`, `#plans` and `#faq`. There is **no**
`/es/library` or `/es/read/...`: the URL language applies to the landing only.
The shelf and reader keep their single route and use the app's runtime language
picker.

The `/read/*` rewrite is implemented in four places, all pointing at the same
shell: `astro.config.mjs` (dev middleware), `scripts/preview.mjs`, and the
static-host files `public/_redirects` and `public/.htaccess`. `/` and `/library`
need no rewrite; an unknown path must still reach the real 404 rather than the
reader.

Book ids are resolved from `window.location.pathname` by
`src/lib/navigation.ts`; `Astro.params` is only the build-time `offline` shell.

## Hero demo

`src/components/landing/LandingPage.astro` composes the page.
`src/components/landing/HeroDemo.astro` renders a complete server-side frame
(shelf and reader scenes, panels, controls, progressbar) so the first paint has
no layout shift and a reader without JavaScript still sees a useful still.
`src/components/landing/landing-demo.ts` is imported lazily when the demo is 5 %
visible. The small inline loader in `src/components/landing/HeroDemo.astro` is
the only eager script; the runner never imports epub.js, pdf.js, Supabase or the
AI client.

The state machine is driven by a single `requestAnimationFrame` loop. It writes
four CSS custom properties — `--p` (beat progress), `--open` (shelf → reader),
`--turn` (page turn) and `--select` (sentence highlight) — so pausing freezes
the exact frame; there are no CSS keyframe animations to drift from the script.

### Beats

`src/components/landing/beats.ts` is the pure script. The rendered progress
segments and the runner read the same list, so captions, timing and
`data-beat` cannot diverge.

| # | `data-beat` | Duration | Scene / page | What happens |
|---|---|---|---|---|
| 1 | `shelf` | 2,400 ms | shelf / 1 | Shelf with a continue-reading hero and three books |
| 2 | `open` | 2,100 ms | reader / 1 | Crossfade into *Frankenstein* at the saved page |
| 3 | `turn` | 1,800 ms | reader / 1 | Page 2 slides over page 1 |
| 4 | `select` | 2,300 ms | reader / 2 | A sentence gets the gold selection mark |
| 5 | `actions` | 2,600 ms | reader / 2 | Selection action panel opens |
| 6 | `translate` | 3,600 ms | reader / 2 | Translation card appears under the quote |
| 7 | `listen` | 4,400 ms | reader / 2 | Listen sheet with word-by-word captions |
| 8 | `note` | 2,800 ms | reader / 2 | "Saved to notes" card |
| 9 | `reset` | 1,600 ms | shelf / 1 | Crossfades back to the shelf and loops |

One full loop is **23,600 ms**. `LANDING_DEMO_TOTAL_MS` is derived from the
list, not duplicated.

### State, controls and pause rules

The demo root exposes stable test hooks: `data-beat`, `data-page`, `data-scene`,
`data-playing`, `data-started` and `data-reduced`. The progressbar is a real
`role="progressbar"` with `aria-valuenow` updated in quarter-second steps and a
localized `aria-valuetext` such as "Beat 3 of 9: …". Captions and control labels
come from `src/components/landing/copy.ts` through `data-*` attributes, not from
a second dictionary in the runner.

Pausing has two layers:

- **Persistent:** the play/pause button sets `userPaused`. It stays paused until
  the reader resumes or replays.
- **Passive:** pointer hover (not touch, which synthesizes hover), keyboard
  `:focus-visible` on the stage, less than 15 % of the demo on screen, or a
  hidden document. Moving away resumes only these passive pauses; it never
  silently resumes an explicit stop.

**Reduced motion:** `prefers-reduced-motion: reduce` loads a static annotated
frame (the four labels Select / Translate / Listen / Save) and does not
autoplay. The control reads "Play demo"; pressing it starts the same state
machine from beat one. A runtime change to the media query pauses autoplay too.

## Feature stories

`src/components/landing/FeatureSection.tsx` renders six sections. They are
server-rendered React with no client directive: no hydration, no request, and
the copy/demo sides alternate by CSS so the reading order stays correct on a
phone.

| `id` | Section | Miniature |
|---|---|---|
| `translate` | In-place translation | Sentence with a translation card below it |
| `notes` | Notes and vocabulary | Note with groups plus a vocabulary entry |
| `listen` | Listen | Sentence with word captions and a progress track |
| `compare` | Compare 2–3 books | Three linked book columns |
| `ask` | Ask with citations | Question, answer and chapter citations |
| `private` | Private and offline-first | Device shelf with no cloud upload |

`src/components/landing/FeatureDemo.tsx` builds the miniatures as documents,
not widgets: every control-shaped element is a `span`/`div`, and each figure is
one `role="img"` with a localized description. Only the Listen demo animates,
and only while it is on screen and motion is allowed;
`src/components/landing/LandingPage.astro` uses an `IntersectionObserver` to add
`data-inview`.

`src/components/landing/Faq.tsx` uses native `<details>`/`<summary>`, so it
needs no JavaScript. `src/components/landing/Footer.astro` carries the product
links, the legal/support links (`/privacy`, `/terms`, `/support`) and the real
`/` ↔ `/es/` language links. The Spanish footer uses Spanish labels; the legal
pages themselves are English-only (`lang="en"` on those links, noted in
`docs/legal/README.md`).
`src/components/landing/PlansSection.tsx` is the only island
(`client:visible`): its billing toggle is the only interactive part, while every
card and CTA is already in the server HTML.

All landing styles live in `src/components/landing/landing.css`: tokens from the
app, mobile-first at 390 px, a framed demo from 720 px and the copy-beside-device
layout from 960 px.

## Plan catalog

`src/lib/plans/catalog.ts` is the single pure source for plan ids, names,
prices, intervals, limits, feature matrix and CTA targets. It must stay free of
DOM, network, locale and clock reads so a React island and a Node test can
import it unchanged. Names are proper nouns and do not translate; taglines,
feature labels and limits prose live in `src/components/landing/copy.ts` keyed
by the ids below.

**Contract:** `PlanId` (`brasa` | `llama` | `fenix`), `PlanInterval`
(`forever` | `month` | `year`), `PlanFeatureId` (`library`, `notes`, `listen`,
`compare`, `ask`, `translateSample`, `translateStudio`, `byok`), `PlanLimits`
(`chatPerDay`, `quickPerDay`, `translationChapterSample`), `PlanCta`, and
`Plan` (`id`, `name`, `priceUsd`, `interval`, `tagline`, `limits`, `features`,
`cta`, `popular`). `PLAN_IDS` and `PLAN_BY_ID` are derived from `PLANS`.

| Plan | Price | Interval | Hosted Ask/day | Quick actions/day | Translation studio/day | CTA |
|---|---|---|---|---|---|---|
| **Brasa** | $0 | forever | 20 | 30 | 1 sample chapter | `/library` |
| **Llama** | $15 | month | 1,000 | 2,000 | 300 chapters, fair use | `/library?upgrade=llama` |
| **Fénix** | $150 | year | 1,000 | 2,000 | 300 chapters, fair use | `/library?upgrade=fenix` |

Feature matrix: all three include `library`, `notes`, `listen`, `compare`,
`ask` and `byok`; Brasa has `translateSample`; Llama and Fénix have
`translateStudio`. Llama alone carries `popular: true` ("Most popular"). The
section opens on Monthly with Llama active; Annual moves the active treatment to
Fénix, while all three cards stay visible.

The annual price is structural, not a copied number:
`ANNUAL_PAID_MONTHS = 10`, so `ANNUAL_PRICE_USD = MONTHLY_PRICE_USD * 10` and
the two free months are the discount. At $15/month that is $150/year, a $12.50
monthly equivalent and $30 saved. `annualSavingsUsd()` and
`monthlyEquivalentUsd()` expose the arithmetic.

### Manual-payment CTAs

The free CTA goes straight to the shelf. Paid CTAs go to
`/library?upgrade=<id>` and carry `data-upgrade`; the plans section shows the
manual-payment note (`#plans-payment-note`) that every paid CTA references
through `aria-describedby`. The note copy is `paymentNoteTitle` /
`paymentNoteBody` in `copy.ts` (EN and ES): payment is reviewed manually, access
starts after approval, and there is no automatic charge or auto-renew. Taxes,
receipts and refunds go through support.

`/library?upgrade=llama|fenix` is a real hand-off: the shelf opens
`UpgradeSheet` with that plan preselected. The landing still has no card form
and no provider URL of its own; the catalog owns the CTA target. In app mode the
links are hidden by the TWA guard.

## Bilingual and SEO rules

- One component, two URLs: `src/components/landing/LandingPage.astro` receives
  `locale="en"` from `/` and `locale="es"` from `/es/`. The URL is the language;
  the app's stored locale is not consulted.
- `src/components/landing/copy.ts` contains both complete dictionaries and the
  `fillCopy()` helper. Every visible landing string comes from it, including
  demo captions, plan taglines and FAQ answers. A new landing string needs both
  languages in the same change.
- `src/layouts/AppShell.astro` is called with `translate={false}`. That renders
  literal title/description/labels and sets `data-i18n-scope="off"`, so the
  client i18n boot cannot overwrite the page language with a stored app
  preference. The document also gets the correct `lang` (`en` or `es`).
- Head metadata: canonical (`/` or `/es/`), `hreflang` alternates for `en`,
  `es` and `x-default` (English), Open Graph (`og:type`, title, description,
  URL, image, locale + alternate) and Twitter `summary_large_image`.
- `public/og.png` is the static 1200 × 630 social image. No runtime image
  generation and no external requests.
- Canonical origin resolution, in order: `PUBLIC_SITE_URL`, `Astro.site`, then
  `https://fenix-reader.netlify.app`. Trailing slashes are stripped before the
  path is appended.

## Tests

No landing-specific unit, E2E or adversarial suite is in the tree yet. By user
directive, implementation-only mode was active: Phase 4's unit gate and the
E2E/adversarial gates were **not** run, and this Closeout ran no tests or build.

The planned map is:

| Gate | Where | What it must prove |
|---|---|---|
| Unit (deferred) | deferred Phase 4 gate (not in the tree) | Catalog module is pure; ids/prices/intervals are unique; the free tier has limits; annual is exactly 10 × monthly; every feature key exists in both languages |
| E2E | `plans/plan-final-e2e-adversarial.md`, specs `landing`, `landing-plans`, `library-route` | Route split, demo beats, plan cards and manual-payment note, bilingual metadata |
| Adversarial | same FINAL plan | Viewport property, demo-beat property (every beat exactly once), 100 malformed query/hash values with no crash |

FINAL is approval-gated and must not be started automatically. Until it runs,
treat the landing as implemented but not QA-certified.

## Gotchas

### 1. `/` is the landing, never the shelf

Every app link, the 404 back link, the reader's back/home links and the install
prompt now target `/library`. A new "open the app" link that points at `/` sends
the reader to marketing instead of their books.

### 2. The PWA starts at `/library`, not `/`

`public/manifest.webmanifest` keeps `id` and `scope` at `/` but sets
`start_url: "/library"`. That is deliberate: installing the app opens the
shelf. The service worker's `navigateFallback` remains `/read/offline`, so a
reader navigation that is not precached still boots the reader shell.

### 3. Canonical and OG URLs need `PUBLIC_SITE_URL` on a custom domain

The landing builds absolute URLs at build time. Without `PUBLIC_SITE_URL` (and
without `site` in the Astro config) they fall back to the Netlify hostname, so
a custom domain ships canonical and social URLs pointing somewhere else. Set the
variable in the deploy environment and rebuild; it is not a runtime value.

### 4. Do not let the app locale rewrite the landing

`translate={false}` on `src/layouts/AppShell.astro` is load-bearing. Removing it
(or adding
`data-i18n` attributes inside the landing) lets the client boot replace the
server-rendered English/Spanish copy with the visitor's stored app language.
The `/es/` route is marketing copy, not a translation of the product UI.

### 5. Reduced motion is a different document, not a disabled animation

With `prefers-reduced-motion: reduce`, CSS hides the shelf and page one, shows
the annotated page-two frame, hides the progress row and replay button, and the
runner does not autoplay. Pressing Play starts the full script. Any new demo
state must keep that still frame legible without motion.

### 6. Paid CTAs carry intent; the shelf opens the manual sheet

`/library?upgrade=llama|fenix` opens the billing sheet for that plan. The landing
only carries the intent and the manual-payment note; it never embeds a provider
URL or a card form. Do not add a fake checkout, hide the free path, or block
reading behind the paid plans — reading stays account-free.

### 7. Keep the demo out of the reader dependency graph

The hero must not import epub.js, pdf.js, the AI client or Supabase, and the
animation chunk must stay lazy. It is a miniature built from tokens and plain
DOM; loading a real reader to animate a marketing page would put megabytes on
the critical path and blur the "demo" label.

### 8. Anchor the plans section at `#plans`

The hero's secondary CTA, the footer and the `PlansSection` id all use `#plans`.
Renaming the section id silently breaks the only landing-internal navigation;
the same applies to `#features` and `#faq`.
