-- 025_harden_sharing_grants.sql
--
-- Security hardening for the farm-sharing functions added in 024, per the
-- Supabase database linter:
--  * The three internal helpers only ever read the CURRENT user's own
--    farm_members rows (which farm_members RLS already permits), so they don't
--    need SECURITY DEFINER — switch them to SECURITY INVOKER to shrink the
--    definer surface and clear lints 0028/0029 for them.
--  * Lock every sharing function to signed-in users (revoke EXECUTE from the
--    anon role / PUBLIC). The owner/member RPCs stay SECURITY DEFINER because
--    they must read auth.users for email lookups; each self-checks auth.uid(),
--    and is now callable only by `authenticated`.
--  * Fix the pre-existing mutable search_path warning on enforce_comped_admin_only.

-- Internal helpers -> SECURITY INVOKER (bodies unchanged).
create or replace function public.current_farm_owner()
returns uuid language sql stable security invoker set search_path = public as $$
  select coalesce(
    (select owner_id from public.farm_members
      where member_id = auth.uid() and status = 'active' limit 1),
    auth.uid()
  );
$$;

create or replace function public.can_access_farm(row_owner uuid)
returns boolean language sql stable security invoker set search_path = public as $$
  select row_owner = auth.uid()
      or exists (
        select 1 from public.farm_members
        where member_id = auth.uid() and owner_id = row_owner and status = 'active'
      );
$$;

create or replace function public.set_farm_owner_id()
returns trigger language plpgsql security invoker set search_path = public as $$
begin
  if auth.uid() is not null then
    new.user_id := public.current_farm_owner();
  end if;
  return new;
end;
$$;

-- Lock down EXECUTE: signed-in users only (trigger fn: nobody needs direct call).
revoke execute on function public.set_farm_owner_id() from public;

revoke execute on function public.current_farm_owner() from public;
grant execute on function public.current_farm_owner() to authenticated;

revoke execute on function public.can_access_farm(uuid) from public;
grant execute on function public.can_access_farm(uuid) to authenticated;

revoke execute on function public.add_farm_helper(text) from public;
grant execute on function public.add_farm_helper(text) to authenticated;

revoke execute on function public.remove_farm_helper(uuid) from public;
grant execute on function public.remove_farm_helper(uuid) to authenticated;

revoke execute on function public.list_farm_helpers() from public;
grant execute on function public.list_farm_helpers() to authenticated;

revoke execute on function public.my_farm_links() from public;
grant execute on function public.my_farm_links() to authenticated;

revoke execute on function public.accept_farm_invite(uuid) from public;
grant execute on function public.accept_farm_invite(uuid) to authenticated;

-- Pre-existing: pin the comped-guard trigger function's search_path.
alter function public.enforce_comped_admin_only() set search_path = public;
