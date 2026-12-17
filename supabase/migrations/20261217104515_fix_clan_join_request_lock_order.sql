create or replace function public.clan_review_join_request(
  p_actor_id uuid, p_clan_id uuid, p_request_id uuid, p_action text
) returns void language plpgsql security definer set search_path = public as $$
declare actor_role text; request_row public.clan_join_requests%rowtype;
begin
  if p_action is null or p_action not in ('accept', 'reject') then raise exception 'clan_request_action_invalid'; end if;
  select * into request_row from public.clan_join_requests
    where id = p_request_id and clan_id = p_clan_id and status = 'pending';
  if not found then raise exception 'clan_request_not_found'; end if;
  perform 1 from public.app_users where id = request_row.user_id for update;
  if not found then raise exception 'clan_user_unavailable'; end if;
  perform 1 from public.clans where id = p_clan_id for update;
  if not found then raise exception 'clan_not_found'; end if;
  select role into actor_role from public.clan_members
    where clan_id = p_clan_id and user_id = p_actor_id;
  if actor_role is null or actor_role not in ('owner', 'deputy') then
    raise exception 'clan_permission_denied';
  end if;
  select * into request_row from public.clan_join_requests
    where id = p_request_id and clan_id = p_clan_id and status = 'pending'
    for update;
  if not found then raise exception 'clan_request_not_found'; end if;
  if p_action = 'accept' then
    if exists (select 1 from public.app_users where id = request_row.user_id and disabled_at is not null) then
      raise exception 'clan_user_unavailable';
    end if;
    if exists (select 1 from public.clan_members where user_id = request_row.user_id) then
      raise exception 'clan_already_member';
    end if;
    insert into public.clan_members(clan_id, user_id, role)
      values (p_clan_id, request_row.user_id, 'member');
    update public.clan_join_requests
      set status = 'accepted', reviewed_by = p_actor_id, reviewed_at = now(), updated_at = now()
      where id = p_request_id;
    update public.clan_join_requests
      set status = 'cancelled', reviewed_by = p_actor_id, reviewed_at = now(), updated_at = now()
      where user_id = request_row.user_id and status = 'pending' and id <> p_request_id;
  else
    update public.clan_join_requests
      set status = 'rejected', reviewed_by = p_actor_id, reviewed_at = now(), updated_at = now()
      where id = p_request_id;
  end if;
end;
$$;
revoke all on function public.clan_review_join_request(uuid,uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.clan_review_join_request(uuid,uuid,uuid,text) to service_role;
