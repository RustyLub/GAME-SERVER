
create table if not exists public.clans (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 3 and 32),
  tag text not null check (tag ~ '^[A-Za-z0-9]{2,6}$'),
  description text not null default '' check (char_length(description) <= 500),
  logo_path text,
  owner_user_id uuid not null references public.app_users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists clans_tag_lower_uidx on public.clans (lower(tag));
create unique index if not exists clans_name_lower_uidx on public.clans (lower(name));

create table if not exists public.clan_members (
  clan_id uuid not null references public.clans(id) on delete cascade,
  user_id uuid not null references public.app_users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'deputy', 'member')),
  joined_at timestamptz not null default now(),
  primary key (clan_id, user_id),
  unique (user_id)
);

create unique index if not exists clan_members_one_owner_uidx
  on public.clan_members (clan_id) where role = 'owner';
create index if not exists clan_members_clan_role_idx on public.clan_members (clan_id, role);

create table if not exists public.clan_invites (
  id uuid primary key default gen_random_uuid(),
  clan_id uuid not null references public.clans(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  created_by uuid not null references public.app_users(id) on delete restrict,
  expires_at timestamptz,
  max_uses integer not null check (max_uses between 1 and 500),
  uses integer not null default 0 check (uses >= 0 and uses <= max_uses),
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists clan_invites_clan_created_idx on public.clan_invites (clan_id, created_at desc);

create or replace function public.clan_enforce_deputy_limit()
returns trigger language plpgsql set search_path = public as $$
declare deputy_count integer;
begin
  if new.role = 'deputy' and (tg_op = 'INSERT' or old.role is distinct from 'deputy') then
    perform 1 from public.clans where id = new.clan_id for update;
    select count(*) into deputy_count from public.clan_members
      where clan_id = new.clan_id and role = 'deputy'
        and (tg_op <> 'UPDATE' or user_id <> new.user_id);
    if deputy_count >= 3 then
      raise exception 'clan_deputy_limit_reached' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists clan_deputy_limit on public.clan_members;
create trigger clan_deputy_limit before insert or update of role on public.clan_members
for each row execute function public.clan_enforce_deputy_limit();

create or replace function public.clan_create(
  p_owner_id uuid, p_name text, p_tag text, p_description text default ''
) returns uuid language plpgsql security definer set search_path = public as $$
declare new_clan_id uuid;
begin
  if not exists (select 1 from public.app_users where id = p_owner_id and disabled_at is null) then
    raise exception 'clan_user_unavailable';
  end if;
  if exists (select 1 from public.clan_members where user_id = p_owner_id) then
    raise exception 'clan_already_member';
  end if;
  insert into public.clans(name, tag, description, owner_user_id)
  values (btrim(p_name), upper(btrim(p_tag)), btrim(coalesce(p_description, '')), p_owner_id)
  returning id into new_clan_id;
  insert into public.clan_members(clan_id, user_id, role) values (new_clan_id, p_owner_id, 'owner');
  return new_clan_id;
end;
$$;

create or replace function public.clan_accept_invite(p_user_id uuid, p_token_hash text)
returns uuid language plpgsql security definer set search_path = public as $$
declare invite_row public.clan_invites%rowtype;
begin
  if exists (select 1 from public.clan_members where user_id = p_user_id) then
    raise exception 'clan_already_member';
  end if;
  select * into invite_row from public.clan_invites
    where token_hash = p_token_hash and revoked_at is null
      and uses < max_uses and (expires_at is null or expires_at > now())
    for update;
  if not found then raise exception 'clan_invite_invalid'; end if;
  update public.clan_invites set uses = uses + 1 where id = invite_row.id;
  insert into public.clan_members(clan_id, user_id, role)
    values (invite_row.clan_id, p_user_id, 'member');
  return invite_row.clan_id;
end;
$$;

create or replace function public.clan_update_details(
  p_actor_id uuid, p_clan_id uuid, p_name text, p_tag text, p_description text
) returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.clan_members where clan_id = p_clan_id and user_id = p_actor_id and role = 'owner') then
    raise exception 'clan_owner_required';
  end if;
  update public.clans set name = btrim(p_name), tag = upper(btrim(p_tag)),
    description = btrim(coalesce(p_description, '')), updated_at = now()
    where id = p_clan_id;
  if not found then raise exception 'clan_not_found'; end if;
end;
$$;

create or replace function public.clan_set_member_role(
  p_actor_id uuid, p_clan_id uuid, p_target_user_id uuid, p_role text
) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_role not in ('deputy', 'member') then raise exception 'clan_role_invalid'; end if;
  if not exists (select 1 from public.clan_members where clan_id = p_clan_id and user_id = p_actor_id and role = 'owner') then
    raise exception 'clan_owner_required';
  end if;
  update public.clan_members set role = p_role
    where clan_id = p_clan_id and user_id = p_target_user_id and role <> 'owner';
  if not found then raise exception 'clan_member_not_found'; end if;
end;
$$;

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

create or replace function public.clan_transfer_ownership(
  p_actor_id uuid, p_clan_id uuid, p_new_owner_id uuid
) returns void language plpgsql security definer set search_path = public as $$
declare old_role text;
begin
  if not exists (select 1 from public.clan_members where clan_id = p_clan_id and user_id = p_actor_id and role = 'owner') then
    raise exception 'clan_owner_required';
  end if;
  if p_actor_id = p_new_owner_id or not exists (
    select 1 from public.clan_members where clan_id = p_clan_id and user_id = p_new_owner_id
  ) then raise exception 'clan_target_invalid'; end if;
  select role into old_role from public.clan_members where clan_id = p_clan_id and user_id = p_actor_id;
  update public.clan_members set role = 'member' where clan_id = p_clan_id and user_id = p_actor_id;
  update public.clan_members set role = 'owner' where clan_id = p_clan_id and user_id = p_new_owner_id;
  update public.clans set owner_user_id = p_new_owner_id, updated_at = now() where id = p_clan_id;
  if old_role is null then raise exception 'clan_not_found'; end if;
end;
$$;

create or replace function public.clan_set_logo(
  p_actor_id uuid, p_clan_id uuid, p_logo_path text
) returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.clan_members where clan_id = p_clan_id and user_id = p_actor_id and role = 'owner') then
    raise exception 'clan_owner_required';
  end if;
  update public.clans set logo_path = p_logo_path, updated_at = now() where id = p_clan_id;
  if not found then raise exception 'clan_not_found'; end if;
end;
$$;

alter table public.clans enable row level security;
alter table public.clan_members enable row level security;
alter table public.clan_invites enable row level security;

revoke all on public.clans, public.clan_members, public.clan_invites from anon, authenticated;
revoke all on function public.clan_create(uuid,text,text,text) from public, anon, authenticated;
revoke all on function public.clan_accept_invite(uuid,text) from public, anon, authenticated;
revoke all on function public.clan_update_details(uuid,uuid,text,text,text) from public, anon, authenticated;
revoke all on function public.clan_set_member_role(uuid,uuid,uuid,text) from public, anon, authenticated;
revoke all on function public.clan_remove_member(uuid,uuid,uuid) from public, anon, authenticated;
revoke all on function public.clan_transfer_ownership(uuid,uuid,uuid) from public, anon, authenticated;
revoke all on function public.clan_set_logo(uuid,uuid,text) from public, anon, authenticated;
grant select, insert, update, delete on public.clans, public.clan_members, public.clan_invites to service_role;
grant execute on function public.clan_create(uuid,text,text,text) to service_role;
grant execute on function public.clan_accept_invite(uuid,text) to service_role;
grant execute on function public.clan_update_details(uuid,uuid,text,text,text) to service_role;
grant execute on function public.clan_set_member_role(uuid,uuid,uuid,text) to service_role;
grant execute on function public.clan_remove_member(uuid,uuid,uuid) to service_role;
grant execute on function public.clan_transfer_ownership(uuid,uuid,uuid) to service_role;
grant execute on function public.clan_set_logo(uuid,uuid,text) to service_role;
