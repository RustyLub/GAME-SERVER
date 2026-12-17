create or replace function public.link_discord_account(
  p_steam_id64 text,
  p_discord_id text,
  p_username text,
  p_avatar_url text,
  p_guild_join_status text,
  p_guild_id text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid text;
  v_existing_uid text;
  v_linked_at timestamptz := now();
begin
  if p_steam_id64 is null or p_steam_id64 !~ '^7656119[0-9]{10}$' or
     p_discord_id is null or p_discord_id !~ '^[0-9]{17,20}$' or
     p_username is null or length(trim(p_username)) < 1 or length(p_username) > 80 or
     p_guild_join_status not in ('joined','failed','not_configured') then
    raise exception 'invalid_discord_link';
  end if;
  if p_avatar_url is not null and p_avatar_url !~ '^https://cdn\.discordapp\.com/avatars/[0-9]{17,20}/[A-Za-z0-9_-]+\.png\?size=128$' then
    raise exception 'invalid_discord_avatar';
  end if;
  v_uid := 'steam_' || p_steam_id64;
  select legacy_user_uid into v_existing_uid from public.discord_links where discord_id=p_discord_id for update;
  if v_existing_uid is not null and v_existing_uid <> v_uid then
    return jsonb_build_object('ok',false,'error','discord_already_linked');
  end if;
  delete from public.discord_links where legacy_user_uid=v_uid and discord_id<>p_discord_id;
  insert into public.discord_links(discord_id,legacy_user_uid,linked_at,payload,updated_at)
  values(p_discord_id,v_uid,v_linked_at,jsonb_build_object(
    'discordUsername',left(trim(p_username),80),
    'discordAvatarUrl',p_avatar_url,
    'discordGuildJoinStatus',p_guild_join_status,
    'discordGuildId',p_guild_id
  ),v_linked_at)
  on conflict(discord_id) do update set
    linked_at=excluded.linked_at,payload=excluded.payload,updated_at=excluded.updated_at
  where public.discord_links.legacy_user_uid=excluded.legacy_user_uid
  returning legacy_user_uid into v_existing_uid;
  if not found then return jsonb_build_object('ok',false,'error','discord_already_linked'); end if;
  update public.app_users set
    profile=coalesce(profile,'{}'::jsonb)||jsonb_build_object(
      'discordId',p_discord_id,
      'discordUsername',left(trim(p_username),80),
      'discordAvatarUrl',p_avatar_url,
      'discordGuildJoinStatus',p_guild_join_status,
      'discordGuildId',p_guild_id
    ),
    updated_at=v_linked_at
  where steam_id64=p_steam_id64;
  if not found then raise exception 'supabase_user_not_found'; end if;
  return jsonb_build_object('ok',true,'discordId',p_discord_id);
end;
$$;
revoke all on function public.link_discord_account(text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.link_discord_account(text,text,text,text,text,text) to service_role;
