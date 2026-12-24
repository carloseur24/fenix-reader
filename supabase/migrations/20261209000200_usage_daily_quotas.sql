-- ============================================================================
-- Daily usage quotas: one row per user per UTC day, a server-side plan-limit
-- table and the security-definer RPCs the hosted AI gateway calls.
--
-- Apply with the Supabase CLI (`supabase db push`) or paste into the SQL
-- editor of the project. The migration runs once per environment.
--
-- Security model:
--   * RLS is enabled on `usage_daily`. A signed-in user can read only their own
--     rows. No client INSERT/UPDATE/DELETE grant exists: every write goes
--     through a security-definer RPC.
--   * `plan_limits` is the server-side catalog. It is unreadable by clients;
--     `consume_quota` and `get_usage_today` read it as the function owner.
--   * `consume_quota(p_kind)` derives the caller and the plan from the JWT. It
--     accepts only a quota kind: a client can never pass a plan, a limit or a
--     user id. The increment is a single INSERT ... ON CONFLICT so two
--     concurrent requests cannot both take the last unit.
--   * `refund_quota` and `record_usage_tokens` are server-side accounting for
--     the gateway. They also derive the caller from the JWT. A refund needs the
--     reservation id issued by `consume_quota`; the browser never receives that
--     id, so it cannot lift its own daily limit by calling the RPC.
--
-- Quota values mirror `src/lib/plans/catalog.ts` (FREE_LIMITS / PRO_LIMITS).
-- Phase 7 asserts the mirror; keeping the enforcement copy here means a stale
-- client bundle can never raise its own ceiling. `0` means unavailable;
-- NULL means no daily cap but the counter and tokens are still logged.
--
-- Accounting rule (documented in `netlify/functions/ai.ts`): one unit is
-- reserved before the upstream call. A call that produces no output tokens
-- (connect failure, upstream error before streaming, or a stop before the first
-- text) is refunded. Input tokens are still recorded, and a call that produced
-- output keeps its unit even if the stream later fails.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- plan_limits: the server-side catalog
-- ----------------------------------------------------------------------------

create table if not exists public.plan_limits (
  plan_id text primary key
    check (plan_id in ('brasa', 'llama', 'fenix')),
  chat_per_day integer
    check (chat_per_day is null or chat_per_day >= 0),
  quick_per_day integer
    check (quick_per_day is null or quick_per_day >= 0),
  translation_chapters_per_day integer
    check (translation_chapters_per_day is null or translation_chapters_per_day >= 0),
  updated_at timestamptz not null default now()
);

comment on table public.plan_limits is
  'Server-side daily limits per plan. Mirrors src/lib/plans/catalog.ts; clients cannot read or write it.';

alter table public.plan_limits enable row level security;
revoke all on table public.plan_limits from anon, authenticated;

insert into public.plan_limits (
  plan_id,
  chat_per_day,
  quick_per_day,
  translation_chapters_per_day
)
values
  ('brasa', 20, 30, 1),
  ('llama', 1000, 2000, 300),
  ('fenix', 1000, 2000, 300)
on conflict (plan_id) do nothing;

-- ----------------------------------------------------------------------------
-- usage_daily
-- ----------------------------------------------------------------------------

create table if not exists public.usage_daily (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null default ((now() at time zone 'utc')::date),
  chat_calls integer not null default 0 check (chat_calls >= 0),
  quick_calls integer not null default 0 check (quick_calls >= 0),
  translation_chapters integer not null default 0
    check (translation_chapters >= 0),
  tokens_in bigint not null default 0 check (tokens_in >= 0),
  tokens_out bigint not null default 0 check (tokens_out >= 0),
  primary key (user_id, day)
);

comment on table public.usage_daily is
  'Per-user UTC-day counters. Readable by its owner through RLS; written only by the security-definer quota RPCs.';

alter table public.usage_daily enable row level security;

revoke all on table public.usage_daily from anon, authenticated;
grant select on table public.usage_daily to authenticated;

drop policy if exists "usage_daily_select_own" on public.usage_daily;
create policy "usage_daily_select_own"
  on public.usage_daily
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- quota_reservations
-- ----------------------------------------------------------------------------

/**
 * One row per accepted quota reservation. `consume_quota` returns the id to the
 * gateway only; the browser never receives it. A refund is therefore bound to a
 * reservation the caller actually created, which stops a client from calling
 * `refund_quota` repeatedly to lift its own daily limit. The table has no
 * client grants at all.
 */
create table if not exists public.quota_reservations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  kind text not null check (kind in ('chat', 'quick', 'translate')),
  refunded boolean not null default false,
  created_at timestamptz not null default now()
);

comment on table public.quota_reservations is
  'Server-side reservation ids used to make quota refunds idempotent. Never exposed to the browser.';

alter table public.quota_reservations enable row level security;
revoke all on table public.quota_reservations from anon, authenticated;

-- ----------------------------------------------------------------------------
-- Shared helpers
-- ----------------------------------------------------------------------------

/**
 * The caller's effective plan id (always `brasa` when not Pro). `get_entitlement`
 * is the single authority for paid state; this wrapper only coalesces its plan
 * so a malformed row cannot leave the quota path without a limit row.
 */
create or replace function public.usage_plan_for_caller()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(public.get_entitlement() ->> 'plan', 'brasa');
$$;

comment on function public.usage_plan_for_caller() is
  'Effective plan id for the JWT caller, derived from get_entitlement().';

-- Internal helper: only the security-definer quota functions call it.
revoke all on function public.usage_plan_for_caller()
  from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- consume_quota
-- ----------------------------------------------------------------------------

/**
 * Reserve one unit of `p_kind` for the signed-in caller.
 *
 * Returns `{ allowed, remaining, limit, plan, resetsAt, used, kind,
 * reservationId }`. `remaining` and `limit` are null when the plan has no daily
 * cap. A limit of `0` denies without touching the row. `reservationId` is the
 * refund capability and must not be forwarded to the browser. The caller cannot
 * supply a plan, a limit or a user id.
 */
create or replace function public.consume_quota(p_kind text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  v_day date := (now() at time zone 'utc')::date;
  v_resets timestamptz := ((v_day + 1)::timestamp at time zone 'utc');
  v_plan text;
  v_chat_limit integer := 0;
  v_quick_limit integer := 0;
  v_translate_limit integer := 0;
  v_limit integer;
  v_column text;
  v_used integer;
  v_allowed boolean := false;
  v_reservation uuid;
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if p_kind is null or p_kind not in ('chat', 'quick', 'translate') then
    raise exception 'unknown quota kind' using errcode = '22023';
  end if;

  v_plan := public.usage_plan_for_caller();

  select chat_per_day, quick_per_day, translation_chapters_per_day
    into v_chat_limit, v_quick_limit, v_translate_limit
    from public.plan_limits
    where plan_id = v_plan;

  -- An unknown plan fails closed: no feature, no row created.
  if not found then
    v_chat_limit := 0;
    v_quick_limit := 0;
    v_translate_limit := 0;
  end if;

  v_column := case p_kind
    when 'chat' then 'chat_calls'
    when 'quick' then 'quick_calls'
    when 'translate' then 'translation_chapters'
  end;

  v_limit := case p_kind
    when 'chat' then v_chat_limit
    when 'quick' then v_quick_limit
    when 'translate' then v_translate_limit
  end;

  -- No feature on this plan. Still report the observed count.
  if v_limit = 0 then
    execute format(
      'select %1$I from public.usage_daily where user_id = $1 and day = $2',
      v_column
    )
      into v_used
      using uid, v_day;

    return jsonb_build_object(
      'allowed', false,
      'remaining', 0,
      'limit', 0,
      'plan', v_plan,
      'resetsAt', v_resets,
      'used', coalesce(v_used, 0),
      'kind', p_kind,
      'reservationId', null
    );
  end if;

  -- One atomic statement: the insert wins when the day has no row; otherwise
  -- the UPDATE's WHERE sees the row under a lock, so concurrent requests
  -- serialize and the last unit cannot be taken twice. A NULL limit means no
  -- cap and the WHERE is always true.
  execute format(
    'insert into public.usage_daily as u (user_id, day, %1$I)
     values ($1, $2, 1)
     on conflict (user_id, day) do update
       set %1$I = u.%1$I + 1
       where $3::integer is null or u.%1$I < $3
     returning u.%1$I',
    v_column
  )
    into v_used
    using uid, v_day, v_limit;

  if v_used is null then
    -- The WHERE rejected the increment: read the current count for the reply.
    execute format(
      'select %1$I from public.usage_daily where user_id = $1 and day = $2',
      v_column
    )
      into v_used
      using uid, v_day;

    v_used := coalesce(v_used, 0);
    v_allowed := false;
  else
    v_allowed := true;

    -- The id is returned to the gateway only. It is what makes a later refund
    -- idempotent and impossible to forge from the browser.
    insert into public.quota_reservations (user_id, day, kind)
    values (uid, v_day, p_kind)
    returning id into v_reservation;
  end if;

  return jsonb_build_object(
    'allowed', v_allowed,
    'remaining',
      case
        when v_limit is null then null
        else greatest(v_limit - v_used, 0)
      end,
    'limit', v_limit,
    'plan', v_plan,
    'resetsAt', v_resets,
    'used', v_used,
    'kind', p_kind,
    'reservationId', v_reservation
  );
end;
$$;

comment on function public.consume_quota(text) is
  'Atomically reserves one daily quota unit for the JWT caller. The only accepted argument is a quota kind.';

revoke all on function public.consume_quota(text) from public, anon;
grant execute on function public.consume_quota(text) to authenticated;

-- ----------------------------------------------------------------------------
-- refund_quota
-- ----------------------------------------------------------------------------

/**
 * Release one reservation when a call produced no output.
 *
 * The reservation id is the capability: it is returned by `consume_quota` to
 * the gateway and never reaches the browser. A client can only refund its own
 * reservations, which nets to zero; it cannot refund a gateway reservation it
 * does not know. The same id is marked refunded, so a retry is a no-op and the
 * counter never drops below zero.
 */
create or replace function public.refund_quota(p_reservation uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  reservation public.quota_reservations%rowtype;
  v_column text;
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if p_reservation is null then
    return;
  end if;

  select * into reservation
    from public.quota_reservations
    where id = p_reservation
      and user_id = uid
      and refunded = false
    for update;

  if not found then
    return;
  end if;

  update public.quota_reservations
    set refunded = true
    where id = reservation.id;

  v_column := case reservation.kind
    when 'chat' then 'chat_calls'
    when 'quick' then 'quick_calls'
    when 'translate' then 'translation_chapters'
  end;

  execute format(
    'update public.usage_daily
       set %1$I = greatest(%1$I - 1, 0)
       where user_id = $1 and day = $2',
    v_column
  )
    using uid, reservation.day;
end;
$$;

comment on function public.refund_quota(uuid) is
  'Refunds one reservation id owned by the JWT caller, at most once. Never inserts a row.';

revoke all on function public.refund_quota(uuid) from public, anon;
grant execute on function public.refund_quota(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- record_usage_tokens
-- ----------------------------------------------------------------------------

/**
 * Add the settled token counts to the reservation's day row. Token counts
 * never decide the daily call allowance; they keep the fair-use record even
 * when a call was refunded. The reservation id keeps a call that spans UTC
 * midnight on the day it was counted, and the id is still the capability, so a
 * client can only record tokens against its own reservations.
 */
create or replace function public.record_usage_tokens(
  p_reservation uuid,
  p_tokens_in integer,
  p_tokens_out integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  reservation public.quota_reservations%rowtype;
  v_in integer := greatest(0, coalesce(p_tokens_in, 0));
  v_out integer := greatest(0, coalesce(p_tokens_out, 0));
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if p_reservation is null then
    return;
  end if;

  if v_in = 0 and v_out = 0 then
    return;
  end if;

  select * into reservation
    from public.quota_reservations
    where id = p_reservation and user_id = uid;

  if not found then
    return;
  end if;

  insert into public.usage_daily (user_id, day, tokens_in, tokens_out)
  values (uid, reservation.day, v_in, v_out)
  on conflict (user_id, day) do update
    set tokens_in = public.usage_daily.tokens_in + excluded.tokens_in,
        tokens_out = public.usage_daily.tokens_out + excluded.tokens_out;
end;
$$;

comment on function public.record_usage_tokens(uuid, integer, integer) is
  'Adds settled token counts to the JWT caller''s reservation day. Tokens never affect the call allowance.';

revoke all on function public.record_usage_tokens(uuid, integer, integer)
  from public, anon;
grant execute on function public.record_usage_tokens(uuid, integer, integer)
  to authenticated;

-- ----------------------------------------------------------------------------
-- get_usage_today
-- ----------------------------------------------------------------------------

/**
 * The caller's today snapshot for the usage meter:
 *   { plan, limits: { chat, quick, translate }, usage: { chat, quick,
 *     translate, tokensIn, tokensOut }, resetsAt }
 *
 * This is a read-only security-definer RPC because the meter needs the
 * server-side limits, not a client copy of the catalog. Direct reads of the
 * caller's row remain available through the RLS policy above.
 */
create or replace function public.get_usage_today()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  v_day date := (now() at time zone 'utc')::date;
  v_resets timestamptz := ((v_day + 1)::timestamp at time zone 'utc');
  v_plan text;
  v_chat_limit integer := 0;
  v_quick_limit integer := 0;
  v_translate_limit integer := 0;
  v_chat integer := 0;
  v_quick integer := 0;
  v_translate integer := 0;
  v_tokens_in bigint := 0;
  v_tokens_out bigint := 0;
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  v_plan := public.usage_plan_for_caller();

  select chat_per_day, quick_per_day, translation_chapters_per_day
    into v_chat_limit, v_quick_limit, v_translate_limit
    from public.plan_limits
    where plan_id = v_plan;

  if not found then
    v_chat_limit := 0;
    v_quick_limit := 0;
    v_translate_limit := 0;
  end if;

  select chat_calls, quick_calls, translation_chapters, tokens_in, tokens_out
    into v_chat, v_quick, v_translate, v_tokens_in, v_tokens_out
    from public.usage_daily
    where user_id = uid and day = v_day;

  if not found then
    v_chat := 0;
    v_quick := 0;
    v_translate := 0;
    v_tokens_in := 0;
    v_tokens_out := 0;
  end if;

  return jsonb_build_object(
    'plan', v_plan,
    'limits', jsonb_build_object(
      'chat', v_chat_limit,
      'quick', v_quick_limit,
      'translate', v_translate_limit
    ),
    'usage', jsonb_build_object(
      'chat', v_chat,
      'quick', v_quick,
      'translate', v_translate,
      'tokensIn', v_tokens_in,
      'tokensOut', v_tokens_out
    ),
    'resetsAt', v_resets
  );
end;
$$;

comment on function public.get_usage_today() is
  'Returns the JWT caller''s effective plan, server-side limits, today''s counters and the next UTC reset.';

revoke all on function public.get_usage_today() from public, anon;
grant execute on function public.get_usage_today() to authenticated;
