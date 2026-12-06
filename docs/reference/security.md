# Security reference

Fenix Reader is a static, no-account Astro PWA. This page records the threat
model, the controls added by the 2026-12-05 security remediation, the commands
that re-verify them, and the risks that remain accepted.

> Status: remediation closed 2026-12-05. No open P0/P1/P2 findings.

## Threat model

**Assets.** The browser origin holds the user's imported books, reading
progress, bookmarks, notes, chat/agent transcripts, and the encrypted BYOK
provider keys. There is no server-side copy and no account.

**Deployment shape.** The default artifact is a static Astro build: no API
route, no server session, no auth. `/read/<id>` is served by a host rewrite to
the single `/read/offline` shell; the book id is read from
`window.location.pathname` by `src/lib/navigation.ts`. All data stays in
IndexedDB.

**Trust boundary.** Any JavaScript that runs on the app origin can ask the
non-extractable device key in the `crypto` store to decrypt every provider key.
That is inherent to browser BYOK; the control is preventing script injection
and constraining the origin (CSP, no framing, no untrusted subresources), not
pretending the key is unreadable to same-origin code.

**Optional proxy.** `proxy/chat-stream.ts` is the only component that can turn
this local app into a network service. It is not a route in the default build.
When used, it is a same-origin relay that sees the provider key in the request
body; it stores nothing, but it is not a server-side secret vault either.

**Out of scope.** OS/browser/extension compromise, physical access, provider
security, multi-user hosted auth, DRM, and host-level TLS configuration.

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
