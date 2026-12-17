create or replace function public.get_rust_stats_rank(p_steam_id64 text, p_wipe_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_stats jsonb;
  v_total bigint;
  v_kills bigint;
  v_resources bigint;
  v_playtime bigint;
  v_kills_rank bigint;
  v_resources_rank bigint;
  v_playtime_rank bigint;
begin
  if p_steam_id64 is null or p_steam_id64 !~ '^7656119[0-9]{10}$' or
     p_wipe_id is null or p_wipe_id !~ '^[A-Za-z0-9_-]{6,48}$' then
    raise exception 'invalid_rank_request';
  end if;
  select stats into v_stats from public.rust_stats_players
    where wipe_id=p_wipe_id and steam_id64=p_steam_id64;
  if not found then
    select count(*) into v_total from public.rust_stats_players where wipe_id=p_wipe_id;
    return jsonb_build_object('total',v_total,'ranks','{}'::jsonb);
  end if;
  v_kills:=coalesce((v_stats->>'kills')::bigint,0);
  v_resources:=coalesce((v_stats->>'resourcesGathered')::bigint,0);
  v_playtime:=coalesce((v_stats->>'playtimeSeconds')::bigint,0);
  select count(*) into v_total from public.rust_stats_players where wipe_id=p_wipe_id;
  select count(*)+1 into v_kills_rank from public.rust_stats_players where wipe_id=p_wipe_id and coalesce((stats->>'kills')::bigint,0)>v_kills;
  select count(*)+1 into v_resources_rank from public.rust_stats_players where wipe_id=p_wipe_id and coalesce((stats->>'resourcesGathered')::bigint,0)>v_resources;
  select count(*)+1 into v_playtime_rank from public.rust_stats_players where wipe_id=p_wipe_id and coalesce((stats->>'playtimeSeconds')::bigint,0)>v_playtime;
  return jsonb_build_object('total',v_total,'ranks',jsonb_build_object('kills',v_kills_rank,'resourcesGathered',v_resources_rank,'playtimeSeconds',v_playtime_rank));
end;
$$;
revoke all on function public.get_rust_stats_rank(text,text) from public,anon,authenticated;
grant execute on function public.get_rust_stats_rank(text,text) to service_role;
