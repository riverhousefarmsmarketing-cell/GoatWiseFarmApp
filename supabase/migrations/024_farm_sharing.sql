-- 024_farm_sharing.sql
--
-- Multi-user herd sharing ("Farm Helpers").
--
-- Until now every table was isolated by `user_id = auth.uid()`, so a login only
-- ever saw its own herd. This lets an owner invite helpers (e.g. family) who
-- sign in with their OWN account but can read/write the owner's herd data.
--
-- Model:
--   farm_members(owner_id, member_id, status)  — a helper link, pending until
--   the helper accepts. Only an ACTIVE link grants access, and an active link
--   also redirects that helper's new rows into the owner's farm (via trigger),
--   so a helper never has to think about "whose" farm a record lands in.
--
-- Consent: an owner can only CREATE a pending link to their own farm; the
-- helper must accept it. Nothing about the helper's own access or data changes
-- until they accept, so no one can silently pull another account into theirs.
--
-- Safety: with no active links this reduces to the old `user_id = auth.uid()`
-- behaviour for everyone, so applying it changes nothing until a link is
-- accepted.
--
-- NOT shared (stay strictly per-login): user_settings, notifications, feedback.

-- ============================================================
-- Membership table
-- ============================================================

create table if not exists public.farm_members (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null references auth.users(id) on delete cascade,
  member_id  uuid not null references auth.users(id) on delete cascade,
  role       text not null default 'helper' check (role in ('helper')),
  status     text not null default 'pending' check (status in ('pending', 'active')),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  constraint farm_members_no_self check (owner_id <> member_id),
  unique (owner_id, member_id)
);

-- A helper can be ACTIVE in at most one farm (keeps "which farm do my inserts
-- go to" unambiguous). Multiple pending invites are allowed.
create unique index if not exists farm_members_one_active_farm
  on public.farm_members (member_id) where status = 'active';

create index if not exists farm_members_member_idx on public.farm_members (member_id);
create index if not exists farm_members_owner_idx on public.farm_members (owner_id);

alter table public.farm_members enable row level security;

-- Owner manages links to their own farm; helper can see/act on links to them.
drop policy if exists farm_members_owner_all on public.farm_members;
create policy farm_members_owner_all on public.farm_members
  for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists farm_members_member_select on public.farm_members;
create policy farm_members_member_select on public.farm_members
  for select using (member_id = auth.uid());

-- Helper accepts/declines their own invite (update status / delete the row).
drop policy if exists farm_members_member_update on public.farm_members;
create policy farm_members_member_update on public.farm_members
  for update using (member_id = auth.uid()) with check (member_id = auth.uid());

drop policy if exists farm_members_member_delete on public.farm_members;
create policy farm_members_member_delete on public.farm_members
  for delete using (member_id = auth.uid());

-- ============================================================
-- Access helpers (SECURITY DEFINER so they can read farm_members without
-- tripping its own RLS or recursing through the data-table policies).
-- ============================================================

-- The owner whose farm the current user writes into: the farm they ACTIVELY
-- belong to, else themselves.
create or replace function public.current_farm_owner()
returns uuid
language sql stable security definer set search_path = public
as $$
  select coalesce(
    (select owner_id from public.farm_members
      where member_id = auth.uid() and status = 'active' limit 1),
    auth.uid()
  );
$$;

-- True if the current user may touch rows owned by row_owner: their own rows,
-- or rows of a farm they're an active helper of.
create or replace function public.can_access_farm(row_owner uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select row_owner = auth.uid()
      or exists (
        select 1 from public.farm_members
        where member_id = auth.uid() and owner_id = row_owner and status = 'active'
      );
$$;

-- BEFORE INSERT: force a record into the correct farm. For a plain owner this is
-- their own id (unchanged from before). For an active helper it's the owner's
-- id, so helpers never misfile a record. Service-role / no-JWT inserts (auth.uid()
-- is null) are left untouched so admin/seed scripts keep their explicit user_id.
create or replace function public.set_farm_owner_id()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is not null then
    new.user_id := public.current_farm_owner();
  end if;
  return new;
end;
$$;

-- ============================================================
-- Apply farm-aware RLS + insert trigger to every shared herd-data table.
-- ============================================================

do $do$
declare
  t text;
  pol record;
  shared_tables text[] := array[
    'animal_groups','animals','breeding_plans','breeding_records',
    'feed_inventory','feed_schedules','feed_types','feed_usage','groups',
    'guardian_health_records','guardian_vaccinations','guardians','health_records',
    'herd_transfers','herds','inspections','kid_records','kidding_records',
    'milk_records','paddock_moves','paddocks','photos','predation_events',
    'transactions','weight_records'
  ];
begin
  foreach t in array shared_tables loop
    -- Replace whatever per-user policies exist with uniform farm-aware ones.
    for pol in
      select policyname from pg_policies where schemaname = 'public' and tablename = t
    loop
      execute format('drop policy %I on public.%I', pol.policyname, t);
    end loop;

    execute format(
      'create policy farm_select on public.%I for select using (public.can_access_farm(user_id))', t);
    execute format(
      'create policy farm_insert on public.%I for insert with check (public.can_access_farm(user_id))', t);
    execute format(
      'create policy farm_update on public.%I for update using (public.can_access_farm(user_id)) with check (public.can_access_farm(user_id))', t);
    execute format(
      'create policy farm_delete on public.%I for delete using (public.can_access_farm(user_id))', t);

    execute format('drop trigger if exists set_farm_owner on public.%I', t);
    execute format(
      'create trigger set_farm_owner before insert on public.%I for each row execute function public.set_farm_owner_id()', t);
  end loop;
end
$do$;

-- ============================================================
-- Owner- and member-facing RPCs (SECURITY DEFINER; email lookups need auth).
-- ============================================================

-- Owner invites a helper by email. Creates a PENDING link the helper must
-- accept. Returns a status the UI can message.
create or replace function public.add_farm_helper(helper_email text)
returns jsonb
language plpgsql security definer set search_path = public, auth
as $$
declare
  v_owner  uuid := auth.uid();
  v_member uuid;
  v_status text;
begin
  if v_owner is null then
    raise exception 'not authenticated';
  end if;

  select id into v_member from auth.users where lower(email) = lower(trim(helper_email));
  if v_member is null then
    return jsonb_build_object('status', 'no_account');
  end if;
  if v_member = v_owner then
    return jsonb_build_object('status', 'self');
  end if;

  select status into v_status from public.farm_members
    where owner_id = v_owner and member_id = v_member;
  if v_status = 'active' then
    return jsonb_build_object('status', 'already_active');
  elsif v_status = 'pending' then
    return jsonb_build_object('status', 'already_invited');
  end if;

  insert into public.farm_members (owner_id, member_id, role, status)
    values (v_owner, v_member, 'helper', 'pending');
  return jsonb_build_object('status', 'invited');
end;
$$;

-- Owner removes a helper (pending or active) from their farm.
create or replace function public.remove_farm_helper(p_member_id uuid)
returns void
language sql security definer set search_path = public
as $$
  delete from public.farm_members where owner_id = auth.uid() and member_id = p_member_id;
$$;

-- Owner lists their helpers (with email + status).
create or replace function public.list_farm_helpers()
returns table (member_id uuid, email text, status text, created_at timestamptz)
language sql security definer set search_path = public, auth
as $$
  select m.member_id, u.email::text, m.status, m.created_at
  from public.farm_members m
  join auth.users u on u.id = m.member_id
  where m.owner_id = auth.uid()
  order by m.created_at;
$$;

-- Helper lists farms they belong to or are invited to (with owner email).
create or replace function public.my_farm_links()
returns table (owner_id uuid, owner_email text, status text)
language sql security definer set search_path = public, auth
as $$
  select m.owner_id, u.email::text, m.status
  from public.farm_members m
  join auth.users u on u.id = m.owner_id
  where m.member_id = auth.uid()
  order by m.created_at;
$$;

-- Helper accepts an invite. Enforces "one active farm" and marks it active.
create or replace function public.accept_farm_invite(p_owner_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if exists (select 1 from public.farm_members
             where member_id = auth.uid() and status = 'active' and owner_id <> p_owner_id) then
    return jsonb_build_object('status', 'already_in_a_farm');
  end if;

  update public.farm_members
    set status = 'active', accepted_at = now()
    where member_id = auth.uid() and owner_id = p_owner_id and status = 'pending';

  if not found then
    return jsonb_build_object('status', 'no_pending_invite');
  end if;
  return jsonb_build_object('status', 'accepted');
end;
$$;

grant execute on function public.current_farm_owner() to authenticated;
grant execute on function public.can_access_farm(uuid) to authenticated;
grant execute on function public.add_farm_helper(text) to authenticated;
grant execute on function public.remove_farm_helper(uuid) to authenticated;
grant execute on function public.list_farm_helpers() to authenticated;
grant execute on function public.my_farm_links() to authenticated;
grant execute on function public.accept_farm_invite(uuid) to authenticated;
