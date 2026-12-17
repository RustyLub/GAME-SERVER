create table if not exists public.clan_join_requests (
  id uuid primary key default gen_random_uuid(),
  clan_id uuid not null references public.clans(id) on delete cascade,
  user_id uuid not null references public.app_users(id) on delete cascade,
  message text not null default '' check (char_length(message) <= 300),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected', 'cancelled')),
  reviewed_by uuid references public.app_users(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists clan_join_requests_pending_uidx
  on public.clan_join_requests (clan_id, user_id) where status = 'pending';
create index if not exists clan_join_requests_clan_status_created_idx
  on public.clan_join_requests (clan_id, status, created_at desc);
create index if not exists clan_join_requests_user_created_idx
  on public.clan_join_requests (user_id, created_at desc);

create or replace function public.clan_request_join(
  p_user_id uuid, p_clan_id uuid, p_message text default ''
) returns uuid language plpgsql security definer set search_path = public as $$
declare request_id uuid;
begin
  perform 1 from public.app_users where id = p_user_id and disabled_at is null for update;
  if not found then raise exception 'clan_user_unavailable'; end if;
  perform 1 from public.clans where id = p_clan_id for update;
  if not found then raise exception 'clan_not_found'; end if;
  if exists (select 1 from public.clan_members where user_id = p_user_id) then
    raise exception 'clan_already_member';
  end if;
  if exists (select 1 from public.clan_join_requests
    where clan_id = p_clan_id and user_id = p_user_id and status = 'pending') then
    raise exception 'clan_request_pending';
  end if;
  insert into public.clan_join_requests(clan_id, user_id, message)
    values (p_clan_id, p_user_id, btrim(coalesce(p_message, '')))
    returning id into request_id;
  return request_id;
end;
$$;

create or replace function public.clan_review_join_request(
  p_actor_id uuid, p_clan_id uuid, p_request_id uuid, p_action text
) returns void language plpgsql security definer set search_path = public as $$
declare actor_role text; request_row public.clan_join_requests%rowtype;
begin
  if p_action is null or p_action not in ('accept', 'reject') then raise exception 'clan_request_action_invalid'; end if;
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
    perform 1 from public.app_users where id = request_row.user_id and disabled_at is null for update;
    if not found then raise exception 'clan_user_unavailable'; end if;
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

create or replace function public.clan_cancel_join_request(
  p_user_id uuid, p_clan_id uuid, p_request_id uuid
) returns void language plpgsql security definer set search_path = public as $$
begin
  update public.clan_join_requests
    set status = 'cancelled', updated_at = now()
    where id = p_request_id and clan_id = p_clan_id and user_id = p_user_id and status = 'pending';
  if not found then raise exception 'clan_request_not_found'; end if;
end;
$$;

alter table public.clan_join_requests enable row level security;
revoke all on public.clan_join_requests from anon, authenticated;
grant select, insert, update, delete on public.clan_join_requests to service_role;
revoke all on function public.clan_request_join(uuid,uuid,text) from public, anon, authenticated;
revoke all on function public.clan_review_join_request(uuid,uuid,uuid,text) from public, anon, authenticated;
revoke all on function public.clan_cancel_join_request(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.clan_request_join(uuid,uuid,text) to service_role;
grant execute on function public.clan_review_join_request(uuid,uuid,uuid,text) to service_role;
grant execute on function public.clan_cancel_join_request(uuid,uuid,uuid) to service_role;
