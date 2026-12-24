-- ============================================================================
-- Plan entitlement: one subscription row per user and the authoritative
-- `get_entitlement` RPC.
--
-- Apply with the Supabase CLI (`supabase db push`) or paste into the SQL
-- editor of the project. The migration runs once per environment.
--
-- Security model:
--   * RLS is enabled on `subscriptions`.
--   * A signed-in user can read only their own row. No client INSERT, UPDATE
--     or DELETE grant exists: checkout webhooks run with the service role,
--     never with the browser's anon key.
--   * `get_entitlement()` is security definer and derives the caller from the
--     JWT, never from a parameter. It is the only read the UI trusts.
--   * Plan ids, statuses and providers are constrained. Web (merchant of
--     record) and Play Billing share this table; `provider` records which
--     channel granted the plan, and the RPC returns it as `source`.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- subscriptions
-- ----------------------------------------------------------------------------

create table if not exists public.subscriptions (
  user_id uuid primary key references auth.users (id) on delete cascade,
  plan_id text not null
    check (plan_id in ('brasa', 'llama', 'fenix')),
  status text not null
    check (
      status in (
        'active',
        'trialing',
        'past_due',
        'canceled',
        'expired',
        'incomplete',
        'paused',
        'unpaid'
      )
    ),
  provider text not null
    check (provider in ('web', 'play', 'manual')),
  provider_customer_id text,
  provider_subscription_id text,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  updated_at timestamptz not null default now()
);

comment on table public.subscriptions is
  'Authoritative subscription state. Written by billing webhooks with the service role; read by the owner through get_entitlement().';

alter table public.subscriptions enable row level security;

revoke all on table public.subscriptions from anon, authenticated;
grant select on table public.subscriptions to authenticated;

drop policy if exists "subscriptions_select_own" on public.subscriptions;
create policy "subscriptions_select_own"
  on public.subscriptions
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

-- A provider subscription id belongs to exactly one row; the webhook upsert
-- can rely on this unique key later. NULL ids are exempt.
create unique index if not exists subscriptions_provider_subscription_id_key
  on public.subscriptions (provider, provider_subscription_id)
  where provider_subscription_id is not null;

-- Keep updated_at server-owned: a client cannot send its own timestamp.
create or replace function public.subscriptions_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

revoke all on function public.subscriptions_touch_updated_at()
  from public, anon, authenticated;

drop trigger if exists subscriptions_touch_updated_at on public.subscriptions;
create trigger subscriptions_touch_updated_at
  before update on public.subscriptions
  for each row
  execute function public.subscriptions_touch_updated_at();

-- ----------------------------------------------------------------------------
-- get_entitlement
-- ----------------------------------------------------------------------------

/**
 * The caller's entitlement, derived from JWT identity and the subscription
 * row. Returns Brasa when there is no row. Only `active` and `trialing` grant
 * Pro, and only while `current_period_end` is open (a NULL end means no fixed
 * period, e.g. a manual grant).
 *
 * `past_due` keeps its status for the account copy but never grants Pro:
 * Phase 5 falls back to the free quota and offers Manage subscription.
 * `canceled`/`expired` rows likewise stay readable but are not Pro.
 *
 * Returned keys are camelCase so the client can map the payload unchanged:
 *   { plan, pro, status, currentPeriodEnd, cancelAtPeriodEnd, source }
 */
create or replace function public.get_entitlement()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  sub public.subscriptions%rowtype;
  effective_plan text := 'brasa';
  effective_status text := 'free';
  pro boolean := false;
  period_end timestamptz := null;
  cancels boolean := false;
  source text := 'free';
begin
  if uid is null then
    return jsonb_build_object(
      'plan', 'brasa',
      'pro', false,
      'status', 'free',
      'currentPeriodEnd', null,
      'cancelAtPeriodEnd', false,
      'source', 'free'
    );
  end if;

  select * into sub
  from public.subscriptions
  where user_id = uid;

  if not found then
    return jsonb_build_object(
      'plan', 'brasa',
      'pro', false,
      'status', 'free',
      'currentPeriodEnd', null,
      'cancelAtPeriodEnd', false,
      'source', 'free'
    );
  end if;

  period_end := sub.current_period_end;
  cancels := sub.cancel_at_period_end;
  source := sub.provider;
  effective_status := sub.status;

  -- Active and trialing grant Pro only while the paid period is open. A row
  -- whose webhook never arrived stops granting access once the date passes.
  if sub.status in ('active', 'trialing')
     and (sub.current_period_end is null or sub.current_period_end > now())
  then
    effective_plan := sub.plan_id;
    pro := sub.plan_id <> 'brasa';
  elsif sub.status in ('active', 'trialing') then
    effective_status := 'expired';
  end if;

  return jsonb_build_object(
    'plan', case when pro then effective_plan else 'brasa' end,
    'pro', pro,
    'status', effective_status,
    'currentPeriodEnd', period_end,
    'cancelAtPeriodEnd', cancels,
    'source', source
  );
end;
$$;

comment on function public.get_entitlement() is
  'Returns the JWT caller''s effective plan, pro flag, status, period end, cancel flag and source. Security definer; never trusts a parameter.';

revoke all on function public.get_entitlement() from public, anon;
grant execute on function public.get_entitlement() to authenticated;
