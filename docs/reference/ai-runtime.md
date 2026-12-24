# AI runtime

Fenix Reader runs chat in one of two modes. `byok` is the public default: the
reader supplies a provider key, and the encrypted key stays in the browser.
`hosted` is the fenix deployment: a Netlify Function at `/api/ai` holds one
server key, pins the upstream model, streams the reply and meters usage against
a budget. The browser never receives the hosted key.

This page is the contract for mode resolution, the public/server environment
split, the gateway request and response, the Plan 9 auth seam, SSE limits,
redaction, metering, hosted UI states, CSP/service-worker behavior, the build
key scan and local hosted development. The operations runbook — provider
accounts, prices, the $10 DeepSeek credit, monthly review and key rotation — is
[`../ops/ai-budget.md`](../ops/ai-budget.md).

## One entry point, two transports

`streamChat` in `src/lib/byok/stream.ts` is the only client entry point. It
checks `getAiConfig().mode` and chooses a transport; callers do not branch.

| Mode | Transport | Key owner | UI |
| --- | --- | --- | --- |
| `byok` | Direct provider call, or the same-origin BYOK relay `/api/chat` for CORS-hostile `custom` endpoints | Reader's browser (`src/lib/byok/keys.ts`) | Existing Settings sheet: provider, key, model, endpoint |
| `hosted` | Same-origin `POST /api/ai` (`src/lib/ai/transport.ts`) | Netlify Function environment only (`netlify/functions/ai.ts`) | Ready chat, no key controls; a subtle **Hosted** badge |

`PUBLIC_AI_MODE` is the only switch. Missing, empty or any value other than
`hosted` resolves to `byok` (`resolveAiMode` in `src/lib/ai/config.ts`). The
module reads only public variables; a server variable name is not in its type
and cannot reach the bundle through it.

The BYOK path is unchanged in `hosted` builds that never call it. `chat.ts`
remains the public BYOK relay: it forwards the caller's own key once and must
never gain a server secret. The hosted secret path is `ai.ts` only.

## Environment matrix

Every `PUBLIC_*` value is inlined into the JavaScript bundle at build time.
Anyone who loads the page can read it. Every variable in the server table below
is read by the function process only.

### Public (browser bundle)

| Variable | Default | Purpose |
| --- | --- | --- |
| `PUBLIC_AI_MODE` | `byok` | `hosted` selects the gateway transport and hides BYOK controls. |
| `PUBLIC_AI_PROVIDER_LABEL` | `AI` | Hosted display label in Settings; never a secret. |
| `PUBLIC_AI_MODEL` | empty | Hosted display id. Empty shows "chosen by the server", never an invented name. |
| `PUBLIC_BYOK_PROVIDER` | registry default | BYOK prefill only; an unknown id falls back to `openai`. |
| `PUBLIC_BYOK_MODEL` | empty | BYOK prefill only; an unsafe id is dropped. |
| `PUBLIC_BYOK_BASE_URL` | empty | BYOK prefill only; query, fragment and userinfo are stripped. |
| `PUBLIC_USE_PROXY` | `true` on Netlify | Routes BYOK `custom` chat through `/api/chat`; irrelevant to `/api/ai`. |

Prefill applies only while the reader's stored BYOK preferences are empty. An
explicit choice in Settings wins, and no key is ever read from env or stored in
`localStorage`. The full example with safe placeholders is `.env.example`.

### Server (Netlify Functions scope)

| Variable | Default | Purpose |
| --- | --- | --- |
| `AI_BASE_URL` | — | OpenAI-compatible base, HTTPS, no query/fragment/credentials. The gateway appends `/chat/completions`. |
| `AI_API_KEY` | — | Provider secret. Never `PUBLIC_*`, never in `netlify.toml`, never in the repo. |
| `AI_MODEL` | — | Exact upstream model id. The client cannot choose it. |
| `AI_ALLOWED_HOSTS` | the base hostname | Comma-separated hostnames, not URLs. Pin the intended upstream. |
| `AI_ALLOWED_ORIGINS` | request URL origin | Extra browser origins (for example a preview alias). |
| `AI_REQUIRE_AUTH` | unset (`false`) | Requires a Bearer token; Plan 9 flips the production default to `true`. |
| `AI_DEV_TOKEN` | unset | Local/dev Bearer token; setting it also enables the gate. Never set in production. |
| `AI_MONTHLY_BUDGET_USD` | `10` | Estimated USD cap per UTC month. |
| `AI_DAILY_REQUEST_CAP` | `200` | Accepted requests per UTC day. |
| `AI_DAILY_TOKEN_CAP` | `1000000` | Input + output tokens per UTC day. |
| `AI_INPUT_USD_PER_MTOK` | `0.30` | Fallback input price when the provider omits cost. |
| `AI_OUTPUT_USD_PER_MTOK` | `1.20` | Fallback output price when the provider omits cost. |

A missing, empty, non-numeric or non-positive limit falls back to the default.
`0` does **not** disable a cap; use a very small positive value to test the
blocked path. `AI_DEV_TOKEN` and a real `AI_API_KEY` are secrets: set them in
the Functions scope, never in `[build.environment]`.

## `/api/ai` gateway contract

The function is `netlify/functions/ai.ts`, Netlify Functions v2, and declares
`config.path = '/api/ai'`. It accepts one request shape and builds the upstream
from server configuration; SSRF is impossible by construction because the
client cannot supply a host, URL, provider or key.

### Request

```http
POST /api/ai
Content-Type: application/json

{
  "mode": "chat",
  "messages": [{ "role": "system" | "user" | "assistant", "content": "…" }],
  "temperature": 0.7,
  "maxTokens": 2048
}
```

| Field | Rules |
| --- | --- |
| `mode` | Optional; one of `chat`, `quick`, `translate`; defaults to `chat`. Any other value is `400 invalid_request`. |
| `messages` | 1–100 objects. Each role must be `system`, `user` or `assistant`; each content must be a string of at most 256K characters. |
| `temperature` | Optional finite number, clamped to `0..2`; default `0.7`. |
| `maxTokens` | Optional finite number, floored and clamped to `1..2,048`; default `2,048`, or `320` for `quick`. |

The body is capped at 2 MiB. Only these four fields are read: a client
`apiKey`, `baseUrl`, `provider`, `model`, token count or arbitrary URL is
ignored. Unknown fields do not reach the upstream.

### Processing order

1. `POST` only (`405`, `Allow: POST`).
2. Same-origin: the `Origin` must match the request URL origin or an entry in
   `AI_ALLOWED_ORIGINS`; a `Sec-Fetch-Site` other than `same-origin`/`none` is
   rejected (`403`). There is no permissive CORS.
3. `Content-Type: application/json` (`415`).
4. Per-caller rate limit: 30 requests per minute (`429`, `Retry-After: 60`).
5. Auth gate, if enabled (`401`).
6. Server configuration check (`503 not_configured`).
7. Body read, JSON parse and schema validation (`400`/`413`).
8. Budget snapshot (`402`) before any upstream spend.
9. Upstream POST, then the capped SSE copy.

Order matters for the logs: a request rejected before the schema (method,
origin, content type, rate limit, auth) has no mode and writes no usage row.
"One row per request" means one row per accepted AI request.

### Upstream call

- The URL is `AI_BASE_URL` with trailing slashes removed plus
  `/chat/completions`. HTTPS is mandatory; credentials, query and fragment are
  refused. The hostname must be in `AI_ALLOWED_HOSTS`.
- `Authorization: Bearer ${AI_API_KEY}`, the pinned `AI_MODEL`,
  `stream: true`, `stream_options.include_usage: true`, the clamped
  temperature and `max_tokens`.
- `redirect: 'manual'`; a 3xx becomes `502 upstream_redirect` and is never
  followed.
- `Accept-Encoding: identity`, `Cache-Control` is not sent upstream, and
  message content is not logged.
- For `opencode.ai` (and subdomains) the gateway adds a stable
  `x-opencode-session` derived from the key and host, which OpenCode uses for
  routing and cache affinity. It is not a credential.
- Upstream `401`/`402`/`403` are mapped to `502 upstream_error`, so a server
  key problem never looks like the reader's fault. Upstream `429` stays `429`
  with a numeric `Retry-After` when provided.

### Success response

`200` with `Content-Type: text/event-stream; charset=utf-8`, no buffering
(`X-Accel-Buffering: no`), `Cache-Control: no-store, no-transform` and
`X-Content-Type-Options: nosniff`. The body is the upstream OpenAI-compatible
SSE stream — `data: {"choices":[{"delta":{"content":"…"}}]}`, a final `usage`
chunk when the provider supports it, then `data: [DONE]`. The gateway copies
the bytes, caps the stream at 32 MiB, and cancels the upstream reader when the
client disconnects.

### Error response

All errors are JSON: `{ "error": "<one reader-facing sentence>", "code":
"<machine code>", "detail"?: "…" }`. `detail` is clipped, redacted and meant for
debugging, not display. The budget body adds `reason`, `remaining`
(`requests`, `tokens`, `usd`) and `resetsAt`.

| Status | `code` | When |
| --- | --- | --- |
| `400` | `invalid_json`, `invalid_request` | Unparseable body, bad mode, bad roles, empty/oversized message list. |
| `401` | `unauthorized` | Auth gate on and no valid Bearer token; `WWW-Authenticate: Bearer`. |
| `402` | `budget_exhausted` | Monthly USD, daily request or daily token cap reached. |
| `403` | `forbidden` | Cross-origin or missing `Origin`. |
| `405` | `method_not_allowed` | Anything other than POST. |
| `413` | `payload_too_large` | Body over 2 MiB, or one message over 256 KiB. |
| `415` | `unsupported_media_type` | Not JSON. |
| `429` | `rate_limited` | Per-caller 30/min bucket; `Retry-After: 60`. |
| `429` | `upstream_rate_limited` | Provider rate limit; upstream `Retry-After` when numeric. |
| `499` | — | Client aborted before the upstream response; empty body. A mid-stream abort keeps the `200` status, ends the stream early and writes `aborted`/`499` to the usage row. |
| `500` | `internal` | Unexpected gateway failure; no stack trace or provider text. |
| `502` | `upstream_unreachable`, `upstream_redirect`, `upstream_error` | Fetch failed, 3xx, non-stream/empty/non-2xx upstream. |
| `503` | `not_configured` | Missing key/base/model, bad URL, non-HTTPS, host not allowlisted. |

A mid-stream failure cannot change the HTTP status: the client sees the stream
end and maps it through the shared parser (empty, blocked, incomplete or
network error).

## Auth seam for Plan 9

The gateway already accepts a Bearer token and the client already sends one.

- Client: `streamChat({ authToken })` forwards `Authorization: Bearer <token>`
  on the hosted transport only. The token is validated for control characters
  and never stored.
- Server: `authorize()` in `netlify/functions/ai.ts` runs when
  `AI_REQUIRE_AUTH=true` **or** `AI_DEV_TOKEN` is set. It compares a
  same-length Bearer token to `AI_DEV_TOKEN` without early exit and otherwise
  returns `401`.
- Plan 9 replaces the placeholder in `authorize()` with Supabase JWT
  verification, derives a `userId`, and passes it to the usage meter
  (`createRequestMeter({ userId })`). It then flips the production default of
  `AI_REQUIRE_AUTH` to `true` and adds the real daily quota.
- The client swap is additive: `authToken` is already in `StreamChatArgs`; no
  transport branch changes. The `UsageRecord.userId` field and
  `UsageSink.snapshot()` already exist.
- Until Plan 9, hosted mode may accept anonymous requests behind the per-IP
  rate limit. `AI_DEV_TOKEN` is for local tests and must never be set on the
  production site.

## SSE limits and redaction

The hosted transport shares `src/lib/ai/stream.ts` with BYOK, so both modes hit
the same chunk-boundary, size and abort rules.

### Server-side caps (`netlify/functions/ai.ts`)

| Limit | Value | Behavior |
| --- | --- | --- |
| Request body | 2 MiB | `413` before JSON parse. |
| Messages | 100 | `400 invalid_request`. |
| One message | 256K characters | `413 payload_too_large`. |
| Reply tokens | 2,048 | `max_tokens` clamp; `quick` defaults to 320. |
| Upstream stream | 32 MiB | Reader is cancelled, `ai_stream_too_large` is logged, usage row says `error`. |
| Upstream error body | 8 KiB | Read for `detail`, then clipped. |
| Per-caller rate | 30/min | `429`, `Retry-After: 60`. |
| `AI_API_KEY` length | 4,096 | Longer or non-header-safe keys make the gateway `503`. |
| `AI_MODEL` length | 200 | Longer, spaced or control-character ids make the gateway `503`. |

### Client parser caps (`src/lib/ai/stream.ts`)

| Limit | Value |
| --- | --- |
| Idle timeout | 90 s |
| SSE line | 256 KiB |
| One SSE event | 1 MiB |
| Whole stream | 8 MiB |
| SSE events | 10,000 |
| Emitted reply text | 1 MiB |
| `maxTokens` | 2,048 |

An aborted request keeps the partial text already emitted and then throws
`kind: 'aborted'`. A stream that ends without `[DONE]` but emitted text returns
`incomplete: true`. A `finish_reason` of `content_filter` surfaces a
one-sentence "stopped for safety" message.

### Redaction

Three layers, all exact-value first:

- The gateway replaces the configured `AI_API_KEY` with `[redacted]`, then
  removes key-shaped strings: `sk-…`, `AIza…`, and `Bearer`/`Basic` tokens.
  It also redacts JSON fields named `api_key`, `token`, `secret` or
  `authorization`.
- `ai_upstream_error` logs only `{ event, status }`; `ai_gateway_error` logs
  `{ event, code, status }`; `ai_gateway_failure` logs only the error class
  name. Message content, prompt text, headers and raw IPs never reach the log.
- The hosted client re-redacts key shapes in any provider text it forwards, as
  defense in depth. This does not make a key pasted into a chat or a commit
  safe: revoke it.

The usage row carries `ipDayKey` (UTC day plus an FNV-1a hash of the caller
address), never the raw IP, and no message text.

## Usage metering and budget guard

Every accepted request writes exactly one structured `ai_usage` line through
`src/lib/ai/usage.ts`: success, provider error, client abort, budget refusal
and stream cut included.

| Field | Meaning |
| --- | --- |
| `mode` | `chat`, `quick` or `translate`. |
| `tokensIn` / `tokensOut` | Provider-reported usage when present; otherwise a character estimate. |
| `estimatedUsd` | Provider cost when present; otherwise input/output price arithmetic. |
| `estimated` | `true` when either token count came from the character fallback. |
| `outcome` | `ok`, `error`, `aborted` or `budget`. |
| `status` | Status returned to the reader (200, 402, 429, 499, 502…). |
| `model` | The pinned server model, redacted if it looks like a key. |
| `ipDayKey`, `at`, `durationMs` | Abuse signal, timestamp and latency; no content. |

Token source order: the final SSE `usage` block (`prompt_tokens`/
`completion_tokens`, `input_tokens`/`output_tokens`, or Gemini
`usageMetadata`), then `ceil(characters / 4)` plus 4 tokens per message,
marked `estimated: true`. The client cannot send a token count. USD source
order: `usage.opencode.list_cost`, then `usage.opencode.cost`, then
`usage.cost`/`usage.total_cost`, then `tokens × AI_*_USD_PER_MTOK`. The
provider value wins because it is the allowance or invoice number; the fallback
budgets at the peak cache-miss rate and usually overestimates.

`src/lib/ai/budget.ts` enforces three independent caps in UTC:

- `AI_MONTHLY_BUDGET_USD` (default 10) — estimated spend for the month;
- `AI_DAILY_REQUEST_CAP` (default 200) — accepted requests for the day;
- `AI_DAILY_TOKEN_CAP` (default 1,000,000) — input + output tokens for the day.

A request that would cross a cap gets `402 budget_exhausted` before the
upstream is called. The sentence carries the remaining figure and reset:

```text
The hosted AI has used all 200 daily requests (0 left); it resets at midnight UTC.
```

The client uses that sentence as the plain fallback; when i18n is available it
renders the translated sentence plus the machine-readable count, never a raw
provider error.

The guard is a **per-instance circuit breaker, not a ledger**. Netlify may cold
start at zero or run several instances at once, so each instance has its own
month and day view. `UsageSink.snapshot()` is consulted first; the console sink
does not implement it, so the in-memory guard is the fallback. Plan 9 adds a
durable Supabase sink and a month-to-date query. Until then, set the provider's
own spend limit as the last line of defense. Full operational detail, provider
facts, prices and the monthly review live in
[`../ops/ai-budget.md`](../ops/ai-budget.md).

### Web-import cleanup

The web import spends at most one optional chat request through the same
transport. `cleanArticle` in `src/lib/web/clean.ts` sends the extracted block
text (never page HTML), `temperature: 0.2`, `maxTokens: 2,048` and at most the
first 1,200 words; the rest of a long article is carried as heuristic text, so
nothing is dropped. The call is one accepted `/api/ai` request in hosted mode
and one ordinary usage row; BYOK uses the reader's own key.

- **Budget refusal is not an import failure.** A `402` or any config/transport
  error becomes the heuristic document with `usedAi: false`, and the dialog
  offers **Import without AI**. No silent spend and no blocked reading.
- **The client cap is an estimate, not the ledger.** The dialog’s $0.05 hard cap
  and the $0.27/$1.10 per-million placeholder prevent a runaway preview; the
  gateway’s monthly/daily/token caps remain the money boundary.
- **The quota seam is separate.** `canImportFromWeb()` in
  `src/lib/plans/gates.ts` is a Plan 9 placeholder for the number of imports,
  not for AI spend. Wiring it must not replace the budget guard.

See [`web-import.md`](./web-import.md#ai-cleanup) for the reply schema,
validation and fallback reasons.

## Hosted UI and error states

`src/components/chat/AskPanel.tsx` and
`src/components/chat/SettingsSheet.tsx` treat `hosted` as a different product,
not a disabled BYOK sheet.

- **First run:** the composer is ready ("Ask about this book"), with no
  provider sheet, key prompt or model picker. The missing-key state is
  unreachable.
- **Settings:** shows "AI is included with your plan", the provider/model
  label from env, and a privacy line. Provider, key, model and base-URL
  controls are absent; model discovery is not attempted.
- **Badge:** a subtle **Hosted** badge in Ask (`data-ask-hosted-badge`) with a
  title explaining that no key is needed. Quick Define/Translate and selection
  translation use the same gateway.
- **Offline:** the reader stays usable; a hosted send fails with one sentence
  ("You are offline and the hosted AI cannot be reached") and no cached shell
  is served for `/api/*`.

Error mapping in `src/lib/ai/transport.ts` keeps the shared `ByokError`
taxonomy and the English/Spanish keys in `src/i18n/en/ask.ts` and
`src/i18n/es/ask.ts`:

| Condition | Reader sees | i18n key |
| --- | --- | --- |
| `401` | Session expired; sign in again | `ask.hostedAuth` |
| `402` with a count | Budget reached, N requests left | `ask.hostedBudgetRemaining` |
| `402` without a count | Budget reached; try after reset | `ask.hostedBudget` |
| `403` | Request refused; rephrase | `ask.hostedForbidden` |
| `413` | Request too large; shorten the conversation | `ask.hostedTooLarge` |
| `429` with `Retry-After` | Too many requests; retry in N s/min | `ask.hostedQuotaWait` |
| `429` with a count | Too many requests; N left | `ask.hostedQuotaRemaining` |
| `429` bare | Too many requests; retry shortly | `ask.hostedQuota` |
| `5xx` / network | Hosted AI unavailable; retry | `ask.hostedUnavailable` |
| Offline | Offline; hosted AI unreachable | `ask.hostedOffline` |
| Empty stream | No answer; retry | `ask.hostedEmpty` |
| Content filter | Stopped for safety; rephrase | `ask.hostedBlocked` |
| Unparseable stream | Reply could not be read | `ask.hostedParse` |

A failed send keeps the exact goal and shows **Retry**; agent steps have their
own retry. There are no raw stack traces, provider bodies or keys in the UI.

## CSP and service worker

`/api/ai` is same-origin, so the existing `connect-src 'self'` covers it. Do
not add the provider host to `connect-src`; the browser never talks to the
provider in hosted mode. `https:` remains in the policy for BYOK direct
providers. `script-src` is not widened by hosted mode.

The generated service worker (`astro.config.mjs`, surfaced by `src/pwa.ts`):

- keeps `/api/` in `navigateFallbackDenylist`, so a navigation to an API path
  never receives `/read/offline`;
- registers `NetworkOnly` routes for `/api/` including `POST /api/ai`, so
  fetch/XHR responses never enter a Workbox cache;
- therefore rejects a hosted request when offline and lets the Ask/Selection
  UI show its one-sentence state while the precached reader shell and
  IndexedDB books keep working.

`public/_headers` and `public/.htaccess` carry the equivalent policy for the
static hosts. A hosted deploy still serves the same static shell; only the
function is new.

## Build-hygiene key scan

`astro.config.mjs` runs `buildHygiene` on `astro:build:done`, after the PWA has
written `sw.js`. It reads `process.env.AI_API_KEY` (a sentinel is enough for a
test build), ignores values shorter than 8 characters, and scans **every file
in `dist/`** for the exact bytes. A match fails the build with
`AI_API_KEY value in shipped file: <relative path>`; the value is never logged.

The same hook removes Astro's unreachable page-SSR chunks, copied `.epub`/
`.pdf`/`.tmp.mjs`/`.env*` files and the dangling `pdf.worker.mjs.map`
reference, and fails the build on any source map, dotenv file, absolute local
path or `__rrReader`/`__rrIngest` string in a production artifact. This is why
a hosted build can safely use public mode/label/model values: the server key is
runtime-only in the Functions scope and is never needed to build.

## Local hosted development

`pnpm dev` / `npm run dev` is plain Astro and stays **BYOK**: there is no
function runtime, so `/api/ai` does not exist. Use:

```bash
npm run dev:netlify
```

`package.json` maps this to `scripts/dev-netlify.mjs`, which runs
`npx --yes netlify-cli dev --offline`. Netlify Dev proxies the Astro dev server
and mounts the functions in `netlify/functions/` at `/api/*`. Open the Netlify
Dev URL it prints, not the raw Astro port.

Put server values in `.env` (never commit it):

```dotenv
PUBLIC_AI_MODE=hosted
AI_BASE_URL=https://<openai-compatible-base>
AI_API_KEY=<server secret>
AI_MODEL=<pinned model id>
```

Netlify Dev loads `.env` into the function process; Astro/Vite still exposes
only `PUBLIC_*` to the browser. Without the three `AI_*` values, `/api/ai`
answers `503 not_configured`. Leave `AI_REQUIRE_AUTH` and `AI_DEV_TOKEN` unset
to test anonymously behind the per-IP limit; setting either makes browser
requests `401` until a token is passed. The planned tests mock the gateway; no
automated test may call a real provider.

## Deferred tests

The AI runtime implementation covered its config, gateway, metering and hosted
UI phases. Unit verification and the E2E/adversarial gates are owned by
[`../../plans/plan-final-e2e-adversarial.md`](../../plans/plan-final-e2e-adversarial.md);
at the time of this page there are no `tests/unit/ai-*` or `tests/e2e/ai-*`
files in the tree, and the production build's key scan is the only automated
check already running.

| Area | Planned check | Owner |
| --- | --- | --- |
| Mode and env | Pure `readAiConfig` matrix: default/unknown mode, missing hosted model, BYOK prefill, no server read | Final plan unit phase |
| Request schema | `mode`, message count/roles/content, temperature and `maxTokens` clamps; client key/base URL ignored | Final plan unit/adversarial |
| SSE | Gateway-shaped chunks, `[DONE]`, usage chunk, abort and incomplete streams through the shared parser | Final plan unit |
| Metering | Provider usage vs character fallback, `estimated` flag, cost source order, one row per outcome | Final plan unit |
| Budget | Monthly/daily/token transitions, reset keys, `402` body and remaining count, `0` fallback | Final plan unit |
| Redaction | Exact key, `sk-`/`AIza`/Bearer shapes, secret-named JSON fields, no content in logs | Final plan unit/adversarial |
| BYOK parity | The `byok` path and its settings/readiness behavior are unchanged | Final plan unit/e2e |
| Hosted e2e | Ready chat with no BYOK sheet; mocked `/api/ai` stream; 401/429/402/502 sentences; offline state | Final plan e2e phase (`ai-hosted`) |
| Web cleanup | Token/cost formula, 1,200-word split, over-cap refusal, strict JSON repair, every fallback reason, one gateway request in hosted mode | Final plan unit phase; mapped in [`web-import.md`](./web-import.md#deferred-tests) |
| Bundle | A sentinel `AI_API_KEY` never appears in the production `dist/` | Final plan property gate; the build hook already enforces it |
| Gateway fuzz | 200 malformed requests (missing auth, bad origin, huge body, bad roles/URLs) survive without a 5xx crash | Final plan adversarial phase |

## Gotchas

- **The monthly guard is not the invoice.** A cold start begins at zero and
  concurrent instances each keep their own counters. Set the provider spend
  limit to the amount you are willing to lose.
- **`0` is not "off".** Every non-positive limit falls back to its default. Use
  a small positive value to test `402`.
- **`AI_BASE_URL` is a base, not an endpoint.** The gateway appends
  `/chat/completions`; a pasted full endpoint doubles the path. No query,
  fragment, userinfo or trailing secret.
- **`AI_ALLOWED_HOSTS` takes hostnames.** Not origins, URLs or wildcards. When
  unset it defaults to the base hostname; pin it so a changed `AI_BASE_URL`
  cannot silently reach another host.
- **`PUBLIC_AI_MODEL` is display-only.** It may differ from the pinned
  `AI_MODEL`; the gateway ignores it. An empty value must show "chosen by the
  server", not a guessed name.
- **A secret in `PUBLIC_*` is public.** The build inlines it. `AI_API_KEY`,
  `AI_DEV_TOKEN` and all `AI_*` limits belong to the Functions environment.
- **`stream_options.include_usage` is required for exact tokens.** A provider
  that rejects the field fails with `502` before streaming; that is a
  configuration failure, not a reader error.
- **Provider `401`/`402`/`403` become `502`.** A bad server key must not look
  like the reader's account. Check `ai_upstream_error` for the upstream status.
- **Pre-body rejections write no usage row.** Method, origin, content type,
  rate limit and auth failures are not metered requests.
- **A client abort is `499`/`aborted`.** Output tokens may be under-counted;
  the row remains useful for monitoring.
- **`AI_DEV_TOKEN` is local-only.** Setting it enables the Bearer gate in
  production and locks every reader out until Plan 9 supplies a real token.
- **`pnpm dev` has no gateway.** Hosted local testing needs `dev:netlify` and
  a `.env`; an unconfigured function answers `503`, not a proxy error.
- **Do not cache `/api/*`.** It is functional traffic: keep the denylist,
  `NetworkOnly` routes and `no-store` headers. Offline failure is the intended
  behavior, not a bug.
- **Web-import cleanup shares this budget.** It is one chat request with a
  1,200-word head, not a separate allowance. A budget refusal falls back to the
  heuristic import; do not turn it into a hard import failure or a second
  client-side quota.
- **Changing the `402` sentence changes the UI.** The client shows the
  gateway's sentence verbatim as the plain fallback; keep it one actionable
  sentence and keep the `remaining` object in sync.
