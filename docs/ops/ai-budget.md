# Hosted AI budget and provider runbook

**Status:** operations reference for the hosted `fenix` instance.
**Last updated:** 2026-12-09.
**Scope:** the `hosted` AI mode only. BYOK builds never read this document and
never hold a server key.

Related code: `netlify/functions/ai.ts` (gateway),
`src/lib/ai/usage.ts` (metering), `src/lib/ai/budget.ts` (guard). The runtime
contract — modes, request/response shape, auth seam, SSE limits and hosted UI
states — is [`../reference/ai-runtime.md`](../reference/ai-runtime.md). The
public repository remains deployable as a static PWA with no server secret;
none of the `AI_*` variables below belong in the bundle, a `PUBLIC_*`
variable, this file, or `netlify.toml`.

---

## 1. What the gateway enforces

| Control | Where | Behavior |
| --- | --- | --- |
| `AI_MONTHLY_BUDGET_USD` | `budget.ts` | Default **10**. Estimated USD for the UTC month. When spent, every request gets `402` before the upstream is called. Resets on the 1st at 00:00 UTC. |
| `AI_DAILY_REQUEST_CAP` | `budget.ts` | Default **200**. Accepted requests for the UTC day. The next request gets `402`. Resets at 00:00 UTC. |
| `AI_DAILY_TOKEN_CAP` | `budget.ts` | Default **1,000,000**. Input + output tokens for the day. A request whose estimated input would cross the cap gets `402`. |
| Per-IP rate limit | `ai.ts` | 30 requests per minute per caller; `429` with `Retry-After: 60`. |
| One usage row | `usage.ts` | Every accepted request, including failures, writes one structured `ai_usage` line. No prompt text, message content, key or raw IP is logged. |

The `402` body is one sentence that includes the remaining figure, for example:

```text
The hosted AI has used all 200 daily requests (0 left); it resets at midnight UTC.
```

The client shows that sentence verbatim for `402`; it never shows a raw
provider error. The body also carries machine-readable `reason`, `remaining`
(`requests`, `tokens`, `usd`) and `resetsAt`.

Failed and aborted requests count toward the daily request cap: a stream that
failed after the upstream call still consumed a slot. A request refused by the
budget itself is logged but does not increment the counters.

### In-memory honesty

The counters live in one function instance. Netlify can recycle the instance at
any time and can run several instances concurrently:

- a cold start begins at zero spend and zero requests;
- two concurrent instances each keep their own month and day;
- an in-flight request can cross the cap before its row lands.

This is a **per-instance circuit breaker, not a ledger**. Plan 9 adds a
Supabase-backed `UsageSink` with a `snapshot()`; the gateway asks the sink
first and falls back to the in-memory guard only when the sink cannot answer.
Until then, the provider's own spend limit is the last line of defense: set one
in the OpenCode or DeepSeek console at the amount you are willing to lose.

---

## 2. Current interim configuration: OpenCode Go

Use this while validating the hosted path. No key is in the repository; the key
lives in the Netlify environment (Functions scope) only.

| Variable | Value | Notes |
| --- | --- | --- |
| `PUBLIC_AI_MODE` | `hosted` | The only public switch. |
| `PUBLIC_AI_PROVIDER_LABEL` | `OpenCode Go` | Shown in Settings; no secret. |
| `PUBLIC_AI_MODEL` | `deepseek-v4.1-flash` | Display label only. |
| `AI_BASE_URL` | `https://opencode.ai/inference/go/openai/v1` | The Go OpenAI-compatible base. The gateway appends `/chat/completions`. |
| `AI_MODEL` | `deepseek-v4.1-flash` | Exact id from `https://opencode.ai/inference/go/v1/models`. |
| `AI_API_KEY` | OpenCode Go key | Server secret. Never a `PUBLIC_*` value. |
| `AI_ALLOWED_HOSTS` | `opencode.ai` | Host allowlist for the upstream. |
| `AI_REQUIRE_AUTH` | `false` (for now) | Plan 9 flips this to `true` with Supabase JWT verification. |
| `AI_DEV_TOKEN` | unset in production | Local testing only; setting it enables the bearer gate. |
| `AI_MONTHLY_BUDGET_USD` | `10` | Conservative slice of the Go allowance. |

Facts checked on 2026-12-09:

- OpenCode Go is a **$10/month** plan. The models endpoint currently reports
  `deepseek-v4.1-flash` (`DeepSeek V4.1 Flash 1017`) with a monthly Go usage
  allowance of **$100** for that model. The app budget is independent and stays
  below the allowance; do not treat `$100` as spendable cash.
- The model endpoint is `https://opencode.ai/inference/go/openai/v1`; the model
  id is `deepseek-v4.1-flash` (not the DeepSeek-direct id).
- OpenCode reports the charged amount in the final usage block. On the Go
  plan, `usage.cost` is **0** for usage inside the allowance; the value consumed
  from the allowance is `usage.opencode.list_cost`. The gateway prefers
  `list_cost`, then `cost`, then its own price estimate, so the monthly guard
  tracks the allowance value rather than the cash charge. It still records
  token counts for monitoring.
- OpenCode Go also expects a stable `x-opencode-session` for routing and cache
  affinity. The gateway derives one from the key and host (it is not a
  credential), so rotating `AI_API_KEY` changes the session id and the first
  request after a rotation may miss the prompt cache. Expect a small one-off
  cost difference, not a failure.
- Prices for `deepseek-v4.1-flash`, per 1M tokens: **$0.30 input cache-miss /
  $1.20 output at peak**, **$0.15 / $0.60 off-peak**, **$0.006 cache-hit input
  at peak**. Peak is 01:00–04:00 and 06:00–10:00 UTC, Monday–Friday. When the
  provider omits a cost, the gateway budgets at the peak cache-miss rate, so
  the fallback usually overestimates, which is safe.

The gateway asks the upstream for `stream_options.include_usage`; both OpenCode
Go and DeepSeek return the final token usage on the last SSE chunk when asked.
If an OpenAI-compatible provider rejects that field, the gateway returns `502`
before streaming and the `ai_upstream_error` log shows the upstream status.
That is a configuration failure, not a reader problem; fix the provider or
remove the field in `netlify/functions/ai.ts` before shipping.

---

## 3. Cost estimates

The numbers below are arithmetic on the peak rates above, not a quote. They
assume the default price variables:

```text
AI_INPUT_USD_PER_MTOK=0.30
AI_OUTPUT_USD_PER_MTOK=1.20
```

| Mode | Typical input | Typical output | Peak cost / request | Off-peak | Requests per $10 (peak) |
| --- | ---: | ---: | ---: | ---: | ---: |
| `chat` (one agent step) | 2,000 | 700 | $0.00144 | $0.00072 | ~6,944 |
| `quick` (define/translate) | 400 | 120 | $0.000264 | $0.000132 | ~37,879 |
| `translate` (selection) | 1,500 | 400 | $0.00093 | $0.000465 | ~10,753 |

Read the table as **per model call**, not per reader goal. An agent goal
usually makes a planner call plus one or more step calls, so one goal can write
several `ai_usage` rows. The dashboard/review logic must sum rows, not count
goals.

The estimate is intentionally conservative:

- cache-hit input costs about 1/50th of cache-miss input, so real spend is
  lower when the prefix is cached;
- off-peak output costs half;
- the character fallback is `ceil(characters / 4)` plus 4 tokens per message,
  which is approximate and marked `estimated: true`.

When OpenCode returns `usage.opencode.list_cost`, the row uses that number and
the price variables only affect rows where the provider omitted a cost.

---

## 4. $10 DeepSeek credit runbook (after validation)

Do this only after the OpenCode Go path has passed a real soak: at least 20
chats, a few quick actions, a translation, one client abort and one forced
upstream failure. Check the `ai_usage` rows before buying credit.

### 4.1 Pre-flight on OpenCode Go

- [ ] `POST /api/ai` streams a normal reply from the hosted UI.
- [ ] `ai_usage` shows `outcome: "ok"`, `estimated: false`, plausible
      `tokensIn` / `tokensOut`, and a non-zero `estimatedUsd`.
- [ ] No `ai_upstream_error` with a `400` after enabling `stream_options`.
- [ ] A client Stop writes `outcome: "aborted"` with the tokens seen so far.
- [ ] A wrong `AI_MODEL` writes `outcome: "error"` and returns `502`, not a raw
      provider message.
- [ ] The provider dashboard shows the same request count for the day.

### 4.2 Buy and wire the credit

1. Sign in to the DeepSeek platform and buy **$10** of API credit. This is a
   one-time validation credit, not a subscription. Availability and payment
   methods vary by country; if the purchase is not possible for the operator,
   stop here and keep OpenCode Go.
2. Create a dedicated key named `fenix-hosted-YYYY-MM`. Do not reuse a personal
   key and do not paste it into a chat, issue, commit or this document.
3. Set the server-only Netlify variables:

   | Variable | New value |
   | --- | --- |
   | `AI_BASE_URL` | `https://api.deepseek.com` |
   | `AI_MODEL` | `deepseek-flash` |
   | `AI_API_KEY` | the new DeepSeek key |
   | `AI_ALLOWED_HOSTS` | `api.deepseek.com` |
   | `AI_MONTHLY_BUDGET_USD` | `8` |
   | `PUBLIC_AI_PROVIDER_LABEL` | `DeepSeek` |
   | `PUBLIC_AI_MODEL` | `deepseek-flash` |

   DeepSeek's OpenAI-format base is `https://api.deepseek.com`; the gateway
   appends `/chat/completions`. The model id on DeepSeek direct is
   `deepseek-flash` (the model behind it is DeepSeek-V4.1-Flash-1017). Do not
   copy the OpenCode Go id `deepseek-v4.1-flash` to DeepSeek direct.
4. Deploy. Netlify must restart the functions for the new environment.
5. Send one hosted chat. Confirm the provider dashboard records the request and
   the `ai_usage` row is `estimated: false` with a plausible `estimatedUsd`.
6. Set `AI_MONTHLY_BUDGET_USD=8`, not `10`: the guard stops with roughly $2
   of credit left for cache-miss surprises and price drift. The $10 is a
   one-time ceiling, not a monthly allowance: the guard's month rolls over, but
   the DeepSeek balance does not. When the credit is gone, top up or switch the
   provider deliberately; do not rely on the reset.
7. Soak for 24 hours. Compare the sum of `estimatedUsd` for the day against the
   drop in the DeepSeek balance. If the gap is consistently over 10%, update
   `AI_INPUT_USD_PER_MTOK` / `AI_OUTPUT_USD_PER_MTOK` from the invoice and
   redeploy.
8. Keep the OpenCode Go values available in the Netlify UI (or a password
   manager) until the DeepSeek path passes. Rollback is restoring the section 2
   values; no code change is required.

### 4.3 Why `$10` is a runbook step, not a code path

The credit purchase happens in the provider console. The repository must not
contain a browser-readable balance, a payment link or a key. The gateway only
knows the configured budget and the usage rows it wrote; it cannot know the
remaining balance. The provider dashboard remains authoritative.

---

## 5. Swapping the model or base URL

Change only server variables unless the public label should change too.

| Goal | `AI_BASE_URL` | `AI_MODEL` | `AI_ALLOWED_HOSTS` | Public label/model |
| --- | --- | --- | --- | --- |
| OpenCode Go (interim) | `https://opencode.ai/inference/go/openai/v1` | `deepseek-v4.1-flash` | `opencode.ai` | `OpenCode Go` / `deepseek-v4.1-flash` |
| DeepSeek direct | `https://api.deepseek.com` | `deepseek-flash` | `api.deepseek.com` | `DeepSeek` / `deepseek-flash` |
| Another OpenAI-compatible host | that host's base | that host's id | that host | optional |

Checklist for a swap:

- [ ] The new base URL is HTTPS, has no query, fragment or credentials.
- [ ] `AI_ALLOWED_HOSTS` contains exactly the new hostname; it is not a URL.
- [ ] `AI_MODEL` is the exact id from the provider's model list.
- [ ] One chat succeeds and the `ai_usage` row has `estimated: false`.
- [ ] The old key is revoked after the new path is verified.
- [ ] `PUBLIC_AI_MODEL` / `PUBLIC_AI_PROVIDER_LABEL` are updated so Settings
      does not show a stale name.

The client never chooses the base URL, model or provider. A request with
`apiKey`, `baseUrl`, `provider`, `model` or a token count in the body is
ignored by construction.

---

## 6. Monthly review

Run this on the first working day of the month, before the new budget period
gets busy.

- [ ] Export or filter the previous month's Netlify function logs for
      `"event":"ai_usage"`.
- [ ] Sum `estimatedUsd` by mode and by day. Compare with the provider invoice
      or balance drop.
- [ ] Check the `estimated: true` share. Above ~10% means the provider is not
      returning usage, or streams are being cut; investigate rather than
      trusting the monthly total.
- [ ] Count `outcome: "budget"` rows. If the monthly `402` arrives before the
      end of the month, choose one: raise `AI_MONTHLY_BUDGET_USD`, lower the
      daily caps, or accept the stop.
- [ ] Count `outcome: "error"` and `429` rows. A spike is usually a wrong key,
      a wrong model or a provider incident; the `ai_upstream_error` lines carry
      only the status.
- [ ] Confirm the provider spend limit still matches the budget.
- [ ] Rotate the key if it was exposed, or every 90 days.
- [ ] Check whether Plan 9 landed. Once Supabase auth/quota is live, set
      `AI_REQUIRE_AUTH=true` and stop accepting anonymous requests.

Netlify log retention is short. If a durable monthly number is required before
Plan 9, copy the monthly `ai_usage` lines to the operator's own storage; do not
add a second database to the reader app for this.

---

## 7. Key rotation

1. Create the replacement key in the provider console, labeled with the month.
2. Add it as `AI_API_KEY` in the Netlify environment (Functions scope). Do not
   put it in `netlify.toml`, a `PUBLIC_*` variable, a commit or a screenshot.
3. Deploy or restart the functions so the new value is loaded.
4. Verify one hosted chat. Confirm `ai_usage` has `outcome: "ok"` and the
   provider dashboard attributes the request to the new key label.
5. Revoke the old key. Keep it available for a few minutes in case step 4
   exposed a configuration mistake.
6. Watch `ai_upstream_error` for `401`/`403` for the next hour. If they appear,
   restore the old key, fix the environment and repeat.
7. If `AI_DEV_TOKEN` was ever set on the site, remove it in the same deploy.
   It is a local test credential, not a second production key; leaving it
   enabled keeps the Bearer gate on with a token that is not the Plan 9 JWT.

The gateway redacts the key and key-shaped strings from errors and logs, but a
key pasted into a chat or a commit is already exposed. Revoke it; do not rely
on redaction.

---

## 8. Environment matrix and exposure

`PUBLIC_*` values are inlined into the browser bundle at build time. Anyone who
loads the page can read them; they are labels, never secrets. Everything else
is read only by the Netlify Function process.

| Variable | Default | Exposure | Purpose |
| --- | --- | --- | --- |
| `PUBLIC_AI_MODE` | `byok` | Browser bundle | `hosted` enables the gateway UI; anything else is BYOK. |
| `PUBLIC_AI_PROVIDER_LABEL` | `AI` | Browser bundle | Neutral label in Settings. |
| `PUBLIC_AI_MODEL` | empty | Browser bundle | Display-only model id. |
| `PUBLIC_USE_PROXY` | `true` on Netlify | Browser bundle | BYOK relay flag; unrelated to `/api/ai`. |
| `AI_BASE_URL` | — | Function only | OpenAI-compatible base; HTTPS required. |
| `AI_API_KEY` | — | Function only, **secret** | Provider key. Never log or expose. |
| `AI_MODEL` | — | Function only | Pinned upstream model id. |
| `AI_ALLOWED_HOSTS` | configured host | Function only | Comma-separated hostname allowlist. |
| `AI_ALLOWED_ORIGINS` | request origin | Function only | Extra allowed browser origins; Netlify's own origin is automatic. |
| `AI_REQUIRE_AUTH` | unset (`false`) | Function only | Requires a bearer token; Plan 9 flips it on. |
| `AI_DEV_TOKEN` | unset | Function only, **secret** | Local/dev bearer gate; never set in production. |
| `AI_MONTHLY_BUDGET_USD` | `10` | Function only | Month-to-date estimated USD cap. |
| `AI_DAILY_REQUEST_CAP` | `200` | Function only | Requests per UTC day. |
| `AI_DAILY_TOKEN_CAP` | `1000000` | Function only | Tokens per UTC day. |
| `AI_INPUT_USD_PER_MTOK` | `0.30` | Function only | Input price for the fallback USD estimate. |
| `AI_OUTPUT_USD_PER_MTOK` | `1.20` | Function only | Output price for the fallback USD estimate. |

A missing, empty, non-numeric or non-positive limit falls back to the default.
`0` is not a disable switch; set a very small positive number to test the
blocked path.

---

## 9. Known limits

- The in-memory guard does not survive a cold start and is not shared between
  instances. It protects one instance's spend, not the month.
- A request rejected before the body is parsed (wrong method, origin, content
  type, auth, or the per-IP rate limit) has no request mode and writes no usage
  row. "One row per request" means one row per accepted AI request.
- The monthly total is estimated from token prices unless the provider reports
  `usage.opencode.list_cost` or `usage.cost`; it is not an invoice.
- The character fallback is approximate and marked `estimated: true`.
- A client abort or a stream cut can under-count output tokens; the row says
  `outcome: "aborted"` or `"error"` and remains useful for monitoring.
- Provider-side billing caps and the provider dashboard are authoritative.
- The gateway's unit, E2E and adversarial suites are deferred to
  `plans/plan-final-e2e-adversarial.md`; the production build's
  `AI_API_KEY` scan runs on every build. Until those suites land, a real soak
  (section 4.1) is the operational check.
- Plan 9 replaces the console sink with a durable row store and supplements the
  in-memory guard with a month-to-date query; the sink wins when it can answer.
  The gateway contract is designed for that swap: implement
  `UsageSink.snapshot()` and the sink is consulted first automatically.
