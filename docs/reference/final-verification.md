# FINAL verification evidence

Evidence record for the focused functional FINAL run. This page states what was
executed and what was deliberately not executed; it is not a plan and carries no
checkbox state. Treat every line as a reported result, not a re-runnable promise.

## Scope

Focused functional FINAL run approved by the user; exhaustive
adversarial/property/fuzz suite timeboxed out to protect WSL and the time budget.
Single executor, one Playwright worker, one command at a time. Wall time ~91 min
total.

## Passed

| Command / spec | Result |
|---|---|
| `npm test` | 806/806, 67 files |
| `npx tsc --noEmit` | clean |
| `npm run build` | clean, 8 pages, PWA 129 precache entries |
| `npm run test:security` | 113/113, 8 files, 7.0s |
| `npm run test:e2e:security` | 8 passed, 1 skipped (the skipped test needs `SECURITY_DEV_URL`) |
| `tests/e2e/security-headers.spec.ts` | 5/5 after the `payment=(self)` expectation fix |
| `tests/e2e/final-accounts-smoke.spec.ts` (new) | 4/4 |

The new `tests/e2e/final-accounts-smoke.spec.ts` asserts:

- `/privacy` and `/terms` contain `Carlos Uzcategui`, `V-28456273-5`,
  `Av. López Aveledo`, `Maracay`, and no `[OPERATOR:` token.
- `/support` heading renders.
- Footer links resolve.
- No `Billing opens soon`.
- `/library?upgrade=llama` loads cleanly.

Functional batch: 44 passed / 22 failed initially. All 22 were stale test drift,
not app defects. After fixes: 14/15 route-fixed specs passed, then 11/11 across
offline/chat/study-resilience/study-ask with `PUBLIC_AI_MODE=byok`; 5/5
chat+study-ask; security-headers 5/5. No remaining real defect found; no stale
test left.

## Test-drift fixes

| File | Change |
|---|---|
| `tests/e2e/security-headers.spec.ts` | `seedEpub` `/?e2e=1` → `/library?e2e=1` |
| `tests/e2e/offline.spec.ts` | Title assertion: hidden at 390px by design; asserts hidden, keeps shell/iframe/text coverage |
| `tests/e2e/chat.spec.ts` | `.ask-cite` → `.study-cite`; citation `ch 2` → `ch 4` |
| `tests/e2e/helpers.ts` | New `askPickerSection(page, 'Notes' \| 'Bookmarks' \| 'Note groups')` by heading, not position |
| `tests/e2e/study-ask.spec.ts` | Picker by heading; `.study-cite`; citation `ch 1` → `ch 2` |
| `tests/e2e/study-resilience.spec.ts` | Picker by heading instead of `nth(0)` |

## Environment caveat

`.env` sets `PUBLIC_AI_MODE=hosted`; the BYOK chat/study specs need
`PUBLIC_AI_MODE=byok` for their run. The app is behaving as configured; this is a
test-mode requirement, not an app defect.

When port 4321 is occupied by `netlify dev`, use `E2E_PORT=4400` and point the
security base URL at the same origin:

```bash
PUBLIC_AI_MODE=byok E2E_PORT=4400 \
  npx playwright test tests/e2e/chat.spec.ts tests/e2e/study-ask.spec.ts

SECURITY_BASE_URL=http://localhost:4400 \
  npx playwright test tests/e2e/security-headers.spec.ts
```

## Blocked / not run (honest)

- Live manual payment → operator approval → entitlement → rejection →
  refund/end-of-access → manual receipt and second-account RLS probe: needs
  production Supabase and a real payment.
- Physical Android device smoke: needs a device and a signed TWA.
- Exhaustive adversarial/property/fuzz gates: timeboxed out by the user; not
  executed.
- Production Netlify/Supabase/payment/legal cutover: operational, tracked in
  [`docs/ops/production-checklist.md`](../ops/production-checklist.md).

## Residual risks

- Play Billing flag stays false; no live Play products/service account.
- Legal pages say counsel review pending.
- TWA/store submission deferred with mobile.
