# Security reference

Fenix Reader's default build is a static, no-account Astro PWA. With both
`PUBLIC_SUPABASE_*` values set it adds optional Supabase accounts, a server
entitlement and daily AI quotas; without them no account code or auth request
runs. This page records the threat model, the controls added by the 2026-12-05
security remediation, the commands that re-verify them, and the risks that
remain accepted. The optional hosted deploy adds two Netlify Functions: the AI
gateway ([`ai-runtime.md`](./ai-runtime.md)) and the web-import fetcher
([`web-import.md`](./web-import.md)). Accounts, plans and quota rules are
documented in [`accounts-billing.md`](./accounts-billing.md).

> Status: remediation closed 2026-12-05. No open P0/P1/P2 findings.

## Threat model

**Assets.** The browser origin holds the user's imported books, reading
progress, bookmarks, notes, chat/agent transcripts, private translation jobs and
aligned chapter rows, derived translated books, and the encrypted BYOK provider
keys. There is no server-side copy of reader data. Optional accounts add an
`auth.users` identity, one profile row, one subscription row and UTC-day usage
counters in Supabase; books, notes, translations and provider keys stay in the
browser. In a hosted deploy the function environment also holds one provider
key; it is never sent to the browser and is not stored with reader data.

**Deployment shape.** The default artifact is a static Astro build: no API
route, no server session, no auth. With both `PUBLIC_SUPABASE_*` values set it
adds an optional Supabase session (Google OAuth or email magic link) and
RLS-backed entitlement/quota reads; with either missing, no client is created
and no auth request is made. `/read/<id>` is served by a host rewrite to
the single `/read/offline` shell; the book id is read from
`window.location.pathname` by `src/lib/navigation.ts`. All data stays in
IndexedDB. The hosted variant adds two functions: `/api/ai` reads the
server-only `AI_*` variables and holds no reader data; `/api/fetch-page` is the
web-import SSRF boundary and holds no key. `chat.ts` remains the separate BYOK
relay and never gains a server secret.

**Trust boundary.** Any JavaScript that runs on the app origin can ask the
non-extractable device key in the `crypto` store to decrypt every provider key.
That is inherent to browser BYOK; the control is preventing script injection
and constraining the origin (CSP, no framing, no untrusted subresources), not
pretending the key is unreadable to same-origin code. In hosted mode the
boundary moves: the browser sends conversation text to the same-origin
gateway, the gateway adds the server key and forwards it to the pinned
upstream. The gateway is the only holder of that key; the browser cannot
choose the host, model or key, so SSRF and key exfiltration by request shape
are impossible by construction. The gateway does not log message content, and
its error paths redact the key and key-shaped strings. The web-import fetcher
is a separate, keyless boundary: it accepts a URL it did not choose, so its
control is address classification and response capping rather than
construction; see [`web-import.md`](./web-import.md#fetch-boundary-ssrf).

**Optional proxy.** `proxy/chat-stream.ts` is the only component that can turn
this local app into a network service. It is not a route in the default build.
When used, it is a same-origin relay that sees the provider key in the request
body; it stores nothing, but it is not a server-side secret vault either.

**Out of scope.** OS/browser/extension compromise, physical access, provider
security, team/tenant account models and SSO, DRM, and host-level TLS
configuration.

## Controls

### Headers, CSP and framing

The static hosts get one header set from `public/_headers` (Netlify/Cloudflare
Pages) and `public/.htaccess` (Apache/cPanel). `scripts/preview.mjs` and the
Astro dev middleware mirror it so local tests see production behaviour.

- `Content-Security-Policy` starts from `default-src 'self'`, with
  `object-src 'none'`, `base-uri 'self'`, `form-action 'none'`,
  `frame-ancestors 'none'`, local-only `img-src`/`font-src`/`media-src`
  (`self`, `blob:`, `data:`), `worker-src 'self' blob:`, an explicit
  `frame-src` for the reader, and `connect-src 'self' https:` plus loopback
  HTTP for a local provider.
- `base-uri 'self'`, not `'none'`: the epub.js rendition inherits the page CSP
  and sets a same-origin `<base>` for relative chapter assets. `'self'` still
  blocks a cross-origin base injection.
- `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: no-referrer`, a restrictive `Permissions-Policy`
  (microphone self only), `Cross-Origin-Opener-Policy: same-origin` and
  `Cross-Origin-Resource-Policy: same-origin`.
- `/sw.js` is served `Cache-Control: no-cache` so a deploy cannot pin an old
  precache manifest.
- The preview server defaults to `127.0.0.1`, allows only GET/HEAD, returns 400
  on malformed percent-encoding, refuses dotfiles and symlinks, keeps
  `/.well-known/` for ACME, sends `no-store` on errors, and applies the same
  headers. Raw `astro preview` is unsupported; `preview:astro` aliases the
  hardened server.

### Accounts, RLS and entitlement

Accounts are optional and additive. The local reader keeps working signed out
and no route is guarded. When configured, identity is the only new trust
boundary; the database is the authority for plan and quota, never the client.

- **Session.** Supabase Auth (Google OAuth or email magic link) uses the implicit
  flow and a dedicated `fenix-reader-auth` storage key. `getSession()` refreshes
  on demand; an expired token, failed refresh or missing refresh token resolves
  to `null` and clears the local session. Auth-state callbacks deliver expired
  sessions as `null`. A failed restore fails closed to signed-out, never to a
  stale user.
- **Public key only.** The browser holds `PUBLIC_SUPABASE_URL` and the anon key.
  Every reachable table has RLS. A `service_role` key bypasses RLS and must stay
  in the server environment; it is never a `PUBLIC_*` value.
- **RLS.** `profiles`, `account_deletion_requests`, `subscriptions` and
  `usage_daily` grant `authenticated` select on the caller's own row only.
  Profile updates are limited to `full_name`/`avatar_url`; `email` stays owned by
  `auth.users`. Writes go through security-definer RPCs
  (`request_account_deletion`, `consume_quota`, `refund_quota`,
  `record_usage_tokens`) or the service role (operator payment approval and
  Play server verification). `plan_limits` and `quota_reservations` have no
  client grants at all.
- **Entitlement.** `get_entitlement()` is security definer, derives the caller
  from the JWT and takes no parameter. Only `active`/`trialing` with an open
  `current_period_end` grants Pro; `past_due`, `canceled`, `expired` and the rest
  return Brasa. The client parser can only preserve or downgrade that answer. A
  missing provider, network/RPC error, 8 s timeout or malformed payload settles
  on Brasa. Nothing infers Pro from an email, URL, localStorage or client flag.
- **Quota.** `consume_quota(kind)` atomically reserves one unit against the
  server-side `plan_limits` row using the JWT-derived plan; a client cannot pass
  a plan, limit or user id. Limit `0` denies without a row; `NULL` means no cap.
  A denial is a `429` with `remaining`/`resetsAt`; an RPC outage is a `503`, not
  an allow. The reservation id is returned only to the gateway and makes a
  refund idempotent, so the browser cannot lift its own daily limit.
- **Gateway auth.** `/api/ai` verifies the Supabase access token against the
  project's `/auth/v1/user`; invalid tokens are `401`, an unreachable auth
  service is `503`. Public Netlify contexts default `AI_REQUIRE_AUTH` on.
  `AI_DEV_TOKEN` bypasses quota and is local-only.
- **Data lifecycle.** Account deletion is a request row written by the
  security-definer RPC; the operator deletes the `auth.users` row out of band.
  Cancelling a subscription changes entitlement only: books, notes and
  translated copies are never deleted or locked.

The full contracts, gating matrix and manual/P2P billing are in
[`accounts-billing.md`](./accounts-billing.md).

### Key lifecycle (BYOK)

`src/lib/byok/keys.ts` implements the at-rest story:

- One AES-256-GCM device key per browser profile, generated with
  `extractable: false` and stored (structured-cloned) in the `crypto` store.
- Per-record 12-byte random IVs and provider-bound additional authenticated
  data, so a ciphertext copied to another provider id does not decrypt.
- A monotonic `epoch` in the `crypto` row plus a `BroadcastChannel`
  (`rotated` message). Sibling tabs drop their cached key; the epoch is
  re-checked before every read/write as the backstop for a missed message.
- Delete is a crypto-shred: rotate the device key first, re-encrypt every
  remaining provider key under the new key, replace the `crypto` row, then
  remove the deleted provider's ciphertext and model cache. A ciphertext
  captured before deletion is unreadable.
- Replace also rotates and clears endpoint confirmations; a planted or
  corrupted key must be non-extractable AES-256-GCM with `encrypt`/`decrypt`
  usages or it is rotated out and the stored keys are re-wrapped.
- The UI hint is last-four only (`••••…abcd`); no leading characters.
- `src/lib/byok/http.ts` sets `redirect: 'error'` on every provider fetch
  (streaming chat, model discovery, proxy upstream). A 302 can no longer carry
  `x-api-key`/`x-goog-api-key` to a second origin.
- Endpoint validation rejects userinfo, control characters, non-ASCII
  hostnames, unconfirmed host changes, query/fragment secrets in persisted base
  URLs, and unsafe model ids; model discovery is capped at 1 MiB, 500 ids and
  200 characters per id.

### Prompt trust boundary

Book text is untrusted input. `src/lib/study/prompt.ts` returns system
instructions and a **separate user-role context message**, never concatenated
book text in the system role. The context is wrapped in
`<UNTRUSTED_BOOK_CONTEXT nonce="…">` with 96 bits of per-send randomness, and
the system message says the block is data: it cannot add rules, change roles,
request a format, or define citations. A block with a different or missing
nonce is not from this send. Retrieved passages are JSON objects
(`{chapter, title, text}`), not a Markdown header the model can imitate; HTML,
comments and control characters are stripped and labels are capped. The agent
path applies the same nonce rule in `src/lib/agent/context.ts`.

Output-side controls limit impact even when a compliant model is persuaded:

- Model URLs render as a two-step control (visible label and host, then an
  explicit **Open** button) in `src/components/chat/Markdown.tsx`; image syntax
  is plain text, never `<img>`; only `http(s)` links are allowed, with
  `rel="noopener noreferrer"` and `referrerpolicy="no-referrer"`.
- Citations are resolved against the real outline in
  `src/lib/study/citations.ts`: the displayed chapter is the resolved entry's
  number, PDF pages are checked against the real page count, and a mismatch
  becomes a neutral "unresolved citation" chip instead of a fuzzy match.
- Model-emitted `[N1]`/`[B9]` tags are low-trust `modelRefs`: displayed but
  never persisted as `ChatMessage.refs` and never used as saved-note
  provenance. Only reader-forced refs are trusted.
- Notes and bookmarks are opt-in per send in the prompt builder; unrelated
  private notes are not included by default.

### Private translation data

The translation studio is a BYOB surface: the reader translates a book they
already own and keeps the result as a private copy. Its controls are mostly
data-boundary rules rather than parsers:

- **Local storage only.** `translationJobs`, `translationChapters` and the derived
  `BookRecord` live in the reader's IndexedDB. There is no server copy, sync,
  public catalog, share link or export-to-share flow. The source book is read
  from its stored `fileBlob`; extraction never re-fetches a URL
  (`src/lib/translation/extract.ts`).
- **Only requested text leaves the browser.** The style pass sends a bounded
  sample of the opening chapters; the chapter engine sends one batch at a time.
  Both use the normal AI runtime: the hosted `/api/ai` gateway holds the key in
  `hosted` mode, or the reader's own encrypted key is used in `byok` mode. The
  job row stores results and counters, never an API key, system prompt or raw
  provider payload (`src/lib/translation/types.ts`,
  `src/lib/translation/runner.ts`).
- **Book text keeps the untrusted role.** The prompt builder puts a stable role
  line plus the language pair in `system`, and the style/batch material in the
  user turn. Book-derived text cannot add instructions, change roles or define
  the return format; the model is told to translate instructions rather than
  follow them (`src/lib/translation/prompts.ts`).
- **The output is static XHTML.** The derived EPUB is built from escaped XML,
  with no source images, fonts, scripts or layout. The normal reader sanitizer
  still applies when it opens.
- **Legal boundary in the product.** The studio shows personal-use,
  no-distribution and no-catalog notice before Start; the EPUB repeats
  "machine translation · private copy" in its OPF description and colophon. The
  app does not supply copyrighted translations or a distribution path.
- **Deletion is scoped.** Deleting the source book removes its jobs and chapters
  but leaves an already-built derived book readable with a dangling
  `derivedFrom`; deleting the derived book leaves the job history intact.
  Deleting a job never deletes a shelf book (`src/lib/storage/delete-book.ts`,
  `src/lib/translation/store.ts`).

The residual is inherent: the selected batches are processed by the chosen
provider, so that provider sees the text and its retention terms apply. The app
cannot prevent a reader from manually sharing a file they already possess; the
legal notice and no-share UI are the product boundary, not a technical DRM.

### Parser limits (EPUB/PDF)

`src/lib/epub/ingest.ts` and `src/lib/epub/zip-guard.worker.ts` enforce:

- 64 MiB maximum file for both EPUB and PDF, checked in `ingestFile` before
  `arrayBuffer`. Per-entry 32 MiB, 256 MiB total, and a 200:1 ratio over 8 MiB.
- The zip guard never trusts the EOCD count, offsets or declared sizes alone:
  it validates the directory against the file length, rejects ZIP64 sentinels
  unless fully parsed, walks central-directory records by signature, and
  inflates in a worker counting **actual** decompressed bytes, aborting
  mid-stream at the caps. Malformed directories throw; they do not "allow".
- A quote-aware XML scanner reads the container rootfile and manifest nav
  entries, so a literal `>` inside an earlier attribute cannot blind the
  preflight. Spine 2,000, manifest 10,000, nav 2,000, labels 200 characters.
- Every EPUB section is sanitized before first paint: `script`, `iframe`,
  `object`, `embed`, `form` and `meta[http-equiv=refresh]` removed; external
  `src`/`href`/`poster`/`data`/`srcset` removed; `@import` and external
  `url()` stripped from `<style>`/`style=`; archive CSS sanitized before
  epub.js writes a blob; `..` and leading-`/` chapter URLs rejected.
- The rendition iframe is explicitly `allow-same-origin` only:
  `allowScriptedContent: false`, `allowPopups: false`, and
  `referrerPolicy="no-referrer"`. `allow-scripts` must never be combined with
  `allow-same-origin`.
- SVG covers are rasterized or rejected, never stored as an active-format blob;
  the word-count sample is capped at 512 KB and counted in one pass.
- PDFs get a 10 s per-page render timeout (`src/lib/pdf/document.ts`), a page
  count sanity check, and keep `isEvalSupported` and XFA off.

### Web-import fetcher

`netlify/functions/fetch-page.ts` is the only component that fetches a
user-supplied URL. Its controls:

- `POST /api/fetch-page` only; `Origin` must match the request URL origin or
  `PROXY_ALLOWED_ORIGINS`; a cross-site `Sec-Fetch-Site` is refused; JSON only;
  8 KiB body; 120 requests/min per caller; 15 s whole-request deadline.
- The URL validator refuses non-`http(s)` schemes, credentials, explicit ports,
  control characters, IP literals, `localhost` and private suffixes. The
  browser and the function share `src/lib/web/url.ts`.
- DNS is resolved before every hop and **every** answer must be public. The
  matrix covers private, loopback, CGNAT, link-local (including
  `169.254.169.254`), multicast, documentation, benchmarking, NAT64, ULA,
  site-local and IPv4-mapped IPv6. Canonical dotted decimal only; no octal,
  hex or short forms.
- `redirect: 'manual'`, at most 3 redirects, each re-parsed and re-resolved;
  HTTPS may not downgrade to HTTP; malformed or control-character `Location`
  headers are refused.
- No cookies or `Authorization` are forwarded; one generic user agent; a
  content-type allowlist; HTML 10 MiB, image 2 MiB, robots.txt 512 KiB counted
  on the stream. HTML returns as `text/plain`, images as a canonical raster
  type with `Cache-Control: no-store`. Error bodies never echo upstream content.

The residual is DNS TOCTOU: the answer is checked before the dial and not
pinned into the socket, so a resolver that changes between them can still
reach another address. The URL/redirect/content-type/size gates still apply.
This differs from the optional proxy, which pins the validated address.

### Optional proxy policy

`proxy/chat-stream.ts` is a copy-in escape hatch, not a build route. Policy is
documented in `proxy/README.md`:

- Refuses to start unless **both** `HOST` and `PROXY_HOST` are explicitly
  loopback, or `PROXY_TOKEN` (16+ chars) is set. An unset or empty `HOST` is
  treated as non-loopback because that is Astro standalone's `0.0.0.0`
  default. A runtime misconfiguration returns 503.
- Allowlists upstream hosts per provider; `custom` requires
  `PROXY_ALLOWED_HOSTS` and HTTPS. DNS is resolved and the whole answer is
  rejected if any address is loopback, private, link-local, multicast,
  unspecified, documentation, benchmarking, CGNAT/shared or cloud metadata,
  including decimal/hex/octal/short IPv4, `[::ffff:127.0.0.1]`, ULA and IPv6
  metadata forms. The validated address is pinned for the connection; TLS SNI
  still uses the hostname.
- `redirect: 'error'` on the upstream fetch; a 3xx returns 502 and is never
  followed, so auth cannot move to a second origin.
- Same-origin gate from configured `PROXY_PUBLIC_ORIGIN`, never from the
  request `Host`; JSON content type required; GET/OPTIONS/other methods 405;
  no permissive CORS. The rate limit (10 POSTs/min per client address) runs
  after auth and origin, so unauthenticated traffic cannot exhaust a reader's
  bucket.
- Caps: 2 MiB request body while reading, 32 MiB decompressed success stream,
  8 KiB error body with key-shaped strings and the request key redacted, 30 s
  idle timeout, 10 min total deadline, abort on client disconnect,
  `Cache-Control: no-store`. gzip/deflate/br are decoded incrementally before
  the cap; unknown encodings are rejected.
- `provider: "__proto__"` / `constructor` return 400, not 500.

### Hosted AI gateway

`netlify/functions/ai.ts` is the only component allowed to hold a provider
secret. Its controls:

- `POST /api/ai` only; the `Origin` must match the request URL origin or
  `AI_ALLOWED_ORIGINS`; `Sec-Fetch-Site` must be same-origin/none; JSON content
  type only; 2 MiB body cap; 30 requests/min per caller. No permissive CORS.
- The client sends only `mode`, `messages`, `temperature` and `maxTokens`. It
  cannot set `apiKey`, `baseUrl`, `provider`, `model`, a token count or an
  arbitrary URL; unknown fields are ignored.
- The upstream is built from server-only `AI_BASE_URL`, `AI_MODEL` and
  `AI_API_KEY`, requires HTTPS, must match `AI_ALLOWED_HOSTS`, and uses
  `redirect: 'manual'` so a 3xx cannot move the key to another origin.
- The copied SSE stream is capped at 32 MiB, aborts with the client, and is
  served `Cache-Control: no-store, no-transform`. Error bodies are capped at
  8 KiB. The key and key-shaped strings are redacted from details; logs carry
  status/code/counts only, never prompt text or raw IPs.
- Auth is an explicit seam: `AI_REQUIRE_AUTH=true` requires a Bearer token, and
  an unset flag defaults on for a public Netlify context. A Supabase access
  token is verified against the project's `/auth/v1/user`; an invalid token is
  `401`, an unreachable auth service `503`. A verified user also reserves one
  daily unit through `consume_quota` before the upstream; a quota RPC outage is
  `503`, never an allow. `AI_DEV_TOKEN` is a local-only credential that bypasses
  quota and must never be set on the site.
- The monthly/daily budget guard is per function instance, not a durable
  ledger. The provider's own spend limit is the last line of defense; see
  [`../ops/ai-budget.md`](../ops/ai-budget.md).

### Platform and supply chain

- Production and test artifacts are separate: `build:e2e` sets
  `PUBLIC_E2E=true`; the production build must contain no `__rrReader`,
  `__rrIngest` or `PUBLIC_E2E`, and CI asserts it.
- The service worker uses `registerType: 'prompt'`: a new build waits behind an
  "Update now" banner; there is no `skipWaiting()` takeover under an open book.
  `sw.js` is no-cache and `/api/` stays in `navigateFallbackDenylist`.
- `.github/workflows/ci.yml` runs `npm ci`, `npm audit --omit=dev
  --audit-level=high`, `npm test`, `npm run test:security`, `npx tsc --noEmit`,
  `npm run build` and the security platform e2e. Dependabot opens grouped
  weekly PRs.
- `astro.config.mjs` runs a build-hygiene hook after the PWA build. It fails
  the production build if a source map, dotenv file, absolute local path, e2e
  hook or the configured `AI_API_KEY` value (a sentinel in tests, skipped
  below 8 characters) appears in any file under `dist/`. The key value is never
  logged. The same hook removes unreachable page-SSR chunks and copied
  fixtures.
- Astro is on the patched `7.4.14` line, `@xmldom/xmldom` is overridden to
  `0.8.15`, and `npm audit` reports zero vulnerabilities in the production
  dependency tree.
- `src/lib/navigation.ts` catches `URIError`, caps the book id at 128
  characters and falls back to "Book not found"; `/read/%E0%A4%A` no longer
  crashes the island.

## Audit result

Seven parallel attack surfaces (XSS/content injection, BYOK, parsers, optional
proxy, platform/PWA, prompt injection, supply chain) ran about 300 attempts on
2026-12-05. After deduplicating findings reported from more than one surface:

| Severity | Original count | Final status |
|---|---|---|
| P0 | 0 | none |
| P1 | 5 | all fixed |
| P2 | 16 | all fixed |
| P3 | 13 | fixed or documented |

The Phase 8b re-attack added four P2s (agent citation spoofing, proxy
`0.0.0.0` bind, active SVG cover, word-count split bomb) and the Phase 8c
re-test added three P2 guard gaps (truncated provider replies, `PROXY_HOST`-only
bind, `>`-in-attribute XML preflight bypass). All seven were fixed and re-run.
Round-2 proxy, parser, BYOK, prompt and platform probes report zero P2
successes; no open P0/P1/P2 remains.

## Verification commands

Run from the repository root. The local package manager is `pnpm`; the same
script names work with `npm`.

```bash
pnpm test                          # 351/351 unit tests (29 files)
pnpm run test:security             # 103/103 security tests (7 files)
pnpm build                         # Astro static + PWA, exit 0
npx tsc --noEmit                   # no diagnostics
pnpm audit --omit=dev              # 0 vulnerabilities
pnpm run test:e2e:security         # 8 passed, 1 skipped (24.2 s)
```

The skip is the dev-server case that needs `SECURITY_DEV_URL`; it is not a
failure. The exact Phase 9 closeout gate used `npm test` and `npm run build`
against the installed `node_modules` (Astro 5 in the shared tree) and both
passed; the source and lockfile target Astro 7.4.14 and a fresh `npm ci`
installs it.

Harnesses:

- Proxy: `tests/security/proxy.test.ts` (loopback/metadata/encoded-IP/302/
  CSRF/rate/gzip/prototype cases). The independent round-2 logs are outside the
  repo at `/tmp/opencode/security-audit/`.
- EPUB/parser: `tests/security/epub.test.ts`, plus fixtures generated by
  `tests/fixtures/make_fixtures.py` (`count-lie`, `central-lie-64`,
  `many-medium`, `manifest-100k`, `remote-chapter`, `fat-96mb.pdf`,
  `xml-gt-opf`, `xml-gt-nav`).
- Headers/framing and platform: `tests/e2e/security-headers.spec.ts` and
  `tests/e2e/security-platform.spec.ts`.
- Full re-attack record: `tests/security/ATTACK-LOG.md`.

## Accepted residual risks

| Residual | Status | Why |
|---|---|---|
| CSP `script-src 'self' 'unsafe-inline'` (and `style-src 'unsafe-inline'`) | Accepted | Astro emits inline boot/theme/rail scripts in a static build; SHA-256 hashes would need regeneration after every HTML edit and dev HMR adds its own inline module. There is no HTML sink in app code, no `'unsafe-eval'`, and CSP still blocks external script origins and framing. Hash generation is deferred. |
| HSTS / TLS | Deploy item | HSTS ships commented out in `public/.htaccess` until the vhost is HTTPS-only; enabling it on plain HTTP would lock users out. |
| Valid `.dat` OPF | Accepted (functional) | A valid package behind `package.dat` can pass preflight but epub.js may return it as text and the import fails. No rendition, no row, no code execution. |
| No-Web-Locks duplicate import | Accepted (data quality) | Without `navigator.locks`, two tabs importing identical bytes can both miss find+put and write duplicate rows. Same bytes and same library; no secret or memory boundary is crossed. |
| Same-origin XSS can use the device key | Inherent to BYOK | The key is non-extractable, but same-origin script can call `decrypt`. Mitigated by CSP/no framing/no untrusted subresources, not eliminated. Do not describe the app as XSS-proof. |
| Hosted budget guard is per instance | Accepted until Plan 9 | A cold start or a second function instance keeps its own month/day counters, so the guard is a circuit breaker, not a ledger. The provider spend limit is the last line of defense; a durable Supabase sink is Plan 9. |
| Web fetcher DNS check is not pinned | Accepted (TOCTOU) | The function resolves and classifies every answer before the dial, but the platform `fetch` resolves again. A resolver that changes its answer between the two can reach a different address. Redirects, URL rules, content type and size caps still apply; the optional proxy, which pins, is a different component. |
| Local anonymous AI with the gate explicitly off | Accepted (local only) | `AI_REQUIRE_AUTH=false` or an unset flag outside a public Netlify context allows anonymous calls with no quota. Public contexts default the gate on; `AI_DEV_TOKEN` must never be set on the site. |
| Translation batches are provider-visible | Accepted (design) | The engine and storage are local, but the selected style sample and text batches go through the user's AI mode. The job stores no key or raw provider payload and there is no server copy, catalog or share path; provider retention terms apply. |
| Translation full-book gate is client-side | Accepted (product gate) | The studio decides sample vs whole book; the gateway separately enforces the plan's daily chapter cap (1 free / 300 Pro), so a modified client cannot exceed the server allowance. The sample-vs-full UX is not an authorization boundary. |

## Deploy checklist

- [ ] Serve over HTTPS and enable HSTS at the vhost; keep the commented HSTS
      block off until every redirect is HTTPS.
- [ ] Confirm `public/_headers` (Netlify/Cloudflare Pages) or
      `public/.htaccess` (Apache/cPanel) is present in the deployed root, and
      that the host applies `frame-ancestors`/`X-Frame-Options`.
- [ ] Serve `sw.js` with `Cache-Control: no-cache`; keep the update prompt
      (no `skipWaiting` takeover).
- [ ] Leave the proxy out of the default build. If enabling it, follow
      `proxy/README.md`: loopback `HOST` + `PROXY_HOST`, or a 16+ character
      `PROXY_TOKEN`, configured `PROXY_PUBLIC_ORIGIN`, and HTTPS in front.
- [ ] For a hosted AI deploy, set `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL` and
      `AI_ALLOWED_HOSTS` in the Netlify Functions scope only; never in
      `[build.environment]`, `netlify.toml` or a `PUBLIC_*` value. Keep
      `AI_DEV_TOKEN` unset and the provider spend limit at the budget. See
      [`ai-runtime.md`](./ai-runtime.md) and
      [`../ops/ai-budget.md`](../ops/ai-budget.md).
- [ ] The web-import fetcher needs no secret. If a Deploy Preview or custom
      origin must call `/api/fetch-page`, add that exact origin to
      `PROXY_ALLOWED_ORIGINS` in the Functions scope; never disable the
      same-origin, DNS or redirect checks. See
      [`web-import.md`](./web-import.md#fetch-boundary-ssrf).
- [ ] For optional accounts, apply every migration under
      `supabase/migrations/`, set the production Site URL and allowed redirect
      origins, add the Google callback, and confirm RLS on `profiles`,
      `account_deletion_requests`, `subscriptions` and `usage_daily`. Keep
      `AI_REQUIRE_AUTH` on for public deploys and every service key out of
      `PUBLIC_*` values. Manual/P2P checkout is the launch channel; Play Billing
      stays off until the Play Console setup in
      [`../ops/payments-venezuela.md`](../ops/payments-venezuela.md); see
      [`accounts-billing.md`](./accounts-billing.md).
- [ ] Use `pnpm@10.33.2` locally and `npm ci` in CI; do not deploy a
      `build:e2e` artifact (it contains the Playwright hooks).
- [ ] Re-run the verification commands above after any dependency or CSP
      change.

## Package manager note

`packageManager` is `pnpm@10.33.2`. `package-lock.json` and CI still use npm:
`npm ci` is the reproducible install, and a full pnpm lockfile/CI migration is
deferred. Do not generate a competing `pnpm-lock.yaml` or mix lockfiles.

`pnpm dev:phone` with no argument binds `0.0.0.0:4321` and warns that every LAN
device can reach the dev server (`server.fs.deny` still blocks `package.json`,
the lockfile, `plans/`, `docs/`, `tests/`, `proxy/`, `.env*` and `.git/`).
`pnpm dev:phone -- <LAN-IP>` narrows the bind to one interface. Prefer an HTTPS
tunnel for untrusted networks.
