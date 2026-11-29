-- 026_revoke_anon_sharing_rpcs.sql
--
-- Supabase grants EXECUTE to anon/authenticated explicitly on new public
-- functions, so the `revoke ... from public` in 025 didn't remove anon's
-- access to the sharing RPCs. Revoke anon directly (lint 0028).
--
-- The RPCs stay callable by `authenticated` on purpose (that is their whole
-- job) and remain SECURITY DEFINER because they read auth.users for email
-- lookups; each one self-checks auth.uid(). The resulting lint 0029
-- ("signed-in users can execute SECURITY DEFINER function") is therefore
-- expected and intentional for these five.

revoke execute on function public.add_farm_helper(text)     from anon;
revoke execute on function public.remove_farm_helper(uuid)  from anon;
revoke execute on function public.list_farm_helpers()       from anon;
revoke execute on function public.my_farm_links()           from anon;
revoke execute on function public.accept_farm_invite(uuid)  from anon;
