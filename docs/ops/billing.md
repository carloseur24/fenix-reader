# Billing operator runbook: manual payments

How the operator approves a manual payment for Llama ($15/month) or Fénix
($150/year). This is the human step that turns a payment into access. There is
no merchant of record, no card data, no automatic charge and no auto-renewal.

Related docs:

- [`billing-setup.md`](./billing-setup.md) — credentials, links and env matrix.
- [`production-checklist.md`](./production-checklist.md) — cutover and evidence.
- [`payments-venezuela.md`](./payments-venezuela.md) — payment decision log.

## The flow in one page

1. The signed-in reader picks Llama or Fénix in the upgrade sheet.
2. They pay through the configured method (Tropipay link, Binance Pay, Zinli,
   PayPal, Zelle/US account) and submit the reference in the app.
3. The app inserts a `payment_requests` row with `status = pending`. It does
   **not** grant Pro.
4. The operator matches the reference and amount to the received payment and
   the reader's account email.
5. The operator sets `status = approved`. The
   `payment_requests_apply_approval` trigger writes or extends the
   `subscriptions` row with `provider = manual`, status `active`, and one month
   (Llama) or one year (Fénix) from now.
6. The reader refreshes the app and sees the new plan. A rejection changes
   nothing and leaves the reader on their previous plan.

Approval is `pending → approved`. Approving an already-approved row is a no-op;
rejected rows are ignored. A second payment for the same open plan extends the
current period instead of discarding the remaining days. A different plan starts
a fresh period.

## 1. Review the queue

Supabase → Table Editor → `payment_requests`, filter `status = pending`, oldest
first. The same query in SQL:

```sql
select id, created_at, user_id, plan_id, method, reference, note
from public.payment_requests
where status = 'pending'
order by created_at asc;
```

Use the reader's account email from Authentication → Users when it is needed to
match a receipt. Do not paste the email into a public channel.

## 2. Verify before approving

| Check | What to do |
|---|---|
| **Amount** | Llama must be US$15 for one month; Fénix must be US$150 for one year. A different amount (fees deducted, wrong plan, partial transfer) is not approvable as-is; ask support first. |
| **Method** | The row's `method` must match the account that received the money. A Tropipay claim is not a Binance Pay receipt. |
| **Reference** | The submitted reference must appear in the provider's receipt/transaction history. A screenshot is supporting evidence, not a substitute for the provider record. |
| **Account** | The receipt should identify the payer; the claim should come from the signed-in account that will receive access. If they differ, ask before approving. |
| **Duplicate** | Check recent `payment_requests` for the same user, plan and reference. One payment buys one period. |
| **Sanctions/fraud red flag** | Stop and escalate on a stolen instrument, a third-party card, a request to send money elsewhere, or pressure to approve before verification. Never ask for card numbers, CVV/CVC, bank passwords, one-time codes or wallet keys. |

## 3. Approve

In the Supabase table editor, set the row's `status` to `approved` and save. The
`updated_at`/`reviewed_at` fields are server-owned; do not type them. SQL
equivalent:

```sql
update public.payment_requests
set status = 'approved'
where id = '<request-uuid>' and status = 'pending';
```

Then confirm:

```sql
select user_id, plan_id, status, provider, current_period_end, cancel_at_period_end
from public.subscriptions
where user_id = '<user-uuid>';
```

Expected: `provider = manual`, `status = active`, `cancel_at_period_end = false`,
and `current_period_end` one month or one year ahead. The trigger derives
`provider_subscription_id` from the request id, so a retry is harmless.

Reply to the reader with the support address and the receipt template below.
Do not grant Pro by editing `subscriptions` by hand except when recovering from
a documented incident.

## 4. Reject

Set `status = rejected` when the payment cannot be matched, the amount is wrong,
or the request is a duplicate. Rejection **never** touches `subscriptions`: the
reader keeps whatever access they already had. Reply with the reason in plain
language and the next step (send the correct amount, send the receipt, contact
the provider).

```sql
update public.payment_requests
set status = 'rejected'
where id = '<request-uuid>' and status = 'pending';
```

## 5. Receipt template

No tax rate is invented here. Send this as a support reply; attach the provider
receipt only if it contains no sensitive data.

```text
Subject: fenixReader payment received — <Llama|Fénix>

Hi <name>,

We matched your <method> payment of US$<amount> (reference <reference>)
to the fenixReader account <account email>.

Plan: <Llama|Fénix>
Access period: <start date> to <end date>
Payment type: one-time manual payment

This payment does not renew automatically. A new month or year is a new
manual payment and a new review.

This message is a payment receipt, not a tax invoice. For a tax document,
a refund or a correction, reply to this message or write to
carloseur24.fenixreader@gmail.com.
```

## 6. Refunds and ending access

Refunds are handled individually through support; the product does not promise a
refund window. The provider refund and the access change are two separate steps:

1. Refund through the provider that received the money (Tropipay, Binance,
   Zinli, PayPal, Zelle/bank). Keep the provider confirmation.
2. End access in Supabase only when the refund is confirmed:

```sql
update public.subscriptions
set status = 'expired', current_period_end = now()
where user_id = '<user-uuid>';
```

`get_entitlement` then reports `expired` and does not grant Pro. The app keeps
the reader's local books, notes and highlights. Do not delete the
`payment_requests` row; it is the audit trail for the refund.

If a refund is disputed, leave the subscription unchanged until the provider
resolves it, and record the case in the private ops log.

## 7. Renewals

There is no automatic renewal and no stored payment method. The reader pays
again and submits a new request; the trigger extends the current manual period
when the same plan is still open. A reminder is a support courtesy, not an
automated dunning process: contact the reader before `current_period_end` if the
operator chooses to run reminders. Do not promise a reminder SLA.

## 8. Taxes and records

The operator is responsible for the sale, applicable taxes and receipts. Consult
a Venezuelan accountant for IVA/IGTF, invoicing and record-keeping obligations;
this runbook does not set a rate or a retention period. Keep payment-request
rows, provider receipts and support threads according to the privacy policy and
the accountant's instructions. Do not copy card data into any of them.

## 9. Account deletion and disputes

- **Deletion:** the reader uses the account menu → **Delete account** →
  confirm, or emails support. That records a deletion request; the operator
  completes it out of band. Local books and notes stay on the reader's device.
- **Payment dispute:** keep the request and subscription rows, collect the
  provider evidence and reply through support. Do not discuss another reader's
  data.
- **Chargeback/fraud:** stop approving new requests for the account, preserve
  evidence and follow the provider's dispute process.

## 10. Google Play Billing (only when enabled)

Play Billing is **off** at launch. Do not enable it by changing a client flag
alone. It requires Play Console products/base plans, a service account, RTDN,
server purchase-token verification and acknowledgement, and a policy/listing
review. When it is enabled, Google is the merchant of record for that
transaction and the server verification path grants the same Supabase
entitlement. Do not manually approve a Play purchase from the
`payment_requests` queue; use the Play order id and the server records. Refunds
and receipts for Play purchases follow Google Play, not this manual template.
