-- ============================================================================
-- Manual/P2P payment requests: a reader claims a transfer, an operator approves
-- it in the Supabase dashboard, and a trigger writes the same subscriptions row
-- the rest of the app already trusts.
--
-- Apply with the Supabase CLI (`supabase db push`) or paste into the SQL
-- editor of the project. The migration runs once per environment.
--
-- Security model:
--   * RLS is enabled on `payment_requests`.
--   * A signed-in reader may INSERT only `plan_id`, `method`, `reference` and
--     `note`. `user_id` defaults to `auth.uid()` and `status` defaults to
--     `pending`; neither is in the insert grant, so a client cannot choose an
--     owner or approve itself.
--   * A reader may SELECT only their own rows. There is no UPDATE/DELETE grant.
--   * Approval/rejection happens with the dashboard's service role, which
--     bypasses RLS. `payment_requests_apply_approval` is security definer so
--     the dashboard edit can upsert `subscriptions` without a browser key.
--   * Rejection never touches `subscriptions`: access is unchanged.
--   * A manual grant is a one-time payment: `cancel_at_period_end = false` and
--     `provider = 'manual'`. No auto-renew flag is set anywhere.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- payment_requests
-- ----------------------------------------------------------------------------

create table if not exists public.payment_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid()
    references auth.users (id) on delete cascade,
  plan_id text not null
    check (plan_id in ('llama', 'fenix')),
  method text not null
    check (method in ('tropipay', 'binance', 'zinli', 'paypal', 'zelle')),
  reference text not null
    check (char_length(reference) between 2 and 200),
  note text
    check (note is null or char_length(note) <= 1000),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  reviewed_at timestamptz
);

comment on table public.payment_requests is
  'Manual/P2P payment claims. A reader inserts a pending claim; the operator approves or rejects it in the Supabase dashboard. Approval upserts subscriptions with provider manual.';

comment on column public.payment_requests.reference is
  'Transaction id, confirmation number or other proof the operator can match to the received transfer.';

alter table public.payment_requests enable row level security;

revoke all on table public.payment_requests from anon, authenticated;
grant select on table public.payment_requests to authenticated;
-- Column-level INSERT: no user_id, status, timestamps or review fields.
grant insert (plan_id, method, reference, note)
  on table public.payment_requests to authenticated;

drop policy if exists "payment_requests_select_own" on public.payment_requests;
create policy "payment_requests_select_own"
  on public.payment_requests
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "payment_requests_insert_own" on public.payment_requests;
create policy "payment_requests_insert_own"
  on public.payment_requests
  for insert
  to authenticated
  with check (
    (select auth.uid()) = user_id
    and status = 'pending'
  );

-- The operator's dashboard query is "oldest pending first"; the reader's menu
-- query is "my latest first".
create index if not exists payment_requests_user_created_idx
  on public.payment_requests (user_id, created_at desc);

create index if not exists payment_requests_pending_idx
  on public.payment_requests (created_at)
  where status = 'pending';

create or replace function public.payment_requests_touch_updated_at()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.updated_at = now();

  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    new.reviewed_at = now();
  end if;

  return new;
end;
$$;

comment on function public.payment_requests_touch_updated_at() is
  'Server-owned updated_at/reviewed_at for payment_requests; a client cannot send either timestamp.';

revoke all on function public.payment_requests_touch_updated_at()
  from public, anon, authenticated;

drop trigger if exists payment_requests_touch_updated_at
  on public.payment_requests;
create trigger payment_requests_touch_updated_at
  before update on public.payment_requests
  for each row
  execute function public.payment_requests_touch_updated_at();

-- ----------------------------------------------------------------------------
-- Approval → subscriptions
-- ----------------------------------------------------------------------------

/**
 * Apply an approved manual payment.
 *
 * Only a `pending → approved` transition (or an approved row inserted by the
 * operator) grants access; a rejected row is ignored. The same plan renews
 * from the current manual period end when it is still open, so a reader who
 * pays early does not lose the remaining days. A different plan starts a fresh
 * period. `provider_subscription_id` is derived from the request id, making a
 * repeated trigger on the same request harmless.
 */
create or replace function public.payment_requests_apply_approval()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  period interval;
  period_end timestamptz;
  existing public.subscriptions%rowtype;
begin
  if new.status <> 'approved' then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if old.status = 'approved' then
      return new;
    end if;
    if old.status <> 'pending' then
      return new;
    end if;
  end if;

  period := case new.plan_id
    when 'llama' then interval '1 month'
    else interval '1 year'
  end;

  select * into existing
  from public.subscriptions
  where user_id = new.user_id;

  if found
     and existing.provider = 'manual'
     and existing.plan_id = new.plan_id
     and existing.current_period_end is not null
     and existing.current_period_end > now()
  then
    period_end := existing.current_period_end + period;
  else
    period_end := now() + period;
  end if;

  insert into public.subscriptions (
    user_id,
    plan_id,
    status,
    provider,
    provider_customer_id,
    provider_subscription_id,
    current_period_end,
    cancel_at_period_end,
    updated_at
  )
  values (
    new.user_id,
    new.plan_id,
    'active',
    'manual',
    null,
    'payment_request:' || new.id::text,
    period_end,
    false,
    now()
  )
  on conflict (user_id) do update set
    plan_id = excluded.plan_id,
    status = 'active',
    provider = 'manual',
    provider_customer_id = null,
    provider_subscription_id = excluded.provider_subscription_id,
    current_period_end = excluded.current_period_end,
    cancel_at_period_end = false,
    updated_at = now();

  return new;
end;
$$;

comment on function public.payment_requests_apply_approval() is
  'On pending→approved, upserts an active manual subscription for one month (llama) or one year (fenix). Rejection never touches access.';

revoke all on function public.payment_requests_apply_approval()
  from public, anon, authenticated;

drop trigger if exists payment_requests_apply_approval
  on public.payment_requests;
create trigger payment_requests_apply_approval
  after insert or update of status on public.payment_requests
  for each row
  execute function public.payment_requests_apply_approval();

-- ----------------------------------------------------------------------------
-- Operator runbook (dashboard)
-- ----------------------------------------------------------------------------
--
-- 1. Open Table Editor → payment_requests, filter status = pending.
-- 2. Match the reference against the Tropipay/Binance/Zinli/PayPal/Zelle
--    receipt and the account email.
-- 3. Set status = approved. The trigger writes/extends subscriptions with
--    provider = manual and a fixed month/year period. Do not edit
--    subscriptions by hand unless recovering from an incident.
-- 4. Set status = rejected when the payment cannot be matched. Access is not
--    changed; reply to the reader with the support address.
-- 5. Never paste a service-role key into the browser or a PUBLIC_* variable.
