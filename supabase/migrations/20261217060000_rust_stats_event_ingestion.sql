create table if not exists public.rust_stats_lifetime (
  steam_id64 text primary key check (steam_id64 ~ '^7656119[0-9]{10}$'),
  display_name text,
  last_seen_at timestamptz,
  stats jsonb not null default '{}'::jsonb,
  activity_points bigint not null default 0,
  unrewarded_playtime_sec integer not null default 0,
  updated_at timestamptz not null default now()
);

alter table public.rust_stats_lifetime enable row level security;
grant select, insert, update on public.rust_stats_lifetime to service_role;

create or replace function public.merge_rust_player_stats(p_existing jsonb,p_add jsonb,p_max jsonb)
returns jsonb language plpgsql immutable set search_path=public as $$
declare
  v_result jsonb := coalesce(p_existing,'{}'::jsonb);
  v_item record;
  v_allowed_sum text[] := array[
    'kills','deaths','pvpKills','playtimeSeconds','sessions','resourcesGathered','suicides','headshots','wounds','bulletsFired','bulletsHit','competitiveKills','selfWounds','oilrigKills','oilrigDeaths','divingKills','subKills','wood','stones','metalOre','sulfurOre','hqmOre','leather','animalFat','boneFragments','cloth','blocksPlaced','upgrades','deployablesPlaced','doorsPlaced','wiringMeters','pipingMeters','hoseMeters','c4Thrown','satchelsThrown','hvRocketsLaunched','rocketsLaunched','rocketsHitBaseOnline','rocketsHitBaseOffline','explosivesThrown','cratesLooted','barrelsBroken','cratesFreed','fishGutted','yellowBerry','redBerry','blueBerry','greenBerry','whiteBerry','mushroom','pumpkin','corn','potato','wheat','flowers','eggs','plantsHarvested','purchases','sales','itemsBought','itemsSpent','itemsSold','itemsReceived','customers','uniqueCustomers','dronePurchases','vendingPurchases','scrapWageredWheel','scrapWonWheel','scrapWageredSlots','scrapWonSlots','barrelScrap','crateScrap','recyclerScrap','itemsDropped','missionsStarted','missionsCompleted','subsDestroyed','boatsDestroyed','swimmingSeconds','boatingSeconds','flyingSeconds','monumentSeconds','drivingSeconds','animalKills','npcKills','heliKills','bradleyKills','airdropsLooted','fishCaught','itemsCrafted'
  ];
  v_number numeric;
  v_old numeric;
begin
  for v_item in select key,value from jsonb_each(coalesce(p_add,'{}'::jsonb)) loop
    if not (v_item.key=any(v_allowed_sum)) or jsonb_typeof(v_item.value)<>'number' then raise exception 'invalid_stats_value'; end if;
    v_number := (v_item.value #>> '{}')::numeric;
    if v_number<0 or v_number>100000000 or trunc(v_number)<>v_number then raise exception 'invalid_stats_value'; end if;
    v_old := coalesce((v_result->>v_item.key)::numeric,0);
    v_result := jsonb_set(v_result,array[v_item.key],to_jsonb(v_old+v_number),true);
  end loop;
  for v_item in select key,value from jsonb_each(coalesce(p_max,'{}'::jsonb)) loop
    if v_item.key<>'longestKill' or jsonb_typeof(v_item.value)<>'number' then raise exception 'invalid_stats_max_key'; end if;
    v_number := (v_item.value #>> '{}')::numeric;
    if v_number<0 or v_number>100000 or trunc(v_number)<>v_number then raise exception 'invalid_stats_max_value'; end if;
    v_old := coalesce((v_result->>v_item.key)::numeric,0);
    v_result := jsonb_set(v_result,array[v_item.key],to_jsonb(greatest(v_old,v_number)),true);
  end loop;
  return v_result;
end $$;

create or replace function public.ingest_rust_stats_event(p_event_key text,p_event_type text,p_payload jsonb,p_points_settings jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  v_inserted text; v_wipe_id text; v_meta jsonb; v_players jsonb:='[]'::jsonb; v_player jsonb;
  v_player_id text; v_display_name text; v_add jsonb; v_max jsonb; v_public_user uuid;
  v_delta integer; v_pending integer; v_hours integer; v_rate numeric; v_multiplier numeric; v_reward bigint; v_now timestamptz:=now();
begin
  if p_event_key is null or p_event_key !~ '^[a-f0-9]{64}$' then raise exception 'invalid_event_key'; end if;
  if p_event_type not in ('wipe_start','session_end','player_kill','player_death','resource_gathered','stats_batch') then raise exception 'invalid_event_type'; end if;
  insert into public.rust_stats_events(event_key,payload) values(p_event_key,jsonb_build_object('type',p_event_type,'body',coalesce(p_payload,'{}'::jsonb)))
  on conflict(event_key) do nothing returning event_key into v_inserted;
  if v_inserted is null then return jsonb_build_object('ok',true,'duplicate',true); end if;

  if p_event_type='wipe_start' then
    v_wipe_id:=p_payload->>'wipeId';
    if v_wipe_id is null or v_wipe_id !~ '^[A-Za-z0-9_-]{6,48}$' then raise exception 'invalid_wipe_id'; end if;
    insert into public.rust_stats_wipes(id,kind,started_at,metadata)
    values(v_wipe_id,case when p_payload->>'wipeKind'='global' then 'global' else 'map' end,v_now,jsonb_build_object('label',left(coalesce(p_payload->>'label',v_wipe_id),64)))
    on conflict(id) do update set kind=excluded.kind,metadata=public.rust_stats_wipes.metadata||excluded.metadata;
    insert into public.rust_stats_meta(id,payload,updated_at) values('current',jsonb_build_object('currentWipeId',v_wipe_id),v_now)
    on conflict(id) do update set payload=public.rust_stats_meta.payload||excluded.payload,updated_at=v_now;
    update public.rust_stats_events set wipe_id=v_wipe_id where event_key=p_event_key;
    return jsonb_build_object('ok',true,'duplicate',false,'wipeId',v_wipe_id);
  end if;

  select payload into v_meta from public.rust_stats_meta where id='current';
  v_wipe_id:=v_meta->>'currentWipeId';
  if v_wipe_id is null or v_wipe_id='' then
    v_wipe_id:='tracking-'||to_char(v_now at time zone 'UTC','YYYYMMDD');
    insert into public.rust_stats_wipes(id,kind,started_at,metadata) values(v_wipe_id,'tracking',v_now,jsonb_build_object('label','Статистика с момента подключения')) on conflict(id) do nothing;
    insert into public.rust_stats_meta(id,payload,updated_at) values('current',jsonb_build_object('currentWipeId',v_wipe_id),v_now)
    on conflict(id) do update set payload=public.rust_stats_meta.payload||excluded.payload,updated_at=v_now;
  end if;

  if p_event_type='stats_batch' then
    v_players:=p_payload->'players';
    if jsonb_typeof(v_players)<>'array' or jsonb_array_length(v_players)<1 or jsonb_array_length(v_players)>40 then raise exception 'invalid_batch'; end if;
  elsif p_event_type='session_end' then
    v_delta:=(p_payload->>'seconds')::integer;
    if v_delta<0 or v_delta>604800 then raise exception 'invalid_session_duration'; end if;
    v_players:=jsonb_build_array(jsonb_build_object('playerId',p_payload->>'playerId','displayName',p_payload->>'displayName','add',jsonb_build_object('playtimeSeconds',v_delta,'sessions',case when v_delta>0 then 1 else 0 end),'max','{}'::jsonb));
  elsif p_event_type='player_death' then
    v_players:=jsonb_build_array(jsonb_build_object('playerId',p_payload->>'playerId','displayName',p_payload->>'displayName','add',jsonb_build_object('deaths',1),'max','{}'::jsonb));
  elsif p_event_type='player_kill' then
    if p_payload->>'playerId'=p_payload->>'victimId' then
      v_players:=jsonb_build_array(jsonb_build_object('playerId',p_payload->>'playerId','displayName',p_payload->>'displayName','add',jsonb_build_object('deaths',1),'max','{}'::jsonb));
    else
      v_players:=jsonb_build_array(
        jsonb_build_object('playerId',p_payload->>'playerId','displayName',p_payload->>'displayName','add',jsonb_build_object('kills',1,'pvpKills',1),'max','{}'::jsonb),
        jsonb_build_object('playerId',p_payload->>'victimId','displayName',p_payload->>'victimName','add',jsonb_build_object('deaths',1),'max','{}'::jsonb)
      );
    end if;
  elsif p_event_type='resource_gathered' then
    v_delta:=(p_payload->>'amount')::integer;
    if v_delta<1 or v_delta>1000000 then raise exception 'invalid_resource_amount'; end if;
    v_players:=jsonb_build_array(jsonb_build_object('playerId',p_payload->>'playerId','displayName',p_payload->>'displayName','add',jsonb_build_object('resourcesGathered',v_delta),'max','{}'::jsonb));
  end if;

  if jsonb_array_length(v_players)>40 then raise exception 'invalid_batch'; end if;
  for v_player in select value from jsonb_array_elements(v_players) loop
    v_player_id:=v_player->>'playerId';
    if v_player_id is null or v_player_id !~ '^7656119[0-9]{10}$' then raise exception 'invalid_player_id'; end if;
    v_display_name:=left(regexp_replace(coalesce(v_player->>'displayName',''),'[[:cntrl:]]','','g'),64);
    v_add:=coalesce(v_player->'add','{}'::jsonb); v_max:=coalesce(v_player->'max','{}'::jsonb);
    insert into public.rust_stats_players(wipe_id,steam_id64,display_name,last_seen_at,stats)
    values(v_wipe_id,v_player_id,nullif(v_display_name,''),v_now,public.merge_rust_player_stats('{}'::jsonb,v_add,v_max))
    on conflict(wipe_id,steam_id64) do update set display_name=coalesce(nullif(excluded.display_name,''),public.rust_stats_players.display_name),last_seen_at=v_now,stats=public.merge_rust_player_stats(public.rust_stats_players.stats,v_add,v_max),updated_at=v_now;
    insert into public.rust_stats_lifetime(steam_id64,display_name,last_seen_at,stats)
    values(v_player_id,nullif(v_display_name,''),v_now,public.merge_rust_player_stats('{}'::jsonb,v_add,v_max))
    on conflict(steam_id64) do update set display_name=coalesce(nullif(excluded.display_name,''),public.rust_stats_lifetime.display_name),last_seen_at=v_now,stats=public.merge_rust_player_stats(public.rust_stats_lifetime.stats,v_add,v_max),updated_at=v_now;
    v_delta:=greatest(0,coalesce((v_add->>'playtimeSeconds')::integer,0));
    if v_delta>0 then
      select unrewarded_playtime_sec into v_pending from public.rust_stats_lifetime where steam_id64=v_player_id for update;
      v_pending:=greatest(0,coalesce(v_pending,0)); v_hours:=floor((v_pending+v_delta)::numeric/3600);
      v_rate:=greatest(0,least(1000000,coalesce((p_points_settings->>'baseRate')::numeric,100)));
      v_multiplier:=case when (p_points_settings->>'multiplier')::numeric in (1,1.5,2) then (p_points_settings->>'multiplier')::numeric else 1 end;
      v_reward:=floor(v_hours*v_rate*v_multiplier)::bigint;
      update public.rust_stats_lifetime set unrewarded_playtime_sec=(v_pending+v_delta)%3600,activity_points=activity_points+v_reward,updated_at=v_now where steam_id64=v_player_id;
      if v_reward>0 then
        select id into v_public_user from public.app_users where steam_id64=v_player_id limit 1;
        insert into public.activity_points_history(event_key,steam_id64,user_id,entry_type,amount,reason)
        values(p_event_key,v_player_id,v_public_user,'playtime',v_reward,v_hours||' ч. активной игры') on conflict(event_key,steam_id64) do nothing;
      end if;
    end if;
  end loop;
  update public.rust_stats_events set wipe_id=v_wipe_id where event_key=p_event_key;
  return jsonb_build_object('ok',true,'duplicate',false,'wipeId',v_wipe_id,'players',jsonb_array_length(v_players));
end $$;

revoke all on function public.ingest_rust_stats_event(text,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ingest_rust_stats_event(text,text,jsonb,jsonb) to service_role;
revoke all on function public.merge_rust_player_stats(jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.merge_rust_player_stats(jsonb,jsonb,jsonb) to service_role;
