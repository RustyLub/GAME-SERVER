create or replace function public.admin_grant_vip(
 p_steam_id64 text,p_actor_uid text,p_grant_id text,p_duration text,p_reason text,p_duration_ms bigint default 864000000,p_now timestamptz default clock_timestamp()
) returns jsonb language plpgsql security invoker set search_path=public as $$
declare v_user public.app_users%rowtype; v_ent public.entitlements%rowtype; v_id text; v_payload jsonb; v_permanent boolean; v_expiry timestamptz; v_base timestamptz;
begin
 if p_steam_id64 is null or p_steam_id64 !~ '^7656119[0-9]{10}$' or p_actor_uid is null or length(p_actor_uid)>128
  or p_grant_id is null or p_grant_id !~ '^[0-9a-f-]{36}$' or p_duration not in ('permanent','10d')
  or p_reason is null or length(trim(p_reason))<3 or length(p_reason)>300 or p_duration_ms is null or p_duration_ms<60000 or p_now is null
 then raise exception 'invalid_admin_vip_grant_arguments'; end if;
 select * into v_user from public.app_users where steam_id64=p_steam_id64 and disabled_at is null limit 1 for update;
 if not found then return jsonb_build_object('error','user_not_found'); end if;
 perform pg_advisory_xact_lock(hashtextextended(v_user.id::text,0));
 select * into v_ent from public.entitlements where user_id=v_user.id and entitlement_type='vip' order by expires_at desc nulls last,updated_at desc limit 1 for update;
 v_id:=case when found then v_ent.id else 'steam_'||p_steam_id64 end;
 v_payload:=case when found then coalesce(v_ent.payload,'{}'::jsonb) else '{}'::jsonb end;
 if found then
  if v_ent.status='suspended' or (v_ent.status='revoke_pending' and v_ent.revoke_to_status in ('suspended','revoked')) then return jsonb_build_object('error','vip_suspended'); end if;
  if v_ent.status='active' and coalesce((v_payload->>'permanent')::boolean,false) then return jsonb_build_object('error','vip_already_permanent'); end if;
  if v_ent.status='grant_pending' and coalesce(v_ent.processing_until,v_ent.updated_at+interval '60 seconds')>p_now then return jsonb_build_object('error','vip_grant_pending'); end if;
 end if;
 v_permanent:=p_duration='permanent' or coalesce((v_payload->>'permanent')::boolean,false);
 v_base:=case when v_ent.expires_at>p_now then v_ent.expires_at else p_now end;
 v_expiry:=case when v_permanent then null else v_base+(p_duration_ms*interval '1 millisecond') end;
 v_payload:=v_payload||jsonb_build_object('permanent',v_permanent,'orderId',p_grant_id,'lastOrderId',p_grant_id,'source','admin_manual',
  'actionType','grant','actionReason',trim(p_reason),'actionActor',p_actor_uid,'actionId',p_grant_id,
  'actionDurationDays',case when v_permanent then null else p_duration_ms/86400000 end,
  'actionDurationLabel',case when v_permanent then 'Навсегда' else '10 дней' end,'adminGrantedBy',p_actor_uid)-'lastDeliveryError';
 insert into public.entitlements(id,user_id,steam_id64,entitlement_type,status,display_name,expires_at,revoke_to_status,processing_token,processing_until,payload,created_at,updated_at)
 values(v_id,v_user.id,p_steam_id64,'vip','grant_pending',coalesce(v_user.display_name,'Rusty.Lub Player'),v_expiry,null,null,null,v_payload,p_now,p_now)
 on conflict(id) do update set user_id=excluded.user_id,steam_id64=excluded.steam_id64,entitlement_type='vip',status='grant_pending',
  display_name=excluded.display_name,expires_at=excluded.expires_at,revoke_to_status=null,processing_token=null,processing_until=null,payload=excluded.payload,updated_at=p_now;
 insert into public.admin_vip_grants(id,legacy_user_uid,steam_id64,actor_uid,created_at,payload)
 values(p_grant_id,'steam_'||p_steam_id64,p_steam_id64,p_actor_uid,p_now,
  jsonb_build_object('grantId',p_grant_id,'adminUid',p_actor_uid,'targetUserId',v_user.id,'steamId64',p_steam_id64,
   'displayName',coalesce(v_user.display_name,'Rusty.Lub Player'),'duration',p_duration,'durationDays',case when v_permanent then null else p_duration_ms/86400000 end,
   'permanent',v_permanent,'expiresAt',v_expiry,'reason',trim(p_reason),'source','admin_manual'));
 return jsonb_build_object('ok',true,'steamId64',p_steam_id64,'displayName',coalesce(v_user.display_name,'Rusty.Lub Player'),'permanent',v_permanent,'expiresAt',v_expiry);
end; $$;

create or replace function public.admin_revoke_vip(p_steam_id64 text,p_actor_uid text,p_action_id text,p_reason text,p_now timestamptz default clock_timestamp())
returns jsonb language plpgsql security invoker set search_path=public as $$
declare v_user public.app_users%rowtype; v_ent public.entitlements%rowtype; v_ids text[]:=array[]::text[]; v_count integer:=0;
begin
 if p_steam_id64 is null or p_steam_id64 !~ '^7656119[0-9]{10}$' or p_actor_uid is null or length(p_actor_uid)>128
  or p_action_id is null or p_action_id !~ '^[0-9a-f-]{36}$' or p_reason is null or length(trim(p_reason))<3 or length(p_reason)>300 or p_now is null
 then raise exception 'invalid_admin_vip_revoke_arguments'; end if;
 select * into v_user from public.app_users where steam_id64=p_steam_id64 and disabled_at is null limit 1 for update;
 if not found then return jsonb_build_object('error','user_not_found'); end if;
 perform pg_advisory_xact_lock(hashtextextended(v_user.id::text,0));
 for v_ent in select * from public.entitlements where user_id=v_user.id and steam_id64=p_steam_id64 and entitlement_type='vip'
  and status in ('active','grant_pending','revoke_pending') for update
 loop
  v_count:=v_count+1; v_ids:=array_append(v_ids,v_ent.id);
  update public.entitlements set status='revoke_pending',revoke_to_status='revoked',
   payload=coalesce(v_ent.payload,'{}'::jsonb)||jsonb_build_object('permanent',false,'actionType',case when v_count=1 then 'revoke' else 'revoke_linked' end,
    'actionReason',trim(p_reason),'actionActor',p_actor_uid,'actionId',p_action_id,
    'actionDurationLabel',case when coalesce((v_ent.payload->>'permanent')::boolean,false) then 'Навсегда'
     when coalesce((v_ent.payload->>'actionDurationDays')::integer,10)>0 then (v_ent.payload->>'actionDurationDays')||' дней' else '10 дней' end),
   processing_token=null,processing_until=null,updated_at=p_now where id=v_ent.id;
 end loop;
 if v_count=0 then return jsonb_build_object('error','vip_not_active'); end if;
 insert into public.admin_vip_revocations(id,legacy_user_uid,steam_id64,actor_uid,created_at,payload)
 values(p_action_id,'steam_'||p_steam_id64,p_steam_id64,p_actor_uid,p_now,
  jsonb_build_object('actionId',p_action_id,'adminUid',p_actor_uid,'targetUserId',v_user.id,'steamId64',p_steam_id64,
   'displayName',coalesce(v_user.display_name,'Rusty.Lub Player'),'affectedEntitlements',to_jsonb(v_ids),
   'affectedCount',v_count,'reason',trim(p_reason),'source','admin_manual'));
 return jsonb_build_object('ok',true,'steamId64',p_steam_id64,'status','revoke_pending','actionId',p_action_id,'affected',v_count);
end; $$;
revoke all on function public.admin_grant_vip(text,text,text,text,text,bigint,timestamptz) from public,anon,authenticated;
revoke all on function public.admin_revoke_vip(text,text,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.admin_grant_vip(text,text,text,text,text,bigint,timestamptz) to service_role;
grant execute on function public.admin_revoke_vip(text,text,text,text,timestamptz) to service_role;
