-- ============================================================================
-- Accounts foundation: one profile per auth user and an account-deletion
-- request path.
--
-- Apply with the Supabase CLI (`supabase db push`) or paste into the SQL
-- editor of the project. The migration runs once per environment.
--
-- Security model:
--   * RLS is enabled on both tables.
--   * A signed-in user can read and update only their own profile.
--   * A signed-in user can read only their own deletion request. No client
--     INSERT/UPDATE/DELETE grant exists; the security-definer RPC records it.
--   * No service-role key is required by the browser, and none is granted here
--     beyond the project's normal server-side role.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- profiles
-- ----------------------------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  full_name text,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.profiles is
  'Public profile row for each auth.users row. Plan/entitlement lives elsewhere (Phase 2).';

-- Backfill users that already exist before the trigger is installed. This runs
-- as the migration owner, which bypasses RLS.
insert into public.profiles (id, email)
select id, email
from auth.users
on conflict (id) do nothing;

alter table public.profiles enable row level security;

revoke all on table public.profiles from anon, authenticated;
grant select on table public.profiles to authenticated;
-- Email is owned by auth.users. A user may edit only their display fields.
grant update (full_name, avatar_url) on table public.profiles to authenticated;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
  on public.profiles
  for select
  to authenticated
  using ((select auth.uid()) = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles
  for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- Keep updated_at server-owned: a client cannot send its own timestamp.
create or replace function public.profiles_touch_updated_at()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists profiles_touch_updated_at on public.profiles;
create trigger profiles_touch_updated_at
  before update on public.profiles
  for each row
  execute function public.profiles_touch_updated_at();

-- ----------------------------------------------------------------------------
-- New auth user → profile row
-- ----------------------------------------------------------------------------

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name, avatar_url)
  values (
    new.id,
    new.email,
    nullif(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'), ''),
    nullif(coalesce(new.raw_user_meta_data ->> 'avatar_url', new.raw_user_meta_data ->> 'picture'), '')
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

comment on function public.handle_new_user() is
  'Creates the public.profiles row for a new auth.users row.';

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row
  execute function public.handle_new_user();

-- The trigger function is not an RPC. It only needs to fire as the table owner.
revoke all on function public.handle_new_user() from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- account_deletion_requests
-- ----------------------------------------------------------------------------

create table if not exists public.account_deletion_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  email text,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'done')),
  requested_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.account_deletion_requests is
  'One deletion request per user. A client may read its own row; only the RPC writes.';

alter table public.account_deletion_requests enable row level security;

revoke all on table public.account_deletion_requests from anon, authenticated;
grant select on table public.account_deletion_requests to authenticated;

drop policy if exists "account_deletion_requests_select_own"
  on public.account_deletion_requests;
create policy "account_deletion_requests_select_own"
  on public.account_deletion_requests
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop trigger if exists account_deletion_requests_touch_updated_at
  on public.account_deletion_requests;
create trigger account_deletion_requests_touch_updated_at
  before update on public.account_deletion_requests
  for each row
  execute function public.profiles_touch_updated_at();

/**
 * Record the signed-in user's deletion request.
 *
 * The browser holds only the anon key, so it cannot delete an auth.users row.
 * This security-definer function takes the identity from the JWT, never from a
 * parameter, and is the only write path to the request table. The operator
 * completes the deletion out of band.
 */
create or replace function public.request_account_deletion()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  request_id uuid;
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  insert into public.account_deletion_requests (user_id, email)
  values (
    uid,
    (select email from public.profiles where id = uid)
  )
  on conflict (user_id) do update
    set email = excluded.email,
        status = 'pending',
        requested_at = now(),
        updated_at = now()
  returning id into request_id;

  return request_id;
end;
$$;

comment on function public.request_account_deletion() is
  'Creates or refreshes the caller''s account deletion request. Returns the row id.';

revoke all on function public.request_account_deletion() from public, anon;
grant execute on function public.request_account_deletion() to authenticated;
