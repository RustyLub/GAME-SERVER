create or replace function public.admin_adjust_activity_points(
  p_steam_id64 text,
  p_amount bigint,
  p_reason text,
  p_actor_uid text,
  p_site_id text default null
) returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
  v_display_name text;
  v_old_points bigint;
  v_new_points bigint;
begin
  if p_steam_id64 !~ '^7656119[0-9]{10}$'
     or p_amount is null or p_amount = 0 or abs(p_amount) > 1000000
     or length(btrim(coalesce(p_reason,''))) < 3
     or p_actor_uid !~ '^steam_[0-9]{17}$' then
    return jsonb_build_object('ok',false,'error','invalid_activity_points_adjustment');
  end if;
  select id,display_name into v_user_id,v_display_name
  from public.app_users where steam_id64=p_steam_id64;
  if not found then return jsonb_build_object('ok',false,'error','not_found'); end if;
  insert into public.rust_stats_lifetime(steam_id64,display_name,activity_points)
  values(p_steam_id64,v_display_name,0)
  on conflict(steam_id64) do nothing;
  select activity_points into v_old_points
  from public.rust_stats_lifetime where steam_id64=p_steam_id64 for update;
  v_new_points:=v_old_points+p_amount;
  if v_new_points<0 then return jsonb_build_object('ok',false,'error','insufficient_activity_points'); end if;
  update public.rust_stats_lifetime
  set activity_points=v_new_points,updated_at=now()
  where steam_id64=p_steam_id64;
  insert into public.activity_points_history(event_key,steam_id64,user_id,entry_type,amount,reason)
  values(gen_random_uuid()::text,p_steam_id64,v_user_id,'admin_adjust',p_amount,btrim(p_reason));
  insert into public.admin_audit(actor_uid,action,target,payload)
  values(p_actor_uid,'activity_points_adjust','steam_'||p_steam_id64,
    jsonb_build_object('amount',p_amount,'reason',btrim(p_reason),'balance',v_new_points,'siteId',p_site_id));
  return jsonb_build_object('ok',true,'activityPoints',v_new_points);
end;
$$;

create or replace function public.admin_reset_activity_points(
  p_actor_uid text,
  p_site_id text default null
) returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_player record;
  v_count integer:=0;
  v_wipe_rows integer:=0;
begin
  if p_actor_uid !~ '^steam_[0-9]{17}$' then
    return jsonb_build_object('ok',false,'error','invalid_actor');
  end if;
  for v_player in
    select steam_id64,activity_points,unrewarded_playtime_sec
    from public.rust_stats_lifetime
    where activity_points<>0 or unrewarded_playtime_sec<>0
    for update
  loop
    update public.rust_stats_lifetime
    set activity_points=0,unrewarded_playtime_sec=0,updated_at=now()
    where steam_id64=v_player.steam_id64;
    select id into v_player.user_id from public.app_users where steam_id64=v_player.steam_id64 limit 1;
    insert into public.activity_points_history(event_key,steam_id64,user_id,entry_type,amount,reason)
    values(gen_random_uuid()::text,v_player.steam_id64,v_player.user_id,'season_reset',-v_player.activity_points,'Сезонный сброс поинтов');
    v_count:=v_count+1;
  end loop;
  update public.rust_stats_players
  set activity_points=0,unrewarded_playtime_sec=0,updated_at=now()
  where activity_points<>0 or unrewarded_playtime_sec<>0;
  get diagnostics v_wipe_rows=row_count;
  insert into public.admin_audit(actor_uid,action,target,payload)
  values(p_actor_uid,'activity_points_season_reset','rust_stats_lifetime',
    jsonb_build_object('players',v_count,'wipeRows',v_wipe_rows,'siteId',p_site_id));
  return jsonb_build_object('ok',true,'players',v_count,'wipeRows',v_wipe_rows);
end;
$$;

revoke all on function public.admin_adjust_activity_points(text,bigint,text,text,text) from public,anon,authenticated;
revoke all on function public.admin_reset_activity_points(text,text) from public,anon,authenticated;
grant execute on function public.admin_adjust_activity_points(text,bigint,text,text,text) to service_role;
grant execute on function public.admin_reset_activity_points(text,text) to service_role;
