# fenixReader — pending items

Last updated: 2026-12-25

Production: <https://fenix-reader.sonderbox.cloud/> · latest deploy `6b2ee65738ca008041364971`.

This file is the working backlog to continue later. Reference docs: [production checklist](docs/ops/production-checklist.md), [billing](docs/ops/billing.md), [migrations](docs/ops/migrations.md), [billing setup](docs/ops/billing-setup.md), [final verification](docs/reference/final-verification.md), [FINAL E2E/adversarial plan](plans/plan-final-e2e-adversarial.md), [compact compare toolbar plan](plans/compact-compare-toolbar.md).

## Already live / done (context, not checkboxes)

- Landing, `/library`, `/privacy`, `/terms`, `/support` return 200; legal operator identity live; Supabase auth bundle configured; hosted AI `/api/ai` returns typed 401/403; security headers `payment=(self)`; PWA manifest `/library`; WhatsApp support `wa.me/584124675911`; Binance Pay and Zinli set.
- Functional FINAL: 806/806 unit, tsc clean, build clean, security 113/113, security E2E 8 passed/1 skipped, headers 5/5, accounts/legal smoke 4/4, functional E2E green after fixing stale drift.

## 1. Missing payment/support env — needs values

- [ ] Add `PUBLIC_PAYMENT_TROPIPAY_MONTHLY_URL` — US$15 one-time pay link.
- [ ] Add `PUBLIC_PAYMENT_TROPIPAY_ANNUAL_URL` — US$150 one-time pay link.
- [ ] Add `PUBLIC_PAYMENT_ZELLE_HANDLE` — Zelle email or US phone.
- [ ] Add `PUBLIC_SUPPORT_TELEGRAM_URL` — full `https://t.me/...` (finanzosagent has no Telegram).
- [ ] Fix `PUBLIC_PAYMENT_PAYPAL_URL` — currently `carloseur24@gmail.com` (an email, not a URL); replace with a valid https PayPal link or intentionally leave empty/support-only.
- [ ] Decide Kunfupay mapping: the finanzosagent link is a $27 “Sistema Cierre Diario” checkout, not a fenix-reader plan, and there is no Kunfupay method. To use it: create fenix-reader Kunfupay links for $15/$150 and add a Kunfupay method (code + DB migration); otherwise keep unmapped.
- [ ] After values are set: add to `.env` and Netlify (Production), rebuild, deploy, verify live `/library?upgrade=llama` methods and `/support`.

Notes: Binance Pay, Zinli (`carloseur24@hotmail.com`) and WhatsApp are set; legacy `PUBLIC_SUPPORT_TELEGRAM` / `PUBLIC_SUPPORT_WHATSAPP` phone-like lines are ignored. Optional `PUBLIC_AI_PROVIDER_LABEL` and `PUBLIC_AI_MODEL` are left empty by choice; hosted AI mode/server keys are set.

## 2. Live payment → approval → RLS gate (FINAL)

- [ ] Use two accounts A/B; test with live Binance Pay or Zinli.
- [ ] Submit payment request → `pending`, no Pro.
- [ ] Operator approve → `subscriptions` `provider=manual`, one month/year, `cancel_at_period_end=false`/no auto-renew; badge/Pro unlock after refresh.
- [ ] Reject second request → access unchanged.
- [ ] Refund/end access: `status='expired', current_period_end=now()`; fallback to Brasa, local data intact; send manual receipt.
- [ ] RLS probe: account B cannot select A's `profiles`, `subscriptions`, `usage_daily`, `payment_requests`; anon cannot write entitlements/usage. Include the SQL below and the anon block from the process:

  ```sql
  begin;
  set local role authenticated;
  set local request.jwt.claims = '{"sub":"<B-user-id>","role":"authenticated"}';
  -- select probes against A's profiles, subscriptions, usage_daily, payment_requests
  rollback;
  ```

- [ ] Record evidence in `docs/ops/production-checklist.md` §7/§10 and `docs/reference/final-verification.md`.

## 3. Auth production smoke

- [ ] Google sign-in returns to same path/query; magic link returns; reload keeps session.
- [ ] Confirm Supabase URL Configuration + Google Cloud callback; magic-link template; rate limits.
- [ ] Delete-account request path.

## 4. Migration runner / backup evidence

- [ ] `SUPABASE_DB_URL` is a server secret and absent from `.env`; run locally: `npm run db:status`, then `npm run db:migrate` (takes verified backup to `backups/supabase/`, records ledger `supabase_migrations.schema_migrations`). Do not paste the URL.
- [ ] Record backup path/SHA and applied list; confirm RLS on all tables, grants, `payment_requests_apply_approval`/`payment_requests_touch_updated_at` security definer and not executable by anon/authenticated; set backup/PITR.

## 5. Legal

- [ ] Counsel review of `/privacy` and `/terms` (currently `Version 0.1 · counsel review pending`). Do not remove that wording until a real review is recorded.
- [ ] Optional Spanish legal translation (pages are English; Spanish landing links to English pages).
- [ ] Operator identity/address already live.

## 6. Android / TWA

- [ ] Replace `public/.well-known/assetlinks.json` placeholder `REPLACE_WITH_PLAY_APP_SIGNING_SHA256_FINGERPRINT`.
- [ ] Build/sign TWA with production origin/certificate; physical-device smoke (install, offline book, TTS caption, dictation, Google sign-in, share EPUB/PDF/MD, back, safe areas, rotation, purchase guard, legal links).
- [ ] Create `docs/android/device-smoke.md` with device/OS/Chrome evidence.
- [ ] Play Billing flag stays false. If ever enabled: Play Console products/base plans, service account, RTDN, server verification/ack, policy review, Data safety/legal update.

## 7. FINAL plan closeout

- [ ] Decide exhaustive adversarial/property/fuzz gates: explicitly waive the timeboxed-out pass or run it separately (multi-hour, WSL caution).
- [ ] Update `docs/reference/final-verification.md` and production checklist §10 with live/device evidence; tick FINAL plan gates that are evidenced.
- [ ] Update `docs/ops/production-checklist.md` §9 stale wording: the working tree already changed the header test to `payment=(self)`.
- [ ] Closeout: mark roadmap complete in `plans/README.md`; delete `plans/plan-final-e2e-adversarial.md` and `plans/md-to-epub-merge.md`; keep `plans/md-to-epub.md`/`plans/covers.md` historical; update `docs/reference/README.md`.
- [ ] Optional: full clean functional E2E batch with `PUBLIC_AI_MODE=byok` and a free port; targeted reruns are already green.

## 8. `plans/compact-compare-toolbar.md`

- [ ] Phase 12 closeout: confirm every phase report agrees with shipped files; delete the plan after the user confirms every surface looks right.
- [ ] Not listed in `plans/README.md`; decide whether to add it to the roadmap or close it.

## 9. Ops/security notes

- [ ] Netlify free plan forced **all scopes** and rejects marking `AI_API_KEY` secret via API; consider paid scoping or accept, and re-check no secret in `dist/`.
- [ ] Production checklist remaining evidence rows: §0.1 freeze commit SHA, §0.2 operator+backup names, §0.3 counsel, §0.4 no secret in PUBLIC, §1.4/1.5 RLS/function grants, §2 auth settings, §4.4 macros, §5.6/5.7/5.8 UI paths, §6.4/6.5 TWA guard, §7 smoke, §11 approver names.
- [ ] No commits/pushes have been made; working tree is uncommitted.

## 10. Deferred by scope

- [ ] Mobile app / Play Store charging.
- [ ] Live Play Billing (flag false).
- [ ] Exhaustive adversarial/property/fuzz (timeboxed out).
- [ ] Live payment/device gates above.
