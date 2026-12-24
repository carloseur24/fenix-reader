# Production cutover checklist

Ordered checklist for taking fenixReader from the development Supabase project to
the live site. Every row needs evidence (a console URL, a screenshot name, a
command output or an audit note). Do not mark a row done on an assumption.

- **Production origin:** `https://fenix-reader.sonderbox.cloud/`
- **Support:** `carloseur24.fenixreader@gmail.com`
- **Billing model:** manual/P2P, operator-approved; no merchant of record, no
  card data, no auto-renew. See [`billing.md`](./billing.md).
- **Credential checklist:** [`billing-setup.md`](./billing-setup.md).
- **Decision log:** [`payments-venezuela.md`](./payments-venezuela.md).

## 0. Freeze and record

| # | Step | Evidence |
|---|---|---|
| 0.1 | Freeze the release commit and record its SHA. | `git rev-parse HEAD` in the release note. |
| 0.2 | Name the payment operator and one backup. They own the Supabase dashboard and the payment apps. | Names and access method recorded in the private ops log. |
| 0.3 | Confirm counsel review status for `/privacy` and `/terms`. Do not describe the documents as reviewed if no review is recorded. | Review date or "pending" in the release note. |
| 0.4 | Confirm no real secret is in a `PUBLIC_*` variable or committed file. | `git grep`/Netlify env review; service keys only in server scopes. |

## 1. Production Supabase project

| # | Step | Evidence |
|---|---|---|
| 1.1 | Create a **new** Supabase project for production, separate from development. Record the project ref. | Project settings screenshot. |
| 1.2 | Apply every migration in `supabase/migrations/` with the safe runner (`docs/ops/migrations.md`): export `SUPABASE_DB_URL`, run `npm run db:status`, then `npm run db:migrate`. It takes and verifies a backup before applying all pending files in one transaction; the ledger lives in `supabase_migrations.schema_migrations`. Never paste files unordered. | `npm run db:migrate` output with backup path/SHA-256 and applied list; backup files in `backups/supabase/`. |
| 1.3 | Confirm the tables exist: `profiles`, `account_deletion_requests`, `subscriptions`, `usage_daily`, `quota_reservations`, `plan_limits`, `payment_requests`. | Table list screenshot. |
| 1.4 | Confirm RLS is enabled on every table and that no client write grant exists where the migration grants select only. `payment_requests` must allow column-level insert only (`plan_id`, `method`, `reference`, `note`). | RLS/policy screenshot and `information_schema.role_table_grants` query. |
| 1.5 | Confirm `payment_requests_apply_approval` and `payment_requests_touch_updated_at` exist, are security definer, and are not executable by `anon`/`authenticated`. | Function list and grant query. |
| 1.6 | Enable a backup/PITR policy that fits the plan. Record the retention. | Project settings screenshot. |
| 1.7 | Store the project URL and anon key for Netlify. The service-role key stays out of the repo and out of `PUBLIC_*`. | Netlify env screenshot; key stored in the password manager. |

## 2. Google OAuth and auth settings

| # | Step | Evidence |
|---|---|---|
| 2.1 | In Google Cloud, create/confirm the OAuth **web** client. The only Authorized redirect URI is the Supabase callback `https://<project-ref>.supabase.co/auth/v1/callback` — **not** the app URL. Authorized JavaScript origins are not needed for the Supabase-hosted flow. | Client configuration screenshot. |
| 2.2 | In Supabase Auth → Providers → Google, enable the provider and paste the client id/secret. The secret is server-side only. | Provider page (secret masked). |
| 2.3 | Supabase → Authentication → URL Configuration: **Site URL** = `https://fenix-reader.sonderbox.cloud`. **Redirect URLs** must include `http://localhost:4321/**` and `https://fenix-reader.sonderbox.cloud/**`. Add a deploy-preview wildcard only if previews are used. A tutorial value such as `http://localhost:3000/auth/callback` is wrong here and produces `Invalid redirect URL`. | Redirect URLs screenshot. |
| 2.4 | Confirm the app's return contract: `src/lib/auth/actions.ts` calls `signInWithOAuth({ provider: 'google', options: { redirectTo: authRedirectUrl(returnTo), queryParams: { prompt: 'select_account' } } })`; `src/lib/auth/client.ts` sets `detectSessionInUrl: true` and `flowType: 'implicit'`. There is intentionally **no** `/auth/callback` route: the redirect returns to the current app path (fallback `/library`) and the client consumes the session from the URL. | Code review note; do not add a callback route. |
| 2.5 | Review the magic-link email template and the sender. Confirm the link returns to the app origin. | Template preview. |
| 2.6 | Set auth rate limits and confirm email sign-in is either working or deliberately disabled. | Auth settings screenshot. |
| 2.7 | Sign in with Google and with a magic link on production; confirm the return path/query is preserved and a reload keeps the session. | Smoke-test note in §7. |

## 3. Netlify environment

Public values are inlined into the browser bundle. Server-only values are read by
Netlify Functions. Never put a service-role key, Play service account or payment
password in a `PUBLIC_*` variable.

| Variable | Scope | Production value / rule |
|---|---|---|
| `PUBLIC_SITE_URL` | Public | `https://fenix-reader.sonderbox.cloud` |
| `PUBLIC_SUPABASE_URL` | Public | Production project URL |
| `PUBLIC_SUPABASE_ANON_KEY` | Public | Production anon key (RLS protects every table) |
| `PUBLIC_AI_MODE` | Public | `hosted` |
| `PUBLIC_AI_PROVIDER_LABEL` | Public | Human label, or empty |
| `PUBLIC_AI_MODEL` | Public | Model id shown in Settings, or empty |
| `PUBLIC_SUPPORT_EMAIL` | Public | `carloseur24.fenixreader@gmail.com` |
| `PUBLIC_SUPPORT_TELEGRAM_URL` | Public | `https://t.me/<handle>` or empty |
| `PUBLIC_SUPPORT_WHATSAPP_URL` | Public | `https://wa.me/<country-code><number>` or empty |
| `PUBLIC_PAYMENT_TROPIPAY_MONTHLY_URL` | Public | Exact US$15 pay link |
| `PUBLIC_PAYMENT_TROPIPAY_ANNUAL_URL` | Public | Exact US$150 pay link |
| `PUBLIC_PAYMENT_BINANCE_PAY_URL` | Public | Binance Pay link or empty |
| `PUBLIC_PAYMENT_ZINLI_HANDLE` | Public | Handle or empty |
| `PUBLIC_PAYMENT_PAYPAL_URL` | Public | PayPal link or empty |
| `PUBLIC_PAYMENT_ZELLE_HANDLE` | Public | Handle or empty |
| `PUBLIC_LEGAL_OPERATOR_NAME` | Public | Legal name or empty (placeholder stays visible) |
| `PUBLIC_LEGAL_OPERATOR_ID` | Public | RIF/tax id or empty |
| `PUBLIC_LEGAL_OPERATOR_ADDRESS` | Public | Registered address or empty |
| `PUBLIC_LEGAL_OPERATOR_CITY` | Public | City/venue or empty |
| `PUBLIC_PLAY_BILLING_ENABLED` | Public | **`false`** for launch |
| `PUBLIC_PLAY_PACKAGE_NAME` | Public | `io.github.carloseur24.fenixreader` |
| `PUBLIC_PLAY_PRODUCT_LLAMA_MONTHLY` | Public | Product id, unused while the flag is false |
| `PUBLIC_PLAY_PRODUCT_FENIX_ANNUAL` | Public | Product id, unused while the flag is false |
| `AI_BASE_URL` | Server | Upstream OpenAI-compatible base URL |
| `AI_API_KEY` | Server | Provider secret; never `PUBLIC_*` |
| `AI_MODEL` | Server | Pinned upstream model id |
| `AI_MONTHLY_BUDGET_USD` | Server | Budget guard |
| `AI_REQUIRE_AUTH` | Server | `true` |
| `SUPABASE_URL` | Server | Production project URL (JWT verification/quota) |
| `SUPABASE_ANON_KEY` | Server | Production anon key |
| `PLAY_BILLING_ENABLED` | Server | Unset/false for launch |
| `PLAY_SERVICE_ACCOUNT_JSON` | Server | Only when Play Billing is deliberately enabled |
| `PLAY_RTDN_TOPIC`, `PLAY_RTDN_AUDIENCE` | Server | Only with Play Billing |
| `PLAY_ALLOWED_ORIGINS` | Server | `https://fenix-reader.sonderbox.cloud` |

Checks:

- [ ] `PUBLIC_SUPABASE_ANON_KEY` accepts the current publishable key
      (`sb_publishable_...`) or the legacy anon key. It is public and every
      reachable table is RLS-protected. Never put a secret/service-role key
      there.
- [ ] Every public payment link is an absolute `https://` URL and opens signed
      out with the exact amount and currency.
- [ ] No `PUBLIC_*` value contains a service key, Play JSON or payment password.
- [ ] A production build with both `PUBLIC_SUPABASE_*` values unset still renders
      the local reader; the live build has both set.

## 4. Manual payment channels

| # | Step | Evidence |
|---|---|---|
| 4.1 | Create the two Tropipay pay links (Llama US$15/one month, Fénix US$150/one year) with automatic recurrence disabled. | Link preview showing amount and one-time payment. |
| 4.2 | Confirm Binance Pay, Zinli, PayPal and Zelle/US account details; paste them into Netlify. | Method-by-method check in an incognito window and on a phone. |
| 4.3 | Confirm support Telegram/WhatsApp/email are monitored and can see payment receipts. | Operator confirmation and a test message. |
| 4.4 | Write the receipt/refund/tax macro and the approval runbook in [`billing.md`](./billing.md). Do not invent a tax rate or refund window. | Macro stored in the support tool; runbook reviewed by the operator. |
| 4.5 | Create one test `payment_requests` row with a real signed-in test account, approve it, and confirm the subscription row and the app badge. Do not use a real customer payment for the test. | Row ids and `subscriptions` row before/after; screenshot of the badge. |
| 4.6 | Reject a second test request and confirm access is unchanged. | `payment_requests.status = rejected`; `subscriptions` unchanged. |

## 5. Legal pages and support

| # | Step | Evidence |
|---|---|---|
| 5.1 | Set the four `PUBLIC_LEGAL_OPERATOR_*` values. Rebuild. Confirm no `[OPERATOR:` token is visible on `/privacy` or `/terms`. | Screenshot of both pages after build. |
| 5.2 | Confirm `/privacy`, `/terms` and `/support` return 200 without login and are reachable in the TWA. | `curl -I` and Android app screenshot. |
| 5.3 | Confirm canonical URLs use `PUBLIC_SITE_URL` (`https://fenix-reader.sonderbox.cloud/privacy`, `/terms`, `/support`). | Page source or `curl`. |
| 5.4 | Confirm the footer links on `/` and `/es/`, the sign-in privacy link and the billing-sheet links resolve. | Link check on both locales. |
| 5.5 | Record counsel review status. If it is still pending, keep that wording on the pages and in the release note. | Release note. |
| 5.6 | Confirm the support page describes the real deletion path: account menu → **Delete account** → confirm; email fallback. | Screenshot of the menu and the support text. |
| 5.7 | Confirm the local export path: `/library` → **Browser storage** → **Export notes & bookmarks** downloads one Markdown file. | Downloaded file opened and checked. |
| 5.8 | Confirm the manual-plan cancellation wording: Manage subscription says one-time payment / no automatic renewal; access ends at the period end and local data stays. | Sheet screenshot. |

## 6. Domain, PWA and TWA

| # | Step | Evidence |
|---|---|---|
| 6.1 | Point the custom domain at Netlify and confirm HTTPS plus the security headers from `public/_headers`. | `curl -I` showing CSP, `X-Frame-Options`, `Permissions-Policy: payment=(self)`. |
| 6.2 | Confirm `public/manifest.webmanifest` uses the production `start_url` and the install prompt still works. | Chrome Application panel. |
| 6.3 | Build/re-sign the TWA with the production origin and the Play signing certificate. Confirm `assetlinks.json` matches the certificate. | `https://fenix-reader.sonderbox.cloud/.well-known/assetlinks.json` and Play Console. |
| 6.4 | Confirm app mode hides every purchase surface: landing paid CTAs, usage-meter CTA, Manage subscription, billing sheet purchase UI and the studio upgrade link. Legal and support links stay visible. | Android app screenshots before/after sign-in. |
| 6.5 | Confirm `/library?upgrade=*` in app mode shows the link-free notice and strips the parameter. | Android app screenshot. |

Play Billing stays **off** for this cutover. If it is enabled later, the Play
Console products/base plans, service account, RTDN, server verification,
acknowledgement and policy review are a separate change.

## 7. Smoke checks

| # | Check | Expected | Evidence |
|---|---|---|---|
| 7.1 | Open `/` and `/es/` signed out | Landing renders, no console error, legal footer links resolve | Screenshot + console clean |
| 7.2 | Sign in with Google on production | Returns to the same path/query; header shows the account | Screen recording or note |
| 7.3 | Fresh account asks once | Brasa allowance shown; `get_entitlement` returns `brasa/free` | Meter screenshot |
| 7.4 | Submit a manual payment request | Row is `pending`; UI says review is manual; no Pro yet | Supabase row + screenshot |
| 7.5 | Operator approves the row | Trigger writes `subscriptions` with `provider = manual`, status `active`; app refreshes to Llama/Fénix | Before/after rows + badge |
| 7.6 | Operator rejects a different row | `subscriptions` unchanged; reader stays on the previous plan | Rows + badge |
| 7.7 | Reload after approval / expiry | Entitlement comes from `get_entitlement`; expired period falls back to Brasa without deleting local data | Badge + library intact |
| 7.8 | Open the TWA | No price CTA, no purchase link, no Manage subscription; `/privacy`, `/terms`, `/support` reachable | Android screenshots |
| 7.9 | Second account RLS probe | Account B cannot select account A's `profiles`, `subscriptions`, `usage_daily` or `payment_requests` | SQL editor result |

The full manual payment/approval, Play verification and adversarial probes
belong to `plans/plan-final-e2e-adversarial.md`; this checklist only records
configuration evidence.

## 8. Rollback

| Failure | Rollback |
|---|---|
| Bad web deploy | Netlify → Deploys → previous production deploy → **Publish deploy**. |
| Bad env value | Revert the variable in Netlify and redeploy the last good build. Do not edit the live bundle. |
| Payment approvals must stop | Remove dashboard access from the operator session and stop approving `payment_requests`. Existing approved entitlements keep working until their period ends. |
| Wrong approval | Set the subscription to `expired` with `current_period_end = now()` (see [`billing.md`](./billing.md)); do not delete the payment-request row. |
| Migration error | Stop; the runner's single transaction already rolled back. Restore the pre-migration backup (`docs/ops/migrations.md`) or the project's PITR point, fix the SQL, and re-run `npm run db:migrate`. There are no down migrations in the repo. |
| TWA regression | Halt the Play staged rollout and ship the previous AAB; the web rollback is independent. |

## 9. Known FINAL delta

`tests/e2e/security-headers.spec.ts` still expects
`Permissions-Policy: ... payment=()`, while the source now sets
`payment=(self)` for the Play Payment Request client. This is a **test-only
delta**: update the expectation in the FINAL verification phase. Do not edit
tests in this phase and do not weaken the header to satisfy the stale test.

## 10. FINAL functional evidence

The focused functional FINAL run is recorded in
[`docs/reference/final-verification.md`](../reference/final-verification.md):
`npm test` 806/806, `npx tsc --noEmit` clean, `npm run build` clean (8 pages,
PWA 129 precache entries), `npm run test:security` 113/113, `npm run
test:e2e:security` 8 passed/1 skipped (needs `SECURITY_DEV_URL`),
`security-headers` 5/5 after the `payment=(self)` expectation fix, and the new
`final-accounts-smoke` 4/4. The §9 test-only delta is closed in the working tree.

Still blocked and owned by this checklist:

- Live payment → approval → entitlement → rejection → refund, receipt and
  second-account RLS probe (§4, §7): needs production Supabase and a real
  payment.
- Physical Android device smoke and asset-link re-sign (§6): needs a device and
  a signed TWA.
- Exhaustive adversarial/property/fuzz gates: timeboxed out; not executed.
- Production Netlify/Supabase/payment/legal cutover (§1–§6): operational.

Residual risks: Play Billing stays `false`, legal pages still show counsel review
pending, and TWA/store submission is deferred with mobile.

## 11. Who approves payments

- **Primary operator:** the named release owner with Supabase dashboard access
  and access to the Tropipay/Binance/Zinli/PayPal/Zelle accounts.
- **Backup operator:** a second named person who can approve when the primary is
  unavailable. Both use individual accounts; no shared browser profile.
- **Rule:** only a `pending → approved` change grants access. Rejection never
  touches `subscriptions`. Every approval is matched to a receipt and the
  account email before it is saved.
- **Evidence:** the `payment_requests` table is the audit trail. Do not delete
  reviewed rows; correct a mistake by changing the subscription and leaving the
  request history intact.
