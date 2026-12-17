create table if not exists public.carbon_bridge_state (id text primary key,last_seen_at timestamptz not null,updated_at timestamptz not null default now());
alter table public.carbon_bridge_state enable row level security;
revoke all on table public.carbon_bridge_state from public,anon,authenticated;
grant all on table public.carbon_bridge_state to service_role;
create or replace function public.carbon_record_heartbeat(p_now timestamptz default clock_timestamp()) returns void language sql security invoker set search_path=public as $$
 insert into public.carbon_bridge_state(id,last_seen_at,updated_at) values('carbonVipBridge',p_now,p_now)
 on conflict(id) do update set last_seen_at=excluded.last_seen_at,updated_at=excluded.updated_at;
$$;
create or replace function public.carbon_is_online(p_now timestamptz default clock_timestamp(),p_ttl_ms integer default 90000) returns boolean language sql stable security invoker set search_path=public as $$
 select exists(select 1 from public.carbon_bridge_state where id='carbonVipBridge' and last_seen_at>=p_now-(greatest(1,p_ttl_ms)*interval '1 millisecond'));
$$;
create or replace function public.carbon_claim_jobs(p_limit integer default 20,p_lease_ms integer default 60000,p_duration_ms bigint default 864000000,p_now timestamptz default clock_timestamp())
returns jsonb language plpgsql security invoker set search_path=public as $$
declare v_row public.entitlements%rowtype; v_payload jsonb; v_token uuid; v_expiry timestamptz; v_jobs jsonb:='[]'::jsonb; v_status text; v_permanent boolean;
begin
 if p_limit is null or p_limit<1 or p_limit>50 or p_lease_ms is null or p_lease_ms<1000 or p_lease_ms>300000 or p_duration_ms is null or p_duration_ms<60000 or p_duration_ms>31536000000 or p_now is null then raise exception 'invalid_carbon_claim_arguments'; end if;
 update public.entitlements set status='revoke_pending',revoke_to_status='expired',
  payload=payload||jsonb_build_object('actionType','expire','actionReason','Истёк срок действия','actionId',coalesce(payload->>'actionId',gen_random_uuid()::text)),
  processing_token=null,processing_until=null,updated_at=p_now
 where status='active' and expires_at is not null and expires_at<=p_now and coalesce((payload->>'permanent')::boolean,false)=false;
 for v_row in select * from public.entitlements where status in('grant_pending','revoke_pending') and (processing_until is null or processing_until<=p_now) order by created_at asc limit p_limit for update skip locked loop
  v_payload:=coalesce(v_row.payload,'{}'::jsonb); v_status:=v_row.status; v_permanent:=coalesce((v_payload->>'permanent')::boolean,false); v_expiry:=v_row.expires_at;
  if v_status='grant_pending' and not v_permanent and v_expiry is null then v_expiry:=p_now+(p_duration_ms*interval '1 millisecond'); end if;
  if v_status='grant_pending' and not v_permanent and v_expiry<=p_now then
   update public.entitlements set status='revoke_pending',revoke_to_status='expired',processing_token=null,processing_until=null,updated_at=p_now where id=v_row.id; continue;
  end if;
  v_token:=gen_random_uuid();
  update public.entitlements set expires_at=case when v_status='grant_pending' and not v_permanent then v_expiry else expires_at end,
   processing_token=v_token,processing_until=p_now+(p_lease_ms*interval '1 millisecond'),
   payload=v_payload||jsonb_build_object('deliveryAttempts',coalesce((v_payload->>'deliveryAttempts')::integer,0)+1),updated_at=p_now where id=v_row.id;
  v_jobs:=v_jobs||jsonb_build_array(jsonb_build_object('id',v_row.id,'type',case when v_status='grant_pending' then 'grant' else 'expire' end,
   'steamId64',v_row.steam_id64,'displayName',coalesce(v_row.display_name,'Rusty.Lub Player'),
   'orderId',coalesce(v_payload->>'lastOrderId',v_row.source_order_id,v_payload->>'orderId',v_row.id),
   'expiresAt',case when v_permanent then null else v_expiry end,'permanent',v_permanent,
   'reason',coalesce(v_payload->>'actionReason',''),'actionType',coalesce(v_payload->>'actionType',''),'leaseToken',v_token));
 end loop; return v_jobs;
end; $$;
create or replace function public.carbon_list_active(p_now timestamptz default clock_timestamp()) returns jsonb language sql stable security invoker set search_path=public as $$
 select coalesce(jsonb_agg(jsonb_build_object('steamId64',steam_id64,'orderId',coalesce(payload->>'lastOrderId',source_order_id,payload->>'orderId',id),
  'expiresAt',case when coalesce((payload->>'permanent')::boolean,false) then null else expires_at end,'permanent',coalesce((payload->>'permanent')::boolean,false))
  order by coalesce((payload->>'permanent')::boolean,false) desc,expires_at desc),'[]'::jsonb)
 from public.entitlements where status='active' and (coalesce((payload->>'permanent')::boolean,false) or expires_at>p_now);
$$;
create or replace function public.carbon_ack_job(p_id text,p_type text,p_lease_token uuid,p_success boolean,p_message text default null,p_now timestamptz default clock_timestamp())
returns jsonb language plpgsql security invoker set search_path=public as $$
declare v_row public.entitlements%rowtype; v_payload jsonb; v_order_id text; v_target_status text;
begin
 if p_id is null or p_id !~ '^[A-Za-z0-9_-]{1,128}$' or p_type not in('grant','expire') or p_lease_token is null or p_success is null or p_now is null then raise exception 'invalid_carbon_ack_arguments'; end if;
 select * into v_row from public.entitlements where id=p_id for update;
 if not found then return jsonb_build_object('ok',false,'error','job_not_found'); end if;
 if v_row.processing_token<>p_lease_token or v_row.status<>(case when p_type='grant' then 'grant_pending' else 'revoke_pending' end) then return jsonb_build_object('ok',false,'error','stale_lease'); end if;
 v_payload:=coalesce(v_row.payload,'{}'::jsonb); v_order_id:=coalesce(v_payload->>'lastOrderId',v_row.source_order_id,v_payload->>'orderId');
 if not p_success then
  update public.entitlements set processing_token=null,processing_until=p_now+interval '5 minutes',
   payload=v_payload||jsonb_build_object('lastDeliveryError',left(coalesce(p_message,'Carbon plugin reported a delivery failure'),500)),updated_at=p_now where id=p_id;
  if v_order_id is not null then update public.orders set payload=payload||jsonb_build_object('vipStatus','retry_pending','vipDeliveryError',left(coalesce(p_message,'Carbon delivery failed'),500)),updated_at=p_now where id=v_order_id; end if;
  return jsonb_build_object('ok',true,'status','retry_pending');
 end if;
 if p_type='grant' then
  if coalesce((v_payload->>'permanent')::boolean,false)=false and v_row.expires_at<=p_now then
   update public.entitlements set status='revoke_pending',revoke_to_status='expired',processing_token=null,processing_until=null,updated_at=p_now where id=p_id;
   return jsonb_build_object('ok',true,'status','revoke_pending');
  end if;
  update public.entitlements set status='active',granted_at=coalesce(granted_at,p_now),processing_token=null,processing_until=null,payload=v_payload-'lastDeliveryError',updated_at=p_now where id=p_id;
  if v_order_id is not null then update public.orders set payload=(payload||jsonb_build_object('vipStatus','active',
   'vipExpiresAt',case when coalesce((v_payload->>'permanent')::boolean,false) then null else v_row.expires_at end,
   'vipPermanent',coalesce((v_payload->>'permanent')::boolean,false),'vipGrantedAt',p_now))-'vipDeliveryError',updated_at=p_now where id=v_order_id; end if;
  return jsonb_build_object('ok',true,'status','active');
 end if;
 v_target_status:=case when v_row.revoke_to_status in('expired','suspended','revoked') then v_row.revoke_to_status else 'expired' end;
 update public.entitlements set status=v_target_status,revoked_at=p_now,processing_token=null,processing_until=null,payload=v_payload-'lastDeliveryError',updated_at=p_now where id=p_id;
 if v_order_id is not null then update public.orders set payload=payload||jsonb_build_object('vipStatus',v_target_status,'vipRevokedAt',p_now,'vipRevocationReason',v_payload->>'actionReason'),updated_at=p_now where id=v_order_id; end if;
 if v_target_status='expired' then
  insert into public.admin_audit(actor_uid,action,target,payload,created_at) values('system:vip-expiry-worker','vip_auto_expired',v_row.steam_id64,
   jsonb_build_object('role','system','siteId','rusty-lub-online','details',jsonb_build_object('message','Автоматическое снятие VIP по истечении срока',
    'steamId64',v_row.steam_id64,'entitlementId',p_id,'expiresAt',v_row.expires_at,'reason',coalesce(v_payload->>'actionReason','Истёк срок действия'))),p_now);
 end if;
 return jsonb_build_object('ok',true,'status',v_target_status);
end; $$;
create or replace function public.carbon_get_entitlement(p_id text) returns jsonb language sql stable security invoker set search_path=public as $$
 select case when e.id is null then null else jsonb_build_object('id',e.id,'status',e.status,'steamId64',e.steam_id64,'displayName',e.display_name,
  'expiresAt',e.expires_at,'grantedAt',e.granted_at,'revokedAt',e.revoked_at,'revokeToStatus',e.revoke_to_status,'sourceOrderId',e.source_order_id,'payload',e.payload) end
 from (select p_id as id) q left join public.entitlements e on e.id=q.id;
$$;
create or replace function public.carbon_mark_discord_notified(p_id text,p_action_id text,p_now timestamptz default clock_timestamp()) returns boolean language plpgsql security invoker set search_path=public as $$
declare v_payload jsonb;
begin
 select payload into v_payload from public.entitlements where id=p_id for update;
 if not found then return false; end if;
 if coalesce(v_payload->>'discordNotifiedActionId','')=p_action_id then return false; end if;
 update public.entitlements set payload=v_payload||jsonb_build_object('discordNotifiedActionId',p_action_id,'discordNotifiedAt',p_now),updated_at=p_now where id=p_id;
 return true;
end; $$;
revoke all on function public.carbon_record_heartbeat(timestamptz),public.carbon_is_online(timestamptz,integer),public.carbon_claim_jobs(integer,integer,bigint,timestamptz),public.carbon_list_active(timestamptz),public.carbon_ack_job(text,text,uuid,boolean,text,timestamptz),public.carbon_get_entitlement(text),public.carbon_mark_discord_notified(text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.carbon_record_heartbeat(timestamptz),public.carbon_is_online(timestamptz,integer),public.carbon_claim_jobs(integer,integer,bigint,timestamptz),public.carbon_list_active(timestamptz),public.carbon_ack_job(text,text,uuid,boolean,text,timestamptz),public.carbon_get_entitlement(text),public.carbon_mark_discord_notified(text,text,timestamptz) to service_role;
