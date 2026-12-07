# Optional local proxy (hardened, off by default)

fenixReader talks to model providers **directly from the browser**. That is the
whole point of BYOK here: there is no server, no account, and the key never
leaves the device except in a request to the provider the reader chose.

A few servers refuse cross-origin browser requests (missing or restrictive
CORS). For those, `proxy/chat-stream.ts` is a self-contained handler that
forwards a streaming chat request from the same origin.

**Decision (2026-12-05): the proxy is kept, but only as a local-only escape
hatch.** It is still not a route in the default build. The handler now refuses
to start on a non-loopback host without a token, allowlists upstream hosts,
pins the resolved address, refuses redirects, and caps every buffer. This
document is the deployment checklist; the code and this file must stay in sync.

The hosted Netlify build is the one exception: it deploys
`netlify/functions/chat.ts` at `/api/chat` for the `custom` provider (see
“Netlify deployment” below). That is a separate, purpose-built function — not
this handler — and it is the only reason the browser talks to a same-origin
proxy in production.

## Why this is not a route by default

`astro.config.mjs` uses `output: 'static'` and the default deploy is a static
host. Adding a route under `src/pages/api/` without an adapter breaks
`astro build`, and shipping the proxy would silently turn a static site into a
Node service. The escape hatch is a file you copy when you need it.

## Enable it

1. Install the Node adapter (the only extra dependency):

   ```bash
   npm install @astrojs/node
   ```

2. Add it to `astro.config.mjs`:

   ```js
   import node from '@astrojs/node';

   export default defineConfig({
     output: 'static',
     adapter: node({ mode: 'standalone' }),
     // …the existing config
   });
   ```

3. Copy the handler into the pages tree:

   ```bash
   mkdir -p src/pages/api
   cp proxy/chat-stream.ts src/pages/api/chat.ts
   ```

4. Turn the client flag on:

   ```bash
   # .env
   PUBLIC_USE_PROXY=true
   ```

   Only `PUBLIC_*` variables reach client code. With it on, the runner sends
   `custom` chat requests to `/api/chat` instead of calling the gateway
   directly; every other provider is unchanged.

## Deployment checklist

Run the proxy on the same machine as the browser whenever possible.

- [ ] **Bind loopback and say so explicitly.** Set `HOST=127.0.0.1` for the
      Astro standalone server **and** `PROXY_HOST=127.0.0.1` so the handler's
      startup check agrees. An unset **or empty** `HOST` is treated as
      `0.0.0.0`, because that is Astro's standalone default: `PROXY_HOST` is
      only a declaration and cannot change the real bind, so
      `PROXY_HOST=127.0.0.1` alone never enables the no-token mode.
      `HOST=127.0.0.1` is therefore required for the no-token local mode.
- [ ] **Do not hide a CLI bind.** `astro dev --host 0.0.0.0` (and
      `npm run dev:phone`) binds every interface without setting `HOST`. Export
      `PROXY_HOST=0.0.0.0` and `PROXY_TOKEN` in that shell too; the handler
      cannot read the CLI flag.
- [ ] **Never bind a public interface without a token.** If `HOST` is unset or
      empty, or if `HOST`/`PROXY_HOST` is anything other than `localhost`,
      `127.0.0.1` or `::1`, the module throws at startup unless `PROXY_TOKEN` is
      set. `PROXY_ALLOW_NON_LOOPBACK=true` records the intent but is not a
      substitute for the token. A token shorter than 16 characters is also
      refused. Generate one:

      ```bash
      openssl rand -hex 32
      ```

- [ ] **Require the token on every request when it is set.** Send either
      `Authorization: Bearer <token>` or `x-proxy-token: <token>`. Without a
      valid token the handler returns `401`. There is no token default.

      The stock browser client does not send a token. A non-loopback
      deployment therefore needs a trusted reverse proxy that authenticates the
      reader and injects `x-proxy-token` (or a client change), or it must stay
      loopback-only. Never expose the Node process directly.
- [ ] **Terminate TLS in front of Node** for any non-loopback deployment, and
      set `PROXY_PUBLIC_ORIGIN=https://your.host` (required) so the
      same-origin check compares against the browser-visible origin. The check
      never derives an origin from the request `Host`; a request whose `Origin`
      is not on the configured list is rejected with `403`, and an instance with
      no configured origin refuses to serve (`503`). `PROXY_ALLOWED_ORIGINS`
      accepts a comma-separated list when more than one origin is legitimate.
- [ ] **Allowlist custom hosts explicitly.** `PROXY_ALLOWED_HOSTS` is a
      comma-separated list of hostnames. The `custom` provider is rejected
      unless its host is on the list. Private, loopback, link-local, multicast,
      unspecified and metadata addresses are still rejected after DNS.
- [ ] **Keep plaintext HTTP off.** `custom` endpoints must use `https://`.
      `PROXY_ALLOW_HTTP=1` permits `http://` for an allowlisted host you
      control; it sends the provider key in clear text.
- [ ] **Do not trust proxy headers by default.** The rate-limit key is the
      Node adapter's `clientAddress`. Set `PROXY_TRUST_PROXY=1` only when a
      trusted reverse proxy overwrites `x-forwarded-for`/`x-real-ip`; when
      enabled, the first XFF entry (or `x-real-ip`) takes precedence over the
      adapter address, which is the only way a proxied deployment can separate
      readers. A client that can reach Node directly can spoof those headers
      and rotate its bucket, so never enable this on a direct listener. The
      limiter runs after the token and origin gates, so unauthenticated or
      cross-origin traffic cannot consume a reader's bucket.
- [ ] **Restart, then probe it.** A request from `127.0.0.1` with a matching
      `Origin`, `Content-Type: application/json`, and `provider: "__proto__"`
      must return `400`. A `text/plain` POST must return `415`. A GET must
      return `405`.

### Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `PROXY_HOST` | unset | Host the server is expected to bind, as a declaration. Does not control Astro's bind and never replaces an unset/empty `HOST`. Any non-loopback value requires `PROXY_TOKEN`. If both `PROXY_HOST` and `HOST` are set, the least-safe value wins. |
| `HOST` | unset → `0.0.0.0` | Astro standalone's real bind variable. Unset/empty is non-loopback; only an explicit loopback `HOST` enables the no-token local mode (with `PROXY_HOST` unset or loopback). |
| `PROXY_TOKEN` | empty | Bearer/`x-proxy-token` secret. When set, every request needs it. Minimum 16 characters. Required for any non-loopback or unset/empty `HOST`. |
| `PROXY_ALLOW_NON_LOOPBACK` | off | `1`/`true` acknowledges an intentional non-loopback bind. It does **not** replace `PROXY_TOKEN`. |
| `PROXY_PUBLIC_ORIGIN` | empty | Required browser origin for the same-origin gate, e.g. `https://reader.example`. No request-time default. |
| `PROXY_ALLOWED_ORIGINS` | empty | Extra comma-separated origins accepted by the same-origin gate. |
| `PROXY_ALLOWED_HOSTS` | empty | Comma-separated hostnames the `custom` provider may use. |
| `PROXY_ALLOW_HTTP` | off | `1`/`true` allows plaintext HTTP for an allowlisted `custom` host. |
| `PROXY_TRUST_PROXY` | off | `1`/`true` trusts `x-forwarded-for`/`x-real-ip` for the rate-limit key, ahead of the adapter address. Only behind a proxy that overwrites them. |

## Upstream policy

| Provider | Allowed upstream |
|---|---|
| `openai` | `https://api.openai.com` only |
| `anthropic` | `https://api.anthropic.com` only |
| `google` | `https://generativelanguage.googleapis.com` only |
| `deepseek` | `https://api.deepseek.com` only |
| `openrouter` | `https://openrouter.ai` only |
| `ollama` | exactly `localhost`, `127.0.0.1` or `[::1]` (HTTP or HTTPS) |
| `custom` | hostname in `PROXY_ALLOWED_HOSTS`, HTTPS (or HTTP with `PROXY_ALLOW_HTTP=1`) |

For every endpoint the handler:

1. Rejects userinfo and non-`http(s)` schemes.
2. Resolves the hostname and rejects the whole name if **any** answer is
   loopback, private, link-local, multicast, unspecified, documentation,
   benchmarking, shared/CGNAT, or a cloud metadata address. This covers IPv4
   decimal/hex/octal/short forms (`2130706433`, `0x7f000001`, `0177.0.0.1`,
   `127.1`, `0.0.0.0`) and IPv6, including `[::ffff:127.0.0.1]`, ULA
   (`fc00::/7`), link-local (`fe80::/10`) and metadata (`fd00:ec2::254`).
3. Pins the validated address for the TCP connection. TLS SNI and certificate
   validation still use the real hostname.
4. Refuses any 3xx response (`502`). Redirects are never followed, so no auth
   header can be forwarded to a second origin.

## Request and response limits

| Control | Value |
|---|---|
| Request body | 2 MiB, enforced while reading chunked bodies |
| Success stream | 32 MiB **decompressed**, then the upstream is aborted |
| Error body | 8 KiB, with key-shaped strings and the request key redacted |
| Idle timeout | 30 seconds |
| Total stream deadline | 10 minutes |
| Rate limit | 10 POSTs per minute per client address, counted after auth + origin |
| Cache | `Cache-Control: no-store` on every response |

The handler also requires a same-origin `Origin` (and accepts only
`Sec-Fetch-Site: same-origin` or `none`), requires
`Content-Type: application/json`, rejects `GET`/`OPTIONS`/other methods with
`405`, and sets no permissive CORS headers. A client disconnect aborts the
upstream request.

Although the proxy asks upstreams for `Accept-Encoding: identity`, a provider
may compress anyway. `gzip`/`x-gzip`, `deflate` and `br` responses are decoded
incrementally before the 32 MiB cap is applied; the browser receives identity
bytes. Any other `Content-Encoding` is rejected with `502` rather than forwarded
unmeasured. Error responses with a compressed body are also rejected (`502`)
because they cannot be redacted.

## What it does with the key

- The browser sends the key to **its own origin** in the request body, once per
  request.
- The proxy adds the provider's auth header, forwards the body, and pipes the
  provider's response back (status, SSE, content type).
- It stores nothing and writes no logs. Error bodies are capped and redacted
  before they reach the client.
- The key still travels browser → local Node process → provider. It does not
  become a server-side secret.

**Do not expose this route on the public internet.** Even with a token, anyone
who can reach it and authenticate can spend any key they send through it. The
token is a gate, not a billing control. For a hosted deployment, put it behind
your existing authentication and HTTPS, or do not use it.

## Provider notes

- OpenAI, Anthropic, Google Gemini, DeepSeek and OpenRouter work directly in
  current Chrome/Safari; the proxy is not needed.
- Ollama normally needs `OLLAMA_ORIGINS` set to the app origin for a direct
  browser request. Through the proxy, the browser calls only this origin, so
  Ollama sees a server-to-server request and `OLLAMA_ORIGINS` is irrelevant.
- A custom OpenAI-compatible server behind a path prefix (e.g.
  `https://host/llm/v1`) works: set the base URL in Chat settings and add
  `host` to `PROXY_ALLOWED_HOSTS`; the client and the proxy both append
  `/chat/completions`.
- A custom server on loopback or the local network (`127.0.0.1`,
  `192.168.x.x`) is **not** reachable through the `custom` provider by design:
  private addresses are rejected even when allowlisted. For an
  OpenAI-compatible server on the same machine, point the `ollama` provider at
  its `/v1` endpoint (Ollama is the one provider allowed to use loopback), or
  use a provider that supports CORS directly.

## Contract with the client

`src/lib/byok/stream.ts` sends:

```json
{
  "provider": "deepseek",
  "model": "deepseek-chat",
  "body": { "model": "deepseek-chat", "messages": [], "stream": true },
  "apiKey": "…",
  "baseUrl": "optional, custom/ollama only"
}
```

and expects the provider's SSE response back. The client parses the same three
wire formats either way, so nothing else changes when the proxy is enabled.

## Netlify deployment (hosted)

The Netlify site is static, so a hosted build cannot use the Node handler
above. Instead, `netlify/functions/chat.ts` is a Netlify Functions v2 function
that declares its own path:

```txt
POST /api/chat   →  netlify/functions/chat.ts
```

`netlify.toml` sets `[functions] directory = "netlify/functions"` and
`PUBLIC_USE_PROXY = "true"` for the build. With that flag, `src/lib/agent/runner.ts`
sends `custom` chat requests to `/api/chat`; every other provider keeps its
direct browser path. The function streams the gateway's SSE response back
unchanged.

| Control | Value |
|---|---|
| Accepted provider | `custom` only |
| Allowed upstream hosts | `PROXY_ALLOWED_HOSTS` (default `opencode.ai`) |
| Extra browser origins | `PROXY_ALLOWED_ORIGINS` (the function's own origin is always allowed) |
| Scheme | HTTPS only |
| OpenCode Go routing | `x-opencode-session` (stable per key + host) and a `fenix-reader/0.1` user agent |
| Same-origin gate | `Origin` + `Sec-Fetch-Site`, JSON-only POST |
| Request body | 2 MiB |
| Success stream | 32 MiB, then aborted |
| Error body | 8 KiB, key-shaped strings redacted |
| Rate limit | 30 POSTs/minute per client IP (best effort per instance) |
| Redirects | Refused (`502`) |
| Platform | 60-second streaming limit, 20 MB response limit |

To point the reader at a different OpenAI-compatible gateway, add its hostname
to `PROXY_ALLOWED_HOSTS` in the Netlify environment and use
`https://<host>/.../v1` as the Custom base URL.

The key still travels browser → Netlify Function → gateway. The function stores
nothing and adds no server-side secret; each reader spends their own key. The
same-origin gate is the CSRF control, so do not add a route that skips it.

## Verifying this file

`npm test` includes `tests/security/**`; the security subset alone runs with:

```bash
npm run test:security
```

The suite covers loopback and metadata blocking, decimal/hex/IPv6 forms, a 302
that must not be followed, `text/plain` CSRF rejection, the 10-request/minute
rate limit, the 16 MiB error-body truncation, and prototype provider ids. It also
checks that an unset or non-loopback bind without `PROXY_TOKEN` throws from the
startup check (including `PROXY_HOST=127.0.0.1` with an unset `HOST`), that
`HOST=0.0.0.0` with no token returns `503`, that the origin
gate is not derived from the request URL, that cross-origin attempts do not
consume the same-origin rate bucket, and that a 40 MiB decompressed gzip stream
is capped at 32 MiB.
