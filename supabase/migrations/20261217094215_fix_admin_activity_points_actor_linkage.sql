create or replace function public.admin_reset_activity_points(p_actor_uid text,p_site_id text default null)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  v_player record;
  v_user_id uuid;
  v_count integer:=0;
  v_wipe_rows integer:=0;
begin
  if p_actor_uid is null or p_actor_uid !~ '^steam_[0-9]{17}$' then
    return jsonb_build_object('ok',false,'error','invalid_actor');
  end if;
  for v_player in
    select steam_id64,activity_points,unrewarded_playtime_sec
    from public.rust_stats_lifetime
    where activity_points<>0 or unrewarded_playtime_sec<>0
    for update
  loop
    update public.rust_stats_lifetime set activity_points=0,unrewarded_playtime_sec=0,updated_at=now()
    where steam_id64=v_player.steam_id64;
    v_user_id:=null;
    select id into v_user_id from public.app_users where steam_id64=v_player.steam_id64 limit 1;
    insert into public.activity_points_history(event_key,steam_id64,user_id,entry_type,amount,reason)
    values(gen_random_uuid()::text,v_player.steam_id64,v_user_id,'season_reset',-v_player.activity_points,'Сезонный сброс поинтов');
    v_count:=v_count+1;
  end loop;
  update public.rust_stats_players set activity_points=0,unrewarded_playtime_sec=0,updated_at=now()
  where activity_points<>0 or unrewarded_playtime_sec<>0;
  get diagnostics v_wipe_rows=row_count;
  insert into public.admin_audit(actor_uid,action,target,payload)
  values(p_actor_uid,'activity_points_season_reset','rust_stats_lifetime',
    jsonb_build_object('players',v_count,'wipeRows',v_wipe_rows,'siteId',p_site_id));
  return jsonb_build_object('ok',true,'players',v_count,'wipeRows',v_wipe_rows);
end; $$;
revoke all on function public.admin_reset_activity_points(text,text) from public,anon,authenticated;
grant execute on function public.admin_reset_activity_points(text,text) to service_role;
