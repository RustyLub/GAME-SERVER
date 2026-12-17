
create or replace function public.clan_remove_member(
  p_actor_id uuid, p_clan_id uuid, p_target_user_id uuid
) returns void language plpgsql security definer set search_path = public as $$
declare actor_role text;
begin
  select role into actor_role from public.clan_members
    where clan_id = p_clan_id and user_id = p_actor_id;
  if actor_role is null or actor_role not in ('owner', 'deputy') then
    raise exception 'clan_permission_denied';
  end if;
  if p_target_user_id = p_actor_id then raise exception 'clan_cannot_remove_self'; end if;
  if actor_role = 'deputy' and exists (
    select 1 from public.clan_members where clan_id = p_clan_id and user_id = p_target_user_id and role <> 'member'
  ) then raise exception 'clan_permission_denied'; end if;
  delete from public.clan_members where clan_id = p_clan_id and user_id = p_target_user_id and role <> 'owner';
  if not found then raise exception 'clan_member_not_found'; end if;
end;
$$;
revoke all on function public.clan_remove_member(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.clan_remove_member(uuid,uuid,uuid) to service_role;
